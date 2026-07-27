// scripts/demo-atomicity.js
//
// Run with: npm run demo:atomicity
//
// Starts the real server, deliberately forces the second write of
// POST /candidates/register-for-exam to fail (by pointing at an
// examination_id that does not exist), and shows — straight from the
// database, not just the HTTP response — that no half-written candidate
// row was left behind.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from '../src/db.js';
import { buildApp } from '../src/app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, '..', 'data', 'demo-atomicity.db');

const db = createDb(DB_PATH);
db.exec('DELETE FROM allocations; DELETE FROM registrations; DELETE FROM candidates; DELETE FROM examinations; DELETE FROM halls;');
db.exec("DELETE FROM sqlite_sequence WHERE name IN ('allocations','registrations','candidates','examinations','halls')");

const server = buildApp(db);

async function post(baseUrl, path, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return { status: res.status, body: await res.json() };
}

function countRows(table) {
  return db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
}

await new Promise((resolve) => server.listen(0, resolve));
const baseUrl = `http://localhost:${server.address().port}`;
console.log(`Demo server running at ${baseUrl}\n`);

console.log('--- Step 1: real examination exists, for contrast -------------------------');
const exam = await post(baseUrl, '/examinations', {
  name: 'Atomicity Demo Exam',
  subject_code: 'ATOMDEMO',
  exam_date: '2026-08-25',
});
console.log('Examination created:', exam.body);

console.log('\n--- Step 2: baseline row counts before the forced-failure attempt ---------');
console.log('candidates table row count:   ', countRows('candidates'));
console.log('registrations table row count:', countRows('registrations'));

console.log('\n--- Step 3: attempt to create-and-register against a NONEXISTENT exam ------');
console.log('Sending POST /candidates/register-for-exam with examination_id: 999999 (does not exist)');
const attempt = await post(baseUrl, '/candidates/register-for-exam', {
  name: 'Ghost Candidate',
  roll_number: 'GHOST-DEMO-001',
  examination_id: 999999,
});
console.log(`Response: HTTP ${attempt.status}`, JSON.stringify(attempt.body));

console.log('\n--- Step 4: row counts AFTER the forced failure ----------------------------');
const candidatesAfter = countRows('candidates');
const registrationsAfter = countRows('registrations');
console.log('candidates table row count:   ', candidatesAfter);
console.log('registrations table row count:', registrationsAfter);

console.log('\n--- Step 5: direct query — does the ghost roll_number exist anywhere? ------');
const ghost = db.prepare("SELECT * FROM candidates WHERE roll_number = 'GHOST-DEMO-001'").get();
console.log('SELECT * FROM candidates WHERE roll_number = \'GHOST-DEMO-001\' ->', ghost || '(no row found)');

console.log('\n--- Step 6: prove the endpoint still works normally afterwards -------------');
const happyPath = await post(baseUrl, '/candidates/register-for-exam', {
  name: 'Real Candidate',
  roll_number: 'REAL-DEMO-001',
  examination_id: exam.body.id,
});
console.log(`Response: HTTP ${happyPath.status}`, JSON.stringify(happyPath.body));

console.log('\n--- Result ------------------------------------------------------------------');
const clean = candidatesAfter === 0 && registrationsAfter === 0 && !ghost;
if (clean) {
  console.log('PASS: write #2 failed, write #1 was undone. candidates=0, registrations=0 after the failed attempt.');
  console.log('      The endpoint still works normally on a valid request (see Step 6).');
} else {
  console.log('UNEXPECTED: an orphan row was left behind. Investigate immediately.');
  process.exitCode = 1;
}

server.close();
