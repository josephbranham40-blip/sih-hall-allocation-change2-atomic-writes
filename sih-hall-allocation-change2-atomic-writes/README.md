# Examination Hall Seat Allocation Service

SIH 2026 — Internal Practical Assessment · PSVPEC CSE · joseph branham (411725104034)

An API-only backend (no UI) that allocates examination candidates to halls
without exceeding a hall's capacity, without seating any candidate twice,
and that lets a hall be withdrawn and its seats freed without touching any
other hall's allocation.

## Tech stack — and why it has zero `npm install` dependencies

Built with **Node.js 22** and its built-in `node:http` and `node:sqlite`
modules only. No Express, no better-sqlite3, no test framework package.
This isn't a style preference — it just means `git clone && npm start`
works on any machine with Node 22+ and no internet access is required to
install anything. Everything the brief allows ("Python/Flask/Django,
Node/Express or PHP, with SQLite/MySQL/PostgreSQL") is satisfied: this is
Node + SQLite, with a ~120-line hand-rolled router standing in for
Express and Node's own `node:sqlite` (`DatabaseSync`) standing in for a
database driver package.

```
npm start                 # runs the API on http://localhost:3000
npm run seed               # loads 6 halls, 3 examinations, 120 candidates
npm test                    # runs the automated test suite
npm run demo:concurrency   # runs the Task 4 race-condition demonstration
```

The database is a single SQLite file at `data/hall_allocation.db`,
created automatically on first run.

## Schema

```
┌───────────────┐        ┌──────────────────┐        ┌───────────────┐
│    halls      │        │  registrations    │        │  examinations │
├───────────────┤        ├──────────────────┤        ├───────────────┤
│ id  PK        │        │ id  PK            │        │ id  PK        │
│ name          │        │ candidate_id FK ──┼───┐    │ name          │
│ capacity      │        │ examination_id FK─┼───┼───▶│ subject_code  │
│ remaining_cap │        │ UNIQUE(cand, exam)│   │    │ exam_date     │
└───────┬───────┘        └─────────┬────────┘   │    └───────────────┘
        │                          │             │
        │                          │             ▼
        │                ┌─────────▼────────┐   ┌───────────────┐
        │                │   allocations     │   │  candidates   │
        │                ├──────────────────┤   ├───────────────┤
        └───────────────▶│ id  PK            │   │ id  PK        │
        (hall_id FK)      │ registration_id FK│   │ name          │
                          │ hall_id FK        │   │ roll_number   │
                          │ seat_number       │   └───────────────┘
                          │ allocated_at      │
                          │ released_at       │
                          └──────────────────┘
```

Four entities plus one join/fact table, as required by Task 1:

- **halls** — a physical room and its capacity.
- **examinations** — one paper/subject sitting on one date.
- **candidates** — a person, independent of any exam.
- **registrations** — the fact that a candidate is sitting a particular
  examination. `UNIQUE(candidate_id, examination_id)` — a candidate can't
  register twice for the same exam.
- **allocations** — the fact that a registration currently occupies a
  seat in a hall. This is deliberately **its own table**, not a
  `hall_id` column on `candidates` or `registrations`. That single
  decision is what makes Task 5 (releasing a hall) possible without
  rewriting every candidate row: releasing a hall only means closing the
  allocation rows that reference it.

Two constraints are enforced by SQLite itself, not by application code
that could be skipped by a bug:

- `idx_one_active_seat_per_registration` — a **partial unique index** on
  `allocations(registration_id) WHERE released_at IS NULL`. A
  registration can have many allocation rows over time (seated,
  released, reseated elsewhere) but at most one **active** one. This is
  the "no candidate seated twice" rule.
- `idx_one_occupant_per_seat` — the same idea for `(hall_id,
  seat_number)`, so two active candidates can never share a seat number.

See [`src/db.js`](src/db.js) for the full `CREATE TABLE` statements.

## Endpoint documentation

All request/response bodies are JSON. Every endpoint validates its input
server-side and returns a status code that distinguishes a malformed
request (400) from a reference to something that doesn't exist (404)
from a conflict with existing state (409).

### Candidates

| Method | Path | Body | Success | Failure |
|---|---|---|---|---|
| POST | `/candidates` | `{ name, roll_number }` | `201` candidate | `400` missing/invalid fields · `409` roll_number already used |
| GET | `/candidates` | — | `200` array of candidates | — |
| GET | `/candidates/:id` | — | `200` candidate | `404` not found |

```
curl -X POST localhost:3000/candidates \
  -H 'Content-Type: application/json' \
  -d '{"name":"Anitha R","roll_number":"PSVPEC0001"}'
# 201 {"id":1,"name":"Anitha R","roll_number":"PSVPEC0001"}
```

### Examinations

| Method | Path | Body | Success | Failure |
|---|---|---|---|---|
| POST | `/examinations` | `{ name, subject_code, exam_date }` | `201` examination | `400` invalid fields/date · `409` subject_code exists |
| GET | `/examinations` | — | `200` array | — |
| GET | `/examinations/:id` | — | `200` examination | `404` not found |

### Halls

| Method | Path | Body | Success | Failure |
|---|---|---|---|---|
| POST | `/halls` | `{ name, capacity }` | `201` hall | `400` invalid fields · `409` name exists |
| GET | `/halls` | — | `200` array | — |
| GET | `/halls/:id` | — | `200` hall | `404` not found |
| GET | `/halls/:id/occupancy` | — | `200` `{ hall_id, name, capacity, remaining_capacity, occupied, allocations: [...] }` | `404` not found |
| POST | `/halls/:id/release` | — | `200` `{ released_count, hall }` | `404` not found |
| POST | `/halls/:id/seats` | `{ registration_id }` | `201` allocation | `404` hall/registration not found · `409` already seated · `409` hall full |

`POST /halls/:id/seats` allocates one specific, already-registered
candidate into one specific hall. It is the primitive the bulk allocator
below is built on, and it's the endpoint used to demonstrate the
race-condition fix in Task 4 (two requests aimed at the same hall for
the same last seat).

### Registrations — "register a candidate for an examination"

| Method | Path | Body | Success | Failure |
|---|---|---|---|---|
| POST | `/examinations/:id/candidates` | `{ candidate_id }` | `201` registration | `404` exam/candidate not found · `409` already registered |
| GET | `/examinations/:id/candidates` | — | `200` array with `allocated`, `hall_id`, `seat_number` per candidate | `404` exam not found |

### Allocation (Task 3)

| Method | Path | Body | Success |
|---|---|---|---|
| POST | `/examinations/:id/allocate` | — | `200` `{ examination_id, allocated_count, unallocated_count, allocated: [...], unallocated: [...] }` |

Allocates every currently-unseated registration for that examination.
Already-seated candidates are silently skipped (the endpoint is
idempotent — calling it twice in a row does not move or duplicate
anyone). If there isn't enough total capacity left across all halls,
the candidates that couldn't be placed come back in `unallocated` with
a reason, rather than the request failing outright — a partial
allocation is still useful to a clerk, an all-or-nothing failure isn't.

**How a hall is chosen when several have room:** halls are tried in
**ascending order of hall id**, and each hall is filled to its full
capacity before the next hall is even considered (first-fit, ordered by
id). This is the simplest rule that is fully deterministic and
reproducible — given the same halls and the same registration order,
re-running the allocation produces the same result, which matters
because (per the brief) this allocation gets checked against a printed
notice board.

## How over-allocation is made impossible, not just checked

The capacity rule isn't "read the remaining capacity, check if it's
positive, then write the allocation" — that has a gap between the read
and the write. Instead it's a single UPDATE:

```sql
UPDATE halls SET remaining_capacity = remaining_capacity - 1
WHERE id = ? AND remaining_capacity > 0
```

This statement either finds a row where the condition holds and updates
it, or it finds nothing and changes zero rows — there is no separate
"check" step for a second request to slip into the middle of. The seat
row is only inserted (in the same transaction) if this UPDATE reports
`changes === 1`. That's what "record the allocation and reduce the
hall's remaining capacity as part of the same operation" (Task 3) means
here: they are not two facts that could disagree, they are one atomic
statement plus one dependent insert inside one transaction.

## Task 4 — safe under two clerks

On top of the atomic UPDATE above, two more things make concurrent
requests safe:

1. **Node's execution model.** `node:sqlite`'s `DatabaseSync` is
   synchronous, and the whole check-and-decrement-and-insert sequence in
   [`allocateSeatToHall`](src/handlers.js) runs inside one JavaScript
   function with no `await` in the middle. Node's single-threaded,
   run-to-completion semantics mean a second HTTP request's handler
   cannot start executing until the first one has returned — so two
   "simultaneous" requests are, from the database's point of view, never
   actually interleaved.
2. **`BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`** wrap the whole sequence
   regardless, so the same code would still be correct against a
   database with real multi-connection concurrency (e.g. swapping in
   PostgreSQL later) — the atomic conditional UPDATE is the part that
   actually does the work in either case.

### Demonstration

`npm run demo:concurrency` starts a hall with **capacity 1**, registers
two candidates, then fires both `POST /halls/:id/seats` requests at the
same instant with `Promise.all`. Captured output:

```
$ npm run demo:concurrency

Demo server running at http://localhost:44865

--- Setup: one hall with capacity 1 (one seat, period) -----------------
Hall created: { id: 1, name: 'Overflow Room', capacity: 1, remaining_capacity: 1 }
Examination created: {
  id: 1,
  name: 'Demo Exam',
  subject_code: 'DEMO1',
  exam_date: '2026-08-20'
}
Registered candidate A, registration id: 1
Registered candidate B, registration id: 2

--- Firing two overlapping requests for the SAME last seat --------------
(both requests resolved in 17ms)

Candidate A -> HTTP 201 {"id":1,"registration_id":1,"hall_id":1,"seat_number":1,"allocated_at":"2026-07-25 05:44:34","released_at":null}
Candidate B -> HTTP 409 {"error":"hall 1 is full"}

--- Final hall occupancy -------------------------------------------------
{
  hall_id: 1,
  name: 'Overflow Room',
  capacity: 1,
  remaining_capacity: 0,
  occupied: 1,
  allocations: [
    {
      seat_number: 1,
      allocated_at: '2026-07-25 05:44:34',
      candidate_id: 1,
      candidate_name: 'Anitha R',
      roll_number: 'DEMO-A',
      examination_id: 1,
      examination_name: 'Demo Exam',
      subject_code: 'DEMO1'
    }
  ]
}

--- Result ------------------------------------------------------------
PASS: exactly one request succeeded (201), the other was refused (409), hall has exactly 1 occupant.
```

One request got `201`, the other got `409 {"error":"hall 1 is full"}` —
the status code says exactly why it was refused. The hall's final
occupancy is 1, never 2.

## Task 5 — withdrawing a hall

`POST /halls/:id/release` closes every active allocation belonging to
that hall (`released_at = now`) and restores `remaining_capacity` to the
hall's full `capacity`. The `UPDATE ... WHERE hall_id = ?` in
[`releaseHall`](src/handlers.js) only ever touches rows for that one
hall, so no other hall's allocations are read or written. Released
registrations immediately become eligible for re-allocation elsewhere.

## Task 5 — automated tests

`npm test` runs [`tests/allocation.test.js`](tests/allocation.test.js)
(normal path, capacity limit, double-allocation refusal, idempotent
bulk allocation, release, validation, 404s) and
[`tests/concurrency.test.js`](tests/concurrency.test.js) (the same race
condition as the demo script, as an assertion instead of a printout).
Each test gets its own fresh in-memory database, so tests can't leak
state into each other.

```
$ npm test

TAP version 13
# Subtest: normal path: register + allocate places candidate in a hall with room
ok 1 - normal path: register + allocate places candidate in a hall with room
# Subtest: capacity limit: hall never receives more than its capacity
ok 2 - capacity limit: hall never receives more than its capacity
# Subtest: double-allocation refusal: a seated registration cannot be seated again
ok 3 - double-allocation refusal: a seated registration cannot be seated again
# Subtest: a candidate already holding a seat is skipped (not double counted) by bulk allocate
ok 4 - a candidate already holding a seat is skipped (not double counted) by bulk allocate
# Subtest: release: restores capacity and does not touch other halls
ok 5 - release: restores capacity and does not touch other halls
# Subtest: validation: missing fields return 400, not 500
ok 6 - validation: missing fields return 400, not 500
# Subtest: 404s: nonexistent resources are reported distinctly from validation errors
ok 7 - 404s: nonexistent resources are reported distinctly from validation errors
# Subtest: two simultaneous requests for the last seat: exactly one succeeds
ok 8 - two simultaneous requests for the last seat: exactly one succeeds
1..8
# tests 8
# pass 8
# fail 0
```

## Task 1 — seed data

`npm run seed` loads:

- 6 halls: capacities 20, 25, 15, 30, 10, 22 (122 total seats, largest
  single hall 30)
- 3 examinations
- 120 candidates, 40 registered per examination

40 candidates per examination against a largest single hall of 30 seats
means no single hall can ever hold one exam's full candidate list —
the capacity rule is exercised by the seed data itself, not just by a
hand-picked test case.

## Design note: seating adjacency

The problem description mentions, as motivating context, that
candidates writing the same paper shouldn't sit adjacent. The six
numbered tasks that define this assessment's scope, however, only
require enforcing hall capacity, single-seating, safe concurrency, and
hall release — an adjacency rule would additionally require allocating
*multiple* examinations into a shared hall in an interleaved seating
plan, which Task 3 doesn't ask for (its allocation endpoint operates on
one examination at a time) and which the brief explicitly flags as
outside an Easy-level scope ("advanced features are not required").
It's a natural next feature on top of this schema — `allocations` already
records `hall_id` and `seat_number` per candidate, which is what an
adjacency check would need — but it isn't implemented here.

