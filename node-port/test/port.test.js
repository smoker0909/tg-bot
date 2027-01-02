import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { App } from '../src/app.js';
import { createServer } from '../src/http.js';
import { runJobs } from '../src/jobs.js';
import { Telegram, Shortener } from '../src/services.js';
import { legacyPatternMatches, videoHealth } from '../src/video-health.js';
import { performAdminAction } from '../src/admin-actions.js';
import { performSupportMiniAction } from '../src/support-mini-app.js';

// Fail closed if a test accidentally tries to contact an external service.
const loopbackFetch = globalThis.fetch;
globalThis.fetch = (input, options = {}) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw new Error('Tests allow HTTP loopback only');
  return loopbackFetch(input, { ...options, redirect: options.redirect ?? 'error' });
};

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'video-port-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = await new Store(dir).init();
  const calls = []; let failVideo = false, failDelete = false;
  const telegram = { async call(method, args) {
    calls.push({ method, args });
    if (method === 'sendVideo' && failVideo) throw Error('send failed');
    if (method === 'deleteMessage' && failDelete) throw Error('delete failed');
    if (method === 'getChatMember') return { status: 'member' };
    return { message_id: calls.length };
  } };
  let now = 1700000000000;
  const config = { baseUrl: 'https://example.invalid', botUsername: 'example_bot', webhookSecret: 'test-secret', adminUsername: 'admin-test', adminPassword: 'long-test-password', adminTelegramId: '', channelId: '', channelJoinUrl: '', secureCookies: false };
  const app = new App(store, telegram, { shorten: async url => url }, config, () => now);
  return { app, store, calls, config, telegram, advance: n => { now += n; }, failVideo: v => { failVideo = v; }, failDelete: v => { failDelete = v; } };
}
const message = (text, id = 1, update = 1) => ({ update_id: update, message: { chat: { id }, from: { id, first_name: 'Tester' }, text } });

test('managed premium delivers one video at a time with its own quota and 36-hour cleanup', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => { s.videos = ['first-video', 'second-video']; });
  assert.deepEqual(await f.app.setUserAccess('1', 'premium', 3, 48), { notified: true });
  assert.match(f.calls.at(-1).args.text, /Premium unlocked/);
  const press = async (action, update_id, message_id) => {
    f.advance(2000);
    await f.app.handleUpdate({ update_id, callback_query: { id: String(update_id), data: action, from: { id: 1 }, message: { chat: { id: 1 }, message_id } } });
  };
  await press('premium_get', 1);
  assert.equal(f.calls.filter(c => c.method === 'sendVideo').length, 1);
  await press('premium_next', 2);
  const firstMessageId = (await f.store.snapshot()).queue.find(item => item.video_id === 'first-video').message_id;
  f.failVideo(true);
  await press('premium_again', 3, firstMessageId);
  assert.equal((await f.store.snapshot()).premiumPlans['1'].used, 2);
  f.failVideo(false);
  await press('premium_again', 4, firstMessageId);
  await press('premium_next', 5);
  const videos = f.calls.filter(c => c.method === 'sendVideo');
  assert.deepEqual(videos.map(c => c.args.video), ['first-video', 'second-video', 'first-video', 'first-video']);
  assert.deepEqual(videos[0].args.reply_markup.inline_keyboard.flat().map(b => b.callback_data), ['premium_next', 'premium_again', 'support_ticket']);
  const s = await f.store.snapshot();
  assert.equal(s.premiumPlans['1'].used, 3);
  assert.equal(s.playAccess['1'], undefined);
  assert.equal(s.verification['1'], undefined);
  assert.ok(s.queue.every(item => item.delete_time - item.delivered_at === 36 * 3600000));
  assert.equal(f.app.playAccessState(s, '1').reason, 'premium_complete');
  f.advance(48 * 3600000);
  assert.equal(f.app.playAccessState(s, '1').reason, 'premium_expired');
});

test('owner grants and removes unlimited bot access from the authenticated Users API', async t => {
  const f = await fixture(t);
  f.config.adminTelegramId = '42';
  await f.store.transaction(s => { s.videos = ['first-video']; });
  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(base + '/admin/login', {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: f.config.adminUsername, password: f.config.adminPassword })
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const get = async resource => (await fetch(`${base}/admin/api?resource=${resource}`, { headers: { cookie } })).json();
  const { csrf } = await get('csrf');
  const change = (user, action, csrfToken = csrf) => fetch(base + '/admin/user-access', {
    method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrfToken },
    body: JSON.stringify({ user, action })
  });
  assert.equal((await change('99', 'admin', 'bad')).status, 403);
  assert.equal((await change('42', 'remove_admin')).status, 400);
  assert.equal((await change('99', 'admin')).status, 200);
  const { users } = await get('users');
  assert.ok(users.find(u => u.id === '42' && u.owner && u.status === 'admin'));
  assert.ok(users.find(u => u.id === '99' && u.bot_admin && u.status === 'admin'));
  await f.app.handleUpdate(message('/premium_get', 99, 1));
  assert.equal(f.calls.filter(c => c.method === 'sendVideo').length, 1);
  assert.equal((await change('99', 'remove_admin')).status, 200);
  f.advance(2000);
  await f.app.handleUpdate(message('/premium_get', 99, 2));
  assert.equal(f.calls.filter(c => c.method === 'sendVideo').length, 1);
});

test('bot chat messages and both video formats are deleted 30 minutes after delivery', async t => {
  const f = await fixture(t);
  const thirtyMinutes = 30 * 60 * 1000;
  const videoToken = 'a'.repeat(32), documentToken = 'b'.repeat(32);
  await f.store.transaction(s => {
    s.videos = ['video-file', 'document-file'];
    s.videoMeta['document-file'] = { media_type: 'document' };
    s.playLinks[videoToken] = { video_id: 'video-file', expires_at: f.app.clock() + 86400000 };
    s.playLinks[documentToken] = { video_id: 'document-file', expires_at: f.app.clock() + 86400000 };
    s.tickets.push({
      ticket_id: 'T1', name: 'Tester', subject: 'Help', verified_telegram_id: '1',
      notifications: { user: { recipient: '1', status: 'pending', attempts: 0 } }
    });
  });
  const started = f.app.clock();
  await f.app.handleUpdate(message('/start', 1, 1));
  await f.app.handleUpdate(message(`/start play_${videoToken}`, 1, 2));
  f.advance(3000);
  await f.app.handleUpdate(message(`/start play_${documentToken}`, 1, 3));
  await f.app.deliverTicketNotification('T1', 'user');
  const queued = (await f.store.snapshot()).queue;
  assert.equal(queued.length, 6);
  assert.equal(queued.filter(item => item.type === 'video').length, 2);
  assert.deepEqual(queued.map(item => item.delete_time), [
    started + thirtyMinutes, started + thirtyMinutes, started + thirtyMinutes,
    started + thirtyMinutes + 3000, started + thirtyMinutes + 3000, started + thirtyMinutes + 3000
  ]);
  await f.app.scheduleUserDeletion('1', 'bot');
  await f.app.deletePendingUsers();
  f.advance(thirtyMinutes - 3001);
  await f.app.processQueue();
  assert.equal(f.calls.filter(call => call.method === 'deleteMessage').length, 0);
  f.advance(1);
  await f.app.processQueue();
  assert.equal(f.calls.filter(call => call.method === 'deleteMessage').length, 3);
  f.advance(3000);
  await f.app.processQueue();
  assert.equal(f.calls.filter(call => call.method === 'deleteMessage').length, 6);
  assert.deepEqual((await f.store.snapshot()).queue, []);
});

test('verification, membership, next, random, reset and premium flows', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => { s.videos = ['file-one', 'file-two']; });
  await f.app.handleUpdate(message('/start'));
  let s = await f.store.snapshot();
  assert.equal(s.verification['1'].verified, false);
  assert.equal(await f.app.verify('1', 'wrong'), false);
  assert.equal(await f.app.verify('1', s.verification['1'].token), true);
  await f.app.handleUpdate(message('/next', 1, 2));
  s = await f.store.snapshot();
  assert.equal(s.progress['1'], 1);
  assert.equal(s.requests['1'], 1);
  assert.ok(s.queue.some(x => x.type === 'video'));
  await f.app.handleUpdate(message('/random', 1, 3));
  assert.equal((await f.store.snapshot()).progress['1'], 1);
  f.advance(3000);
  await f.app.handleUpdate(message('/next', 1, 4));
  await f.app.handleUpdate(message('/premium', 1, 5));
  assert.ok((await f.store.snapshot()).premium['1']);
  await f.app.handleUpdate(message('/reset', 1, 6));
  assert.equal((await f.store.snapshot()).progress['1'], 0);
});

test('channel posts hide play links behind a Get Video button', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => {
    s.videos = ['video-one', 'video-two'];
    s.channels = [{ id: '-1001', title: 'Media' }];
    s.videoMeta['video-one'] = { caption: 'My caption' };
    s.videoMeta['video-two'] = { caption: '', thumb: 'thumb-id' };
    s.verification['7'] = { verified: true, expires_at: 1800000000000 };
  });
  const res = await f.app.publishVideo('video-one', ['-1001']);
  assert.equal(res.success, true);
  const send = f.calls.at(-1);
  assert.equal(send.method, 'sendMessage');
  assert.equal(send.args.text, 'My caption');
  assert.doesNotMatch(send.args.text, /t\.me|https?:\/\//);
  const button = send.args.reply_markup.inline_keyboard[0][0];
  assert.equal(button.text, '🎬 Get Video');
  const startUrl = new URL(button.url);
  assert.equal(startUrl.origin, 'https://t.me');
  assert.equal(startUrl.pathname, '/example_bot');
  assert.match(startUrl.searchParams.get('start'), /^play_[a-f0-9]{32}$/);
  const linkToken = startUrl.searchParams.get('start').slice(5);
  let stored = await f.store.snapshot();
  assert.equal(stored.playLinks[linkToken].video_id, 'video-one');
  assert.equal(stored.channelPosts['-1001'][0].link, button.url);
  assert.equal(stored.channelPosts['-1001'][0].has_thumbnail, false);

  await f.app.publishVideo('video-two', ['-1001']);
  const photo = f.calls.at(-1);
  assert.equal(photo.method, 'sendPhoto');
  assert.equal(photo.args.caption, 'Tap the button below to watch this video.');
  assert.doesNotMatch(photo.args.caption, /t\.me|https?:\/\//);
  assert.equal(photo.args.reply_markup.inline_keyboard[0][0].text, '🎬 Get Video');
  assert.equal((await f.store.snapshot()).channelPosts['-1001'][1].has_thumbnail, true);

  const callTelegram = f.app.telegram.call.bind(f.app.telegram);
  f.app.telegram.call = async (method, args) => {
    if (method === 'sendPhoto') throw Error('Thumbnail could not be sent');
    return callTelegram(method, args);
  };
  await f.app.publishVideo('video-two', ['-1001']);
  assert.equal((await f.store.snapshot()).channelPosts['-1001'][2].has_thumbnail, false);
  f.app.telegram.call = callTelegram;

  await f.app.handleUpdate({ update_id: 99, message: { chat: { id: 7 }, from: { id: 7, first_name: 'Tester' }, text: `/start play_${linkToken}` } });
  assert.equal(f.calls.find(c => c.method === 'sendVideo').args.video, 'video-one');

  await f.store.transaction(s => {
    s.channelPosts['-1001'] = [{ id: 'post-one', video_id: 'video-one', message_id: 55, link: 'https://t.me/example_bot?start=play_old', token: 'a'.repeat(32), posted_at: new Date().toISOString() }];
  });
  const refreshed = await f.app.refreshChannelPosts();
  assert.equal(refreshed.updated, 1);
  assert.equal(refreshed.failed, 0);
  const edit = f.calls.at(-1);
  assert.equal(edit.method, 'editMessageCaption');
  assert.equal(edit.args.caption, 'My caption');
  assert.equal(edit.args.reply_markup.inline_keyboard[0][0].text, '🎬 Get Video');
  assert.match(edit.args.reply_markup.inline_keyboard[0][0].url, /^https:\/\/t\.me\/example_bot\?start=play_/);
});

