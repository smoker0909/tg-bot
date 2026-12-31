import { escapeHtml as esc } from './services.js';

const styles = `
:root{
  --bg:#f8fafc;--fg:#0f172a;--muted:#64748b;--card:#ffffff;--border:#e2e8f0;
  --accent:#2563eb;--accent-hover:#1d4ed8;--accent-light:#dbeafe;--danger:#ef4444;
  --success:#10b981;--success-light:#ecfdf5;--radius:14px;--radius-sm:8px;
  --shadow:0 20px 45px -20px rgba(15,23,42,.25),0 8px 16px -8px rgba(15,23,42,.08);
  --font:'Inter',system-ui,-apple-system,Segoe UI,Roboto,sans-serif;
}
@media(prefers-color-scheme:dark){
  :root{--bg:#0b1020;--fg:#f1f5f9;--muted:#94a3b8;--card:#111827;--border:#1f2937;--accent:#3b82f6;--accent-hover:#60a5fa;--accent-light:#1e3a5f;--danger:#f87171;--success:#34d399;--success-light:#064e3b;}
}
*,*:before,*:after{box-sizing:border-box}
html,body{margin:0;padding:0;min-height:100vh;font-family:var(--font);font-size:15px;line-height:1.55;color:var(--fg);background:radial-gradient(1200px 600px at 20% -10%,rgba(37,99,235,.18),transparent 60%),var(--bg);-webkit-font-smoothing:antialiased}
.page{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px}
.card{width:100%;max-width:520px;background:var(--card);border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--shadow);overflow:hidden}
.card.wide{max-width:640px}
.card-head{padding:28px 28px 0;display:flex;flex-direction:column;gap:6px}
.brand{display:flex;align-items:center;gap:10px;font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--accent)}
.brand-dot{width:26px;height:26px;border-radius:8px;background:linear-gradient(135deg,var(--accent),#8b5cf6);display:inline-flex;align-items:center;justify-content:center;color:#fff;font-size:14px}
h1{margin:0;font-size:1.45rem;line-height:1.25;letter-spacing:-.02em}
.sub{margin:0;color:var(--muted);font-size:.9rem}
.card-body{padding:22px 28px 28px}
.card-foot{padding:16px 28px;border-top:1px solid var(--border);background:rgba(148,163,184,.06);font-size:.82rem;color:var(--muted);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
label{display:block;font-size:.72rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);margin-bottom:6px}
input,select,textarea{width:100%;font-family:inherit;font-size:.92rem;padding:11px 13px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--card);color:var(--fg);transition:border-color .15s,box-shadow .15s}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px rgba(37,99,235,.16)}
textarea{min-height:120px;resize:vertical}
.field{margin-bottom:16px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px}
@media(max-width:520px){.grid2{grid-template-columns:1fr}.card-head,.card-body,.card-foot{padding-left:20px;padding-right:20px}}
button,.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;width:100%;padding:12px 18px;border:0;border-radius:var(--radius-sm);font-family:inherit;font-size:.95rem;font-weight:600;cursor:pointer;background:var(--accent);color:#fff;text-decoration:none;transition:background .15s,transform .05s}
button:hover,.btn:hover{background:var(--accent-hover)}
button:active,.btn:active{transform:scale(.99)}
.btn-ghost{background:transparent;color:var(--fg);border:1px solid var(--border)}
.btn-ghost:hover{background:rgba(148,163,184,.12)}
.pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;font-size:.75rem;font-weight:600;background:var(--accent-light);color:var(--accent-hover)}
.badge-ok{background:var(--success-light);color:var(--success)}
.alert{padding:12px 14px;border-radius:var(--radius-sm);font-size:.88rem;margin-bottom:16px;border:1px solid transparent}
.alert-ok{background:var(--success-light);color:var(--success);border-color:rgba(16,185,129,.25)}
.alert-err{background:rgba(239,68,68,.08);color:var(--danger);border-color:rgba(239,68,68,.25)}
.center{text-align:center}
.icon-big{width:56px;height:56px;border-radius:16px;margin:0 auto 14px;display:flex;align-items:center;justify-content:center;font-size:26px;background:var(--accent-light)}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:rgba(148,163,184,.16);padding:2px 6px;border-radius:5px;font-size:.85em}
.note{font-size:.8rem;color:var(--muted);margin:14px 0 0}
`;

export function renderPublicPage({ title, body, wide = false }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>${esc(title)} — tg-bot</title><style>${styles}</style></head><body><main class="page"><section class="card${wide ? ' wide' : ''}"><div class="card-head"><div class="brand"><span class="brand-dot">▶</span> tg-bot</div></div>${body}</section></main></body></html>`;
}

export function renderMessagePage({ title, heading, message, ok = true, linkUrl = '', linkText = 'Return to bot' }) {
  return renderPublicPage({
    title,
    body: `<div class="card-head"><h1>${esc(heading)}</h1></div><div class="card-body center"><div class="icon-big">${ok ? '✓' : '!'}</div><p class="sub" style="margin-bottom:18px">${message}</p>${linkUrl ? `<a class="btn" href="${esc(linkUrl)}">${esc(linkText)}</a>` : ''}</div>`
  });
}