## What remains

Nothing from Tasks 1–6 is outstanding. The one thing intentionally left
for the submission step rather than the code itself is the walkthrough
video (Task 6), since it has to be recorded against this running
service with a live API client.

## Change 2 — one action, two tables, all-or-nothing

`POST /candidates/register-for-exam` does one thing a clerk actually
does: a brand-new candidate walks up and needs to be both **created**
and **registered** for an examination in the same breath. That's two
writes — `INSERT INTO candidates`, then `INSERT INTO registrations` —
and they must not be allowed to happen separately: a candidate row with
no registration, or a registration pointing at a candidate that doesn't
exist, would both be exactly the kind of half-done state Task 1's design
was meant to prevent.

```json
POST /candidates/register-for-exam
{ "name": "Chitra V", "roll_number": "ATOM-001", "examination_id": 1 }
```

Both writes happen inside one `BEGIN IMMEDIATE ... COMMIT` transaction
in [`createCandidateAndRegister`](src/handlers.js). Deliberately, the
function does **not** check upfront that `examination_id` refers to a
real examination — the schema's own `PRAGMA foreign_keys = ON` (see
`src/db.js`) is left to reject the second INSERT if it doesn't. When
that happens, the `catch` block runs `ROLLBACK`, which undoes the first
INSERT too — the candidate that write #1 just created never survives to
be visible to anything else, because the whole transaction never
committed.