test('editing a video thumbnail updates existing channel posts and replaces text-only posts', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => {
    s.videos = ['video-one'];
    s.channels = [{ id: '-1001', title: 'Media' }];
    s.videoMeta['video-one'] = { caption: 'Watch this', thumb: 'old-thumb' };
    s.channelPosts['-1001'] = [
      { id: 'photo-post', video_id: 'video-one', message_id: 101, link: 'https://t.me/example_bot?start=play_' + 'a'.repeat(32), token: 'a'.repeat(32), posted_at: new Date().toISOString() },
      { id: 'text-post', video_id: 'video-one', message_id: 102, link: 'https://t.me/example_bot?start=play_' + 'b'.repeat(32), token: 'b'.repeat(32), posted_at: new Date().toISOString() }
    ];
  });
  f.app.telegram.call = async (method, args) => {
    f.calls.push({ method, args });
    if (method === 'editMessageMedia') {
      if (args.message_id === 102) throw Error('Telegram editMessageMedia failed: Bad Request: there is no media in the message to edit');
      return { message_id: args.message_id };
    }
    if (method === 'sendPhoto') return { message_id: 202 };
    if (method === 'deleteMessage') return true;
    return { message_id: f.calls.length };
  };
  const result = await f.app.updateVideoThumbnail('video-one', 'https://example.invalid/thumb/new');
  assert.equal(result.updated, 1);
  assert.equal(result.reposted, 1);
  assert.equal(result.failed, 0);
  const mediaEdit = f.calls.find(c => c.method === 'editMessageMedia' && c.args.message_id === 101);
  assert.equal(mediaEdit.args.media.type, 'photo');
  assert.equal(mediaEdit.args.media.media, 'https://example.invalid/thumb/new');
  assert.equal(mediaEdit.args.media.caption, 'Watch this');
  assert.match(mediaEdit.args.reply_markup.inline_keyboard[0][0].url, /^https:\/\/t\.me\/example_bot\?start=play_/);
  const repost = f.calls.find(c => c.method === 'sendPhoto');
  assert.equal(repost.args.chat_id, '-1001');
  assert.equal(repost.args.photo, 'https://example.invalid/thumb/new');
  assert.match(repost.args.reply_markup.inline_keyboard[0][0].text, /Get Video/);
  const del = f.calls.find(c => c.method === 'deleteMessage');
  assert.equal(del.args.message_id, 102);
  const s = await f.store.snapshot();
  assert.equal(s.videoMeta['video-one'].thumb, 'https://example.invalid/thumb/new');
  assert.equal(s.channelPosts['-1001'][0].message_id, 101);
  assert.equal(s.channelPosts['-1001'][1].message_id, 202);
  assert.equal(s.channelPosts['-1001'][1].token, 'b'.repeat(32));
  assert.deepEqual(s.channelPosts['-1001'].map(post => post.has_thumbnail), [true, true]);
  assert.equal(await f.app.updateVideoThumbnail('missing-video', 'https://example.invalid/thumb/new'), null);
});

test('admin thumbnail endpoint syncs channel posts and persists metadata', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => {
    s.videos = ['video-one'];
    s.channels = [{ id: '-1001', title: 'Media' }];
    s.videoMeta['video-one'] = { caption: 'Watch this', thumb: 'old-thumb' };
    s.channelPosts['-1001'] = [{ id: 'post-one', video_id: 'video-one', message_id: 101, link: 'https://t.me/example_bot?start=play_' + 'a'.repeat(32), token: 'a'.repeat(32), posted_at: new Date().toISOString() }];
  });
  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  let r = await fetch(base + '/admin/login', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ username: f.config.adminUsername, password: f.config.adminPassword }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  r = await fetch(base + '/admin', { headers: { cookie } });
  const csrf = /const csrf = "([^"]+)"/.exec(await r.text())[1];
  const video = async () => (await (await fetch(base + '/admin/api?resource=videos', { headers: { cookie } })).json()).items[0];
  assert.equal((await video()).has_posted_thumbnail, false);
  f.app.telegram.call = async (method, args) => {
    f.calls.push({ method, args });
    if (method === 'editMessageMedia') return { message_id: args.message_id };
    return { message_id: f.calls.length };
  };
  r = await fetch(base + '/admin/set-video-thumbnail', { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ video_id: 'video-one', thumb: 'https://example.invalid/thumb.png' }) });
  assert.equal(r.status, 200);
  const data = await r.json();
  assert.equal(data.success, true);
  assert.equal(data.posts.updated, 1);
  const edit = f.calls.find(c => c.method === 'editMessageMedia');
  assert.equal(edit.args.chat_id, '-1001');
  assert.equal(edit.args.message_id, 101);
  assert.equal(edit.args.media.media, 'https://example.invalid/thumb.png');
  assert.equal((await f.store.snapshot()).videoMeta['video-one'].thumb, 'https://example.invalid/thumb.png');
  assert.equal((await video()).has_posted_thumbnail, true);
});

test('failed delivery does not advance; deletion failures remain queued for retry', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => { s.videos = ['file']; s.verification['1'] = { verified: true, expires_at: 1800000000000 }; });
  f.failVideo(true);
  await assert.rejects(f.app.handleUpdate(message('/next')), /send failed/);
  assert.equal((await f.store.snapshot()).progress['1'], undefined);
  f.failVideo(false);
  f.advance(3000);
  await f.app.handleUpdate(message('/next', 1, 2));
  f.advance(16 * 60000); f.failDelete(true);
  await f.app.processQueue();
  assert.ok((await f.store.snapshot()).queue.every(q => q.attempts === 1));
  f.advance(121000); f.failDelete(false);
  await f.app.processQueue();
  assert.equal((await f.store.snapshot()).queue.length, 0);
});

test('store serializes concurrent updates and survives restart', async t => {
  const f = await fixture(t);
  await Promise.all(Array.from({ length: 30 }, () => f.store.transaction(s => { s.requests['1'] = (s.requests['1'] || 0) + 1; })));
  const reopened = await new Store(f.store.dir).init();
  assert.equal((await reopened.snapshot()).requests['1'], 30);
});

test('membership gate, verification failure and duplicate updates', async t => {
  const f = await fixture(t);
  f.app.shortener = { shorten: async () => { throw Error('offline'); } };
  const demoToken = 'e'.repeat(32);
  await f.store.transaction(s => {
    s.videos = ['file'];
    s.playAccess['1'] = { free_used: 3, pass_started_at: 0, pass_expires_at: 0, pass_used: 0 };
    s.playLinks[demoToken] = { video_id: 'file', channel_id: '-1001', expires_at: 1800000000000 };
  });
  await f.app.handleUpdate(message(`/start play_${demoToken}`, 1, 1));
  assert.equal((await f.store.snapshot()).verification['1'], undefined);
  assert.match(f.calls.filter(c => c.method === 'sendMessage').at(-1).args.text, /unavailable/);
  await f.store.transaction(s => {
    s.verification['1'] = { verified:true, expires_at:1800000000000 };
    s.videos = ['file'];
    s.membershipChannels = [{ id: '-100777', title: 'Members', join_url: 'https://t.me/members', active: true }];
  });
  f.config.channelId = 'example-setup';
  f.app.telegram.call = async (method, args) => {
    f.calls.push({ method, args });
    if (method === 'getChatMember') return { status:'left' };
    return { message_id:f.calls.length };
  };
  await f.app.handleUpdate(message('/next', 1, 2));
  assert.equal((await f.store.snapshot()).progress['1'], undefined);
  assert.match(f.calls.at(-1).args.text, /membership/i);
  assert.equal(f.calls.at(-1).args.reply_markup.inline_keyboard[0][0].url, 'https://t.me/members');
  const before = f.calls.length;
  await f.app.handleUpdate(message('/next', 1, 2));
  assert.equal(f.calls.length, before);
});

test('required channel membership blocks existing, unverified and support users until they join', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => {
    s.membershipChannels = [{ id: '-100777', title: 'Members', join_url: 'https://t.me/members', active: true }];
  });
  let status = 'left';
  f.app.telegram.call = async (method, args) => {
    f.calls.push({ method, args });
    if (method === 'getChatMember') return { status };
    return { message_id: f.calls.length };
  };
  await f.app.handleUpdate(message('/start', 1, 1));
  assert.match(f.calls.at(-1).args.text, /membership is required/i);
  assert.equal((await f.store.snapshot()).verification['1'], undefined);
  await f.app.handleUpdate(message('/support', 1, 2));
  assert.match(f.calls.at(-1).args.text, /membership is required/i);
  status = 'member';
  await f.app.handleUpdate(message('/start', 1, 3));
  assert.match(f.calls.at(-1).args.text, /free demo/i);
  await f.app.handleUpdate(message('/support', 1, 4));
  assert.match(f.calls.at(-1).args.text, /Create a support ticket/i);
});

test('chat join request for required channel marks user as requested and allows proceeding', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => {
    s.membershipChannels = [
      { id: '-100701', title: 'Channel One', join_url: 'https://t.me/one', active: true },
      { id: '-100702', title: 'Channel Two', join_url: 'https://t.me/two', active: true }
    ];
  });
  f.app.telegram.call = async (method, args) => {
    f.calls.push({ method, args });
    if (method === 'getChatMember') return { status: 'left' };
    return { message_id: f.calls.length };
  };
  let updateId = 0;
  const joinRequest = (chatId) => ({ update_id: ++updateId, chat_join_request: {
    chat: { id: chatId, type: 'channel' },
    from: { id: 1, first_name: 'Tester' },
    user_chat_id: 1,
    date: Math.floor(f.app.clock() / 1000)
  } });
  const callback = data => ({ update_id: ++updateId, callback_query: {
    id: `cb-${updateId}`, from: { id: 1, first_name: 'Tester' }, message: { chat: { id: 1 }, message_id: 123 }, data
  } });
  const lastMessage = () => f.calls.filter(c => c.method === 'sendMessage').at(-1);

  // Request to join Channel One
  await f.app.handleUpdate(joinRequest(-100701));
  let s = await f.store.snapshot();
  assert.equal(s.membershipRequests['1']['-100701'], f.app.clock());

  // Membership check shows requested channel separately from joined
  let membership = await f.app.checkMembership('1');
  assert.equal(membership.joined.length, 0);
  assert.equal(membership.requested.length, 1);
  assert.equal(membership.requested[0].id, '-100701');
  assert.equal(membership.missing.length, 1);
  assert.equal(membership.missing[0].id, '-100702');
  assert.equal(membership.ok, false);

  // User tries to use bot - blocked, shows requested + missing
  await f.app.handleUpdate(message('/start', 1, ++updateId));
  let last = lastMessage();
  assert.match(last.args.text, /Request recorded/i);
  assert.match(last.args.text, /Channel One/);
  assert.match(last.args.text, /Join the remaining 1 channel/i);
  assert.deepEqual(last.args.reply_markup.inline_keyboard.flat().filter(button => button.url).map(button => button.url), ['https://t.me/two']);
  await f.app.handleUpdate(callback('check_membership'));
  assert.equal(lastMessage(), last);
  assert.ok(f.calls.some(call => call.method === 'editMessageText' && call.args.message_id === 123));

  // Request to join Channel Two
  await f.app.handleUpdate(joinRequest(-100702));
  s = await f.store.snapshot();
  assert.equal(s.membershipRequests['1']['-100702'], f.app.clock());

  // Now membership passes (all requested)
  membership = await f.app.checkMembership('1');
  assert.equal(membership.joined.length, 0);
  assert.equal(membership.requested.length, 2);
  assert.equal(membership.missing.length, 0);
  assert.equal(membership.ok, true);

  // User can now proceed
  await f.app.handleUpdate(callback('check_membership'));
  last = lastMessage();
  assert.match(last.args.text, /free demo/i);
  assert.ok(!f.calls.some(call => call.method === 'approveChatJoinRequest'));

  await f.app.handleUpdate({
    chat_member: {
      chat: { id: -100702 },
      old_chat_member: { status: 'member', user: { id: 1 } },
      new_chat_member: { status: 'left', user: { id: 1 } }
    }
  });
  assert.deepEqual((await f.app.checkMembership('1')).missing.map(channel => channel.id), ['-100702']);
});

