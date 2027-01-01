import fs from 'node:fs/promises';
import path from 'node:path';

export async function runJobs(app) {
  await app.processQueue();
  const now = app.clock(), date = new Date(now).toISOString().slice(0, 10);
  await app.store.transaction(s => {
    for (const group of ['verification','premium']) for (const [id, v] of Object.entries(s[group])) if (v.expires_at <= now || (group === 'verification' && v.used_at)) delete s[group][id];
    for (const [key, time] of Object.entries(s.rates)) if (time < now - 86400000) delete s.rates[key];
    for (const [user, link] of Object.entries(s.supportLinks)) if (link.expires_at <= now) delete s.supportLinks[user];
    app.purgeDueDeletions(s, now);
    const wallNow = Date.now();
    for (const [id, session] of Object.entries(s.adminSessions)) if (session.expires <= wallNow) delete s.adminSessions[id];
    for (const [key, value] of Object.entries(s.httpLimits)) {
      if (typeof value === 'number' && value < wallNow - 86400000) delete s.httpLimits[key];
      else if (Array.isArray(value) && value.every(t => t < wallNow - 900000)) delete s.httpLimits[key];
    }
    const dailyCutoff = new Date(now - 31 * 86400000).toISOString().slice(0, 10);
    for (const day of Object.keys(s.dailyVideos)) if (day < dailyCutoff) delete s.dailyVideos[day];
    s.logs = s.logs.slice(-1000);
  });
  let state = await app.store.snapshot();
  if (state.jobs.backup !== date) {
    const dir = path.join(app.store.dir, 'backups');
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    // Snapshot includes progress, tickets, queue and all other state.
    const backup = path.join(dir, `${date}.json`), tmp = `${backup}.${process.pid}.tmp`;
    const file = await fs.open(tmp, 'w', 0o600);
    try { await file.writeFile(JSON.stringify(state, null, 2)); await file.sync(); }
    finally { await file.close(); }
    await fs.rename(tmp, backup);
    const cutoff = new Date(now - 7 * 86400000).toISOString().slice(0, 10);
    for (const f of await fs.readdir(dir)) if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) < cutoff) await fs.unlink(path.join(dir, f));
    await app.store.transaction(s => { s.jobs.backup = date; });
  }
  state = await app.store.snapshot();
  if (app.config.adminTelegramId && new Date(now).getUTCHours() >= 9 && state.jobs.daily !== date) {
    const stats = `Daily statistics: ${state.videos.length} videos, ${Object.keys(state.requests).length} users. Videos delivered today (UTC): ${state.dailyVideos[date] || 0}.`;
    await app.telegram.call('sendMessage', { chat_id: app.config.adminTelegramId, text: stats });
    await app.store.transaction(s => { s.jobs.daily = date; });
  }
}
