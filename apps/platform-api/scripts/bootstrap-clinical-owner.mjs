import pg from 'pg';
import bcrypt from 'bcrypt';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

const [name, rawEmail] = process.argv.slice(2);
const email = (rawEmail || '').trim().toLowerCase();
if (!process.stdin.isTTY || !process.stderr.isTTY || !process.env.DATABASE_URL ||
    !name?.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error('Run in a terminal with DATABASE_URL set and provide a name and email.');
  process.exit(1);
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
let client;
try {
  client = await pool.connect();
  const identity = (await client.query(`SELECT current_database() AS db, tenant_key, schema_version
    FROM clinical_workspace_meta WHERE singleton`)).rows[0];
  if (!identity || !/^clinical_massage_works_[a-z0-9_]+$/.test(identity.db) ||
      identity.tenant_key !== 'clinical-massage-works' || identity.schema_version !== 1) throw new Error();
  const sink = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const rl = createInterface({ input: process.stdin, output: sink, terminal: true });
  process.stderr.write('New owner password (hidden): ');
  const password = await rl.question('');
  process.stderr.write('\nConfirm password (hidden): ');
  const confirmation = await rl.question('');
  rl.close();
  process.stderr.write('\n');
  if (password !== confirmation || password.length < 12 || Buffer.byteLength(password) > 72) throw new Error();
  const hash = await bcrypt.hash(password, 12);
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(71421, 2)');
  if ((await client.query('SELECT count(*)::integer AS n FROM users')).rows[0].n !== 0) throw new Error();
  await client.query("INSERT INTO users(name,email,password_hash,role) VALUES ($1,$2,$3,'root')", [name.trim().slice(0,100),email,hash]);
  await client.query('COMMIT');
  console.log('Clinical owner created.');
} catch {
  if (client) await client.query('ROLLBACK').catch(() => {});
  console.error('Owner creation failed. Check database identity, empty user table and password requirements.');
  process.exitCode = 1;
} finally {
  client?.release();
  await pool.end();
}
