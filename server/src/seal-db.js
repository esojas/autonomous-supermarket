import { openDb } from './db.js';

const db = openDb();
db.pragma('wal_checkpoint(TRUNCATE)');
db.pragma('journal_mode = DELETE');
db.close();
console.log('Database sealed: a single file with no -wal or -shm side files.');