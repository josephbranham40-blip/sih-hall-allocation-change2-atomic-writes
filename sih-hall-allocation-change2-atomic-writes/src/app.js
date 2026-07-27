// src/app.js
//
// Builds the app (router + server) against a given `db` instance.
// Kept separate from index.js so tests can build an app around an
// in-memory database instead of the real file on disk.

import { createRouter, createServer } from './router.js';
import * as h from './handlers.js';

export function buildApp(db) {
  const router = createRouter();

  // --- Candidates ---------------------------------------------------
  router.post('/candidates', ({ body }) => h.createCandidate(db, body));
  router.get('/candidates', () => h.listCandidates(db));
  router.get('/candidates/:id', ({ params }) => h.getCandidate(db, params.id));

  // --- Examinations ----------------------------------------------------
  router.post('/examinations', ({ body }) => h.createExamination(db, body));
  router.get('/examinations', () => h.listExaminations(db));
  router.get('/examinations/:id', ({ params }) => h.getExamination(db, params.id));

  // --- Halls -----------------------------------------------------------
  router.post('/halls', ({ body }) => h.createHall(db, body));
  router.get('/halls', () => h.listHalls(db));
  router.get('/halls/:id', ({ params }) => h.getHall(db, params.id));
  router.get('/halls/:id/occupancy', ({ params }) => h.getHallOccupancy(db, params.id));
  router.post('/halls/:id/release', ({ params }) => h.releaseHall(db, params.id));

  // Direct seat allocation into one specific hall. Used by the bulk
  // allocator internally, and exposed directly because it is the
  // cleanest way to demonstrate the Task 4 race condition: two requests
  // aimed at the exact same hall for the exact same last seat.
  router.post('/halls/:id/seats', ({ params, body }) =>
    h.allocateSeatToHall(db, params.id, Number(body.registration_id))
  );

  // --- Registrations -----------------------------------------------------
  router.post('/examinations/:id/candidates', ({ params, body }) =>
    h.registerCandidateForExam(db, params.id, body)
  );
  router.get('/examinations/:id/candidates', ({ params }) => h.listCandidatesForExam(db, params.id));

  // --- Allocation (Task 3) ----------------------------------------------
  router.post('/examinations/:id/allocate', ({ params }) => h.allocateExamination(db, params.id));

  // --- Change 2: one action, two tables, all-or-nothing -----------------
  router.post('/candidates/register-for-exam', ({ body }) => h.createCandidateAndRegister(db, body));

  return createServer(router);
}