test('membership check reports joined channels, asks for remaining, and continues pending action after all joined', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => {
    s.membershipChannels = [
      { id: '-100701', title: 'Channel One', join_url: 'https://t.me/one', active: true },
      { id: '-100702', title: 'Channel Two', join_url: 'https://t.me/two', active: true }
    ];
  });
  const joined = new Set();
  f.app.telegram.call = async (method, args) => {
    f.calls.push({ method, args });
    if (method === 'getChatMember') return { status: joined.has(String(args.chat_id)) ? 'member' : 'left' };
    return { message_id: f.calls.length };
  };
  let updateId = 0;
  const event = (chatId, oldStatus, status) => ({ update_id: ++updateId, chat_member: {
    chat: { id: chatId, type: 'channel' },
    old_chat_member: { user: { id: 1, is_bot: false }, status: oldStatus },
    new_chat_member: { user: { id: 1, is_bot: false }, status }
  } });
  const callback = data => ({ update_id: ++updateId, callback_query: {
    id: `cb-${updateId}`, from: { id: 1, first_name: 'Tester' }, message: { chat: { id: 1 } }, data
  } });
  const lastMessage = () => f.calls.filter(c => c.method === 'sendMessage').at(-1);

  await f.app.handleUpdate(message('/support', 1, ++updateId));
  let last = lastMessage();
  assert.match(last.args.text, /Join or request to join each channel/i);
  assert.equal(last.args.reply_markup.inline_keyboard.length, 3);
  let s = await f.store.snapshot();
  assert.equal(s.membershipPending['1'].action, 'support');

  // Joining one required channel triggers a progress message naming the remaining channel.
  joined.add('-100701');
  await f.app.handleUpdate(event(-100701, 'left', 'member'));
  last = lastMessage();
  assert.match(last.args.text, /You joined 1 of 2 required channels/i);
  assert.match(last.args.text, /Channel One/);
  assert.doesNotMatch(last.args.text, /Channel Two/);
  const kb = last.args.reply_markup.inline_keyboard;
  assert.equal(kb.length, 2);
  assert.equal(kb[0][0].url, 'https://t.me/two');
  assert.equal(kb.at(-1)[0].callback_data, 'check_membership');
  assert.equal((await f.store.snapshot()).membershipPending['1'].action, 'support');

  // Checking before joining everyone still asks for the remaining channel and preserves the pending support request.
  await f.app.handleUpdate(callback('check_membership'));
  last = lastMessage();
  assert.match(last.args.text, /You joined 1 of 2 required channels/i);
  assert.match(last.args.text, /remaining 1 channel/i);
  assert.equal((await f.store.snapshot()).membershipPending['1'].action, 'support');

  // Joining the last channel verifies membership and offers to continue.
  joined.add('-100702');
  await f.app.handleUpdate(event(-100702, 'left', 'member'));
  last = lastMessage();
  assert.match(last.args.text, /Membership verified/i);
  const cont = last.args.reply_markup.inline_keyboard[0][0];
  assert.equal(cont.callback_data, 'check_membership');

  await f.app.handleUpdate(callback(cont.callback_data));
  last = lastMessage();
  assert.match(last.args.text, /Create a support ticket/i);
  s = await f.store.snapshot();
  assert.equal(s.membershipPending['1'], undefined);
});

test('play link continues after joining the required membership channel', async t => {
  const f = await fixture(t);
  const token = 'c'.repeat(32);
  await f.store.transaction(s => {
    s.videos = ['video-one'];
    s.verification['1'] = { verified: true, expires_at: 1800000000000 };
    s.playLinks[token] = { video_id: 'video-one', channel_id: '-1001', expires_at: 1800000000000 };
    s.membershipChannels = [{ id: '-100777', title: 'Members', join_url: 'https://t.me/members', active: true }];
  });
  let status = 'left';
  f.app.telegram.call = async (method, args) => {
    f.calls.push({ method, args });
    if (method === 'getChatMember') return { status };
    if (method === 'sendVideo') return { message_id: 555 };
    return { message_id: f.calls.length };
  };
  await f.app.handleUpdate(message(`/start play_${token}`, 1, 1));
  let last = f.calls.at(-1);
  assert.match(last.args.text, /membership is required/i);
  const checkButton = last.args.reply_markup.inline_keyboard.at(-1)[0];
  assert.equal(checkButton.callback_data, `check_membership:play:${token}`);
  status = 'member';
  await f.app.handleUpdate({
    update_id: 2,
    callback_query: { id: 'callback-1', from: { id: 1, first_name: 'Tester' }, message: { chat: { id: 1 } }, data: checkButton.callback_data }
  });
  const delivered = f.calls.find(c => c.method === 'sendVideo');
  assert.ok(delivered);
  assert.equal(delivered.args.chat_id, 1);
  assert.equal(delivered.args.video, 'video-one');
  const ready = f.calls.filter(c => c.method === 'sendMessage').at(-1);
  assert.equal(ready.args.text, 'Your video is ready.');
});

test('three free demo videos then GP Links verification unlocks 20 videos for 3 hours and repeats', async t => {
  const f = await fixture(t);
  const videoIds = Array.from({ length: 25 }, (_, i) => `video-${i}`);
  const tokens = Array.from({ length: 25 }, (_, i) => (i + 1).toString(16).padStart(32, '0'));
  await f.store.transaction(s => {
    s.videos = videoIds;
    tokens.forEach((token, i) => { s.playLinks[token] = { video_id: videoIds[i], channel_id: '-1001', expires_at: 1800000000000 }; });
  });
  let updateId = 0;
  const play = async i => {
    f.advance(3000);
    await f.app.handleUpdate(message(`/start play_${tokens[i]}`, 1, ++updateId));
  };
  const click = async data => {
    f.advance(1000);
    await f.app.handleUpdate({ update_id: ++updateId, callback_query: { id: `cb-${updateId}`, from: { id: 1, first_name: 'Tester' }, message: { chat: { id: 1 } }, data } });
  };
  const sentVideos = () => f.calls.filter(c => c.method === 'sendVideo');
  const lastMessage = () => f.calls.filter(c => c.method === 'sendMessage').at(-1);
  for (let i = 0; i < 3; i++) await play(i);
  assert.equal(sentVideos().length, 3);
  assert.equal((await f.store.snapshot()).playAccess['1'].free_used, 3);

  await play(3);
  assert.equal(sentVideos().length, 3);
  let prompt = lastMessage();
  assert.match(prompt.args.text, /3 free demo videos are complete/i);
  assert.match(prompt.args.text, /20 more videos for 3 hours/i);
  let verifyUrl = new URL(prompt.args.reply_markup.inline_keyboard[0][0].url);
  assert.equal(verifyUrl.pathname, '/verification');
  let checkButton = prompt.args.reply_markup.inline_keyboard[1][0];
  assert.equal(checkButton.callback_data, `check_verification:play:${tokens[3]}`);

  await click(checkButton.callback_data);
  assert.equal(sentVideos().length, 3);
  assert.match(lastMessage().args.text, /3 free demo videos are complete/i);
  const verifyToken = verifyUrl.searchParams.get('token');
  assert.equal(await f.app.verify('1', 'wrong'), false);
  assert.equal(await f.app.verify('1', verifyToken), true);
  assert.equal(await f.app.verify('1', verifyToken), false);
  let access = (await f.store.snapshot()).playAccess['1'];
  assert.equal(access.pass_used, 0);
  assert.equal(access.pass_expires_at, f.app.clock() + 3 * 60 * 60 * 1000);

  await click(checkButton.callback_data);
  assert.equal(sentVideos().length, 4);
  await play(4);
  assert.equal(sentVideos().length, 5);
  for (let i = 5; i < 23; i++) await play(i);
  assert.equal(sentVideos().length, 23);
  access = (await f.store.snapshot()).playAccess['1'];
  assert.equal(access.pass_used, 20);

  await play(23);
  assert.equal(sentVideos().length, 23);
  prompt = lastMessage();
  assert.match(prompt.args.text, /completed 20 videos/i);
  assert.match(prompt.args.text, /20 more videos for 3 hours/i);
  const secondVerifyUrl = new URL(prompt.args.reply_markup.inline_keyboard[0][0].url);
  assert.notEqual(secondVerifyUrl.searchParams.get('token'), verifyToken);
  checkButton = prompt.args.reply_markup.inline_keyboard[1][0];
  assert.equal(checkButton.callback_data, `check_verification:play:${tokens[23]}`);
  assert.equal(await f.app.verify('1', secondVerifyUrl.searchParams.get('token')), true);
  access = (await f.store.snapshot()).playAccess['1'];
  assert.equal(access.pass_used, 0);
  assert.equal(access.passes, 2);
  await click(checkButton.callback_data);
  assert.equal(sentVideos().length, 24);
  assert.equal((await f.store.snapshot()).playAccess['1'].pass_used, 1);

  f.advance(3 * 60 * 60 * 1000 + 1000);
  await play(24);
  assert.equal(sentVideos().length, 24);
  prompt = lastMessage();
  assert.match(prompt.args.text, /3-hour access has expired/i);
  assert.match(prompt.args.reply_markup.inline_keyboard[0][0].url, /\/verification\?/);
});

test('failed video delivery does not consume a free demo video', async t => {
  const f = await fixture(t);
  const token = 'd'.repeat(32);
  await f.store.transaction(s => {
    s.videos = ['video-one'];
    s.playLinks[token] = { video_id: 'video-one', channel_id: '-1001', expires_at: 1800000000000 };
    s.playAccess['1'] = { free_used: 2, pass_started_at: 0, pass_expires_at: 0, pass_used: 0 };
  });
  f.failVideo(true);
  await f.app.handleUpdate(message(`/start play_${token}`, 1, 1));
  assert.equal((await f.store.snapshot()).playAccess['1'].free_used, 2);
  f.failVideo(false);
  f.advance(3000);
  await f.app.handleUpdate(message(`/start play_${token}`, 1, 2));
  assert.equal((await f.store.snapshot()).playAccess['1'].free_used, 3);
  const videosBefore = f.calls.filter(c => c.method === 'sendVideo').length;
  f.advance(3000);
  await f.app.handleUpdate(message(`/start play_${token}`, 1, 3));
  assert.equal(f.calls.filter(c => c.method === 'sendVideo').length, videosBefore);
  assert.match(f.calls.filter(c => c.method === 'sendMessage').at(-1).args.text, /3 free demo videos are complete/i);
});

