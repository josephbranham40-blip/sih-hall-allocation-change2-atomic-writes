// scripts/demo-concurrency.js
//
// Run with: npm run demo:concurrency
//
// Starts the real server (not the test harness), sets up a hall with a
// single seat left, then fires two genuinely concurrent HTTP requests at
// it for two different candidates. Prints both responses so the "one
// succeeds, one is refused" behaviour can be captured as evidence for
// Task 4 / Task 6.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from '../src/db.js';
import { buildApp } from '../src/app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, '..', 'data', 'demo-concurrency.db');

const db = createDb(DB_PATH);
// Start from a clean slate every time this demo is run.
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

await new Promise((resolve) => server.listen(0, resolve));
const baseUrl = `http://localhost:${server.address().port}`;
console.log(`Demo server running at ${baseUrl}\n`);

console.log('--- Setup: one hall with capacity 1 (one seat, period) -----------------');
const hall = await post(baseUrl, '/halls', { name: 'Overflow Room', capacity: 1 });
console.log('Hall created:', hall.body);

const exam = await post(baseUrl, '/examinations', {
  name: 'Demo Exam',
  subject_code: 'DEMO1',
  exam_date: '2026-08-20',
});
console.log('Examination created:', exam.body);

const candidateA = await post(baseUrl, '/candidates', { name: 'Anitha R', roll_number: 'DEMO-A' });
const candidateB = await post(baseUrl, '/candidates', { name: 'Bala K', roll_number: 'DEMO-B' });
const regA = await post(baseUrl, `/examinations/${exam.body.id}/candidates`, { candidate_id: candidateA.body.id });
const regB = await post(baseUrl, `/examinations/${exam.body.id}/candidates`, { candidate_id: candidateB.body.id });
console.log('Registered candidate A, registration id:', regA.body.id);
console.log('Registered candidate B, registration id:', regB.body.id);

console.log('\n--- Firing two overlapping requests for the SAME last seat --------------');
const t0 = Date.now();
const [resultA, resultB] = await Promise.all([
  post(baseUrl, `/halls/${hall.body.id}/seats`, { registration_id: regA.body.id }).then((r) => ({ who: 'Candidate A', ...r })),
  post(baseUrl, `/halls/${hall.body.id}/seats`, { registration_id: regB.body.id }).then((r) => ({ who: 'Candidate B', ...r })),
]);
console.log(`(both requests resolved in ${Date.now() - t0}ms)\n`);

for (const r of [resultA, resultB]) {
  console.log(`${r.who} -> HTTP ${r.status}`, JSON.stringify(r.body));
}

const occ = await (await fetch(`${baseUrl}/halls/${hall.body.id}/occupancy`)).json();
console.log('\n--- Final hall occupancy -------------------------------------------------');
console.log(occ);

const succeeded = [resultA, resultB].filter((r) => r.status === 201).length;
const refused = [resultA, resultB].filter((r) => r.status === 409).length;

console.log('\n--- Result ------------------------------------------------------------');
if (succeeded === 1 && refused === 1 && occ.occupied === 1) {
  console.log('PASS: exactly one request succeeded (201), the other was refused (409), hall has exactly 1 occupant.');
} else {
  console.log('UNEXPECTED: capacity rule was violated. Investigate immediately.');
  process.exitCode = 1;
}

server.close();
