import { loadConfig } from '../src/config.js';
import { PostgresStore } from '../src/postgres-store.js';
import { App } from '../src/app.js';
import { Telegram, Shortener, equal } from '../src/services.js';
import { createServer } from '../src/http.js';
import { runServerlessJobs } from '../src/serverless-jobs.js';

export function createVercelHandler(app, config, cronSecret) {
  const server = createServer(app, config);
  return async (req, res) => {
    const url = new URL(req.url, config.baseUrl);
    if (url.pathname === '/api/telegram') {
      if (!equal(req.headers.authorization, `Bearer ${cronSecret}`)) { res.statusCode = 401; return res.end('Unauthorized'); }
      try {
        if (req.method === 'GET') {
          const [me, webhook] = await Promise.all([app.telegram.call('getMe'), app.telegram.call('getWebhookInfo')]);
          let channel;
          if (config.channelId) {
            try {
              const chat = await app.telegram.call('getChat', { chat_id: config.channelId });
              const member = await app.telegram.call('getChatMember', { chat_id: config.channelId, user_id: me.id });
              channel = { id: chat.id, type: chat.type, title: chat.title, username: chat.username, bot_status: member.status, bot_is_member: member.is_member ?? null, can_post_messages: member.can_post_messages ?? null };
            } catch (e) {
              channel = { error: `${e?.name || 'Error'}: ${String(e?.message || e).slice(0, 200)}` };
            }
          }
          res.statusCode = 200; res.setHeader('content-type', 'application/json; charset=utf-8'); return res.end(JSON.stringify({ me, webhook, channel }));
        }
        if (req.method === 'POST') {
          if (url.searchParams.get('confirm') !== '1') { res.statusCode = 400; return res.end('Confirmation required'); }
          const result = await app.telegram.call('setWebhook', { url: `${config.baseUrl}/webhook`, secret_token: config.webhookSecret, allowed_updates: ['message', 'callback_query', 'channel_post', 'my_chat_member', 'chat_member', 'chat_join_request'] });
          res.statusCode = 200; return res.end(JSON.stringify({ registered: result === true, url: `${config.baseUrl}/webhook` }));
        }
        res.statusCode = 405; return res.end('Method not allowed');
      } catch (e) {
        const message = String(e?.message || e).replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[redacted database URL]').slice(0, 500);
        console.error('Telegram setup failed:', e?.code || e?.name || 'Error', message);
        res.statusCode = 502; return res.end('Telegram request failed');
      }
    }
    if (url.pathname === '/api/cron') {
      if (req.method !== 'GET') { res.statusCode = 405; return res.end('Method not allowed'); }
      if (!equal(req.headers.authorization, `Bearer ${cronSecret}`)) { res.statusCode = 401; return res.end('Unauthorized'); }
      try { await runServerlessJobs(app); res.statusCode = 200; return res.end('OK'); }
      catch (e) {
        const message = String(e?.message || e).replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[redacted database URL]').slice(0, 500);
        console.error('Cron job failed:', e?.code || e?.name || 'Error', message);
        res.statusCode = 503; return res.end('Job failed or busy');
      }
    }
    return new Promise(resolve => {
      res.once('finish', resolve);
      res.once('close', resolve);
      server.emit('request', req, res);
    });
  };
}

let handlerPromise;
async function initialize() {
  const config = { ...loadConfig(process.env), serverless:true };
  const raw = process.env.DATABASE_URL || '', secret = process.env.CRON_SECRET || '';
  let db;
  try { db = new URL(raw); } catch { throw new Error('DATABASE_URL required'); }
  if (!['postgres:', 'postgresql:'].includes(db.protocol) || !db.hostname || !db.username || !db.password) throw new Error('Invalid DATABASE_URL');
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(secret)) throw new Error('CRON_SECRET must contain 32–256 letters, digits, underscore or hyphen');
  // Avoid connection-string TLS parameters overriding the verified TLS setting.
  for (const key of ['sslmode','sslcert','sslkey','sslrootcert','channel_binding']) db.searchParams.delete(key);
  const { Pool } = await import('pg');
  const pool = new Pool({ connectionString:db.href, ssl:{rejectUnauthorized:true}, max:4, connectionTimeoutMillis:10000, idleTimeoutMillis:10000 });
  const store = await new PostgresStore(pool).init();
  return createVercelHandler(new App(store, new Telegram(config.botToken), new Shortener(config.gplinksKey), config), config, secret);
}

export default async function handler(req, res) {
  try {
    if (!handlerPromise) handlerPromise = initialize().catch(e => { handlerPromise = undefined; throw e; });
    return await (await handlerPromise)(req, res);
  } catch (e) {
    const message = String(e?.message || e).replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[redacted database URL]').slice(0, 500);
    console.error('Initialization failed:', e?.code || e?.name || 'Error', message);
    res.statusCode = 503;
    res.end('Service configuration or database unavailable');
  }
}
