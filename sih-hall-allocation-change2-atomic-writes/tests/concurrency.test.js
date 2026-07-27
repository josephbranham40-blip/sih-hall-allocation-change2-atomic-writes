// tests/concurrency.test.js
//
// Task 4: fire two overlapping requests for the last seat in a hall and
// show that exactly one succeeds and the other is refused with a status
// code that says why (409, "hall is full").

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../src/db.js';
import { buildApp } from '../src/app.js';

async function post(baseUrl, path, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return { status: res.status, body: await res.json() };
}

test('two simultaneous requests for the last seat: exactly one succeeds', async () => {
  const db = createDb(':memory:');
  const server = buildApp(db);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://localhost:${server.address().port}`;

  // A hall with exactly one seat left: capacity 1.
  const exam = await post(baseUrl, '/examinations', {
    name: 'Race Exam',
    subject_code: 'RACE1',
    exam_date: '2026-09-05',
  });
  const hall = await post(baseUrl, '/halls', { name: 'Last Seat Hall', capacity: 1 });

  const candidateA = await post(baseUrl, '/candidates', { name: 'Candidate A', roll_number: 'RACEA' });
  const candidateB = await post(baseUrl, '/candidates', { name: 'Candidate B', roll_number: 'RACEB' });
  const regA = await post(baseUrl, `/examinations/${exam.body.id}/candidates`, {
    candidate_id: candidateA.body.id,
  });
  const regB = await post(baseUrl, `/examinations/${exam.body.id}/candidates`, {
    candidate_id: candidateB.body.id,
  });

  // Fire both requests concurrently at the same single-seat hall.
  const [resultA, resultB] = await Promise.all([
    post(baseUrl, `/halls/${hall.body.id}/seats`, { registration_id: regA.body.id }),
    post(baseUrl, `/halls/${hall.body.id}/seats`, { registration_id: regB.body.id }),
  ]);

  const statuses = [resultA.status, resultB.status].sort();
  assert.deepEqual(statuses, [201, 409], `expected one 201 and one 409, got ${statuses}`);

  const refused = resultA.status === 409 ? resultA : resultB;
  assert.match(refused.body.error, /full/);

  // The hall must show exactly 1 occupant, never 2.
  const res = await fetch(`${baseUrl}/halls/${hall.body.id}/occupancy`);
  const occupancy = await res.json();
  assert.equal(occupancy.occupied, 1);
  assert.equal(occupancy.remaining_capacity, 0);

  await new Promise((resolve) => server.close(resolve));
});
