import crypto from 'node:crypto';

export const token = () => crypto.randomBytes(32).toString('hex');
export const equal = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
export const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export class Telegram {
  constructor(botToken, fetcher = fetch) { this.token = botToken; this.fetch = fetcher; }
  async call(method, params = {}, timeout = 15000) {
    const multipart = params instanceof FormData;
    const response = await this.fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: 'POST', headers: multipart ? undefined : { 'content-type': 'application/json' },
      body: multipart ? params : JSON.stringify(params), signal: AbortSignal.timeout(timeout)
    });
    const body = await response.json();
    if (!response.ok || !body.ok) throw new Error(`Telegram ${method} failed: ${body.description || response.status}`);
    return body.result;
  }
}

export class Shortener {
  constructor(key, fetcher = fetch) { this.key = key; this.fetch = fetcher; }
  async shorten(url) {
    if (!this.key) throw new Error('GPLinks is not configured');
    const api = new URL('https://api.gplinks.com/api');
    api.search = new URLSearchParams({ api: this.key, url, format: 'json' });
    const r = await this.fetch(api, { signal: AbortSignal.timeout(15000), redirect: 'error' });
    if (!r.ok) throw new Error('GPLinks request failed');
    const body = await r.json();
    const short = new URL(body.shortenedUrl);
    if (body.status !== 'success' || short.protocol !== 'https:') throw new Error('Invalid GPLinks response');
    return short.href;
  }
}