test('clearing a media channel removes its posts and play links without clearing the library', async t => {
  const f = await fixture(t);
  f.config.channelId = '-100900';
  await f.store.transaction(s => {
    s.videos = ['video-one'];
    s.channels = [{ id: '-100701', title: 'First' }, { id: '-100702', title: 'Second' }, { id: '-100900', title: 'Setup' }];
    s.channelPosts['-100701'] = [
      { id: 'first-photo', message_id: 12, video_id: 'video-one', token: 'first', has_thumbnail: true },
      { id: 'first-text', message_id: 13, video_id: 'video-one', token: 'text' }
    ];
    s.channelPosts['-100702'] = [{ id: 'second-photo', message_id: 14, video_id: 'video-one', token: 'second' }];
    s.playLinks = {
      first: { video_id: 'video-one', channel_id: '-100701', expires_at: 1800000000000 },
      text: { video_id: 'video-one', channel_id: '-100701', expires_at: 1800000000000 },
      second: { video_id: 'video-one', channel_id: '-100702', expires_at: 1800000000000 }
    };
  });
  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(base + '/admin/login', {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: f.config.adminUsername, password: f.config.adminPassword })
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const get = async resource => (await (await fetch(`${base}/admin/api?resource=${resource}`, { headers: { cookie } })).json());
  const { csrf } = await get('csrf');
  const { channel_cleanup: cleanup } = await get('videos&channel_id=-100701');
  assert.equal(cleanup.posts, 2);
  const clear = (channel_id, channel_revision, confirmation = 'DELETE ALL') => fetch(base + '/admin/delete-all-channel-posts', {
    method: 'POST', headers: { cookie, 'x-csrf-token': csrf, 'content-type': 'application/json' },
    body: JSON.stringify({ channel_id, channel_revision, confirmation })
  });
  assert.equal((await clear('-100701', cleanup.revision, '')).status, 400);
  assert.equal((await clear('-100701', '0'.repeat(64))).status, 409);
  assert.equal((await clear('-100900', cleanup.revision)).status, 400);
  const callTelegram = f.app.telegram.call.bind(f.app.telegram);
  f.app.telegram.call = async (method, args) => {
    if (method === 'deleteMessage' && args.message_id === 13) throw Error("Telegram deleteMessage failed: Bad Request: message can't be deleted");
    return callTelegram(method, args);
  };
  const response = await clear('-100701', cleanup.revision);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, scheduled: 2, deleted: 1 });
  const state = await f.store.snapshot();
  assert.deepEqual(state.videos, ['video-one']);
  assert.deepEqual(Object.keys(state.channelPosts), ['-100702']);
  assert.deepEqual(Object.keys(state.playLinks), ['second']);
  assert.deepEqual(f.calls.filter(call => call.method === 'deleteMessage').map(call => call.args), [{ chat_id: '-100701', message_id: 12 }]);
  assert.deepEqual((await get('videos&channel_id=-100701')).channel_cleanup.blocked_messages, [13]);
});

test('admin can clear the entire video library only with confirmation and a current revision', async t => {
  const f = await fixture(t);
  f.config.channelId = '-100123456';
  await f.store.transaction(s => {
    s.videos = ['setup-video', 'older-video'];
    s.videoMeta['setup-video'] = { source_channel: f.config.channelId, thumb: 'photo-id' };
    s.playLinks.link = { video_id: 'older-video', expires_at: 1800000000000 };
    s.channelPosts['-100701'] = [{ id: 'older-post', video_id: 'older-video', message_id: 57 }];
    s.progress['1'] = 1;
    s.requests['1'] = 8;
    s.playAccess['1'] = { free_used: 2 };
  });
  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(base + '/admin/login', {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: f.config.adminUsername, password: f.config.adminPassword })
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const get = async resource => (await fetch(`${base}/admin/api?resource=${resource}`, { headers: { cookie } })).json();
  const { csrf } = await get('csrf');
  const videos = await get('videos&source=setup');
  assert.equal(videos.total, 1);
  assert.equal(videos.library_total, 2);
  const remove = (confirmation, library_revision, csrfValue = csrf) => fetch(base + '/admin/delete-all-videos', {
    method: 'POST', headers: { cookie, 'x-csrf-token': csrfValue, 'content-type': 'application/json' },
    body: JSON.stringify({ confirmation, library_revision })
  });
  assert.equal((await remove('DELETE ALL', videos.library_revision, 'invalid')).status, 403);
  assert.equal((await remove('delete', videos.library_revision)).status, 400);
  await f.store.transaction(s => { s.videos[0] = 'replacement-video'; });
  assert.equal((await remove('DELETE ALL', videos.library_revision)).status, 409);
  assert.deepEqual((await f.store.snapshot()).videos, ['replacement-video', 'older-video']);
  const current = await get('videos');
  const response = await remove('DELETE ALL', current.library_revision);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, deleted: 2 });
  const state = await f.store.snapshot();
  for (const group of ['videos', 'videoMeta', 'playLinks', 'progress']) assert.equal(Object.keys(state[group]).length, 0);
  assert.equal(state.requests['1'], 8);
  assert.equal(state.playAccess['1'].free_used, 2);
  assert.equal(state.channelPosts['-100701'][0].message_id, 57);
  assert.equal((await remove('DELETE ALL', current.library_revision)).status, 409);
  assert.ok(!f.calls.some(call => call.method === 'deleteMessage'));
});

test('admin can immediately delete only users still pending deletion after confirmation', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => {
    s.progress = { '1': 2, '2': 3, '3': 4, '4': 5 };
    s.deletions = { '1': { bot: f.app.clock() }, '2': { 'channel:-100555': f.app.clock() }, '4': { bot: f.app.clock() } };
    s.queue.push({ id: 'queued-message', chat_id: '3', message_id: 123, delete_time: f.app.clock() + 60000, type: 'message', attempts: 0 });
    s.queue.push({ id: 'due-message', chat_id: '3', message_id: 124, delete_time: f.app.clock(), type: 'video', attempts: 0 });
  });
  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(base + '/admin/login', {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: f.config.adminUsername, password: f.config.adminPassword })
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const get = async resource => (await fetch(`${base}/admin/api?resource=${resource}`, { headers: { cookie } })).json();
  const { csrf } = await get('csrf');
  const cleanChat = (headers) => fetch(base + '/admin/clean-due-chat-messages', {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', ...headers }, body: '{}'
  });
  const purge = (headers, confirmed) => fetch(base + '/admin/delete-pending-users', {
    method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ confirmed })
  });
  const stats = await get('stats');
  assert.equal(stats.pending_user_deletions, 3);
  assert.deepEqual(stats.chat_message_deletions, { queued: 2, due: 1, retrying: 0 });
  assert.equal((await cleanChat({ cookie })).status, 403);
  assert.deepEqual(await (await cleanChat({ cookie, 'x-csrf-token': csrf })).json(), { deleted: 1 });
  assert.deepEqual(f.calls.filter(call => call.method === 'deleteMessage').map(call => call.args.message_id), [124]);
  assert.equal((await purge({}, true)).status, 303);
  assert.equal((await purge({ cookie }, true)).status, 403);
  assert.equal((await purge({ cookie, 'x-csrf-token': csrf }, false)).status, 400);
  assert.equal((await get('stats')).pending_user_deletions, 3);

  await f.store.transaction(s => f.app.resolveUserDeletion(s, '2', true));
  const response = await purge({ cookie, 'x-csrf-token': csrf }, true);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, deleted: 2 });
  const state = await f.store.snapshot();
  assert.deepEqual(state.progress, { '2': 3, '3': 4 });
  assert.equal(state.queue[0].id, 'queued-message');
  assert.equal((await get('stats')).pending_user_deletions, 0);
  assert.equal((await (await purge({ cookie, 'x-csrf-token': csrf }, true)).json()).deleted, 0);
});

test('admin users API shows tracked user identity, membership, quota status and delivery stats', async t => {
  const f = await fixture(t);
  const tokens = Array.from({ length: 4 }, (_, i) => (i + 1).toString(16).padStart(32, '0'));
  await f.store.transaction(s => {
    s.videos = tokens.map((_, i) => `video-${i}`);
    tokens.forEach((token, i) => { s.playLinks[token] = { video_id: `video-${i}`, channel_id: '-1001', expires_at: 1800000000000 }; });
    s.progress['2'] = 1; s.requests['2'] = 2;
    s.verification['2'] = { user_name: 'Legacy User', expires_at: 1 };
  });
  let updateId = 0;
  const play = async i => {
    f.advance(3000);
    await f.app.handleUpdate({
      update_id: ++updateId,
      message: { chat: { id: 1 }, from: { id: 1, first_name: 'Alice', last_name: 'Example', username: 'alice_u' }, text: `/start play_${tokens[i]}` }
    });
  };
  for (let i = 0; i < 3; i++) await play(i);
  await play(3);
  let profile = (await f.store.snapshot()).users['1'];
  assert.equal(profile.name, 'Alice Example');
  assert.equal(profile.username, 'alice_u');
  assert.equal(profile.membership_ok, true);
  assert.ok(profile.last_seen);

  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  let r = await fetch(base + '/admin/login', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ username: f.config.adminUsername, password: f.config.adminPassword }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const getAdmin = async path => {
    const [resource, query] = path.split('?');
    const res = await fetch(base + '/admin/api?resource=' + resource + (query ? '&' + query : ''), { headers: { cookie } });
    assert.equal(res.status, 200);
    return res.json();
  };
  let data = await getAdmin('users?page=1&limit=25');
  assert.equal(data.total, 2);
  assert.deepEqual(data.summary, { total: 2, free: 1, pass: 0, free_exhausted: 1, pass_complete: 0, pass_expired: 0, members: 1, unknown_membership: 1 });
  assert.equal(data.users.find(u => u.id === '2').status, 'free');
  let user = data.users.find(u => u.id === '1');
  assert.equal(user.name, 'Alice Example');
  assert.equal(user.username, 'alice_u');
  assert.equal(user.status, 'free_exhausted');
  assert.equal(user.free_used, 3);
  assert.equal(user.free_limit, 3);
  assert.equal(user.free_remaining, 0);
  assert.equal(user.requests, 3);
  assert.equal(user.membership_ok, true);
  assert.ok(user.membership_checked_at);
  assert.equal(user.has_progress, false);
  const legacy = data.users.find(u => u.id === '2');
  assert.equal(legacy.name, 'Legacy User');
  assert.equal(legacy.requests, 2);
  assert.equal(legacy.progress, 1);
  assert.equal(legacy.has_progress, true);
  assert.equal(legacy.membership_ok, null);
  assert.equal((await getAdmin('stats')).total_users, 2);

  const verification = (await f.store.snapshot()).verification['1'];
  assert.equal(await f.app.verify('1', verification.token), true);
  data = await getAdmin('users?page=1&limit=25');
  user = data.users.find(u => u.id === '1');
  assert.equal(user.status, 'pass');
  assert.equal(user.pass_used, 0);
  assert.equal(user.pass_limit, 20);
  assert.equal(user.pass_remaining, 20);
  assert.equal(user.pass_expires_at, f.app.clock() + 3 * 60 * 60 * 1000);
  assert.equal(data.summary.pass, 1);
  assert.equal(data.summary.free_exhausted, 0);
});

