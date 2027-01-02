import fs from 'node:fs/promises';
import path from 'node:path';

export const initialState = () => ({
  videos: [], progress: {}, requests: {}, verification: {}, premium: {}, playAccess: {}, premiumPlans: {}, botAdmins: {}, users: {}, deletions: {}, membershipPending: {}, membershipRequests: {},
  tickets: [], supportLinks: {}, broadcasts: [], queue: [], logs: [], rates: {}, jobs: {}, updates: {}, dailyVideos: {}, adminSessions: {}, httpLimits: {},
  channels: [], videoMeta: {}, videoLinks: {}, activeVideo: '', activeMessages: {}, playLinks: {},
  channelPosts: {}, controlPosts: {}, pending: {}, membershipChannels: []
});
const records = ['progress','requests','verification','premium','playAccess','premiumPlans','botAdmins','users','deletions','membershipPending','membershipRequests','supportLinks','rates','jobs','updates','dailyVideos','adminSessions','httpLimits','videoMeta','videoLinks','activeMessages','playLinks','channelPosts','controlPosts','pending'];
const arrays = ['videos','tickets','broadcasts','queue','logs','channels','membershipChannels'];
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
const identifier = value => (typeof value === 'string' && value.length > 0) || (Number.isSafeInteger(value));
export function validateState(state) {
  if (!isRecord(state)) throw new Error('Invalid state: expected an object');
  for (const name of records) if (name in state && !isRecord(state[name])) throw new Error(`Invalid state field: ${name}`);
  for (const name of arrays) if (name in state && !Array.isArray(state[name])) throw new Error(`Invalid state field: ${name}`);
  if (state.tickets && state.tickets.some(t => !isRecord(t) || (t.replies != null && (!Array.isArray(t.replies) || t.replies.some(r => !isRecord(r)))) || (t.notifications != null && (!isRecord(t.notifications) || Object.values(t.notifications).some(n => !isRecord(n)))))) throw new Error('Invalid state field: tickets');
  if (state.broadcasts && state.broadcasts.some(b => !isRecord(b) || !Array.isArray(b.recipients) || b.recipients.some(r => !isRecord(r)))) throw new Error('Invalid state field: broadcasts');
  if (state.videos && state.videos.some(v => typeof v !== 'string' || !v)) throw new Error('Invalid state field: videos');
  if (state.channels && state.channels.some(c => !isRecord(c) || typeof c.id !== 'string' || !c.id)) throw new Error('Invalid state field: channels');
  if (state.membershipChannels && state.membershipChannels.some(c => !isRecord(c) || typeof c.id !== 'string' || !c.id ||
    typeof c.join_url !== 'string' || !/^https:\/\//i.test(c.join_url) || (c.active != null && typeof c.active !== 'boolean'))) throw new Error('Invalid state field: membershipChannels');
  if (state.videoMeta && Object.values(state.videoMeta).some(v => !isRecord(v))) throw new Error('Invalid state field: videoMeta');
  if (state.videoLinks && Object.values(state.videoLinks).some(v => typeof v !== 'string')) throw new Error('Invalid state field: videoLinks');
  if (state.activeMessages && Object.values(state.activeMessages).some(v => !isRecord(v))) throw new Error('Invalid state field: activeMessages');
  if (state.playLinks && Object.values(state.playLinks).some(v => !isRecord(v) || !Number.isFinite(v.expires_at))) throw new Error('Invalid state field: playLinks');
  if (state.channelPosts && Object.values(state.channelPosts).some(v => !Array.isArray(v))) throw new Error('Invalid state field: channelPosts');
  if (state.controlPosts && Object.values(state.controlPosts).some(v => !isRecord(v))) throw new Error('Invalid state field: controlPosts');
  if (state.pending && Object.values(state.pending).some(v => !isRecord(v))) throw new Error('Invalid state field: pending');
  if (state.activeVideo != null && typeof state.activeVideo !== 'string') throw new Error('Invalid state field: activeVideo');
  for (const name of ['progress','requests','dailyVideos']) {
    if (state[name] && Object.values(state[name]).some(v => !count(v))) throw new Error(`Invalid state field: ${name}`);
  }
  if (state.playAccess && Object.values(state.playAccess).some(v => !isRecord(v) ||
    (v.free_used != null && !count(v.free_used)) || (v.pass_used != null && !count(v.pass_used)) ||
    (v.pass_started_at != null && !Number.isFinite(v.pass_started_at)) || (v.pass_expires_at != null && !Number.isFinite(v.pass_expires_at)) ||
    (v.passes != null && !count(v.passes)))) throw new Error('Invalid state field: playAccess');
  if (Object.entries(state.botAdmins || {}).some(([id, value]) => !/^[1-9]\d{0,19}$/.test(id) || value !== true)) throw new Error('Invalid state field: botAdmins');
  if (Object.entries(state.premiumPlans || {}).some(([id, plan]) => !/^[1-9]\d{0,19}$/.test(id) || !isRecord(plan) ||
    !count(plan.limit) || !plan.limit || !count(plan.used) || !Number.isFinite(plan.expires_at))) throw new Error('Invalid state field: premiumPlans');
  if (state.users && Object.values(state.users).some(v => !isRecord(v) ||
    (v.name != null && typeof v.name !== 'string') || (v.username != null && typeof v.username !== 'string') ||
    (v.first_seen != null && typeof v.first_seen !== 'string') || (v.last_seen != null && typeof v.last_seen !== 'string') ||
    (v.membership_ok != null && typeof v.membership_ok !== 'boolean') ||
    (v.membership_checked_at != null && typeof v.membership_checked_at !== 'string'))) throw new Error('Invalid state field: users');
  if (state.deletions && Object.values(state.deletions).some(v => !isRecord(v) || Object.values(v).some(t => !Number.isFinite(t)))) throw new Error('Invalid state field: deletions');
  if (state.membershipPending && Object.values(state.membershipPending).some(v => !isRecord(v) ||
    typeof v.action !== 'string' || !/^[a-z_]{1,40}$/.test(v.action) ||
    (v.play_token != null && (typeof v.play_token !== 'string' || !/^[a-f0-9]{16,64}$/.test(v.play_token))) ||
    !Number.isFinite(v.expires_at))) throw new Error('Invalid state field: membershipPending');
  if (state.membershipRequests && Object.values(state.membershipRequests).some(v => !isRecord(v) ||
    Object.values(v).some(t => !Number.isFinite(t)))) throw new Error('Invalid state field: membershipRequests');
  if (state.queue && state.queue.some(q => !isRecord(q) || typeof q.id !== 'string' || !q.id || !identifier(q.chat_id) || !identifier(q.message_id) || !Number.isFinite(q.delete_time) || !count(q.attempts))) throw new Error('Invalid state field: queue');
  for (const name of ['verification','premium','supportLinks']) {
    if (state[name] && Object.values(state[name]).some(v => !isRecord(v) || !Number.isFinite(v.expires_at))) throw new Error(`Invalid state field: ${name}`);
  }
  if (state.logs && state.logs.some(log => !isRecord(log))) throw new Error('Invalid state field: logs');
}

// One process owns this store. Operations, including disk commits, are serialized.
export class Store {
  constructor(dir) { this.dir = path.resolve(dir); this.file = path.join(this.dir, 'state.json'); this.chain = Promise.resolve(); }
  async init() {
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, 'utf8'));
      validateState(parsed);
      this.state = { ...initialState(), ...parsed };
    }
    catch (e) { if (e.code !== 'ENOENT') throw e; this.state = initialState(); await this.write(); }
    // A process may have died after Telegram accepted a reply but before recording it.
    let changed = false;
    for (const ticket of this.state.tickets) for (const reply of ticket.replies || []) {
      if (reply.status === 'sending') { reply.status = 'unknown'; changed = true; }
    }
    for (const ticket of this.state.tickets) for (const notification of Object.values(ticket.notifications || {})) {
      if (notification.status === 'sending') { notification.status = 'unknown'; changed = true; }
    }
    for (const broadcast of this.state.broadcasts) for (const recipient of broadcast.recipients) {
      if (recipient.status === 'sending') { recipient.status = 'unknown'; changed = true; }
    }
    if (changed) await this.write();
    return this;
  }
  async write() {
    const tmp = `${this.file}.${process.pid}.tmp`;
    validateState(this.state);
    const file = await fs.open(tmp, 'w', 0o600);
    try { await file.writeFile(JSON.stringify(this.state, null, 2)); await file.sync(); }
    finally { await file.close(); }
    await fs.rename(tmp, this.file);
  }
  transaction(fn) {
    const operation = this.chain.then(async () => {
      const previous = structuredClone(this.state);
      try { const result = await fn(this.state); await this.write(); return result; }
      catch (e) { this.state = previous; throw e; }
    });
    this.chain = operation.catch(() => {});
    return operation;
  }
  async putBlob(id, mime, data) {
    if (!/^[a-f0-9]{16,64}$/.test(id)) throw new Error('Invalid blob id');
    const dir = path.join(this.dir, 'blobs');
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.writeFile(path.join(dir, `${id}.json`), JSON.stringify({ mime, data: Buffer.from(data).toString('base64') }), { mode: 0o600 });
  }
  async getBlob(id) {
    if (!/^[a-f0-9]{16,64}$/.test(id)) return null;
    try {
      const parsed = JSON.parse(await fs.readFile(path.join(this.dir, 'blobs', `${id}.json`), 'utf8'));
      return { mime: parsed.mime, data: Buffer.from(parsed.data, 'base64') };
    } catch { return null; }
  }
  async deleteUploadBlobs(ids = []) {
    const dir = path.join(this.dir, 'blobs');
    const files = await fs.readdir(dir).catch(e => { if (e.code === 'ENOENT') return []; throw e; });
    const selected = new Set(ids);
    for (const file of files) {
      if (!/^[a-f0-9]{16,64}\.json$/.test(file)) continue;
      const id = file.slice(0, -5), fullPath = path.join(dir, file);
      try {
        if (!selected.has(id) && Date.now() - (await fs.stat(fullPath)).mtimeMs < 86400000) continue;
        const blob = await this.getBlob(id);
        if (blob?.mime === 'application/octet-stream' || blob?.mime === 'application/json') await fs.unlink(fullPath);
      } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
  }
  async snapshot() { await this.chain; return structuredClone(this.state); }
}
