// src/db.js
//
// Uses node:sqlite (DatabaseSync) — a synchronous SQLite driver built into
// Node.js 22+. No external database dependency needed to run this project.
//
// Why synchronous matters for this project: every allocation write below
// happens inside one synchronous call. Node's JavaScript execution is
// single-threaded and a synchronous function runs to completion before the
// event loop picks up the next request. That means two HTTP requests can
// arrive "at the same time" over the network, but their handlers can never
// interleave *inside* a synchronous critical section — the second request's
// handler simply cannot start running until the first one has returned.
// This is what makes the seat-allocation race condition in Task 4 provably
// impossible without needing application-level locks.

import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS halls (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  name                TEXT    NOT NULL UNIQUE,
  capacity            INTEGER NOT NULL CHECK (capacity > 0),
  remaining_capacity  INTEGER NOT NULL CHECK (remaining_capacity >= 0)
);

CREATE TABLE IF NOT EXISTS examinations (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  subject_code  TEXT NOT NULL UNIQUE,
  exam_date     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS candidates (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL,
  roll_number  TEXT NOT NULL UNIQUE
);

-- A candidate "registered for" an examination. Kept as its own table
-- (rather than a column on candidates) because a candidate can register
-- for several examinations, and each registration is allocated a seat
-- independently.
CREATE TABLE IF NOT EXISTS registrations (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_id    INTEGER NOT NULL REFERENCES candidates(id),
  examination_id  INTEGER NOT NULL REFERENCES examinations(id),
  UNIQUE (candidate_id, examination_id)
);

-- The seat allocation is its own entity rather than a column on candidate
-- or registration. That is what lets a hall be released (Task 5) by
-- touching only its own allocation rows, and it is what lets a candidate's
-- seating history be kept (released_at) instead of destroyed on release.
CREATE TABLE IF NOT EXISTS allocations (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  registration_id  INTEGER NOT NULL REFERENCES registrations(id),
  hall_id          INTEGER NOT NULL REFERENCES halls(id),
  seat_number      INTEGER NOT NULL,
  allocated_at     TEXT NOT NULL DEFAULT (datetime('now')),
  released_at      TEXT
);

-- A registration may hold at most one *active* (released_at IS NULL) seat.
-- This is the "no candidate seated twice" rule, enforced by the database
-- itself rather than by application code that could be bypassed or buggy.
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_seat_per_registration
  ON allocations (registration_id)
  WHERE released_at IS NULL;

-- A hall seat number may not be given to two active occupants at once.
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_occupant_per_seat
  ON allocations (hall_id, seat_number)
  WHERE released_at IS NULL;
`;

export function createDb(path) {
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  return db;
}
