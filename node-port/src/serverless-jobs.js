export async function runServerlessJobs(app) {
  return app.store.withLock('cron', async () => {
    // A small batch avoids serverless execution time limits; the scheduler must repeat.
    await app.processQueue(2);
    const now = app.clock(), wall = Date.now(), date = new Date(now).toISOString().slice(0,10);
    await app.store.transaction(s => {
      for (const group of ['verification','premium','supportLinks']) for (const [id, v] of Object.entries(s[group])) if (v.expires_at <= now) delete s[group][id];
      app.purgeDueDeletions(s, now);
      for (const [key, time] of Object.entries(s.rates)) if (time < now - 86400000) delete s.rates[key];
      for (const [id, session] of Object.entries(s.adminSessions)) if (session.expires <= wall) delete s.adminSessions[id];
      for (const [key, value] of Object.entries(s.httpLimits)) {
        if (typeof value === 'number' && value < wall - 86400000) delete s.httpLimits[key];
        else if (Array.isArray(value) && value.every(t => t < wall - 900000)) delete s.httpLimits[key];
      }
      // A function cannot run beyond the configured duration. Mark old in-flight
      // sends uncertain; never automatically repeat an external message.
      const stale = wall - 5 * 60000;
      const recover = item => {
        if (item.status === 'sending' && Date.parse(item.last_attempt_at || '') < stale) item.status = 'unknown';
      };
      for (const ticket of s.tickets) {
        for (const reply of ticket.replies || []) recover(reply);
        for (const notice of Object.values(ticket.notifications || {})) recover(notice);
      }
      for (const broadcast of s.broadcasts) for (const recipient of broadcast.recipients) recover(recipient);
      const cutoff = new Date(now - 31 * 86400000).toISOString().slice(0,10);
      for (const day of Object.keys(s.dailyVideos)) if (day < cutoff) delete s.dailyVideos[day];
      s.logs = s.logs.slice(-1000);
    });
    const s = await app.store.snapshot();
    if (app.config.adminTelegramId && new Date(now).getUTCHours() >= 9 && s.jobs.daily !== date) {
      await app.telegram.call('sendMessage', { chat_id: app.config.adminTelegramId, text: `Daily statistics: ${s.videos.length} videos, ${Object.keys(s.requests).length} users. Videos delivered today (UTC): ${s.dailyVideos[date] || 0}.` });
      await app.store.transaction(state => { state.jobs.daily = date; });
    }
  });
}