test('leaving the bot or a required channel deletes stored user data after 24 hours', async t => {
  const f = await fixture(t);
  const seedUser = id => ({
    name: `User ${id}`, username: `user_${id}`, first_seen: '2026-01-01T00:00:00.000Z',
    last_seen: '2026-01-01T00:00:00.000Z', membership_ok: true, membership_checked_at: '2026-01-01T00:00:00.000Z'
  });
  await f.store.transaction(s => {
    s.membershipChannels = [{ id: '-100555', title: 'Members', join_url: 'https://t.me/members', active: true }];
    s.videos = ['video-one'];
    s.users['1'] = seedUser('1'); s.users['2'] = seedUser('2');
    s.progress['1'] = 1; s.progress['2'] = 0;
    s.requests['1'] = 2; s.requests['2'] = 1;
    s.playAccess['1'] = { free_used: 3, pass_started_at: 0, pass_expires_at: 0, pass_used: 0, passes: 0 };
    s.playAccess['2'] = { free_used: 1, pass_started_at: 0, pass_expires_at: 0, pass_used: 0, passes: 0 };
    s.verification['1'] = { user_name: 'User 1', token: 'a'.repeat(32), expires_at: 1800000000000 };
    s.verification['2'] = { user_name: 'User 2', token: 'b'.repeat(32), expires_at: 1800000000000 };
    s.premium['1'] = { user_name: 'User 1', expires_at: 1800000000000 };
    s.supportLinks['1'] = { token: 'link1', expires_at: 1800000000000 };
    s.pending['1'] = { type: 'set_thumb', video_id: 'video-one', at: 1 };
    s.rates['play_1'] = 1; s.rates['play_2'] = 2;
    s.queue.push(
      { id: 'q1', chat_id: 1, message_id: 10, delete_time: 1800000000000, type: 'video', attempts: 0 },
      { id: 'q2', chat_id: 2, message_id: 11, delete_time: 1800000000000, type: 'video', attempts: 0 }
    );
    s.tickets.push(
      { ticket_id: 'T1', name: 'User 1', telegram_id: '1', verified_telegram_id: '1', replies: [] },
      { ticket_id: 'T2', name: 'User 2', telegram_id: '2', verified_telegram_id: '2', replies: [] }
    );
    s.broadcasts.push({ id: 'B1', recipients: [{ user: '1', status: 'sent' }, { user: '2', status: 'sent' }] });
  });
  let updateId = 0;
  const channelEvent = (chatId, status) => ({ update_id: ++updateId, chat_member: {
    chat: { id: chatId, type: 'channel' },
    old_chat_member: { user: { id: 1, is_bot: false }, status: 'member' },
    new_chat_member: { user: { id: 1, is_bot: false }, status }
  } });
  const blockBot = () => ({ update_id: ++updateId, my_chat_member: {
    chat: { id: 2, type: 'private' }, from: { id: 2 },
    old_chat_member: { user: { id: 9144702406, is_bot: true }, status: 'member' },
    new_chat_member: { user: { id: 9144702406, is_bot: true }, status: 'kicked' }
  } });

  // Leaving an unrelated channel does not schedule deletion.
  await f.app.handleUpdate(channelEvent(-100999, 'left'));
  let s = await f.store.snapshot();
  assert.deepEqual(s.deletions, {});
  assert.ok(s.users['1']);

  // Leaving a required channel schedules deletion but keeps data during the 24-hour grace period.
  const firstLeave = f.app.clock();
  await f.app.handleUpdate(channelEvent(-100555, 'left'));
  s = await f.store.snapshot();
  assert.equal(s.deletions['1']['channel:-100555'], firstLeave);
  assert.equal(s.users['1'].name, 'User 1');
  assert.equal(s.progress['1'], 1);
  assert.equal(s.playAccess['1'].free_used, 3);
  assert.ok(s.tickets.some(ticket => ticket.ticket_id === 'T1'));
  f.advance(23 * 60 * 60 * 1000);
  await f.store.transaction(st => { st.rates['play_2'] = f.app.clock(); });
  await runJobs(f.app);
  s = await f.store.snapshot();
  assert.equal(s.users['1'].name, 'User 1');
  assert.equal(s.playAccess['1'].free_used, 3);
  assert.equal(s.deletions['1']['channel:-100555'], firstLeave);
  assert.equal(s.rates['play_2'], f.app.clock());

  // Rejoining the required channel within 24 hours cancels deletion and preserves progress/quota.
  await f.app.handleUpdate(channelEvent(-100555, 'member'));
  s = await f.store.snapshot();
  assert.equal(s.deletions['1'], undefined);
  assert.equal(s.progress['1'], 1);
  assert.equal(s.playAccess['1'].free_used, 3);

  // Leaving again starts a new 24-hour timer; once it elapses only that user's data is deleted.
  await f.store.transaction(st => { st.rates['play_1'] = f.app.clock(); st.rates['play_2'] = f.app.clock(); });
  const secondLeave = f.app.clock();
  await f.app.handleUpdate(channelEvent(-100555, 'left'));
  f.advance(24 * 60 * 60 * 1000);
  await runJobs(f.app);
  s = await f.store.snapshot();
  assert.equal(s.deletions['1'], undefined);
  for (const group of ['users', 'progress', 'requests', 'playAccess', 'verification', 'premium', 'supportLinks', 'pending']) {
    assert.equal(s[group]['1'], undefined, `${group} should be deleted`);
  }
  assert.equal(s.rates['play_1'], undefined);
  assert.equal(s.rates['play_2'], secondLeave);
  assert.deepEqual(s.queue.map(q => q.id), ['q2']);
  assert.deepEqual(s.tickets.map(t => t.ticket_id), ['T2']);
  assert.deepEqual(s.broadcasts[0].recipients.map(r => r.user), ['2']);
  assert.equal(s.users['2'].name, 'User 2');
  assert.equal(s.progress['2'], 0);
  assert.equal(s.playAccess['2'].free_used, 1);

  // Blocking the bot also starts a 24-hour timer and then deletes the remaining user's data.
  await f.app.handleUpdate(blockBot());
  s = await f.store.snapshot();
  assert.equal(s.users['2'].name, 'User 2');
  assert.ok(Number.isFinite(s.deletions['2'].bot));
  f.advance(24 * 60 * 60 * 1000);
  await runJobs(f.app);
  s = await f.store.snapshot();
  assert.equal(s.deletions['2'], undefined);
  for (const group of ['users', 'progress', 'requests', 'playAccess', 'verification', 'supportLinks']) {
    assert.equal(s[group]['2'], undefined, `${group} should be deleted`);
  }
  assert.equal(s.rates['play_2'], undefined);
  assert.equal(s.queue.length, 0);
  assert.equal(s.tickets.length, 0);
  assert.equal(s.broadcasts[0].recipients.length, 0);
});

test('bot interaction resolves pending deletion only when membership is satisfied', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => {
    s.membershipChannels = [{ id: '-100555', title: 'Members', join_url: 'https://t.me/members', active: true }];
    s.users['1'] = { name: 'User 1', first_seen: '2026-01-01T00:00:00.000Z', last_seen: '2026-01-01T00:00:00.000Z' };
    s.progress['1'] = 1;
    s.playAccess['1'] = { free_used: 3, pass_started_at: 0, pass_expires_at: 0, pass_used: 0, passes: 0 };
  });
  let membershipStatus = 'member';
  const originalCall = f.app.telegram.call;
  f.app.telegram.call = async (method, args) => {
    if (method === 'getChatMember') { f.calls.push({ method, args }); return { status: membershipStatus }; }
    return originalCall(method, args);
  };
  let updateId = 5000;
  const nextUpdate = text => {
    f.advance(1000);
    return f.app.handleUpdate({ update_id: ++updateId, message: { chat: { id: 1 }, from: { id: 1, first_name: 'User' }, text } });
  };

  // Blocking schedules deletion; returning to the bot with membership intact cancels it.
  await f.app.handleUpdate({ update_id: ++updateId, my_chat_member: {
    chat: { id: 1, type: 'private' }, from: { id: 1 },
    old_chat_member: { user: { id: 9144702406, is_bot: true }, status: 'member' },
    new_chat_member: { user: { id: 9144702406, is_bot: true }, status: 'kicked' }
  } });
  let s = await f.store.snapshot();
  assert.ok(Number.isFinite(s.deletions['1'].bot));
  await nextUpdate('/start');
  s = await f.store.snapshot();
  assert.equal(s.deletions['1'], undefined);
  assert.equal(s.progress['1'], 1);
  assert.equal(s.playAccess['1'].free_used, 3);

  // Leaving a channel stays pending after a bot message while still not a member.
  await f.app.handleUpdate({ update_id: ++updateId, chat_member: {
    chat: { id: -100555, type: 'channel' },
    old_chat_member: { user: { id: 1, is_bot: false }, status: 'member' },
    new_chat_member: { user: { id: 1, is_bot: false }, status: 'left' }
  } });
  membershipStatus = 'left';
  await nextUpdate('/start');
  s = await f.store.snapshot();
  assert.ok(Number.isFinite(s.deletions['1']['channel:-100555']));
  assert.equal(s.progress['1'], 1);
  assert.equal(s.playAccess['1'].free_used, 3);

  // Once membership is restored, the next update clears the pending deletion without resetting data.
  membershipStatus = 'member';
  await nextUpdate('/start');
  s = await f.store.snapshot();
  assert.equal(s.deletions['1'], undefined);
  assert.equal(s.progress['1'], 1);
  assert.equal(s.playAccess['1'].free_used, 3);
});

test('quick rejoin keeps free demo quota; deletion after 24 hours starts fresh', async t => {
  const f = await fixture(t);
  const tokens = Array.from({ length: 4 }, (_, i) => (i + 1).toString(16).padStart(32, '0'));
  await f.store.transaction(s => {
    s.videos = tokens.map((_, i) => `video-${i}`);
    tokens.forEach((token, i) => { s.playLinks[token] = { video_id: `video-${i}`, channel_id: '-1001', expires_at: 1800000000000 }; });
    s.membershipChannels = [{ id: '-100555', title: 'Members', join_url: 'https://t.me/members', active: true }];
  });
  let updateId = 0;
  const play = async i => {
    f.advance(3000);
    await f.app.handleUpdate({
      update_id: ++updateId,
      message: { chat: { id: 1 }, from: { id: 1, first_name: 'Alice', username: 'alice_u' }, text: `/start play_${tokens[i]}` }
    });
  };
  const sentVideos = () => f.calls.filter(c => c.method === 'sendVideo').length;
  const membershipEvent = status => ({ update_id: ++updateId, chat_member: {
    chat: { id: -100555, type: 'channel' },
    old_chat_member: { user: { id: 1, is_bot: false }, status: 'member' },
    new_chat_member: { user: { id: 1, is_bot: false }, status }
  } });

  for (let i = 0; i < 3; i++) await play(i);
  assert.equal(sentVideos(), 3);
  await play(3);
  assert.equal(sentVideos(), 3);
  assert.equal((await f.store.snapshot()).playAccess['1'].free_used, 3);

  // Leave and rejoin within 24 hours: data is retained, so no new free demo is granted.
  await f.app.handleUpdate(membershipEvent('left'));
  assert.ok((await f.store.snapshot()).deletions['1']['channel:-100555']);
  f.advance(23 * 60 * 60 * 1000);
  await runJobs(f.app);
  assert.equal((await f.store.snapshot()).playAccess['1'].free_used, 3);
  await f.app.handleUpdate(membershipEvent('member'));
  let s = await f.store.snapshot();
  assert.equal(s.deletions['1'], undefined);
  assert.equal(s.playAccess['1'].free_used, 3);
  await play(3);
  assert.equal(sentVideos(), 3);
  assert.equal((await f.store.snapshot()).playAccess['1'].free_used, 3);

  // Staying away for 24 hours deletes the old data; the next use starts with a fresh free demo.
  await f.app.handleUpdate(membershipEvent('left'));
  f.advance(24 * 60 * 60 * 1000);
  await runJobs(f.app);
  s = await f.store.snapshot();
  assert.equal(s.users['1'], undefined);
  assert.equal(s.playAccess['1'], undefined);
  assert.equal(s.deletions['1'], undefined);
  await play(3);
  assert.equal(sentVideos(), 4);
  assert.equal((await f.store.snapshot()).playAccess['1'].free_used, 1);
});

