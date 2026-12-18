import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const db = path.join(here, '..', 'data', 'supermarket.db');
for (const f of [db, db + '-wal', db + '-shm']) fs.rmSync(f, { force: true });
console.log('Database reset.');