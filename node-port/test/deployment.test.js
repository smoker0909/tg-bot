import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';
import { acquireInstanceLock } from '../src/instance-lock.js';
import { Store } from '../src/store.js';
import { startRuntime } from '../src/runtime.js';
import { registerWebhook } from '../scripts/register-webhook.js';

const exec = promisify(execFile);
const migration = fileURLToPath(new URL('../scripts/migrate.js', import.meta.url));
const validEnv = () => ({
  PUBLIC_BASE_URL:'https://bot.example.test', BOT_TOKEN:'123456:abcdefghijklmnopqrstuvwxyzABCDE',
  BOT_USERNAME:'example_bot', WEBHOOK_SECRET:'s'.repeat(40),
  ADMIN_USERNAME:'operator', ADMIN_PASSWORD:'a-long-test-password', GPLINKS_API_KEY:'test-key'
});
async function temporary(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'node-port-deployment-'));
  t.after(() => fs.rm(dir, { recursive:true, force:true }));
  return dir;
}

test('configuration fails closed on placeholders, broken URLs and partial channel setup', () => {
  const env = validEnv(), c = loadConfig(env);
  assert.equal(c.port, 3000);
  assert.equal(c.host, '127.0.0.1');
  for (const overrides of [
    {GPLINKS_API_KEY:''}, {BOT_TOKEN:'replace-me'}, {ADMIN_PASSWORD:'replace-with-long-random-password'},
    {PUBLIC_BASE_URL:'https://user:password@bot.example.test'}, {PUBLIC_BASE_URL:'https://example.invalid'},
    {PUBLIC_BASE_URL:'https://bot.example.test/path'}, {PORT:'123abc'}, {PORT:'65536'},
    {WEBHOOK_SECRET:'a'.repeat(257)}, {ADMIN_TELEGRAM_ID:'not-a-number'},
    {CHANNEL_ID:'-123'}, {CHANNEL_JOIN_URL:'https://example.test/channel'},
    {CHANNEL_ID:'-123',CHANNEL_JOIN_URL:'http://example.test/channel'}
  ]) assert.throws(() => loadConfig({...env,...overrides}));
  assert.equal(loadConfig({...env,CHANNEL_ID:'-123',CHANNEL_JOIN_URL:'https://example.test/channel'}).channelId, '-123');
  assert.throws(() => loadConfig({...env,BOT_TOKEN:'bad-secret-value'}), e => !e.message.includes('bad-secret-value'));
});

test('single-instance lock refuses concurrent ownership and allows clean restart', async t => {
  const dir = await temporary(t);
  const release = await acquireInstanceLock(dir);
  await assert.rejects(acquireInstanceLock(dir), /locked/);
  await release();
  const releaseAgain = await acquireInstanceLock(dir);
  await releaseAgain();
});

test('malformed stored JSON fails closed without overwriting data', async t => {
  const dir = await temporary(t), file = path.join(dir, 'state.json');
  for (const bad of ['[]','{"queue":{}}','{"queue":[null]}','{"queue":[{"id":"q","chat_id":1,"message_id":2,"delete_time":0,"attempts":-1}]}','{"tickets":[null]}','{"progress":null}','{"progress":{"1":"oops"}}','{"videos":[null]}','{"verification":{"1":null}}','{"videos":']) {
    await fs.writeFile(file, bad);
    await assert.rejects(new Store(dir).init());
    assert.equal(await fs.readFile(file, 'utf8'), bad);
  }
  await fs.writeFile(file, '{"videos":["id"]}');
  const store = await new Store(dir).init();
  assert.deepEqual((await store.snapshot()).dailyVideos, {});
  await assert.rejects(store.transaction(s => { s.queue = {}; }), /Invalid state/);
  assert.ok(Array.isArray((await store.snapshot()).queue));
  assert.deepEqual((await new Store(dir).init()).state.videos, ['id']);
});

