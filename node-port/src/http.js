import http from 'node:http';
import { token, equal, escapeHtml as esc } from './services.js';
import { videoHealth } from './video-health.js';
import { legacyStats, readActions, writeActions, readAdminAction, performAdminAction } from './admin-actions.js';
import { renderAdminPage } from './admin-ui.js';
import { renderPublicPage, renderMessagePage } from './public-ui.js';
import { renderTextThumbnail } from './thumbnails.js';
import { performSupportMiniAction } from './support-mini-app.js';
import { FREE_DEMO_VIDEOS, PASS_VIDEO_LIMIT, channelPostRevision, videoLibraryRevision } from './app.js';

const field = (name, placeholder, type = 'text') => `<input name="${name}" type="${type}" placeholder="${placeholder}" required>`;
const USER_ID = /^\d{1,20}$/;
function knownUserIds(s, owner) {
  const ids = new Set();
  const add = value => { const id = String(value ?? ''); if (USER_ID.test(id)) ids.add(id); };
  add(owner);
  for (const name of ['users','progress','requests','playAccess','verification','premium','supportLinks','premiumPlans','botAdmins']) {
    for (const id of Object.keys(s[name] || {})) add(id);
  }
  for (const ticket of s.tickets || []) add(ticket?.verified_telegram_id);
  return [...ids];
}
function adminUserEntries(app, s) {
  const ticketsByUser = new Map();
  for (const ticket of s.tickets || []) {
    const id = String(ticket?.verified_telegram_id || '');
    if (USER_ID.test(id) && !ticketsByUser.has(id)) ticketsByUser.set(id, ticket);
  }
  const entries = knownUserIds(s, app.config.adminTelegramId).map(id => {
    const profile = s.users?.[id] || {};
    const verification = s.verification?.[id] || {};
    const premium = s.premium?.[id] || {};
    const ticket = ticketsByUser.get(id);
    const raw = s.playAccess?.[id] || {};
    const access = app.playAccessState(s, id);
    const totalVideos = s.videos.length;
    const progress = Number(s.progress?.[id] || 0);
    const freeUsed = Math.min(FREE_DEMO_VIDEOS, Number(raw.free_used || 0));
    const passUsed = Number(raw.pass_used || 0);
    return {
      id,
      name: profile.name || verification.user_name || premium.user_name || ticket?.name || '',
      username: profile.username || '',
      status: access.allowed ? access.mode : (access.reason || 'free_exhausted'),
      owner: id === String(app.config.adminTelegramId),
      bot_admin: s.botAdmins?.[id] === true,
      premium_plan: s.premiumPlans?.[id] ? {
        limit: s.premiumPlans[id].limit, used: s.premiumPlans[id].used, expires_at: s.premiumPlans[id].expires_at
      } : null,
      free_used: freeUsed,
      free_limit: FREE_DEMO_VIDEOS,
      free_remaining: Math.max(0, FREE_DEMO_VIDEOS - freeUsed),
      pass_used: passUsed,
      pass_limit: PASS_VIDEO_LIMIT,
      pass_remaining: access.allowed && access.mode === 'pass' ? access.remaining : Math.max(0, PASS_VIDEO_LIMIT - passUsed),
      pass_started_at: Number(raw.pass_started_at || 0) || null,
      pass_expires_at: Number(raw.pass_expires_at || 0) || null,
      passes: Number(raw.passes || 0),
      progress,
      total_videos: totalVideos,
      percentage: totalVideos ? Math.min(100, Math.round((progress / totalVideos) * 10000) / 100) : 0,
      requests: Number(s.requests?.[id] || 0),
      membership_ok: typeof profile.membership_ok === 'boolean' ? profile.membership_ok : null,
      membership_checked_at: profile.membership_checked_at || null,
      first_seen: profile.first_seen || (Number.isFinite(verification.created_at) ? new Date(verification.created_at).toISOString() : null) ||
        (Number.isFinite(premium.created_at) ? new Date(premium.created_at).toISOString() : null) || (typeof ticket?.created_at === 'string' ? ticket.created_at : null),
      last_seen: profile.last_seen || null,
      has_progress: Object.hasOwn(s.progress || {}, id)
    };
  });
  entries.sort((a, b) => {
    const at = Date.parse(a.last_seen || '') || 0, bt = Date.parse(b.last_seen || '') || 0;
    if (bt !== at) return bt - at;
    if (b.requests !== a.requests) return b.requests - a.requests;
    return Number(a.id) - Number(b.id);
  });
  const summary = { total: entries.length, free: 0, pass: 0, free_exhausted: 0, pass_complete: 0, pass_expired: 0, members: 0, unknown_membership: 0 };
  for (const entry of entries) {
    if (Object.hasOwn(summary, entry.status)) summary[entry.status]++;
    if (entry.membership_ok === true) summary.members++;
    else if (entry.membership_ok === null) summary.unknown_membership++;
  }
  return { entries, summary };
}
class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const readBody = async (req, limit = 65536) => {
  let size = 0, chunks = [];
  if (Number(req.headers['content-length']) > limit) throw new RequestError(413, 'Request too large');
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body !== 'object' || Array.isArray(req.body) || Buffer.isBuffer(req.body)) throw new RequestError(400, 'Expected a parsed object');
    if (Buffer.byteLength(JSON.stringify(req.body)) > limit) throw new RequestError(413, 'Request too large');
    return req.body;
  }
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw new RequestError(413, 'Request too large'); chunks.push(chunk); }
  const buffer = Buffer.concat(chunks), type = req.headers['content-type'] || '';
  if (type.startsWith('multipart/form-data')) {
    let formData;
    try { formData = await new Request('http://localhost/', { method: 'POST', headers: { 'content-type': type }, body: buffer }).formData(); }
    catch { throw new RequestError(400, 'Invalid multipart form'); }
    const result = Object.create(null);
    for (const [key, value] of formData) {
      if (typeof value !== 'string' || Object.hasOwn(result, key)) throw new RequestError(400, 'Invalid form data');
      result[key] = value;
    }
    return result;
  }
  const raw = buffer.toString();
  if (!type && !raw) return {};
  if (type.includes('application/json')) {
    let value;
    try { value = JSON.parse(raw || '{}'); } catch { throw new RequestError(400, 'Invalid JSON'); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RequestError(400, 'Expected a JSON object');
    return value;
  }
  if (!type.startsWith('application/x-www-form-urlencoded')) throw new RequestError(415, 'Unsupported content type');
  return Object.fromEntries(new URLSearchParams(raw));
};
const json = (res, status, obj) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
const html = (res, status, title, body) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }); res.end(body); };
const redirect = (res, url) => { res.writeHead(303, { location: url }); res.end(); };

