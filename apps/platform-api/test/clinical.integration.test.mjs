import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import bcrypt from 'bcrypt';

const url = process.env.CLINICAL_TEST_DATABASE_URL;
test('clinical Scalar API integration', { skip: !url, timeout: 60000 }, async () => {
  const pool = new pg.Pool({ connectionString: url });
  let child;
  try {
    const db = (await pool.query('SELECT current_database() AS db')).rows[0].db;
    assert.match(db, /^clinical_massage_works_test_[a-z0-9_]+$/, 'Use a disposable test database');
    const existing = await pool.query("SELECT to_regclass('public.clinical_workspace_meta') AS t");
    assert.equal(existing.rows[0].t, null, 'Test database must be empty');
    await pool.query(await readFile(new URL('../migrations/001-clinical.sql', import.meta.url), 'utf8'));
    const password = randomBytes(24).toString('hex');
    const hash = await bcrypt.hash(password, 12);
    await pool.query("INSERT INTO users(name,email,password_hash,role) VALUES ($1,$2,$3,$4)", ['Test Admin','admin@example.test',hash,'root']);
    await pool.query("INSERT INTO users(name,email,password_hash,role) VALUES ($1,$2,$3,$4)", ['Test Customer','customer@example.test',hash,'customer']);
    const socket = createServer();
    await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
    const port = socket.address().port;
    await new Promise(resolve => socket.close(resolve));
    child = spawn(process.execPath, ['--import', 'tsx', 'apps/platform-api/src/index.ts'], {
      cwd: new URL('../../../', import.meta.url),
      env: { ...process.env, DATABASE_URL: url, PLATFORM_CLIENT_KEY: 'clinical-massage-works',
        CLINICAL_ALLOWED_ORIGIN: 'https://clinical.example.test', HOST: '127.0.0.1', PORT: String(port), NODE_ENV: 'test' },
      stdio: ['ignore','pipe','pipe']
    });
    let logs = '';
    child.stdout.on('data', b => logs += b);
    child.stderr.on('data', b => logs += b);
    const base = 'http://127.0.0.1:' + port;
    const call = (path, method = 'GET', body, cookie, extra = {}) => fetch(base + path, {
      method, headers: { ...(body ? {'content-type':'application/json'} : {}),
        'x-launchworks-request':'1', ...(cookie ? {cookie} : {}), ...extra },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    let ready = false;
    for (let i=0;i<100;i++) {
      try { ready = (await call('/healthz')).ok; if (ready) break; } catch {}
      if (child.exitCode !== null) break;
      await new Promise(r => setTimeout(r, 200));
    }
    assert.ok(ready, 'API failed to start: ' + logs);
    assert.equal((await call('/api/clinical/admin/services')).status, 401);
    const customer = await call('/api/auth/login','POST',{email:'customer@example.test',password});
    assert.equal(customer.status, 200);
    assert.equal((await call('/api/clinical/admin/services','GET',undefined,customer.headers.get('set-cookie').split(';')[0])).status, 403);
    await pool.query("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email='customer@example.test')");
    await pool.query("DELETE FROM users WHERE email='customer@example.test'");
    const login = await call('/api/auth/login','POST',{email:'admin@example.test',password});
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const service = {slug:'clinical-demo',name:'Demo service',description:'Sample only',
      duration_minutes:60,price_cents:9000,seo_title:'Demo',seo_description:'Sample',published:false};
    const created = await call('/api/clinical/admin/services','POST',service,cookie);
    assert.equal(created.status, 201);
    const id = (await created.json()).id;
    assert.deepEqual(await (await call('/api/clinical/services')).json(), []);
    assert.equal((await call('/api/clinical/services/clinical-demo')).status, 404);
    assert.equal((await call('/api/clinical/admin/services','POST',service,cookie)).status, 409);
    assert.equal((await call('/api/clinical/admin/services/'+id,'PUT',{...service,published:true},cookie)).status, 200);
    assert.equal((await (await call('/api/clinical/services')).json()).length, 1);
    assert.equal((await call('/api/clinical/inquiries','POST',{name:'Test',email:'invalid'})).status, 400);
    assert.equal((await call('/api/clinical/inquiries','POST',{name:'Test',email:'test@example.test'},undefined,{origin:'https://other.example'})).status, 403);
    const inquiry = await call('/api/clinical/inquiries','POST',{name:'Test',email:'test@example.test'});
    assert.equal(inquiry.status, 201);
    const inquiryId = (await inquiry.json()).id;
    assert.equal((await call('/api/clinical/admin/inquiries/'+inquiryId,'PATCH',{status:'contacted'},cookie)).status, 200);
    const booking = await call('/api/clinical/booking-requests','POST',{name:'Test',email:'test@example.test',service_slug:'clinical-demo'});
    assert.equal(booking.status, 201);
    assert.equal((await booking.json()).status, 'requested');
    assert.equal((await call('/api/clinical/admin/booking-requests/1','PATCH',{status:'invalid'},cookie)).status, 400);
    const publishedConsent = await call('/api/clinical/admin/consent','POST',{body:'Sample approved acknowledgment',approved:true},cookie);
    assert.equal(publishedConsent.status, 201);
    const version = (await publishedConsent.json()).id;
    assert.equal((await (await call('/api/clinical/consent')).json()).id, version);
    assert.equal((await call('/api/clinical/booking-requests','POST',{name:'Test',email:'test@example.test',service_slug:'clinical-demo'})).status, 409);
    assert.equal((await call('/api/clinical/booking-requests','POST',{name:'Test',email:'test@example.test',service_slug:'clinical-demo',acknowledged:true,consent_version:version})).status, 201);
    const stored = await pool.query('SELECT consent_version,acknowledged_at FROM clinical_booking_requests WHERE consent_version=$1',[version]);
    assert.equal(stored.rowCount,1);
    assert.ok(stored.rows[0].acknowledged_at);
    assert.equal((await call('/api/users','POST',{name:'x'},cookie)).status, 403);
    const staff1 = await call('/api/clinical/admin/staff','POST',{name:'Staff One',email:'one@example.test',password},cookie);
    assert.equal(staff1.status,201);
    assert.equal((await call('/api/clinical/admin/staff','POST',{name:'Staff Two',email:'two@example.test',password},cookie)).status,201);
    assert.equal((await call('/api/clinical/admin/staff','POST',{name:'Staff Three',email:'three@example.test',password},cookie)).status,409);
    assert.equal((await call('/api/clinical/admin/staff/'+(await staff1.json()).id,'DELETE',{},cookie)).status,200);

  } finally {
    if (child && child.exitCode === null) {
      const exited = new Promise(r => child.once('exit',r));
      child.kill('SIGTERM'); await exited;
    }
    await pool.end();
  }
});
