// src/handlers.js
//
// Pure(ish) business-logic functions. Each takes a `db` (node:sqlite
// DatabaseSync instance) plus whatever the request supplied, and returns
// { status, body }. Kept separate from the HTTP layer (router.js) so the
// rules can be read and tested without any HTTP machinery in the way.

// ---------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function isPositiveInt(v) {
  return Number.isInteger(v) && v > 0;
}

function err(status, error, details) {
  return { status, body: details ? { error, details } : { error } };
}

// ---------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------

export function createCandidate(db, input) {
  const { name, roll_number } = input || {};
  if (!isNonEmptyString(name) || !isNonEmptyString(roll_number)) {
    return err(400, 'name and roll_number are required strings');
  }
  const existing = db.prepare('SELECT id FROM candidates WHERE roll_number = ?').get(roll_number);
  if (existing) return err(409, `roll_number '${roll_number}' is already registered`);

  const result = db
    .prepare('INSERT INTO candidates (name, roll_number) VALUES (?, ?)')
    .run(name.trim(), roll_number.trim());
  const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(result.lastInsertRowid);
  return { status: 201, body: candidate };
}

export function listCandidates(db) {
  return { status: 200, body: db.prepare('SELECT * FROM candidates ORDER BY id').all() };
}

export function getCandidate(db, id) {
  const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id);
  if (!candidate) return err(404, `candidate ${id} not found`);
  return { status: 200, body: candidate };
}

// ---------------------------------------------------------------------
// Examinations
// ---------------------------------------------------------------------

export function createExamination(db, input) {
  const { name, subject_code, exam_date } = input || {};
  if (!isNonEmptyString(name) || !isNonEmptyString(subject_code) || !isNonEmptyString(exam_date)) {
    return err(400, 'name, subject_code and exam_date are required strings');
  }
  if (Number.isNaN(Date.parse(exam_date))) {
    return err(400, 'exam_date must be a valid date (e.g. 2026-08-10)');
  }
  const existing = db.prepare('SELECT id FROM examinations WHERE subject_code = ?').get(subject_code);
  if (existing) return err(409, `subject_code '${subject_code}' already exists`);

  const result = db
    .prepare('INSERT INTO examinations (name, subject_code, exam_date) VALUES (?, ?, ?)')
    .run(name.trim(), subject_code.trim(), exam_date);
  const exam = db.prepare('SELECT * FROM examinations WHERE id = ?').get(result.lastInsertRowid);
  return { status: 201, body: exam };
}

export function listExaminations(db) {
  return { status: 200, body: db.prepare('SELECT * FROM examinations ORDER BY id').all() };
}

export function getExamination(db, id) {
  const exam = db.prepare('SELECT * FROM examinations WHERE id = ?').get(id);
  if (!exam) return err(404, `examination ${id} not found`);
  return { status: 200, body: exam };
}

// ---------------------------------------------------------------------
// Halls
// ---------------------------------------------------------------------

export function createHall(db, input) {
  const { name, capacity } = input || {};
  if (!isNonEmptyString(name) || !isPositiveInt(capacity)) {
    return err(400, 'name (string) and capacity (positive integer) are required');
  }
  const existing = db.prepare('SELECT id FROM halls WHERE name = ?').get(name);
  if (existing) return err(409, `hall '${name}' already exists`);

  const result = db
    .prepare('INSERT INTO halls (name, capacity, remaining_capacity) VALUES (?, ?, ?)')
    .run(name.trim(), capacity, capacity);
  const hall = db.prepare('SELECT * FROM halls WHERE id = ?').get(result.lastInsertRowid);
  return { status: 201, body: hall };
}

export function listHalls(db) {
  return { status: 200, body: db.prepare('SELECT * FROM halls ORDER BY id').all() };
}

export function getHall(db, id) {
  const hall = db.prepare('SELECT * FROM halls WHERE id = ?').get(id);
  if (!hall) return err(404, `hall ${id} not found`);
  return { status: 200, body: hall };
}