export function createServer(app, config) {
  return http.createServer(async (req, res) => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    const cookie = /(?:^|;\s*)sid=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
    const ip = req.socket?.remoteAddress || 'unknown';
    try {
      const url = new URL(req.url, config.baseUrl);
      const session = cookie ? (await app.store.snapshot()).adminSessions[cookie] : null;
      const validSession = session && session.expires > Date.now() ? session : null;

      if (url.pathname === '/healthz' && req.method === 'GET') return json(res, 200, { status: 'ok' });

      const thumbMatch = /^\/thumb\/([a-f0-9]{16,64})$/.exec(url.pathname);
      if (thumbMatch && req.method === 'GET') {
        const blob = await app.store.getBlob(thumbMatch[1]).catch(() => null);
        if (!blob || !['image/png', 'image/jpeg', 'image/webp'].includes(blob.mime)) return json(res, 404, { error: 'Not found' });
        res.setHeader('cache-control', 'public, max-age=31536000, immutable');
        res.setHeader('content-type', blob.mime);
        res.setHeader('content-length', String(blob.data.length));
        res.writeHead(200);
        return res.end(blob.data);
      }

      if (url.pathname === '/webhook' && req.method === 'POST') {
        if (!equal(req.headers['x-telegram-bot-api-secret-token'], config.webhookSecret)) return json(res, 403, { error: 'Forbidden' });
        const update = await readBody(req);
        await app.handleUpdate(update);
        return json(res, 200, { ok: true });
      }

      if (url.pathname === '/verification' && req.method === 'GET') {
        const user = url.searchParams.get('user'), raw = url.searchParams.get('token');
        const ok = await app.canVerify(user, raw);
        return html(res, ok ? 200 : 403, 'Verification', ok
          ? renderPublicPage({ title: 'Verification', body: `<div class="card-head"><h1>Confirm GP Links verification</h1><p class="sub">Confirm to unlock 20 videos in the bot for 3 hours. This link is single-use and a bearer credential; do not share it.</p></div><div class="card-body"><form method="post" action="/verification"><input type="hidden" name="user" value="${esc(user)}"><input type="hidden" name="token" value="${esc(raw)}"><button>Confirm verification</button></form></div>` })
          : renderMessagePage({ title: 'Verification', heading: 'Invalid or expired link', message: 'Request a new link in the bot.', ok: false, linkUrl: `https://t.me/${esc(config.botUsername)}` }));
      }
      if (url.pathname === '/verification' && req.method === 'POST') {
        const b = await readBody(req);
        const ok = await app.verify(b.user, b.token);
        return html(res, ok ? 200 : 403, 'Verification', ok
          ? renderMessagePage({ title: 'Verification', heading: 'Verification complete', message: '20 videos are unlocked for 3 hours. Return to the bot and tap Check verification to continue.', ok: true, linkUrl: `https://t.me/${esc(config.botUsername)}` })
          : renderMessagePage({ title: 'Verification', heading: 'Invalid or expired link', message: 'Request a new link in the bot.', ok: false, linkUrl: `https://t.me/${esc(config.botUsername)}` }));
      }
      if (url.pathname === '/premium' && req.method === 'GET') {
        const s = await app.store.snapshot(), p = s.premium[url.searchParams.get('user')];
        const ok = p && p.expires_at > app.clock() && equal(p.token, url.searchParams.get('token'));
        return html(res, ok ? 200 : 403, 'Premium', ok
          ? renderMessagePage({ title: 'Premium', heading: 'Premium access active', message: `Welcome ${esc(p.user_name)}. Expires ${esc(new Date(p.expires_at).toISOString())}.`, ok: true })
          : renderMessagePage({ title: 'Premium', heading: 'Invalid or expired link', message: 'Request a new link in the bot.', ok: false, linkUrl: `https://t.me/${esc(config.botUsername)}` }));
      }
      if (config.supportMiniAppName && url.pathname === '/internal/telegram-support' && req.method === 'POST') {
        const [status, result] = await performSupportMiniAction(app, await readBody(req, 16384));
        return json(res, status, result);
      }
      if (config.supportMiniAppName && url.pathname === '/support') {
        return json(res, 410, { error: 'Open Support inside the Telegram bot.' });
      }
      if (url.pathname === '/support' && req.method === 'GET') {
        const sel = (name, options, current) => `<select name="${name}">${options.map(o => `<option value="${o}"${o === current ? ' selected' : ''}>${o.replace(/_/g, ' ')}</option>`).join('')}</select>`;
        return html(res, 200, 'Support', renderPublicPage({
          title: 'Support', wide: true,
          body: `<div class="card-head"><span class="pill">💬 Support</span><h1>Open a support ticket</h1><p class="sub">Tell us what happened and our team will reply in Telegram. Do not submit passwords or secrets.</p></div>
<div class="card-body"><form method="post" action="/support">
<input type="hidden" name="link" value="${esc(url.searchParams.get('link') || '')}">
<div class="grid2"><div class="field"><label>Name</label><input name="name" placeholder="Name" value="${esc(url.searchParams.get('name') || '')}" required></div><div class="field"><label>Telegram ID</label><input name="telegramId" placeholder="Telegram ID" value="${esc(url.searchParams.get('user_id') || '')}" required></div></div>
<div class="field"><label>Email <span style="text-transform:none;font-weight:400">(optional)</span></label><input name="email" type="email" placeholder="you@example.com"></div>
<div class="grid2"><div class="field"><label>Category</label>${sel('category', ['technical_issues','channel','video','other'], 'technical_issues')}</div><div class="field"><label>Priority</label>${sel('priority', ['normal','low','high'], 'normal')}</div></div>
<div class="field"><label>Subject</label><input name="subject" placeholder="Short summary" required></div>
<div class="field"><label>Description</label><textarea name="description" placeholder="Describe the issue in detail" required></textarea></div>
<button type="submit">Submit ticket</button>
</form><p class="note">Only tickets opened from a private bot support link can receive Telegram replies. Links are single-use and expire in 30 minutes.</p></div>`
        }));
      }
      if (url.pathname === '/support' && req.method === 'POST') {
        const now = Date.now();
        const allowed = await app.store.transaction(s => {
          const key = `support:${ip}`, prior = s.httpLimits[key] || 0;
          if (now - prior < 10000) return false;
          s.httpLimits[key] = now; return true;
        });
        if (!allowed) return json(res, 429, { error: 'Please wait' });
        const b = await readBody(req);
        if (!['name','telegramId','category','priority','subject','description'].every(k => typeof b[k] === 'string' && b[k].trim() && b[k].length <= 4000) || !/^\d+$/.test(b.telegramId) || (b.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email))) return json(res, 400, { error: 'Invalid ticket' });
        const ticket = { ticket_id: `TKT-${token().slice(0,12)}`, name: b.name.trim(), telegram_id: b.telegramId, email: b.email || '', category: b.category, priority: b.priority, subject: b.subject.trim(), description: b.description.trim(), created_at: new Date().toISOString(), status: 'open', admin_notes: '', resolved_at: null };
        const saved = await app.store.transaction(s => {
          if (b.link) {
            const link = s.supportLinks[b.telegramId];
            if (!link || link.expires_at <= app.clock() || !equal(link.token, b.link)) return false;
            ticket.verified_telegram_id = b.telegramId;
            delete s.supportLinks[b.telegramId];
          }
          ticket.notifications = {};
          if (ticket.verified_telegram_id) ticket.notifications.user = { recipient: ticket.verified_telegram_id, status: 'pending', attempts: 0 };
          if (config.adminTelegramId) ticket.notifications.admin = { recipient: config.adminTelegramId, status: 'pending', attempts: 0 };
          s.tickets.push(ticket); return true;
        });
        if (!saved) return json(res, 400, { error: 'Invalid, expired, used or mismatched support link' });
        let confirmation = '';
        for (const kind of Object.keys(ticket.notifications)) {
          try {
            const status = await app.deliverTicketNotification(ticket.ticket_id, kind);
            if (kind === 'user') confirmation = status === 'sent' ? 'A Telegram confirmation was sent.' : 'Telegram confirmation could not be confirmed; your ticket is saved.';
          } catch { if (kind === 'user') confirmation = 'Telegram confirmation could not be confirmed; your ticket is saved.'; }
        }
        return html(res, 201, 'Ticket created', renderMessagePage({ title: 'Ticket created', heading: 'Ticket created', message: `Your reference: <code>${esc(ticket.ticket_id)}</code><br>${esc(confirmation)}`, ok: true, linkUrl: `https://t.me/${esc(config.botUsername)}` }));
      }

      // Admin login
      if (url.pathname === '/admin/login' && req.method === 'GET') return html(res, 200, 'Admin login', renderPublicPage({ title: 'Admin login', body: `<div class="card-head"><span class="pill">🔐 Admin</span><h1>Sign in to admin panel</h1><p class="sub">Manage videos, channels, users and support.</p></div><div class="card-body"><form method="post"><div class="field"><label>Username</label>${field('username','Username')}</div><div class="field"><label>Password</label>${field('password','Password','password')}</div><button type="submit">Sign in</button></form></div>` }));
      if (url.pathname === '/admin/login' && req.method === 'POST') {
        const b = await readBody(req);
        const sid = token(), csrf = token(), now = Date.now();
        const validCredentials = equal(b.username, config.adminUsername) && equal(b.password, config.adminPassword);
        const login = await app.store.transaction(s => {
          const key = `login:${ip}`, attempts = (s.httpLimits[key] || []).filter(t => t > now - 900000);
          if (attempts.length >= 5) return 'limited';
          if (!validCredentials) { attempts.push(now); s.httpLimits[key] = attempts; return 'invalid'; }
          delete s.httpLimits[key];
          s.adminSessions[sid] = { csrf, expires: now + 8 * 3600000 };
          return 'ok';
        });
        if (login === 'limited') return html(res, 429, 'Login', renderMessagePage({ title: 'Login', heading: 'Too many attempts', message: 'Please wait 15 minutes before trying again.', ok: false }));
        if (login !== 'ok') return html(res, 403, 'Login', renderMessagePage({ title: 'Login', heading: 'Invalid credentials', message: 'Check your username and password.', ok: false, linkUrl: '/admin/login', linkText: 'Try again' }));
        res.setHeader('set-cookie', `sid=${sid}; HttpOnly; SameSite=Strict; Path=/admin; Max-Age=28800${config.secureCookies ? '; Secure' : ''}`);
        return redirect(res, '/admin');
      }

      // Admin panel
      if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
        const legacyAction = ['/admin', '/admin/', '/admin/index.php'].includes(url.pathname) && url.searchParams.has('action');
        if (!validSession) return legacyAction || url.pathname === '/admin/api' ? json(res, 401, { success: false, message: 'Authentication required' }) : redirect(res, '/admin/login');
        res.setHeader('cache-control', 'no-store');

        // Legacy compatibility API
        if (legacyAction) {
          const action = url.searchParams.get('action');
          if (readActions.has(action)) {
            if (req.method !== 'GET') return json(res, 405, { success: false, message: 'GET required' });
            return json(res, 200, readAdminAction(await app.store.snapshot(), action));
          }
          if (writeActions.has(action)) {
            if (req.method !== 'POST') return json(res, 405, { success: false, message: 'POST required' });
            const b = await readBody(req);
            if (!equal(req.headers['x-csrf-token'] || b.csrf, validSession.csrf)) return json(res, 403, { success: false, message: 'Invalid CSRF token' });
            return json(res, 200, await performAdminAction(app, action, b));
          }
          return json(res, 404, { success: false, message: 'Unknown action' });
        }

        // New JSON API endpoints (POST actions)
        if (req.method === 'POST') {
          const action = url.pathname.slice('/admin/'.length);
          if (action === 'upload-video' || action === 'upload-video-chunk') {
            return json(res, 410, { error: 'Upload your video to the setup channel in Telegram.' });
          }
          const b = await readBody(req, action === 'thumb-upload' ? 450000 : 65536);
          if (!equal(req.headers['x-csrf-token'] || b.csrf, validSession.csrf)) return json(res, 403, { error: 'Invalid CSRF token' });
          if (action === 'user-access') {
            const target = typeof b.user === 'string' ? b.user.trim() : '';
            let userId = target;
            if (/^@[a-z0-9_]{5,32}$/i.test(target)) {
              const name = target.slice(1).toLowerCase();
              const { users } = await app.store.snapshot();
              const matches = Object.entries(users).filter(([, profile]) => profile.username?.toLowerCase() === name);
              if (matches.length !== 1) return json(res, 400, { error: 'Username not found or ambiguous. Use the numeric Telegram user ID.' });
              userId = matches[0][0];
              if (b.action === 'admin') return json(res, 400, { error: 'Use the numeric Telegram user ID when adding an admin.' });
            }
            const result = await app.setUserAccess(userId, b.action, b.limit, b.hours);
            if (!result) return json(res, 400, { error: 'Check the Telegram ID, access type, video allowance, and validity. The owner cannot be changed here.' });
            return json(res, 200, { success: true, ...result });
          }
          if (action === 'delete-all-videos') {
            if (b.confirmation !== 'DELETE ALL' || typeof b.library_revision !== 'string' || !/^[a-f0-9]{64}$/.test(b.library_revision)) {
              return json(res, 400, { error: 'Type DELETE ALL to confirm deletion of the entire video library.' });
            }
            const deleted = await app.deleteAllVideos(b.library_revision);
            if (deleted === null) return json(res, 409, { error: 'The video library changed. Refresh before trying again.' });
            return json(res, 200, { success: true, deleted });
          }
          if (action === 'delete-all-channel-posts') {
            if (b.confirmation !== 'DELETE ALL' || typeof b.channel_id !== 'string' || typeof b.channel_revision !== 'string' || !/^[a-f0-9]{64}$/.test(b.channel_revision)) {
              return json(res, 400, { error: 'Select a media channel and type DELETE ALL to confirm.' });
            }
            const result = await app.deleteAllChannelPosts(b.channel_id, b.channel_revision);
            if (result.error) return json(res, 400, { error: result.error });
            if (result.stale) return json(res, 409, { error: 'The channel posts changed. Refresh before trying again.' });
            const clean = () => app.processQueue(50, 12000, item => item.type === 'media_post' && item.channel_id === b.channel_id);
            let deleted = 0;
            if (result.scheduled) {
              try {
                deleted = app.store.withLock ? await app.store.withLock('cron', clean, { waitMs: 0 }) : await clean();
              } catch {
                // The scheduled posts remain queued if another cleanup is running or this attempt fails.
              }
            }
            return json(res, 200, { success: true, scheduled: result.scheduled, deleted });
          }
          if (action === 'delete-pending-users') {
            if (b.confirmed !== true) return json(res, 400, { error: 'Confirm deletion of all pending users.' });
            const deleted = await app.deletePendingUsers();
            return json(res, 200, { success: true, deleted });
          }
          if (action === 'clean-due-chat-messages') {
            const clean = () => app.processQueue(50, 15000, item => item.type !== 'media_post');
            try {
              const deleted = app.store.withLock ? await app.store.withLock('cron', clean, { waitMs: 0 }) : await clean();
              return json(res, 200, { deleted });
            } catch (error) {
              if (error?.message === 'Operation busy; retry later') return json(res, 409, { error: 'Chat cleanup is already running. Refresh the dashboard shortly.' });
              throw error;
            }
          }
          if (action === 'set-video-thumbnail') {
            const id = b.video_id;
            const thumb = typeof b.thumb === 'string' ? b.thumb.trim().slice(0, 1024) : '';
            const posts = await app.updateVideoThumbnail(id, thumb);
            if (!posts) return json(res, 400, { error: 'Video or thumbnail not found' });
            return json(res, 200, { success: true, posts });
          }
          if (action === 'thumb-upload' || action === 'thumb-text') {
            const base = String(config.baseUrl || '').replace(/\/+$/, '');
            let mime = '', data = null;
            if (action === 'thumb-text') {
              const text = typeof b.text === 'string' ? b.text.trim() : '';
              if (!text || text.length > 120) return json(res, 400, { error: 'Text must be 1–120 characters' });
              mime = 'image/png'; data = renderTextThumbnail(text);
            } else {
              const raw = typeof b.data === 'string' ? b.data : '';
              const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(raw);
              if (!m) return json(res, 400, { error: 'Invalid image data' });
              mime = m[1]; data = Buffer.from(m[2], 'base64');
              if (data.length < 100 || data.length > 320000) return json(res, 400, { error: 'Image must be under 320 KB' });
              const isPng = data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47;
              const isJpg = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
              const isWebp = data.slice(0, 4).toString('ascii') === 'RIFF' && data.slice(8, 12).toString('ascii') === 'WEBP';
              if ((mime === 'image/png' && !isPng) || (mime === 'image/jpeg' && !isJpg) || (mime === 'image/webp' && !isWebp)) return json(res, 400, { error: 'Image content does not match type' });
            }
            const id = token().slice(0, 32);
            await app.store.putBlob(id, mime, data);
            return json(res, 200, { success: true, url: `${base}/thumb/${id}` });
          }
          if (action === 'logout') { await app.store.transaction(s => { delete s.adminSessions[cookie]; }); res.setHeader('set-cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/admin; Max-Age=0'); return redirect(res, '/admin/login'); }
          if (action === 'reply' || action === 'retry-reply') {
            try {
              const status = action === 'reply' ? await app.createReply(b.ticket_id, b.message, config.adminUsername) : await app.deliverReply(b.ticket_id, b.reply_id);
              return json(res, 200, { status });
            } catch { return json(res, 400, { error: 'Invalid reply, ticket, recipient, or reply state' }); }
          }
          if (action === 'retry-notification') {
            try {
              const status = await app.deliverTicketNotification(b.ticket_id, b.kind);
              return json(res, 200, { status });
            } catch { return json(res, 400, { error: 'Invalid notification, ticket, recipient, or state' }); }
          }
          if (action === 'retry-broadcast') {
            if (config.serverless) return json(res, 400, { error: 'Broadcast is disabled on serverless deployment' });
            try {
              const status = await app.retryBroadcastRecipient(b.broadcast_id, b.user_id);
              return json(res, 200, { status });
            } catch { return json(res, 400, { error: 'Invalid broadcast, recipient, or state' }); }
          }
          if (action === 'check-videos') {
            const limit = Number(b.limit);
            if (!Number.isInteger(limit) || limit < 1 || limit > (config.serverless ? 2 : 10)) return json(res, 400, { error: config.serverless ? 'Sample must be between 1 and 2' : 'Sample must be between 1 and 10' });
            await app.checkVideoSample(limit);
            return json(res, 200, { success: true });
          }
          if (action === 'broadcast') {
            const result = await performAdminAction(app, 'broadcast_message', b);
            return json(res, result.success ? 200 : 502, result);
          }
          if (action === 'register-webhook') {
            const result = await app.telegram.call('setWebhook', { url: `${config.baseUrl}/webhook`, secret_token: config.webhookSecret, allowed_updates: ['message', 'callback_query', 'channel_post', 'my_chat_member', 'chat_member', 'chat_join_request'] });
            return json(res, 200, result);
          }
          const actions = { 'clear-logs': 'clear_logs', 'reset-user': 'reset_user_progress', 'post-video': 'post_video', 'delete-video': 'delete_video', 'ticket': 'update_ticket_status', 'add-channel': 'add_channel', 'remove-channel': 'remove_channel', 'add-membership-channel': 'add_membership_channel', 'remove-membership-channel': 'remove_membership_channel', 'save-membership-channels': 'save_membership_channels', 'record-membership-request': 'record_membership_request' };
          if (!Object.hasOwn(actions, action)) return json(res, 404, { error: 'Unknown action' });
          const result = await performAdminAction(app, actions[action], b);
          return json(res, result.success ? 200 : 400, result);
        }

        // New JSON API endpoints (GET resources)
        if (url.pathname === '/admin/api' && req.method === 'GET') {
          const s = await app.store.snapshot(), resource = url.searchParams.get('resource');
          if (resource === 'csrf') return json(res, 200, { csrf: validSession.csrf });
          if (resource === 'stats') {
            const vh = videoHealth(s.videos);
            const userSummary = adminUserEntries(app, s).summary;
            const now = app.clock();
            const chatQueue = s.queue.filter(item => item.type !== 'media_post');
            const chatMessageDeletions = {
              queued: chatQueue.length,
              due: chatQueue.filter(item => item.delete_time <= now).length,
              retrying: chatQueue.filter(item => item.attempts > 0).length
            };
            return json(res, 200, { ...legacyStats(s), total_users: userSummary.total, request_users: Object.keys(s.requests).length, pending_user_deletions: Object.keys(s.deletions || {}).length, chat_message_deletions: chatMessageDeletions, queue: s.queue.length, video_health: vh, daily_videos: s.dailyVideos[new Date().toISOString().slice(0,10)] || 0, admin_telegram_id: config.adminTelegramId || null, user_summary: userSummary });
          }
          if (resource === 'video-health') {
            const vh = videoHealth(s.videos);
            return json(res, 200, { ...vh, last_checked: s.videoCheck?.checked_at || null });
          }
          if (resource === 'media-channels') {
            return json(res, 200, { channels: s.channels || [], main_channel: config.channelId || '', posts: s.channelPosts || {} });
          }
          if (resource === 'membership-channels') {
            return json(res, 200, { channels: s.membershipChannels || [] });
          }
          if (resource === 'membership-check') {
            const userId = String(url.searchParams.get('user_id') || '').trim();
            if (!/^[1-9]\d{0,19}$/.test(userId)) return json(res, 400, { error: 'Invalid Telegram user ID' });
            try {
              const membership = await app.checkMembership(userId);
              return json(res, 200, {
                user_id: userId,
                ok: membership.ok,
                required: membership.required.map(c => ({ id: c.id, title: c.title || c.id })),
                missing: membership.missing.map(c => ({ id: c.id, title: c.title || c.id }))
              });
            } catch (e) {
              return json(res, 502, { error: String(e?.message || e).slice(0, 200) });
            }
          }
          if (resource === 'video-meta') {
            const videoId = url.searchParams.get('video_id') || '';
            return json(res, 200, { video_id: videoId, meta: s.videoMeta?.[videoId] || null });
          }
          if (resource === 'queue-stats') return json(res, 200, { queue: s.queue });
          if (resource === 'tickets-stats') {
            const open = s.tickets.filter(t => t.status === 'open').length;
            return json(res, 200, { open, total: s.tickets.length });
          }
          if (resource === 'videos') {
            const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get('limit'), 10) || 25));
            const requestedPage = Math.max(1, parseInt(url.searchParams.get('page'), 10) || 1);
            const setupOnly = url.searchParams.get('source') === 'setup';
            const channelId = url.searchParams.get('channel_id');
            const library = setupOnly ? app.setupVideoIds(s) : s.videos;
            const postedIds = channelId ? new Set(
              (Object.hasOwn(s.channelPosts, channelId) ? s.channelPosts[channelId] : []).map(post => post.video_id)
            ) : null;
            const matching = postedIds ? library.filter(id => postedIds.has(id)) : library;
            const page = setupOnly ? Math.min(requestedPage, Math.max(1, Math.ceil(matching.length / limit))) : requestedPage;
            const start = (page - 1) * limit;
            const videos = matching.slice(start, start + limit);
            const postsByVideo = new Map(videos.map(id => [id, []]));
            for (const [channelId, list] of Object.entries(s.channelPosts || {})) {
              for (const p of list || []) {
                postsByVideo.get(p.video_id)?.push({ channel_id: channelId, message_id: p.message_id, link: p.link, posted_at: p.posted_at, has_thumbnail: p.has_thumbnail === true });
              }
            }
            const items = videos.map(file_id => ({
              file_id,
              thumb: s.videoMeta?.[file_id]?.thumb || '',
              caption: s.videoMeta?.[file_id]?.caption || '',
              added_at: s.videoMeta?.[file_id]?.added_at || null,
              has_posted_thumbnail: postsByVideo.get(file_id).some(post => post.has_thumbnail),
              posts: postsByVideo.get(file_id)
            }));
            const checked = s.videoCheck;
            let lastCheck = checked || null;
            if (setupOnly && checked) {
              const allowed = new Set(matching);
              const results = (checked.results || []).filter(result => allowed.has(result.file_id));
              lastCheck = results.length ? { ...checked, results } : null;
            }
            const channelPosts = channelId && Object.hasOwn(s.channelPosts, channelId) ? s.channelPosts[channelId] : [];
            const mediaQueue = channelId ? s.queue.filter(item => item.type === 'media_post' && item.channel_id === channelId) : [];
            const channelCleanup = channelId ? {
              posts: channelPosts.length,
              revision: channelPostRevision(channelPosts),
              pending: mediaQueue.filter(item => !item.blocked).length,
              blocked_messages: mediaQueue.filter(item => item.blocked).map(item => item.message_id)
            } : null;
            return json(res, 200, { videos, items, total: matching.length, library_total: s.videos.length, library_revision: videoLibraryRevision(s.videos), channel_cleanup: channelCleanup, page, limit, health: videoHealth(matching), last_check: lastCheck });
          }
          if (resource === 'users') {
            const page = Math.max(1, parseInt(url.searchParams.get('page') || '1'));
            const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get('limit') || '25')));
            const { entries, summary } = adminUserEntries(app, s);
            const start = (page - 1) * limit;
            return json(res, 200, { users: entries.slice(start, start + limit), total: entries.length, page, limit, summary });
          }
          if (resource === 'tickets') {
            const page = Math.max(1, parseInt(url.searchParams.get('page') || '1'));
            const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get('limit') || '25')));
            const tickets = s.tickets.slice().reverse();
            const start = (page - 1) * limit;
            return json(res, 200, { tickets: tickets.slice(start, start + limit), total: tickets.length, page, limit });
          }
          if (resource === 'logs') {
            const limit = Math.min(500, Math.max(1, parseInt(url.searchParams.get('limit') || '100')));
            return json(res, 200, { logs: s.logs.slice(-limit).reverse() });
          }
          if (resource === 'telegram') {
            const sub = url.searchParams.get('sub') || 'me';
            if (sub === 'me') {
              const me = await app.telegram.call('getMe');
              return json(res, 200, me);
            }
            if (sub === 'webhook') {
              const webhook = await app.telegram.call('getWebhookInfo');
              return json(res, 200, webhook);
            }
            if (sub === 'channel' && config.channelId) {
              try {
                const chat = await app.telegram.call('getChat', { chat_id: config.channelId });
                const member = await app.telegram.call('getChatMember', { chat_id: config.channelId, user_id: (await app.telegram.call('getMe')).id });
                return json(res, 200, { id: chat.id, type: chat.type, title: chat.title, username: chat.username, bot_status: member.status, bot_is_member: member.is_member ?? null, can_post_messages: member.can_post_messages ?? null });
              } catch (e) {
                return json(res, 200, { error: `${e?.name || 'Error'}: ${String(e?.message || e).slice(0, 200)}` });
              }
            }
            return json(res, 404, { error: 'Unknown telegram resource' });
          }
          return json(res, 404, { error: 'Unknown resource' });
        }

        // Serve the SPA admin page
        if (req.method !== 'GET' || !['/admin', '/admin/', '/admin/index.php'].includes(url.pathname)) return json(res, 404, { error: 'Not found' });
        const adminHtml = renderAdminPage(validSession.csrf, { serverless: config.serverless, channelId: config.channelId, botUsername: config.botUsername, baseUrl: config.baseUrl });
        res.setHeader('content-security-policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
        return html(res, 200, 'Admin', adminHtml);
      }

      return json(res, 404, { error: 'Not found' });
    } catch (e) {
      if (e instanceof RequestError && !res.headersSent) return json(res, e.status, { error: e.message });
      console.error('Request failed:', e.message);
      if (!res.headersSent) json(res, 500, { error: 'Request failed' }); else res.end();
    }
  });
}
