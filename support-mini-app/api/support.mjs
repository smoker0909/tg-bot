export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    return res.status(405).json({ error: 'POST required.' });
  }
  let payload = req.body;
  if (typeof payload === 'string' || Buffer.isBuffer(payload)) {
    try { payload = JSON.parse(payload.toString('utf8')); } catch { payload = null; }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return res.status(400).json({ error: 'Invalid request.' });
  }
  const body = JSON.stringify(payload);
  if (Buffer.byteLength(body) > 16384) return res.status(413).json({ error: 'Request too large.' });
  try {
    const base = new URL(process.env.SUPPORT_BACKEND_ORIGIN);
    if (base.protocol !== 'https:') throw new Error('Invalid support backend');
    const response = await fetch(new URL('/internal/telegram-support', base), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body,
      redirect: 'error', signal: AbortSignal.timeout(25000)
    });
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Unexpected support response');
    const result = await response.json();
    if (response.status >= 500) throw new Error('Support backend unavailable');
    return res.status(response.status).json(result);
  } catch {
    return res.status(503).json({ error: 'Support is temporarily unavailable. Try again shortly.' });
  }
}