export function getHallOccupancy(db, id) {
  const hall = db.prepare('SELECT * FROM halls WHERE id = ?').get(id);
  if (!hall) return err(404, `hall ${id} not found`);

  const allocations = db
    .prepare(
      `SELECT a.seat_number, a.allocated_at,
              c.id AS candidate_id, c.name AS candidate_name, c.roll_number,
              e.id AS examination_id, e.name AS examination_name, e.subject_code
       FROM allocations a
       JOIN registrations r ON r.id = a.registration_id
       JOIN candidates c ON c.id = r.candidate_id
       JOIN examinations e ON e.id = r.examination_id
       WHERE a.hall_id = ? AND a.released_at IS NULL
       ORDER BY a.seat_number`
    )
    .all(id);

  return {
    status: 200,
    body: {
      hall_id: hall.id,
      name: hall.name,
      capacity: hall.capacity,
      remaining_capacity: hall.remaining_capacity,
      occupied: hall.capacity - hall.remaining_capacity,
      allocations,
    },
  };
}

// ---------------------------------------------------------------------
// Registrations — "register a candidate for an examination"
// ---------------------------------------------------------------------

export function registerCandidateForExam(db, examinationId, input) {
  const exam = db.prepare('SELECT * FROM examinations WHERE id = ?').get(examinationId);
  if (!exam) return err(404, `examination ${examinationId} not found`);

  const { candidate_id } = input || {};
  if (!isPositiveInt(candidate_id)) return err(400, 'candidate_id (positive integer) is required');

  const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(candidate_id);
  if (!candidate) return err(404, `candidate ${candidate_id} not found`);

  const existing = db
    .prepare('SELECT id FROM registrations WHERE candidate_id = ? AND examination_id = ?')
    .get(candidate_id, examinationId);
  if (existing) return err(409, `candidate ${candidate_id} is already registered for examination ${examinationId}`);

  const result = db
    .prepare('INSERT INTO registrations (candidate_id, examination_id) VALUES (?, ?)')
    .run(candidate_id, examinationId);
  const registration = db.prepare('SELECT * FROM registrations WHERE id = ?').get(result.lastInsertRowid);
  return { status: 201, body: registration };
}

export function listCandidatesForExam(db, examinationId) {
  const exam = db.prepare('SELECT * FROM examinations WHERE id = ?').get(examinationId);
  if (!exam) return err(404, `examination ${examinationId} not found`);

  const rows = db
    .prepare(
      `SELECT r.id AS registration_id, c.id AS candidate_id, c.name, c.roll_number,
              a.hall_id, a.seat_number
       FROM registrations r
       JOIN candidates c ON c.id = r.candidate_id
       LEFT JOIN allocations a ON a.registration_id = r.id AND a.released_at IS NULL
       WHERE r.examination_id = ?
       ORDER BY c.id`
    )
    .all(examinationId);

  const body = rows.map((row) => ({
    registration_id: row.registration_id,
    candidate_id: row.candidate_id,
    name: row.name,
    roll_number: row.roll_number,
    allocated: row.hall_id !== null,
    hall_id: row.hall_id ?? null,
    seat_number: row.seat_number ?? null,
  }));

  return { status: 200, body };
}

// ---------------------------------------------------------------------
// Allocation — the core of Task 3 and Task 4
// ---------------------------------------------------------------------