test('migration imports isolated fixtures, preserves source and refuses overwrite or missing source', async t => {
  const root = await temporary(t), src = path.join(root,'legacy'), dest = path.join(root,'new');
  await fs.mkdir(src);
  const videos = JSON.stringify(['example-id']);
  await fs.writeFile(path.join(src,'file_ids.json'), videos);
  await fs.writeFile(path.join(src,'progress.json'), JSON.stringify({'1':1}));
  await fs.writeFile(path.join(src,'user_requests.json'), JSON.stringify({'1':2}));
  await fs.writeFile(path.join(src,'support_tickets.json'), JSON.stringify([{ticket_id:'legacy',verified_telegram_id:'1',replies:[{text:'untrusted'}]}]));
  await fs.writeFile(path.join(src,'deletion_queue.json'), JSON.stringify([{chat_id:1,message_id:2,delete_time:100}]));
  await exec(process.execPath, [migration,src,dest], {timeout:10000});
  const state = JSON.parse(await fs.readFile(path.join(dest,'state.json'),'utf8'));
  assert.equal(state.progress['1'],1);
  assert.equal(state.requests['1'],2);
  assert.equal(state.queue[0].delete_time,100000);
  assert.equal(state.tickets[0].verified_telegram_id, undefined);
  assert.equal(state.tickets[0].replies, undefined);
  assert.equal(await fs.readFile(path.join(src,'file_ids.json'),'utf8'), videos);
  const before = await fs.readFile(path.join(dest,'state.json'),'utf8');
  await assert.rejects(exec(process.execPath, [migration,src,dest], {timeout:10000}));
  assert.equal(await fs.readFile(path.join(dest,'state.json'),'utf8'), before);
  await assert.rejects(exec(process.execPath, [migration,path.join(root,'absent'),path.join(root,'other')], {timeout:10000}));
  await assert.rejects(fs.access(path.join(root,'other','state.json')));
  await assert.rejects(exec(process.execPath, [migration,src,path.join(src,'nested')], {timeout:10000}));
  await assert.rejects(fs.access(path.join(src,'nested')));
  await fs.writeFile(path.join(src,'deletion_queue.json'), JSON.stringify([null]));
  await assert.rejects(exec(process.execPath, [migration,src,path.join(root,'bad-destination')], {timeout:10000}));
  await assert.rejects(fs.access(path.join(root,'bad-destination','state.json')));
  await fs.writeFile(path.join(src,'deletion_queue.json'), '[]');
  await fs.writeFile(path.join(src,'progress.json'), JSON.stringify({'1':null}));
  await assert.rejects(exec(process.execPath, [migration,src,path.join(root,'bad-count')], {timeout:10000}));
  await assert.rejects(fs.access(path.join(root,'bad-count','state.json')));
});

test('runtime rejects duplicate instance, drains state and restarts offline', async t => {
  const dir = await temporary(t);
  const config = {...loadConfig(validEnv()), dataDir:dir, port:0};
  const mocks = { telegram:{ call:async () => { throw new Error('Unexpected service call'); } }, shortener:{ shorten:async () => { throw new Error('Unexpected service call'); } } };
  const first = await startRuntime(config, mocks);
  t.after(() => first.stop());
  await first.store.transaction(s => { s.progress['1'] = 4; });
  await assert.rejects(startRuntime(config,mocks), /locked/);
  await first.stop();
  const second = await startRuntime(config,mocks);
  t.after(() => second.stop());
  assert.equal((await second.store.snapshot()).progress['1'],4);
  await second.stop();
});

test('runtime releases its lock when invalid state prevents startup', async t => {
  const dir = await temporary(t), state = path.join(dir,'state.json');
  await fs.writeFile(state,'{"queue":{}}');
  const config = {...loadConfig(validEnv()),dataDir:dir,port:0};
  await assert.rejects(startRuntime(config,{telegram:{call:async () => { throw Error('Unexpected service call'); }},shortener:{}}), /Invalid state/);
  await assert.rejects(fs.access(path.join(dir,'.instance.lock')));
  assert.equal(await fs.readFile(state,'utf8'),'{"queue":{}}');
});

test('webhook setup uses only the injected mocked Telegram adapter', async () => {
  const config = loadConfig(validEnv());
  const calls = [];
  const telegram = { call: async (method, args) => { calls.push({method,args}); return true; } };
  assert.equal(await registerWebhook(telegram, config), true);
  assert.deepEqual(calls, [{method:'setWebhook',args:{url:'https://bot.example.test/webhook',secret_token:config.webhookSecret,allowed_updates:['message','callback_query','channel_post','my_chat_member','chat_member','chat_join_request']}}]);
  await assert.rejects(registerWebhook({call:async () => { throw Error('offline'); }}, config), /offline/);
});