### Forcing write #2 to fail, and proving the database stays clean

`npm run demo:atomicity` sends a request with `examination_id: 999999`
(which does not exist), then queries the database directly — not just
the HTTP response — to confirm no row was left behind:

```
$ npm run demo:atomicity

Demo server running at http://localhost:33811

--- Step 1: real examination exists, for contrast -------------------------
Examination created: {
  id: 1,
  name: 'Atomicity Demo Exam',
  subject_code: 'ATOMDEMO',
  exam_date: '2026-08-25'
}

--- Step 2: baseline row counts before the forced-failure attempt ---------
candidates table row count:    0
registrations table row count: 0

--- Step 3: attempt to create-and-register against a NONEXISTENT exam ------
Sending POST /candidates/register-for-exam with examination_id: 999999 (does not exist)
Response: HTTP 409 {"error":"examination 999999 does not exist — no candidate or registration was created"}

--- Step 4: row counts AFTER the forced failure ----------------------------
candidates table row count:    0
registrations table row count: 0

--- Step 5: direct query — does the ghost roll_number exist anywhere? ------
SELECT * FROM candidates WHERE roll_number = 'GHOST-DEMO-001' -> (no row found)

--- Step 6: prove the endpoint still works normally afterwards -------------
Response: HTTP 201 {"candidate":{"id":1,"name":"Real Candidate","roll_number":"REAL-DEMO-001"},"registration":{"id":1,"candidate_id":1,"examination_id":1}}

--- Result ------------------------------------------------------------------
PASS: write #2 failed, write #1 was undone. candidates=0, registrations=0 after the failed attempt.
      The endpoint still works normally on a valid request (see Step 6).
```

The candidates table has **zero** rows both before and after the failed
attempt — write #1 happened, then was completely undone when write #2
hit the foreign-key constraint. `tests/atomicity.test.js` asserts the
same thing (plus a happy-path test and a second forced-failure variant)
as part of `npm test`.

## Project layout

```
src/
  db.js         schema + node:sqlite setup
  handlers.js   all business rules (Tasks 1, 3, 4, 5)
  router.js     minimal HTTP router (no framework dependency)
  app.js        wires routes to handlers
  index.js      entry point (npm start)
  seed.js       Task 1 seed data (npm run seed)
tests/
  allocation.test.js    normal path, capacity, double-allocation, release, validation
  concurrency.test.js   Task 4 race-condition proof
  atomicity.test.js     Change 2 all-or-nothing two-table write, forced-failure proof
scripts/
  demo-concurrency.js   Task 4 race-condition demo against a real server
  demo-atomicity.js     Change 2 forced-failure / rollback demo against a real server
data/
  hall_allocation.db    created on first run / seed (git-ignored)
```