function miniInitData(botToken, userId, authDate) {
  const params = { auth_date: String(authDate), user: JSON.stringify({ id: userId, first_name: 'Tester' }) };
  const payload = Object.keys(params).sort().map(key => `${key}=${params[key]}`).join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = createHmac('sha256', secretKey).update(payload).digest('hex');
  return new URLSearchParams({ ...params, hash }).toString();
}

test('support mini app requests require channel membership for non-admin users', async t => {
  const f = await fixture(t);
  f.config.botToken = '123:test-token';
  f.config.adminTelegramId = '999';
  await f.store.transaction(s => {
    s.membershipChannels = [{ id: '-100777', title: 'Members', join_url: 'https://t.me/members', active: true }];
  });
  let status = 'left';
  f.app.telegram.call = async (method, args) => {
    f.calls.push({ method, args });
    if (method === 'getChatMember') return { status };
    return { message_id: 1 };
  };
  const authDate = Math.floor(f.app.clock() / 1000);
  let res = await performSupportMiniAction(f.app, { initData: miniInitData(f.config.botToken, 1, authDate), telegramUserId: '1', action: 'list' });
  assert.equal(res[0], 403);
  assert.match(res[1].error, /Join all required channels/i);
  status = 'member';
  res = await performSupportMiniAction(f.app, { initData: miniInitData(f.config.botToken, 1, authDate), telegramUserId: '1', action: 'list' });
  assert.equal(res[0], 200);
  status = 'left';
  res = await performSupportMiniAction(f.app, { initData: miniInitData(f.config.botToken, 999, authDate), telegramUserId: '999', action: 'list' });
  assert.equal(res[0], 200);
});

test('admin manages multiple membership channels without exposing the setup channel', async t => {
  const f = await fixture(t);
  const chats = {
    '@members': { id: -100777, type: 'channel', title: 'Members', username: 'members' },
    '-100999': { id: -100999, type: 'channel', title: 'Private Updates' },
    '-1006048071326': { id: -1006048071326, type: 'channel', title: 'Setup', username: 'private_setup' }
  };
  const joined = new Set();
  f.config.channelId = '-1006048071326';
  f.app.telegram.call = async (method, args) => {
    f.calls.push({ method, args });
    if (method === 'getChat') {
      const chat = chats[args.chat_id];
      if (!chat) throw new Error('Bad Request: chat not found');
      return chat;
    }
    if (method === 'getMe') return { id: 999 };
    if (method === 'getChatMember') {
      if (args.user_id === 999) return { status: 'administrator' };
      return { status: joined.has(String(args.chat_id)) ? 'member' : 'left' };
    }
    if (method === 'exportChatInviteLink') return 'https://t.me/+exportedInvite';
    return { message_id: f.calls.length };
  };
  let res = await performAdminAction(f.app, 'add_membership_channel', { channel_id: '-1006048071326' });
  assert.equal(res.success, false);
  assert.match(res.message, /setup channel/i);
  res = await performAdminAction(f.app, 'add_membership_channel', { channel_id: '@members' });
  assert.equal(res.success, true);
  assert.equal(res.channel.id, '-100777');
  assert.equal(res.channel.join_url, 'https://t.me/members');
  res = await performAdminAction(f.app, 'add_membership_channel', { channel_id: '-100999', title: 'Private', join_url: 'https://t.me/+privateInvite' });
  assert.equal(res.success, true);
  assert.equal(res.channel.title, 'Private');
  res = await performAdminAction(f.app, 'add_membership_channel', { channel_id: '@members' });
  assert.equal(res.success, false);
  let stored = await f.store.snapshot();
  assert.equal(stored.membershipChannels.length, 2);
  assert.equal(f.app.requiredMembershipChannels({
    membershipChannels: [
      { id: '-1006048071326', join_url: 'https://t.me/setup', active: true },
      { id: '-100777', join_url: 'https://t.me/members', active: true }
    ]
  }).map(c => c.id).join(','), '-100777');

  res = await performAdminAction(f.app, 'save_membership_channels', { channels: [{ id: '-100777', active: true }, { id: '-100999', active: false }] });
  assert.equal(res.success, true);
  assert.equal((await f.store.snapshot()).membershipChannels.find(c => c.id === '-100999').active, false);
  await performAdminAction(f.app, 'save_membership_channels', { channels: [{ id: '-100777', active: true }, { id: '-100999', active: true }] });

  await f.store.transaction(s => { s.verification['1'] = { verified: true, expires_at: 1800000000000 }; });
  await f.app.handleUpdate(message('/start', 1, 1));
  let last = f.calls.at(-1);
  assert.equal(last.method, 'sendMessage');
  assert.match(last.args.text, /membership is required/i);
  let kb = last.args.reply_markup.inline_keyboard;
  assert.deepEqual(kb.slice(0, 2).map(row => row[0].url), ['https://t.me/members', 'https://t.me/+privateInvite']);
  assert.equal(kb.at(-1)[0].callback_data, 'check_membership');
  assert.ok(!JSON.stringify(kb).includes('private_setup') && !JSON.stringify(kb).includes('-1006048071326'));

  joined.add('-100777');
  await f.app.handleUpdate(message('/start', 1, 2));
  last = f.calls.at(-1);
  assert.match(last.args.text, /membership is required/i);
  assert.equal(last.args.reply_markup.inline_keyboard.length, 2);
  res = await performAdminAction(f.app, 'record_membership_request', { channel_id: '-1006048071326', user_id: '1' });
  assert.equal(res.success, false);
  res = await performAdminAction(f.app, 'record_membership_request', { channel_id: '-100999', user_id: '1' });
  assert.equal(res.success, true);
  await f.app.handleUpdate(message('/start', 1, 3));
  assert.match(f.calls.at(-1).args.text, /Welcome/i);
  assert.ok(!f.calls.some(call => call.method === 'approveChatJoinRequest'));

  res = await performAdminAction(f.app, 'remove_membership_channel', { id: '-100999' });
  assert.equal(res.success, true);
  stored = await f.store.snapshot();
  assert.equal(stored.membershipChannels.length, 1);
});

test('HTTP rejects forged webhook and admin CSRF; supports tickets', async t => {
  const f = await fixture(t);
  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  let r = await fetch(base + '/webhook', { method: 'POST', headers: { 'content-type':'application/json' }, body: '{}' });
  assert.equal(r.status, 403);
  r = await fetch(base + '/admin/api?resource=stats', { redirect:'manual' });
  assert.equal(r.status, 401);
  r = await fetch(base + '/webhook', { method: 'POST', headers: { 'content-type':'application/json', 'x-telegram-bot-api-secret-token':f.config.webhookSecret }, body: JSON.stringify(message('/start')) });
  assert.equal(r.status, 200);
  r = await fetch(base + '/admin/login', { method:'POST', redirect:'manual', headers:{'content-type':'application/x-www-form-urlencoded'}, body:new URLSearchParams({ username:f.config.adminUsername, password:f.config.adminPassword }) });
  assert.equal(r.status, 303);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  r = await fetch(base + '/admin/clear-logs', { method:'POST', headers:{ cookie, 'content-type':'application/x-www-form-urlencoded' }, body:'csrf=wrong' });
  assert.equal(r.status, 403);
  r = await fetch(base + '/admin?view=videos', { headers:{ cookie } });
  const document = await r.text();
  const csrf = /name="csrf" value="([^"]+)"/.exec(document)[1];
  r = await fetch(base + '/admin/add-video', { method:'POST', redirect:'manual', headers:{ cookie, 'content-type':'application/x-www-form-urlencoded' }, body:new URLSearchParams({ csrf, video_id:'example-video' }) });
  assert.equal(r.status, 303);
  assert.deepEqual((await f.store.snapshot()).videos, ['example-video']);
  r = await fetch(base + '/admin/api?resource=videos', { headers:{cookie} });
  assert.equal((await r.json()).health.total, 1);
  r = await fetch(base + '/admin/check-videos', { method:'POST', redirect:'manual', headers:{ cookie, 'content-type':'application/x-www-form-urlencoded' }, body:new URLSearchParams({ csrf, limit:'1' }) });
  assert.equal(r.status, 303);
  assert.equal((await f.store.snapshot()).videoCheck.results[0].result, 'accepted');
  r = await fetch(base + '/support', { method:'POST', headers:{'content-type':'application/x-www-form-urlencoded'}, body:new URLSearchParams({name:'Tester',telegramId:'1',category:'other',priority:'normal',subject:'Help',description:'Problem'}) });
  assert.equal(r.status, 201);
  assert.equal((await f.store.snapshot()).tickets.length, 1);
});

test('scheduled jobs back up progress and expire tokens', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => { s.progress['1'] = 3; s.verification['1'] = { expires_at: 1 }; });
  await runJobs(f.app);
  assert.equal((await f.store.snapshot()).verification['1'], undefined);
  const files = await fs.readdir(path.join(f.store.dir, 'backups'));
  const backup = JSON.parse(await fs.readFile(path.join(f.store.dir, 'backups', files[0]), 'utf8'));
  assert.equal(backup.progress['1'], 3);
});

test('external adapters can be exercised with mocked fetch only', async () => {
  const calls = [];
  const mock = async (url, options) => { calls.push({ url: String(url), options }); return { ok: true, json: async () => ({ ok:true, result:{ status:'member' }, status:'success', shortenedUrl:'https://example.invalid/a' }) }; };
  assert.equal((await new Telegram('placeholder', mock).call('getChatMember', {})).status, 'member');
  assert.equal(await new Shortener('placeholder', mock).shorten('https://example.invalid/path'), 'https://example.invalid/a');
  assert.equal(calls.length, 2);
});

test('support replies require a verified ticket, persist failure, and retry with mocked Telegram', async t => {
  const f = await fixture(t);
  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  await f.app.handleUpdate(message('/support'));
  const link = new URL(f.calls.at(-1).args.reply_markup.inline_keyboard[0][0].url);
  let pageResponse = await fetch(base + '/support' + link.search);
  assert.match(await pageResponse.text(), /name="name" placeholder="Name" value="Tester"/);
  const body = new URLSearchParams({ name:'Tester', telegramId:'1', category:'other', priority:'normal', subject:'Help', description:'Problem', link:link.searchParams.get('link') });
  let r = await fetch(base + '/support', { method:'POST', headers:{'content-type':'application/x-www-form-urlencoded'}, body });
  assert.equal(r.status, 201);
  const ticket = (await f.store.snapshot()).tickets[0];
  assert.equal(ticket.verified_telegram_id, '1');
  assert.equal((await f.store.snapshot()).supportLinks['1'], undefined);
  r = await fetch(base + '/admin/reply', { method:'POST', redirect:'manual', headers:{'content-type':'application/x-www-form-urlencoded'}, body:new URLSearchParams({ticket_id:ticket.ticket_id,message:'hello'}) });
  assert.equal(r.status, 303);
  r = await fetch(base + '/admin/login', { method:'POST', redirect:'manual', headers:{'content-type':'application/x-www-form-urlencoded'}, body:new URLSearchParams({username:f.config.adminUsername,password:f.config.adminPassword}) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  r = await fetch(base + '/admin?view=support', { headers:{cookie} });
  const csrf = /name="csrf" value="([^"]+)"/.exec(await r.text())[1];
  let fail = true;
  f.app.telegram.call = async (method, args) => { f.calls.push({ method, args }); if (fail) throw Error('offline'); return {message_id:99}; };
  const send = (route, data) => fetch(base + route, { method:'POST', redirect:'manual', headers:{cookie,'content-type':'application/x-www-form-urlencoded'}, body:new URLSearchParams(data) });
  r = await send('/admin/reply', {csrf:'wrong',ticket_id:ticket.ticket_id,message:'hello'});
  assert.equal(r.status, 403);
  r = await send('/admin/reply', {csrf,ticket_id:ticket.ticket_id,message:'hello'});
  assert.equal(r.status, 502);
  let saved = (await f.store.snapshot()).tickets[0].replies[0];
  assert.equal(saved.status, 'failed');
  assert.equal((await new Store(f.store.dir).init()).state.tickets[0].replies[0].status, 'failed');
  fail = false;
  r = await send('/admin/retry-reply', {csrf,ticket_id:ticket.ticket_id,reply_id:saved.id});
  assert.equal(r.status, 200);
  saved = (await f.store.snapshot()).tickets[0].replies[0];
  assert.equal(saved.status, 'sent');
  assert.equal(saved.attempts, 2);
  assert.equal(f.calls.at(-1).args.chat_id, '1');
  r = await send('/admin/retry-reply', {csrf,ticket_id:ticket.ticket_id,reply_id:saved.id});
  assert.equal(r.status, 400);
});

