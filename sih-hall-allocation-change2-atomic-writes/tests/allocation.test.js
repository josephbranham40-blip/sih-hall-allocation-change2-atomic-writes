// tests/allocation.test.js
//
// Run with: npm test  (node --test tests/)
//
// Uses only Node's built-in test runner (node:test), assert, and fetch —
// no external test framework dependency. Each test builds a fresh
// in-memory database and a fresh server on an ephemeral port, so tests
// do not share state with each other or with the seeded data/ file.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createDb } from '../src/db.js';
import { buildApp } from '../src/app.js';

let db;
let server;
let baseUrl;

// A fresh in-memory database and a fresh server (on its own ephemeral
// port) before every single test below, so no test can see halls,
// candidates or allocations created by another test.
beforeEach(async () => {
  db = createDb(':memory:');
  server = buildApp(db);
  await new Promise((resolve) => {
    server.listen(0, () => {
      baseUrl = `http://localhost:${server.address().port}`;
      resolve();
    });
  });
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function post(path, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  return { status: res.status, body: await res.json() };
}

async function get(path) {
  const res = await fetch(`${baseUrl}${path}`);
  return { status: res.status, body: await res.json() };
}

// Helper: sets up one exam, one hall of a given capacity, and N
// registered candidates for that exam. Returns their registration ids.
async function setupExamAndCandidates(hallCapacity, candidateCount) {
  const exam = await post('/examinations', {
    name: 'Test Exam',
    subject_code: `T${Math.random().toString(36).slice(2, 8)}`,
    exam_date: '2026-09-01',
  });
  const hall = await post('/halls', {
    name: `Room-${Math.random().toString(36).slice(2, 8)}`,
    capacity: hallCapacity,
  });

  const registrationIds = [];
  for (let i = 0; i < candidateCount; i++) {
    const candidate = await post('/candidates', {
      name: `Cand ${i}`,
      roll_number: `R${Math.random().toString(36).slice(2, 10)}`,
    });
    const reg = await post(`/examinations/${exam.body.id}/candidates`, {
      candidate_id: candidate.body.id,
    });
    registrationIds.push(reg.body.id);
  }

  return { examId: exam.body.id, hallId: hall.body.id, registrationIds };
}

test('normal path: register + allocate places candidate in a hall with room', async () => {
    const { examId } = await setupExamAndCandidates(10, 3);

    const result = await post(`/examinations/${examId}/allocate`);
    assert.equal(result.status, 200);
    assert.equal(result.body.allocated_count, 3);
    assert.equal(result.body.unallocated_count, 0);

    const list = await get(`/examinations/${examId}/candidates`);
    assert.ok(list.body.every((c) => c.allocated === true));
  });

test('capacity limit: hall never receives more than its capacity', async () => {
    const { examId, hallId } = await setupExamAndCandidates(5, 8); // 8 candidates, hall holds only 5

    const result = await post(`/examinations/${examId}/allocate`);
    assert.equal(result.body.allocated_count, 5);
    assert.equal(result.body.unallocated_count, 3);

    const occ = await get(`/halls/${hallId}/occupancy`);
    assert.equal(occ.body.occupied, 5);
    assert.equal(occ.body.remaining_capacity, 0);
  });

test('double-allocation refusal: a seated registration cannot be seated again', async () => {
    const { hallId, registrationIds } = await setupExamAndCandidates(5, 1);
    const [regId] = registrationIds;

    const first = await post(`/halls/${hallId}/seats`, { registration_id: regId });
    assert.equal(first.status, 201);

    const second = await post(`/halls/${hallId}/seats`, { registration_id: regId });
    assert.equal(second.status, 409);
    assert.match(second.body.error, /already holds a seat/);
  });

test('a candidate already holding a seat is skipped (not double counted) by bulk allocate', async () => {
    const { examId, hallId, registrationIds } = await setupExamAndCandidates(5, 2);
    await post(`/halls/${hallId}/seats`, { registration_id: registrationIds[0] });

    const result = await post(`/examinations/${examId}/allocate`);
    // only the second (still-unseated) candidate should be newly allocated
    assert.equal(result.body.allocated_count, 1);

    const occ = await get(`/halls/${hallId}/occupancy`);
    assert.equal(occ.body.occupied, 2);
  });

test('release: restores capacity and does not touch other halls', async () => {
    const exam = await post('/examinations', {
      name: 'Release Test',
      subject_code: `R${Math.random().toString(36).slice(2, 8)}`,
      exam_date: '2026-09-02',
    });
    const hallX = await post('/halls', { name: `X-${Math.random()}`, capacity: 2 });
    const hallY = await post('/halls', { name: `Y-${Math.random()}`, capacity: 2 });

    const regs = [];
    for (let i = 0; i < 4; i++) {
      const c = await post('/candidates', { name: `C${i}`, roll_number: `RR${Math.random()}` });
      const r = await post(`/examinations/${exam.body.id}/candidates`, { candidate_id: c.body.id });
      regs.push(r.body.id);
    }
    // Fill hallX fully, hallY fully (2 + 2 = 4 candidates)
    await post(`/halls/${hallX.body.id}/seats`, { registration_id: regs[0] });
    await post(`/halls/${hallX.body.id}/seats`, { registration_id: regs[1] });
    await post(`/halls/${hallY.body.id}/seats`, { registration_id: regs[2] });
    await post(`/halls/${hallY.body.id}/seats`, { registration_id: regs[3] });

    const release = await post(`/halls/${hallX.body.id}/release`);
    assert.equal(release.status, 200);
    assert.equal(release.body.released_count, 2);
    assert.equal(release.body.hall.remaining_capacity, 2);

    const occX = await get(`/halls/${hallX.body.id}/occupancy`);
    assert.equal(occX.body.occupied, 0);

    // Hall Y must be untouched
    const occY = await get(`/halls/${hallY.body.id}/occupancy`);
    assert.equal(occY.body.occupied, 2);

    // Released candidates can be re-allocated
    const realloc = await post(`/halls/${hallX.body.id}/seats`, { registration_id: regs[0] });
    assert.equal(realloc.status, 201);
  });

test('validation: missing fields return 400, not 500', async () => {
    const badCandidate = await post('/candidates', { name: 'No Roll Number' });
    assert.equal(badCandidate.status, 400);

    const badHall = await post('/halls', { name: 'No Capacity' });
    assert.equal(badHall.status, 400);
  });

test('404s: nonexistent resources are reported distinctly from validation errors', async () => {
    const noHall = await get('/halls/999999/occupancy');
    assert.equal(noHall.status, 404);

    const noExam = await get('/examinations/999999/candidates');
    assert.equal(noExam.status, 404);
  });
