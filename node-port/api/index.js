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