test('unverified and mismatched support recipients cannot receive replies', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => { s.tickets.push({ticket_id:'legacy', telegram_id:'1'}); });
  await assert.rejects(f.app.createReply('legacy', 'hello', 'admin'), /verified/);
  await f.app.handleUpdate(message('/support'));
  const link = new URL(f.calls.at(-1).args.reply_markup.inline_keyboard[0][0].url);
  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const body = new URLSearchParams({name:'Tester', telegramId:'2', category:'other', priority:'normal', subject:'Help', description:'Problem', link:link.searchParams.get('link')});
  const r = await fetch(base + '/support', {method:'POST', headers:{'content-type':'application/x-www-form-urlencoded'}, body});
  assert.equal(r.status, 400);
  assert.equal((await f.store.snapshot()).tickets.length, 1);
});

test('support link cannot be reused or used after expiry', async t => {
  const f = await fixture(t);
  const start = async () => {
    const server = createServer(f.app, f.config);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
  };
  const submit = async (base, link) => fetch(base + '/support', { method:'POST', headers:{'content-type':'application/x-www-form-urlencoded'}, body:new URLSearchParams({name:'Tester',telegramId:'1',category:'other',priority:'normal',subject:'Help',description:'Problem',link}) });
  await f.app.handleUpdate(message('/support'));
  let link = new URL(f.calls.at(-1).args.reply_markup.inline_keyboard[0][0].url).searchParams.get('link');
  assert.equal((await submit(await start(), link)).status, 201);
  await f.store.transaction(s => { s.httpLimits = {}; });
  assert.equal((await submit(await start(), link)).status, 400);
  await f.app.handleUpdate(message('/support', 1, 2));
  link = new URL(f.calls.at(-1).args.reply_markup.inline_keyboard[0][0].url).searchParams.get('link');
  f.advance(31 * 60000);
  await f.store.transaction(s => { s.httpLimits = {}; });
  assert.equal((await submit(await start(), link)).status, 400);
  assert.equal((await f.store.snapshot()).tickets.length, 1);
});

test('reply interrupted by restart is marked unknown and never automatically resent', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => s.tickets.push({ticket_id:'test', verified_telegram_id:'1', replies:[{id:'r',status:'sending',text:'message',attempts:1}]}));
  const reopened = await new Store(f.store.dir).init();
  assert.equal((await reopened.snapshot()).tickets[0].replies[0].status, 'unknown');
  assert.equal(f.calls.length, 0);
});

test('video diagnostics are advisory and failed getFile checks never remove IDs', async t => {
  const f = await fixture(t);
  const matching = 'BAACAgU' + 'A'.repeat(30), other = 'unknown-file';
  assert.equal(legacyPatternMatches(matching), true);
  assert.deepEqual(videoHealth([matching, other]), {total:2, legacy_pattern_matching:1, legacy_pattern_other:1});
  await f.store.transaction(s => { s.videos = [matching, other]; s.progress['1'] = 1; });
  f.app.telegram.call = async (method, args) => { assert.equal(method, 'getFile'); if (args.file_id === other) throw Error('network failure'); return {}; };
  assert.deepEqual((await f.app.checkVideoSample(2)).map(x => x.result), ['accepted','unknown']);
  const state = await f.store.snapshot();
  assert.deepEqual(state.videos, [matching, other]);
  assert.equal(state.progress['1'], 1);
  assert.equal(state.videoCheck.results[1].result, 'unknown');
  await assert.rejects(f.app.checkVideoSample(11), /between/);
});

test('legacy admin actions require a session, methods and CSRF', async t => {
  const f = await fixture(t);
  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  let r = await fetch(base + '/admin/index.php?action=get_stats');
  assert.equal(r.status, 401);
  r = await fetch(base + '/admin/login', { method:'POST', redirect:'manual', headers:{'content-type':'application/x-www-form-urlencoded'}, body:new URLSearchParams({username:f.config.adminUsername,password:f.config.adminPassword}) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  r = await fetch(base + '/admin/api?resource=csrf', {headers:{cookie}});
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const {csrf} = await r.json();
  const get = action => fetch(base + '/admin/index.php?action=' + action, {headers:{cookie}});
  const post = (action, values = {}, csrfValue = csrf) => fetch(base + '/admin/?action=' + action, {method:'POST', headers:{cookie,'content-type':'application/x-www-form-urlencoded','x-csrf-token':csrfValue}, body:new URLSearchParams(values)});
  for (const action of ['clear_logs','update_ticket_status','broadcast_message','reset_user_progress','add_video','delete_video']) assert.equal((await get(action)).status, 405);
  assert.equal((await post('get_stats')).status, 405);
  assert.equal((await post('add_video', {video_id:'v'}, 'wrong')).status, 403);
  assert.equal((await post('add_video', {video_id:'v'}, '')).status, 403);
  assert.equal((await get('does_not_exist')).status, 404);
  assert.deepEqual((await f.store.snapshot()).videos, []);
});

test('legacy admin read and write actions use PHP-shaped results and shared persistence', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => {
    s.videos = ['old','remaining']; s.progress = {'1':1,'2':2}; s.requests = {'1':1,'2':1};
    s.logs = [{message:'old'},{message:'new'}];
    s.tickets = [{ticket_id:'first',status:'open'},{ticket_id:'second',status:'open'}];
  });
  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  let r = await fetch(base + '/admin/login', {method:'POST',redirect:'manual',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({username:f.config.adminUsername,password:f.config.adminPassword})});
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const csrf = (await (await fetch(base + '/admin/api?resource=csrf', {headers:{cookie}})).json()).csrf;
  const get = async action => (await fetch(base + '/admin/index.php?action=' + action, {headers:{cookie}})).json();
  const post = async (action, values = {}) => (await fetch(base + '/admin/index.php?action=' + action, {method:'POST',headers:{cookie,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({csrf,...values})})).json();
  assert.deepEqual(await get('get_stats'), {total_videos:2,total_users:2,average_progress:1.5});
  assert.deepEqual((await get('get_logs')).map(x => x.message), ['new','old']);
  assert.deepEqual((await get('get_support_tickets')).map(x => x.ticket_id), ['second','first']);
  assert.deepEqual(await get('get_videos'), ['old','remaining']);
  assert.equal((await post('add_video', {video_id:'  new  '})).success, true);
  assert.equal((await post('add_video', {video_id:'new'})).success, false);
  assert.equal((await post('delete_video', {video_id:'missing'})).success, false);
  assert.equal((await post('delete_video', {video_id:'old'})).success, true);
  assert.equal((await f.store.snapshot()).progress['2'], 1);
  assert.equal((await post('reset_user_progress', {user_id:'2'})).success, true);
  assert.equal((await post('reset_user_progress', {user_id:'2'})).success, false);
  assert.equal((await post('update_ticket_status', {ticket_id:'missing',status:'resolved'})).success, false);
  assert.equal((await post('update_ticket_status', {ticket_id:'first',status:'unexpected'})).success, false);
  assert.equal((await post('update_ticket_status', {ticket_id:'first',status:'resolved'})).success, true);
  assert.ok((await f.store.snapshot()).tickets[0].resolved_at);
  assert.equal((await post('update_ticket_status', {ticket_id:'first',status:'open'})).success, true);
  assert.equal((await f.store.snapshot()).tickets[0].resolved_at, null);
  assert.equal((await post('broadcast_message', {message:' '})).success, false);
  f.app.telegram.call = async (method, args) => { assert.equal(method, 'sendMessage'); if (args.chat_id === '2') throw Error('offline'); return {}; };
  const broadcast = await post('broadcast_message', {message:'hello'});
  assert.deepEqual([broadcast.success,broadcast.sent,broadcast.failed], [false,1,1]);
  assert.equal((await post('clear_logs')).success, true);
  assert.deepEqual(await get('get_logs'), []);
  assert.deepEqual((await new Store(f.store.dir).init()).state.videos, ['remaining','new']);
});

test('legacy admin action accepts multipart fields with CSRF header', async t => {
  const f = await fixture(t);
  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  let r = await fetch(base + '/admin/login', {method:'POST',redirect:'manual',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({username:f.config.adminUsername,password:f.config.adminPassword})});
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const csrf = (await (await fetch(base + '/admin/api?resource=csrf', {headers:{cookie}})).json()).csrf;
  const formData = new FormData(); formData.append('video_id','multipart-id');
  r = await fetch(base + '/admin/?action=add_video', {method:'POST',headers:{cookie,'x-csrf-token':csrf},body:formData});
  assert.equal((await r.json()).success, true);
  assert.deepEqual((await f.store.snapshot()).videos, ['multipart-id']);
});

test('admin pages expose escaped, contextual controls and preserve the active view after actions', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => {
    s.videos = ['first-video', 'second-video'];
    s.progress['1'] = 1; s.requests['1'] = 3;
    s.logs.push({timestamp:'now',type:'info',message:'<script>bad()</script>'});
    s.tickets.push({ticket_id:'T1',subject:'<script>bad()</script>',name:'Example',telegram_id:'1',category:'other',priority:'normal',description:'Need help',status:'in_progress',created_at:'now',verified_telegram_id:'1',replies:[]});
  });
  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  let r = await fetch(base + '/admin/login', {method:'POST',redirect:'manual',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({username:f.config.adminUsername,password:f.config.adminPassword})});
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const get = view => fetch(base + '/admin?view=' + view, {headers:{cookie}});
  r = await get('users');
  let body = await r.text();
  const csrf = /name="csrf" value="([^"]+)"/.exec(body)[1];
  assert.match(body, /50%/);
  assert.match(body, /name="user_id" value="1"/);
  assert.match(body, /Reset progress/);
  const post = (path, fields = {}) => fetch(base + '/admin/' + path, {method:'POST',redirect:'manual',headers:{cookie,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({csrf,...fields})});
  r = await post('reset-user', {user_id:'1'});
  assert.equal(r.headers.get('location'), '/admin?view=users');
  assert.equal((await f.store.snapshot()).progress['1'], undefined);
  r = await post('reset-user', {user_id:'1'});
  assert.equal(r.status, 400);
  assert.match(await r.text(), /User not found/);
  r = await get('videos'); body = await r.text();
  assert.match(body, /first-video/);
  assert.match(body, /Delete video/);
  r = await post('delete-video', {video_id:'first-video'});
  assert.equal(r.headers.get('location'), '/admin?view=videos');
  r = await get('support'); body = await r.text();
  assert.match(body, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.doesNotMatch(body, /<script>bad/);
  assert.match(body, /value="in_progress" selected/);
  assert.match(body, /Send reply/);
  r = await post('ticket', {ticket_id:'T1',status:'resolved'});
  assert.equal(r.headers.get('location'), '/admin?view=support');
  assert.equal((await f.store.snapshot()).tickets[0].status, 'resolved');
  r = await get('logs'); body = await r.text();
  assert.match(body, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  r = await post('clear-logs');
  assert.equal(r.headers.get('location'), '/admin?view=logs');
  assert.equal((await f.store.snapshot()).logs.length, 0);
  r = await get('tools'); assert.match(await r.text(), /Send broadcast/);
  r = await post('broadcast', {message:'hello'});
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Broadcast sent to 1 users; 0 failed/);
});

