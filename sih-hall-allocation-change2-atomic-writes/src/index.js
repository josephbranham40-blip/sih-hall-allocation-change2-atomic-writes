// src/index.js — entry point: `npm start`
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from './db.js';
import { buildApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'hall_allocation.db');
const PORT = process.env.PORT || 3000;

const db = createDb(DB_PATH);
const server = buildApp(db);

server.listen(PORT, () => {
  console.log(`Exam Hall Seat Allocation Service listening on http://localhost:${PORT}`);
  console.log(`Database file: ${DB_PATH}`);
});
