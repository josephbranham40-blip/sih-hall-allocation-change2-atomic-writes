// src/seed.js — `npm run seed`
//
// Loads 6 halls, 3 examinations, and 120 candidates (40 registered per
// examination). No single hall (largest capacity 30) can hold all 40
// candidates of one examination, so the capacity rule in Task 3 is
// guaranteed to actually be exercised rather than trivially satisfied.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'hall_allocation.db');

const db = createDb(DB_PATH);

const HALLS = [
  { name: 'Hall A', capacity: 20 },
  { name: 'Hall B', capacity: 25 },
  { name: 'Hall C', capacity: 15 },
  { name: 'Hall D', capacity: 30 },
  { name: 'Hall E', capacity: 10 },
  { name: 'Hall F', capacity: 22 },
];

const EXAMS = [
  { name: 'Data Structures', subject_code: 'CS201', exam_date: '2026-08-10' },
  { name: 'Digital Electronics', subject_code: 'EC205', exam_date: '2026-08-12' },
  { name: 'Engineering Mathematics III', subject_code: 'MA301', exam_date: '2026-08-14' },
];

const CANDIDATES_PER_EXAM = 40; // 3 x 40 = 120 total registrations

function clearAll() {
  db.exec('DELETE FROM allocations');
  db.exec('DELETE FROM registrations');
  db.exec('DELETE FROM candidates');
  db.exec('DELETE FROM examinations');
  db.exec('DELETE FROM halls');
  db.exec(
    "DELETE FROM sqlite_sequence WHERE name IN ('allocations','registrations','candidates','examinations','halls')"
  );
}

function run() {
  clearAll();

  const insertHall = db.prepare('INSERT INTO halls (name, capacity, remaining_capacity) VALUES (?, ?, ?)');
  for (const hall of HALLS) insertHall.run(hall.name, hall.capacity, hall.capacity);

  const insertExam = db.prepare('INSERT INTO examinations (name, subject_code, exam_date) VALUES (?, ?, ?)');
  const examIds = EXAMS.map((e) => insertExam.run(e.name, e.subject_code, e.exam_date).lastInsertRowid);

  const insertCandidate = db.prepare('INSERT INTO candidates (name, roll_number) VALUES (?, ?)');
  const insertRegistration = db.prepare(
    'INSERT INTO registrations (candidate_id, examination_id) VALUES (?, ?)'
  );

  let rollCounter = 1;
  let totalCandidates = 0;

  examIds.forEach((examId, examIndex) => {
    for (let i = 0; i < CANDIDATES_PER_EXAM; i++) {
      const rollNumber = `PSVPEC${String(rollCounter).padStart(4, '0')}`;
      const name = `Candidate ${rollCounter}`;
      const candidateId = insertCandidate.run(name, rollNumber).lastInsertRowid;
      insertRegistration.run(candidateId, examId);
      rollCounter++;
      totalCandidates++;
    }
    console.log(`Registered ${CANDIDATES_PER_EXAM} candidates for ${EXAMS[examIndex].name} (${EXAMS[examIndex].subject_code})`);
  });

  console.log(`\nSeeded ${HALLS.length} halls, ${EXAMS.length} examinations, ${totalCandidates} candidates.`);
  console.log(`Largest single hall capacity: ${Math.max(...HALLS.map((h) => h.capacity))}`);
  console.log(`Candidates per examination (${CANDIDATES_PER_EXAM}) exceeds that, by design.`);
}

run();
db.close();