test('daily video count persists successful next and random deliveries and reports once', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => { s.videos = ['file-one','file-two']; s.verification['1'] = {verified:true,expires_at:1800000000000}; });
  await f.app.handleUpdate(message('/next',1,1));
  await f.app.handleUpdate(message('/random',1,2));
  f.failVideo(true);
  f.advance(3000);
  await assert.rejects(f.app.handleUpdate(message('/next',1,3)), /send failed/);
  const day = new Date(f.app.clock()).toISOString().slice(0,10);
  assert.equal((await new Store(f.store.dir).init()).state.dailyVideos[day], 2);
  f.config.adminTelegramId = '42';
  await runJobs(f.app);
  await runJobs(f.app);
  const reports = f.calls.filter(c => c.method === 'sendMessage' && c.args.chat_id === '42');
  assert.equal(reports.length, 1);
  assert.match(reports[0].args.text, /Videos delivered today \(UTC\): 2/);
});

test('video update is remembered before a failed confirmation and is not sent again', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => { s.videos = ['one','two']; s.verification['1'] = {verified:true,expires_at:1800000000000}; });
  let videos = 0;
  f.app.telegram.call = async method => {
    if (method === 'sendVideo') { videos++; return {message_id:42}; }
    if (method === 'sendMessage') throw Error('confirmation failed');
    return {};
  };
  await assert.rejects(f.app.handleUpdate(message('/next',1,99)), /confirmation failed/);
  const reopened = await new Store(f.store.dir).init();
  assert.equal(reopened.state.progress['1'], 1);
  assert.ok(reopened.state.updates['99']);
  f.advance(5000);
  await f.app.handleUpdate(message('/next',1,99));
  assert.equal(videos, 1);
  assert.equal((await f.store.snapshot()).progress['1'], 1);
});

test('library edits wait for in-flight video delivery', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => { s.videos = ['one','two']; s.verification['1'] = {verified:true,expires_at:1800000000000}; });
  let release, started;
  const start = new Promise(resolve => { started = resolve; });
  const wait = new Promise(resolve => { release = resolve; });
  f.app.telegram.call = async method => {
    if (method === 'sendVideo') { started(); await wait; return {message_id:1}; }
    return {message_id:2};
  };
  const delivery = f.app.handleUpdate(message('/next',1,1));
  await start;
  const deletion = performAdminAction(f.app, 'delete_video', {video_id:'one'});
  assert.deepEqual((await f.store.snapshot()).videos, ['one','two']);
  release();
  await delivery; await deletion;
  const state = await f.store.snapshot();
  assert.deepEqual(state.videos, ['two']);
  assert.equal(state.progress['1'], 0);
});

test('admin progress reset waits for in-flight delivery to finish', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => { s.videos = ['one']; s.progress['1'] = 0; s.verification['1'] = {verified:true,expires_at:1800000000000}; });
  let release, started;
  const start = new Promise(resolve => { started = resolve; });
  const wait = new Promise(resolve => { release = resolve; });
  f.app.telegram.call = async method => { if (method === 'sendVideo') { started(); await wait; } return {message_id:1}; };
  const delivery = f.app.handleUpdate(message('/next',1,1));
  await start;
  const reset = performAdminAction(f.app, 'reset_user_progress', {user_id:'1'});
  release();
  await delivery;
  assert.equal((await reset).success, true);
  assert.equal((await f.store.snapshot()).progress['1'], undefined);
});

test('verified support confirmation is persisted, recoverable and retryable; anonymous IDs are not messaged', async t => {
  const f = await fixture(t);
  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  await f.app.handleUpdate(message('/support'));
  const link = new URL(f.calls.at(-1).args.reply_markup.inline_keyboard[0][0].url);
  let fail = true;
  f.app.telegram.call = async (method, args) => { f.calls.push({method,args}); if (fail) throw Error('offline'); return {message_id:9}; };
  let r = await fetch(base + '/support', {method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({name:'Tester',telegramId:'1',category:'other',priority:'normal',subject:'Help',description:'Problem',link:link.searchParams.get('link')})});
  assert.equal(r.status,201);
  assert.match(await r.text(), /could not be confirmed/);
  let ticket = (await new Store(f.store.dir).init()).state.tickets[0];
  assert.equal(ticket.notifications.user.status,'failed');
  r = await fetch(base + '/admin/retry-notification', {method:'POST',redirect:'manual',headers:{'content-type':'application/x-www-form-urlencoded'},body:'ticket_id=bad'});
  assert.equal(r.status,303);
  r = await fetch(base + '/admin/login', {method:'POST',redirect:'manual',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({username:f.config.adminUsername,password:f.config.adminPassword})});
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const csrf = (await (await fetch(base + '/admin/api?resource=csrf',{headers:{cookie}})).json()).csrf;
  r = await fetch(base + '/admin/retry-notification', {method:'POST',headers:{cookie,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({csrf:'bad',ticket_id:ticket.ticket_id,kind:'user'})});
  assert.equal(r.status,403);
  fail = false;
  r = await fetch(base + '/admin/retry-notification', {method:'POST',headers:{cookie,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({csrf,ticket_id:ticket.ticket_id,kind:'user'})});
  assert.equal(r.status,200);
  ticket = (await f.store.snapshot()).tickets[0];
  assert.equal(ticket.notifications.user.status,'sent');
  assert.equal(ticket.notifications.user.attempts,2);
  assert.equal(f.calls.at(-1).args.chat_id,'1');
  await f.store.transaction(s => { s.tickets.push({ticket_id:'anonymous',telegram_id:'2',notifications:{user:{recipient:'2',status:'pending',attempts:0}}}); });
  await assert.rejects(f.app.deliverTicketNotification('anonymous','user'), /verified/);
  await f.store.transaction(s => { s.tickets[0].notifications.user.status = 'sending'; });
  assert.equal((await new Store(f.store.dir).init()).state.tickets[0].notifications.user.status,'unknown');
});

test('broadcast partial delivery persists and interrupted recipients require explicit authorized retry', async t => {
  const f = await fixture(t);
  await f.store.transaction(s => { s.requests = {'1':1,'2':1}; });
  let fail = true;
  f.app.telegram.call = async (method,args) => { f.calls.push({method,args}); if (fail && args.chat_id === '2') throw Error('offline'); return {message_id:1}; };
  const result = await performAdminAction(f.app,'broadcast_message',{message:'hello'});
  assert.deepEqual([result.sent,result.failed],[1,1]);
  let saved = (await new Store(f.store.dir).init()).state.broadcasts[0];
  assert.deepEqual(saved.recipients.map(r => r.status),['sent','failed']);
  await f.store.transaction(s => { s.broadcasts[0].recipients[1].status = 'sending'; });
  const reopened = await new Store(f.store.dir).init();
  assert.equal(reopened.state.broadcasts[0].recipients[1].status,'unknown');
  const restarted = new App(reopened, f.app.telegram, f.app.shortener, f.config, f.app.clock);
  const server = createServer(restarted,f.config);
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  let response = await fetch(base + '/admin/login',{method:'POST',redirect:'manual',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({username:f.config.adminUsername,password:f.config.adminPassword})});
  const cookie = response.headers.get('set-cookie').split(';')[0];
  const csrf = (await (await fetch(base + '/admin/api?resource=csrf',{headers:{cookie}})).json()).csrf;
  response = await fetch(base + '/admin?view=tools',{headers:{cookie}});
  assert.match(await response.text(), /Retry recipient/);
  const retry = (tokenValue) => fetch(base + '/admin/retry-broadcast',{method:'POST',headers:{cookie,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({csrf:tokenValue,broadcast_id:result.broadcast_id,user_id:'2'})});
  response = await retry('bad'); assert.equal(response.status,403);
  fail = false;
  response = await retry(csrf); assert.equal(response.status,200);
  saved = (await reopened.snapshot()).broadcasts[0];
  assert.equal(saved.recipients[1].status,'sent');
  assert.equal(saved.recipients[1].attempts,2);
  response = await retry(csrf); assert.equal(response.status,400);
});

test('verification link GET does not activate access until an explicit valid POST', async t => {
  const f = await fixture(t);
  const demoToken = 'f'.repeat(32);
  await f.store.transaction(s => {
    s.videos = ['video-one'];
    s.playAccess['1'] = { free_used: 3, pass_started_at: 0, pass_expires_at: 0, pass_used: 0 };
    s.playLinks[demoToken] = { video_id: 'video-one', channel_id: '-1001', expires_at: 1800000000000 };
  });
  await f.app.handleUpdate(message(`/start play_${demoToken}`, 1, 1));
  const prompt = f.calls.filter(c => c.method === 'sendMessage').at(-1);
  const link = new URL(prompt.args.reply_markup.inline_keyboard[0][0].url);
  assert.equal(link.pathname, '/verification');
  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  let r = await fetch(base + link.pathname + link.search);
  assert.equal(r.status,200);
  assert.equal(r.headers.get('cache-control'),'no-store');
  assert.match(await r.text(), /Confirm GP Links verification/);
  assert.equal(await f.app.verified('1'),false);
  r = await fetch(base + '/verification',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({user:'1',token:'wrong'})});
  assert.equal(r.status,403);
  assert.equal(await f.app.verified('1'),false);
  r = await fetch(base + '/verification',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({user:link.searchParams.get('user'),token:link.searchParams.get('token')})});
  assert.equal(r.status,200);
  assert.equal(await f.app.verified('1'),true);
  r = await fetch(base + '/verification',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({user:link.searchParams.get('user'),token:link.searchParams.get('token')})});
  assert.equal(r.status,403);
});

test('health is non-sensitive liveness and malformed webhook bodies return client errors', async t => {
  const f = await fixture(t);
  const server = createServer(f.app, f.config);
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  let r = await fetch(base + '/healthz');
  assert.deepEqual(await r.json(), {status:'ok'});
  const headers = {'content-type':'application/json','x-telegram-bot-api-secret-token':f.config.webhookSecret};
  r = await fetch(base + '/webhook',{method:'POST',headers,body:'{'});
  assert.equal(r.status,400);
  r = await fetch(base + '/webhook',{method:'POST',headers,body:'[]'});
  assert.equal(r.status,400);
  r = await fetch(base + '/webhook',{method:'POST',headers,body:JSON.stringify({payload:'x'.repeat(66000)})});
  assert.equal(r.status,413);
  r = await fetch(base + '/webhook',{method:'POST',headers:{'content-type':'text/plain','x-telegram-bot-api-secret-token':f.config.webhookSecret},body:'unsupported'});
  assert.equal(r.status,415);
  assert.equal(f.calls.length,0);
});
