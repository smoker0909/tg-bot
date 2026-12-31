import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PostgresStore } from '../src/postgres-store.js';
import { initialState } from '../src/store.js';
import { createVercelHandler } from '../api/index.js';
import { App } from '../src/app.js';

function fakePool() {
  let state = initialState();
  const query = async (sql, params = []) => {
    if (sql.startsWith('SELECT data')) return {rows:[{data:structuredClone(state)}]};
    if (sql.startsWith('UPDATE')) { state = JSON.parse(params[0]); return {rows:[]}; }
    if (sql.includes('pg_try_advisory_lock')) return {rows:[{locked:true}]};
    return {rows:[]};
  };
  return { query, connect:async () => ({query,release(){}}) };
}

test('Postgres adapter reads, writes, validates and serializes through its client', async () => {
  const store = await new PostgresStore(fakePool()).init();
  await store.transaction(s => { s.progress['1'] = 2; });
  assert.equal((await store.snapshot()).progress['1'], 2);
  await assert.rejects(store.transaction(s => { s.queue = {}; }), /Invalid state/);
  assert.ok(Array.isArray((await store.snapshot()).queue));
  assert.equal(await store.withLock('test', async () => 42), 42);
});

test('serverless cron requires a secret and uses mocked services', async t => {
  const store = await new PostgresStore(fakePool()).init();
  const config = {baseUrl:'https://example.test',adminTelegramId:'',serverless:true,webhookSecret:'secret',botUsername:'example_bot'};
  const app = new App(store,{call:async () => {throw Error('Unexpected external call');}},{},config);
  const handler = createVercelHandler(app,config,'s'.repeat(40));
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  let r = await fetch(base + '/api/cron');
  assert.equal(r.status,401);
  r = await fetch(base + '/api/cron',{headers:{authorization:`Bearer ${'s'.repeat(40)}`}});
  assert.equal(r.status,200);
  r = await fetch(base + '/healthz');
  assert.equal(r.status,200);
});

test('admin sessions and logout work across serverless instances sharing state', async t => {
  const pool = fakePool(), store1 = await new PostgresStore(pool).init(), store2 = await new PostgresStore(pool).init();
  const config = {baseUrl:'https://example.test',adminTelegramId:'',serverless:true,webhookSecret:'secret',botUsername:'example_bot',adminUsername:'operator',adminPassword:'test-password',secureCookies:false};
  const mock = {call:async () => { throw Error('Unexpected external call'); }};
  const a = http.createServer(createVercelHandler(new App(store1,mock,{},config),config,'s'.repeat(40)));
  const b = http.createServer(createVercelHandler(new App(store2,mock,{},config),config,'s'.repeat(40)));
  await Promise.all([new Promise(resolve => a.listen(0,'127.0.0.1',resolve)),new Promise(resolve => b.listen(0,'127.0.0.1',resolve))]);
  t.after(() => Promise.all([new Promise(resolve => a.close(resolve)),new Promise(resolve => b.close(resolve))]));
  const baseA = `http://127.0.0.1:${a.address().port}`, baseB = `http://127.0.0.1:${b.address().port}`;
  let r = await fetch(baseA + '/admin/login',{method:'POST',redirect:'manual',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({username:'operator',password:'test-password'})});
  assert.equal(r.status,303);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  r = await fetch(baseB + '/admin/api?resource=csrf',{headers:{cookie}});
  assert.equal(r.status,200);
  const {csrf} = await r.json();
  r = await fetch(baseB + '/admin/logout',{method:'POST',redirect:'manual',headers:{cookie,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({csrf})});
  assert.equal(r.status,303);
  r = await fetch(baseA + '/admin/api?resource=stats',{headers:{cookie}});
  assert.equal(r.status,401);
});