// Allocates ONE registration into ONE specific hall, atomically.
// This is the single primitive everything else (bulk allocation, the
// concurrency demo) is built from.
//
// Concurrency safety: the capacity check-and-decrement is a single
// UPDATE statement guarded by `WHERE remaining_capacity > 0`. That
// statement either finds a row satisfying the condition and updates it,
// or it does not — there is no window between "read the remaining
// capacity" and "write the new value" for a second request to land in,
// because there is no separate read step at all. Combined with Node's
// single-threaded, run-to-completion execution of this synchronous
// function, two overlapping requests for the same last seat cannot both
// succeed: whichever request's UPDATE runs first (SQLite still serialises
// writes even if code were async) claims the seat, and the second gets
// `changes === 0` and is refused. See tests/concurrency.test.js.
export function allocateSeatToHall(db, hallId, registrationId) {
  const hall = db.prepare('SELECT * FROM halls WHERE id = ?').get(hallId);
  if (!hall) return err(404, `hall ${hallId} not found`);

  const registration = db.prepare('SELECT * FROM registrations WHERE id = ?').get(registrationId);
  if (!registration) return err(404, `registration ${registrationId} not found`);

  db.exec('BEGIN IMMEDIATE');
  try {
    const alreadySeated = db
      .prepare('SELECT 1 FROM allocations WHERE registration_id = ? AND released_at IS NULL')
      .get(registrationId);
    if (alreadySeated) {
      db.exec('ROLLBACK');
      return err(409, `registration ${registrationId} already holds a seat`);
    }

    // The atomic check-and-decrement: capacity and seat are written as
    // one statement, so they can never disagree with each other.
    const update = db
      .prepare('UPDATE halls SET remaining_capacity = remaining_capacity - 1 WHERE id = ? AND remaining_capacity > 0')
      .run(hallId);

    if (update.changes === 0) {
      db.exec('ROLLBACK');
      return err(409, `hall ${hallId} is full`);
    }

    const updatedHall = db.prepare('SELECT * FROM halls WHERE id = ?').get(hallId);
    const seatNumber = updatedHall.capacity - updatedHall.remaining_capacity; // 1-indexed seat just taken

    db.prepare(
      'INSERT INTO allocations (registration_id, hall_id, seat_number) VALUES (?, ?, ?)'
    ).run(registrationId, hallId, seatNumber);

    db.exec('COMMIT');

    const allocation = db
      .prepare('SELECT * FROM allocations WHERE registration_id = ? AND released_at IS NULL')
      .get(registrationId);
    return { status: 201, body: allocation };
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Bulk allocation for Task 3: allocates every currently-unseated
// registration for an examination.
//
// Hall selection strategy (stated per the assignment brief): halls are
// tried in ascending order of hall id, and each hall is filled to its
// capacity before the next hall is considered at all (first-fit, ordered
// by id). This is the simplest deterministic rule that satisfies "never
// exceed a hall's capacity" and is reproducible by anyone re-reading the
// hall list in id order.
export function allocateExamination(db, examinationId) {
  const exam = db.prepare('SELECT * FROM examinations WHERE id = ?').get(examinationId);
  if (!exam) return err(404, `examination ${examinationId} not found`);

  const unseated = db
    .prepare(
      `SELECT r.id AS registration_id, c.name, c.roll_number
       FROM registrations r
       JOIN candidates c ON c.id = r.candidate_id
       LEFT JOIN allocations a ON a.registration_id = r.id AND a.released_at IS NULL
       WHERE r.examination_id = ? AND a.id IS NULL
       ORDER BY r.id`
    )
    .all(examinationId);

  const allocated = [];
  const unallocated = [];

  for (const reg of unseated) {
    // Halls re-queried each time so a hall that just filled up is skipped
    // on the next candidate without a second pass.
    const halls = db
      .prepare('SELECT id FROM halls WHERE remaining_capacity > 0 ORDER BY id')
      .all();

    let placed = false;
    for (const hall of halls) {
      const result = allocateSeatToHall(db, hall.id, reg.registration_id);
      if (result.status === 201) {
        allocated.push({
          registration_id: reg.registration_id,
          candidate_name: reg.name,
          roll_number: reg.roll_number,
          hall_id: result.body.hall_id,
          seat_number: result.body.seat_number,
        });
        placed = true;
        break;
      }
      // status 409 "hall is full" (a race with something else) -> try next hall
    }
    if (!placed) {
      unallocated.push({
        registration_id: reg.registration_id,
        candidate_name: reg.name,
        roll_number: reg.roll_number,
        reason: 'no hall with remaining capacity',
      });
    }
  }

  return {
    status: 200,
    body: {
      examination_id: examinationId,
      allocated_count: allocated.length,
      unallocated_count: unallocated.length,
      allocated,
      unallocated,
    },
  };
}

// ---------------------------------------------------------------------
// Change 2 — one action, two tables, all-or-nothing
// ---------------------------------------------------------------------

// Creates a brand-new candidate AND registers them for an examination in
// a single action: write #1 is INSERT INTO candidates, write #2 is
// INSERT INTO registrations. This is the walk-up-and-enrol case a clerk
// actually performs — "here is a new candidate, sign them up for
// MA301" — and it should never be possible to end up with a candidate
// row that exists but was never registered for anything, or vice versa.
//
// Deliberately, this function does NOT pre-check that examination_id
// refers to a real examination before attempting the writes. If it
// doesn't exist, write #2 fails on the database's own foreign-key
// constraint (schema has PRAGMA foreign_keys = ON — see src/db.js), and
// the whole transaction — including write #1, which by that point has
// already happened — is rolled back. The candidate that write #1 just
// created is undone along with it, so nothing is left half-done: either
// both rows exist afterwards, or neither does.
export function createCandidateAndRegister(db, input) {
  const { name, roll_number, examination_id } = input || {};
  if (!isNonEmptyString(name) || !isNonEmptyString(roll_number)) {
    return err(400, 'name and roll_number are required strings');
  }
  if (!isPositiveInt(examination_id)) {
    return err(400, 'examination_id (positive integer) is required');
  }

  const existingRoll = db.prepare('SELECT id FROM candidates WHERE roll_number = ?').get(roll_number);
  if (existingRoll) return err(409, `roll_number '${roll_number}' is already registered`);

  db.exec('BEGIN IMMEDIATE');
  try {
    // Write #1: candidates
    const candidateResult = db
      .prepare('INSERT INTO candidates (name, roll_number) VALUES (?, ?)')
      .run(name.trim(), roll_number.trim());
    const candidateId = candidateResult.lastInsertRowid;

    // Write #2: registrations. Fails with SQLITE_CONSTRAINT if
    // examination_id does not reference a real row in `examinations`
    // (foreign key), or if this exact (candidate, examination) pair
    // already exists (UNIQUE) — neither is checked beforehand on purpose.
    db.prepare('INSERT INTO registrations (candidate_id, examination_id) VALUES (?, ?)').run(
      candidateId,
      examination_id
    );

    db.exec('COMMIT');

    const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(candidateId);
    const registration = db
      .prepare('SELECT * FROM registrations WHERE candidate_id = ? AND examination_id = ?')
      .get(candidateId, examination_id);
    return { status: 201, body: { candidate, registration } };
  } catch (e) {
    db.exec('ROLLBACK');
    if (String(e.message).includes('FOREIGN KEY')) {
      return err(409, `examination ${examination_id} does not exist — no candidate or registration was created`);
    }
    if (String(e.message).includes('UNIQUE')) {
      return err(409, 'that candidate is already registered for that examination — no candidate or registration was created');
    }
    throw e;
  }
}

// ---------------------------------------------------------------------
// Release — Task 5
// ---------------------------------------------------------------------

// Releases a hall: every active allocation in that hall is closed
// (released_at set) and the hall's remaining_capacity is restored to its
// full capacity. Only rows belonging to this hall are touched, so no
// other hall's allocation is disturbed.
export function releaseHall(db, hallId) {
  const hall = db.prepare('SELECT * FROM halls WHERE id = ?').get(hallId);
  if (!hall) return err(404, `hall ${hallId} not found`);

  db.exec('BEGIN IMMEDIATE');
  try {
    const active = db
      .prepare('SELECT id FROM allocations WHERE hall_id = ? AND released_at IS NULL')
      .all(hallId);

    db.prepare(
      `UPDATE allocations SET released_at = datetime('now') WHERE hall_id = ? AND released_at IS NULL`
    ).run(hallId);

    db.prepare('UPDATE halls SET remaining_capacity = capacity WHERE id = ?').run(hallId);

    db.exec('COMMIT');

    const updatedHall = db.prepare('SELECT * FROM halls WHERE id = ?').get(hallId);
    return {
      status: 200,
      body: { released_count: active.length, hall: updatedHall },
    };
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
