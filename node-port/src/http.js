import http from 'node:http';
import { token, equal, escapeHtml as esc } from './services.js';
import { videoHealth } from './video-health.js';
import { legacyStats, readActions, writeActions, readAdminAction, performAdminAction } from './admin-actions.js';
import { form, renderAdminView } from './admin-ui.js';

const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><style>body{font:16px system-ui;max-width:1000px;margin:2rem auto;padding:0 1rem}input,textarea,select,button{font:inherit;padding:.5rem;margin:.25rem}input,textarea{max-width:90%}pre,code{white-space:pre-wrap;overflow-wrap:anywhere}nav a{margin-right:1rem}table{border-collapse:collapse;width:100%;overflow-wrap:anywhere}th,td{border:1px solid #ccc;padding:.5rem;text-align:left}article{border:1px solid #ccc;margin:1rem 0;padding:1rem}dd{white-space:pre-wrap;overflow-wrap:anywhere}dt{font-weight:bold;margin-top:.4rem}</style></head><body>${body}</body></html>`;
const field = (name, placeholder, type = 'text') => `<input name="${name}" type="${type}" placeholder="${placeholder}" required>`;
class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const readBody = async req => {
  let size = 0, chunks = [];
  if (Number(req.headers['content-length']) > 65536) throw new RequestError(413, 'Request too large');
  // Vercel's Node runtime may parse JSON or URL-encoded bodies before calling us.
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body !== 'object' || Array.isArray(req.body) || Buffer.isBuffer(req.body)) throw new RequestError(400, 'Expected a parsed object');
    if (Buffer.byteLength(JSON.stringify(req.body)) > 65536) throw new RequestError(413, 'Request too large');
    return req.body;
  }
  for await (const chunk of req) { size += chunk.length; if (size > 65536) throw new RequestError(413, 'Request too large'); chunks.push(chunk); }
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
const html = (res, status, title, body) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }); res.end(page(title, body)); };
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
      if (url.pathname === '/webhook' && req.method === 'POST') {
        if (!equal(req.headers['x-telegram-bot-api-secret-token'], config.webhookSecret)) return json(res, 403, { error: 'Forbidden' });
        const update = await readBody(req);
        await app.handleUpdate(update);
        return json(res, 200, { ok: true });
      }
      if (url.pathname === '/verification' && req.method === 'GET') {
        const user = url.searchParams.get('user'), raw = url.searchParams.get('token');
        const ok = await app.canVerify(user, raw);
        return html(res, ok ? 200 : 403, 'Verification', ok ? `<h1>Confirm verification</h1><p>Confirm to activate access. The link is a bearer credential; do not share it.</p><form method="post" action="/verification"><input type="hidden" name="user" value="${esc(user)}"><input type="hidden" name="token" value="${esc(raw)}"><button>Confirm verification</button></form>` : '<h1>Invalid or expired link</h1><p>Request a new link in the bot.</p>');
      }
      if (url.pathname === '/verification' && req.method === 'POST') {
        const b = await readBody(req);
        const ok = await app.verify(b.user, b.token);
        return html(res, ok ? 200 : 403, 'Verification', `<h1>${ok ? 'Verification complete' : 'Invalid or expired link'}</h1><p>${ok ? 'Your access expires 24 hours after the link was created.' : 'Request a new link in the bot.'}</p><a href="https://t.me/${esc(config.botUsername)}">Return to bot</a>`);
      }
      if (url.pathname === '/premium' && req.method === 'GET') {
        const s = await app.store.snapshot(), p = s.premium[url.searchParams.get('user')];
        const ok = p && p.expires_at > app.clock() && equal(p.token, url.searchParams.get('token'));
        return html(res, ok ? 200 : 403, 'Premium', ok ? `<h1>Premium access active</h1><p>Welcome ${esc(p.user_name)}. Expires ${esc(new Date(p.expires_at).toISOString())}.</p><p>Premium content has not been configured.</p>` : '<h1>Invalid or expired link</h1>');
      }
      if (url.pathname === '/support' && req.method === 'GET') {
        return html(res, 200, 'Support', `<h1>Support ticket</h1><p>Do not submit secrets. Only tickets opened from a private bot support link can receive Telegram replies. Links are single-use and expire in 30 minutes.</p><form method="post" action="/support"><input type="hidden" name="link" value="${esc(url.searchParams.get('link') || '')}"><input name="name" placeholder="Name" value="${esc(url.searchParams.get('name') || '')}" required><input name="telegramId" placeholder="Telegram ID" value="${esc(url.searchParams.get('user_id') || '')}" required>${field('email','Email (optional)').replace(' required','')}<select name="category"><option>technical_issues</option><option>channel</option><option>video</option><option>other</option></select><select name="priority"><option>normal</option><option>low</option><option>high</option></select>${field('subject','Subject')}<textarea name="description" placeholder="Description" required></textarea><button>Submit</button></form>`);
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
        return html(res, 201, 'Ticket created', `<h1>Ticket created</h1><p>${esc(ticket.ticket_id)}</p><p>${esc(confirmation)}</p>`);
      }
      if (url.pathname === '/admin/login' && req.method === 'GET') return html(res, 200, 'Admin login', `<h1>Admin login</h1><form method="post">${field('username','Username')}${field('password','Password','password')}<button>Sign in</button></form>`);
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
        if (login === 'limited') return html(res, 429, 'Login', '<h1>Too many attempts</h1>');
        if (login !== 'ok') return html(res, 403, 'Login', '<h1>Invalid credentials</h1>');
        res.setHeader('set-cookie', `sid=${sid}; HttpOnly; SameSite=Strict; Path=/admin; Max-Age=28800${config.secureCookies ? '; Secure' : ''}`);
        return redirect(res, '/admin');
      }
      if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
        const legacyAction = ['/admin', '/admin/', '/admin/index.php'].includes(url.pathname) && url.searchParams.has('action');
        if (!validSession) return legacyAction || url.pathname === '/admin/api' ? json(res, 401, { success: false, message: 'Authentication required' }) : redirect(res, '/admin/login');
        res.setHeader('cache-control', 'no-store');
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
        if (url.pathname === '/admin/api' && req.method === 'GET') {
          const s = await app.store.snapshot(), resource = url.searchParams.get('resource');
          if (resource === 'csrf') return json(res, 200, { csrf: validSession.csrf });
          if (resource === 'stats') return json(res, 200, { ...legacyStats(s), request_users: Object.keys(s.requests).length, queue: s.queue.length, video_health: videoHealth(s.videos) });
          if (resource === 'videos') return json(res, 200, { videos: s.videos, health: videoHealth(s.videos), last_check: s.videoCheck || null });
          if (resource === 'tickets') return json(res, 200, { tickets: s.tickets });
          if (resource === 'logs') return json(res, 200, { logs: s.logs.slice(-100) });
          if (resource === 'users') return json(res, 200, { progress: s.progress, requests: s.requests });
          return json(res, 404, { error: 'Unknown resource' });
        }
        if (req.method === 'POST') {
          const b = await readBody(req);
          if (!equal(req.headers['x-csrf-token'] || b.csrf, validSession.csrf)) return json(res, 403, { error: 'Invalid CSRF token' });
          const action = url.pathname.slice('/admin/'.length);
          if (action === 'logout') { await app.store.transaction(s => { delete s.adminSessions[cookie]; }); res.setHeader('set-cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/admin; Max-Age=0'); return redirect(res, '/admin/login'); }
          if (action === 'reply' || action === 'retry-reply') {
            try {
              const status = action === 'reply' ? await app.createReply(b.ticket_id, b.message, config.adminUsername) : await app.deliverReply(b.ticket_id, b.reply_id);
              return html(res, status === 'sent' ? 200 : 502, 'Reply delivery', `<h1>Reply ${esc(status)}</h1><p>${status === 'failed' ? 'Delivery failed or its outcome is uncertain. The saved reply can be retried from the support page; a retry may duplicate a message.' : 'Telegram accepted the message.'}</p><a href="/admin?view=support">Return to tickets</a>`);
            } catch { return json(res, 400, { error: 'Invalid reply, ticket, recipient, or reply state' }); }
          }
          if (action === 'retry-notification') {
            try {
              const status = await app.deliverTicketNotification(b.ticket_id, b.kind);
              return html(res, status === 'sent' ? 200 : 502, 'Notification delivery', `<h1>Notification ${esc(status)}</h1><p>A retry after an uncertain outcome may duplicate a message.</p><a href="/admin?view=support">Return to tickets</a>`);
            } catch { return json(res, 400, { error: 'Invalid notification, ticket, recipient, or state' }); }
          }
          if (action === 'retry-broadcast') {
            if (config.serverless) return json(res, 400, { error: 'Broadcast is disabled on serverless deployment' });
            try {
              const status = await app.retryBroadcastRecipient(b.broadcast_id, b.user_id);
              return html(res, status === 'sent' ? 200 : 502, 'Broadcast delivery', `<h1>Broadcast ${esc(status)}</h1><p>A retry after an uncertain outcome may duplicate a message.</p><a href="/admin?view=tools">Return to tools</a>`);
            } catch { return json(res, 400, { error: 'Invalid broadcast, recipient, or state' }); }
          }
          if (action === 'check-videos') {
            const limit = Number(b.limit);
            if (!Number.isInteger(limit) || limit < 1 || limit > (config.serverless ? 2 : 10)) return json(res, 400, { error: config.serverless ? 'Sample must be between 1 and 2' : 'Sample must be between 1 and 10' });
            await app.checkVideoSample(limit);
            return redirect(res, '/admin?view=videos');
          }
          if (action === 'broadcast') {
            const result = await performAdminAction(app, 'broadcast_message', b);
            return html(res, result.success ? 200 : 502, 'Broadcast', `<h1>Broadcast result</h1><p>${esc(result.message)}</p><a href="/admin?view=tools">Return to tools</a>`);
          }
          const actions = { 'clear-logs': 'clear_logs', 'reset-user': 'reset_user_progress', 'add-video': 'add_video', 'delete-video': 'delete_video', 'ticket': 'update_ticket_status' };
          if (!Object.hasOwn(actions, action)) return json(res, 404, { error: 'Unknown action' });
          const result = await performAdminAction(app, actions[action], b);
          const views = { 'clear-logs': 'logs', 'reset-user': 'users', 'add-video': 'videos', 'delete-video': 'videos', 'ticket': 'support' };
          if (!result.success) return html(res, 400, 'Action failed', `<h1>Action failed</h1><p>${esc(result.message)}</p><a href="/admin?view=${views[action]}">Return to ${views[action]}</a>`);
          return redirect(res, `/admin?view=${views[action]}`);
        }
        if (req.method !== 'GET' || !['/admin', '/admin/', '/admin/index.php'].includes(url.pathname)) return json(res, 404, { error: 'Not found' });
        const s = await app.store.snapshot(), view = url.searchParams.get('view') || 'dashboard', csrf = validSession.csrf;
        const content = renderAdminView(view, s, csrf, app.clock(), config);
        if (content === null) return json(res, 404, { error: 'Not found' });
        return html(res, 200, 'Admin', `<h1>Admin</h1><nav>${['dashboard','users','videos','logs','settings','tools','support'].map(x => `<a href="/admin?view=${x}">${x}</a>`).join('')}</nav>${form('/admin/logout',csrf,'','Log out')}${content}`);
      }
      return json(res, 404, { error: 'Not found' });
    } catch (e) {
      if (e instanceof RequestError && !res.headersSent) return json(res, e.status, { error: e.message });
      console.error('Request failed:', e.message);
      if (!res.headersSent) json(res, 500, { error: 'Request failed' }); else res.end();
    }
  });
}
