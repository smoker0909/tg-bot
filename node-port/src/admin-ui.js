import { escapeHtml as esc } from './services.js';

export function renderAdminPage(csrf, config = {}) {
  const cfg = { serverless: !!config.serverless, channelId: config.channelId || '', botUsername: config.botUsername || '', baseUrl: config.baseUrl || '' };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Admin Panel — tg-bot</title><meta name="color-scheme" content="light dark"><meta name="theme-color" content="#2563eb"><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet"><style>
:root{
  --bg:#f8fafc;--fg:#0f172a;--muted:#64748b;--muted-strong:#475569;
  --card:#ffffff;--card-hover:#f1f5f9;--border:#e2e8f0;--border-strong:#cbd5e1;
  --accent:#2563eb;--accent-hover:#1d4ed8;--accent-light:#dbeafe;--accent-weak:rgba(37,99,235,.08);
  --danger:#ef4444;--danger-hover:#dc2626;--danger-light:#fef2f2;--danger-weak:rgba(239,68,68,.08);
  --success:#10b981;--success-hover:#059669;--success-light:#ecfdf5;--success-weak:rgba(16,185,129,.08);
  --warning:#f59e0b;--warning-hover:#d97706;--warning-light:#fffbeb;--warning-weak:rgba(245,158,11,.08);
  --code-bg:#f1f5f9;--overlay:rgba(15,23,42,.45);--shadow-sm:0 1px 2px rgba(15,23,42,.05);
  --shadow:0 4px 12px -2px rgba(15,23,42,.08),0 2px 4px -2px rgba(15,23,42,.04);
  --shadow-lg:0 20px 40px -12px rgba(15,23,42,.15),0 8px 16px -8px rgba(15,23,42,.08);
  --radius:10px;--radius-sm:6px;--radius-lg:16px;--sidebar-w:260px;--header-h:64px;
  --transition:160ms cubic-bezier(.2,.8,.2,1);--font-sans:'Inter',system-ui,-apple-system,Segoe UI,Roboto,sans-serif;--font-mono:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
}
@media(prefers-color-scheme:dark){
  :root{
    --bg:#0b1020;--fg:#f1f5f9;--muted:#94a3b8;--muted-strong:#64748b;
    --card:#111827;--card-hover:#1e293b;--border:#1f2937;--border-strong:#374151;
    --accent:#3b82f6;--accent-hover:#60a5fa;--accent-light:#1e3a5f;--accent-weak:rgba(59,130,246,.12);
    --danger:#f87171;--danger-hover:#ef4444;--danger-light:#450a0a;--danger-weak:rgba(248,113,113,.12);
    --success:#34d399;--success-hover:#10b981;--success-light:#064e3b;--success-weak:rgba(52,211,153,.12);
    --warning:#fbbf24;--warning-hover:#f59e0b;--warning-light:#453000;--warning-weak:rgba(251,191,36,.12);
    --code-bg:#1e293b;--overlay:rgba(0,0,0,.6);
  }
}
*,*:before,*:after{box-sizing:border-box}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important}}
html,body{margin:0;padding:0;font-family:var(--font-sans);font-size:14px;line-height:1.5;background:var(--bg);color:var(--fg);min-height:100vh;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
code{font-family:var(--font-mono);background:var(--code-bg);padding:.15em .45em;border-radius:4px;font-size:.85em}
pre{font-family:var(--font-mono);background:var(--code-bg);padding:1rem;overflow:auto;border-radius:var(--radius);font-size:.8rem;line-height:1.6;border:1px solid var(--border)}
button{cursor:pointer;font-family:inherit;font-size:.85rem;font-weight:500;padding:.55rem 1rem;border:1px solid transparent;background:var(--card);color:var(--fg);border-radius:var(--radius-sm);transition:all var(--transition);display:inline-flex;align-items:center;justify-content:center;gap:.5rem;white-space:nowrap}
button:hover{background:var(--card-hover);border-color:var(--border)}button:active{transform:scale(.98)}button:disabled{opacity:.45;cursor:not-allowed;transform:none}
button.primary{background:var(--accent);color:#fff;border-color:var(--accent)}button.primary:hover{background:var(--accent-hover);border-color:var(--accent-hover)}
button.danger{background:var(--danger);color:#fff;border-color:var(--danger)}button.danger:hover{background:var(--danger-hover);border-color:var(--danger-hover)}
button.ghost{background:transparent}button.ghost:hover{background:var(--card-hover);border-color:var(--border)}
#confirmPostVideo[hidden]{display:none}
button.icon-only{padding:.5rem}.btn-group{display:inline-flex;gap:.35rem}
input,select,textarea{font-family:inherit;font-size:.875rem;padding:.55rem .85rem;border:1px solid var(--border);background:var(--card);color:var(--fg);border-radius:var(--radius-sm);transition:all var(--transition);width:100%}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-weak)}
input::placeholder{color:var(--muted)}label{display:block;font-size:.75rem;font-weight:600;color:var(--muted-strong);text-transform:uppercase;letter-spacing:.04em;margin-bottom:.35rem}
.form-group{margin-bottom:1rem}.form-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:1rem}
.card{background:var(--card);border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;transition:box-shadow var(--transition),border-color var(--transition)}
.card:hover{box-shadow:var(--shadow);border-color:var(--border-strong)}
.card-header{padding:1rem 1.25rem;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.75rem}
.card-title{font-size:.95rem;font-weight:600;color:var(--fg);margin:0}.card-subtitle{font-size:.75rem;color:var(--muted);margin:.15rem 0 0}
.card-body{padding:1.25rem}.card-footer{padding:.75rem 1.25rem;border-top:1px solid var(--border);display:flex;align-items:center;justify-content:flex-end;gap:.5rem;background:var(--bg)}
.badge{display:inline-flex;align-items:center;font-size:.65rem;font-weight:600;padding:.2rem .55rem;border-radius:999px;letter-spacing:.02em;text-transform:uppercase}
.badge-success{background:var(--success-light);color:var(--success-hover);border:1px solid rgba(16,185,129,.2)}
.badge-warning{background:var(--warning-light);color:var(--warning-hover);border:1px solid rgba(245,158,11,.2)}
.badge-danger{background:var(--danger-light);color:var(--danger-hover);border:1px solid rgba(239,68,68,.2)}
.badge-info{background:var(--accent-light);color:var(--accent-hover);border:1px solid rgba(37,99,235,.2)}
.badge-neutral{background:var(--border);color:var(--muted)}
.badge-outline{background:transparent;border-color:currentColor}
table{width:100%;border-collapse:collapse;font-size:.85rem}
th,td{padding:.7rem .9rem;text-align:left;border-bottom:1px solid var(--border)}th{font-weight:600;color:var(--muted-strong);font-size:.65rem;text-transform:uppercase;letter-spacing:.06em;background:var(--bg);position:sticky;top:0;z-index:1}
tr{transition:background var(--transition)}tr:hover td{background:var(--card-hover)}
tr:last-child td{border-bottom:none}
td.code{font-family:var(--font-mono);font-size:.75rem;background:var(--code-bg);border-radius:4px;padding:.25rem .5rem;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.empty{text-align:center;padding:3rem 1.5rem;color:var(--muted)}.empty-icon{font-size:2.5rem;margin-bottom:.75rem;opacity:.5}
.toolbar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.75rem;margin-bottom:1rem}
.toolbar-group{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
.search-box{position:relative}.search-box input{padding-left:2.25rem;width:280px;max-width:100%}.search-box svg{position:absolute;left:.7rem;top:50%;transform:translateY(-50%);width:18px;height:18px;color:var(--muted);pointer-events:none}
.pagination{display:flex;align-items:center;justify-content:center;gap:.25rem;margin-top:1rem}
.pagination button{padding:.35rem .7rem;font-size:.75rem;min-width:36px}
.pagination button.active{background:var(--accent);color:#fff;border-color:var(--accent)}
.pagination button:disabled{opacity:.3}
.modal-overlay{position:fixed;inset:0;background:var(--overlay);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:1.5rem;z-index:1000;animation:fadeIn .15s ease}
@keyframes fadeIn{from{opacity:0}to{opacity:1}}
.modal{background:var(--card);border:1px solid var(--border);border-radius:var(--radius-lg);padding:0;max-width:520px;width:100%;max-height:85vh;overflow:hidden;box-shadow:var(--shadow-lg);animation:slideUp .2s ease}
dialog.modal{color:var(--fg);max-width:min(520px,calc(100% - 2rem));overflow:auto}
dialog.modal::backdrop{background:var(--overlay,rgba(0,0,0,.6))}
@keyframes slideUp{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}
.modal-header{padding:1rem 1.25rem;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between}
.modal-title{font-size:.95rem;font-weight:600;margin:0}.modal-close{background:transparent;border:none;padding:.35rem;color:var(--muted);border-radius:var(--radius-sm)}.modal-close:hover{color:var(--fg);background:var(--card-hover)}
.modal-body{padding:1.25rem;overflow-y:auto}.modal-footer{padding:.75rem 1.25rem;border-top:1px solid var(--border);display:flex;justify-content:flex-end;gap:.5rem;background:var(--bg)}
.toast-container{position:fixed;bottom:1.5rem;right:1.5rem;display:flex;flex-direction:column;gap:.5rem;z-index:2000;pointer-events:none}
.toast{pointer-events:auto;background:var(--card);border:1px solid var(--border);border-radius:var(--radius);padding:.85rem 1.1rem;display:flex;align-items:center;gap:.75rem;box-shadow:var(--shadow-lg);min-width:280px;max-width:420px;animation:toastIn .3s cubic-bezier(.2,.8,.2,1)}
@keyframes toastIn{from{opacity:0;transform:translateX(30px)}to{opacity:1;transform:translateX(0)}}
.toast.success{border-left:3px solid var(--success)}.toast.error{border-left:3px solid var(--danger)}.toast.info{border-left:3px solid var(--accent)}.toast.warning{border-left:3px solid var(--warning)}
.toast-icon{flex-shrink:0;width:20px;height:20px}.toast-message{flex:1;font-size:.85rem;line-height:1.4}.toast-close{background:transparent;border:none;padding:.2rem;color:var(--muted);border-radius:4px}.toast-close:hover{color:var(--fg);background:var(--card-hover)}
.loading{display:flex;align-items:center;justify-content:center;gap:.75rem;color:var(--muted);padding:2rem}
.spinner{width:20px;height:20px;border:2px solid var(--border);border-top-color:var(--accent);border-radius:50%;animation:spin .8s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.skeleton{background:linear-gradient(90deg,var(--border) 25%,var(--border-strong) 50%,var(--border) 75%);background-size:200% 100%;animation:shimmer 1.5s infinite;border-radius:var(--radius-sm)}
@keyframes shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
.stats-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:1rem;margin-bottom:1.5rem}
.stat-card{background:var(--card);border:1px solid var(--border);border-radius:var(--radius);padding:1.25rem;display:flex;flex-direction:column;gap:.5rem;transition:all var(--transition)}
.stat-card:hover{border-color:var(--border-strong);box-shadow:var(--shadow)}
.stat-header{display:flex;align-items:center;justify-content:space-between}
.stat-icon{width:40px;height:40px;border-radius:10px;display:flex;align-items:center;justify-content:center;font-size:1.25rem}
.stat-icon.blue{background:var(--accent-light);color:var(--accent)}.stat-icon.green{background:var(--success-light);color:var(--success)}.stat-icon.orange{background:var(--warning-light);color:var(--warning)}.stat-icon.red{background:var(--danger-light);color:var(--danger)}.stat-icon.purple{background:#ede9fe;color:#7c3aed}
.stat-label{font-size:.7rem;font-weight:600;color:var(--muted-strong);text-transform:uppercase;letter-spacing:.06em}
.stat-value{font-size:1.75rem;font-weight:700;color:var(--fg);line-height:1.2}
.stat-trend{font-size:.7rem;font-weight:500;display:flex;align-items:center;gap:.25rem}
.stat-trend.up{color:var(--success)}.stat-trend.down{color:var(--danger)}.stat-trend.neutral{color:var(--muted)}
.sidebar{position:fixed;top:0;left:0;height:100vh;width:var(--sidebar-w);background:var(--card);border-right:1px solid var(--border);display:flex;flex-direction:column;z-index:100;transition:transform .25s var(--transition)}
.sidebar-header{padding:1rem 1.25rem;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:.75rem;min-height:var(--header-h)}
.sidebar-logo{width:36px;height:36px;border-radius:10px;background:linear-gradient(135deg,var(--accent),#7c3aed);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:.9rem}
.sidebar-title{font-weight:700;font-size:.95rem;color:var(--fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sidebar-nav{flex:1;overflow-y:auto;padding:.75rem .5rem}
.nav-item{display:flex;align-items:center;gap:.75rem;padding:.6rem .85rem;color:var(--muted);border-radius:var(--radius-sm);text-decoration:none;font-weight:500;font-size:.85rem;transition:all var(--transition);margin-bottom:.15rem}
.nav-item:hover,.nav-item.active{color:var(--fg);background:var(--accent-weak)}.nav-item.active{color:var(--accent)}
.nav-item svg{width:20px;height:20px;flex-shrink:0;stroke-width:2}
.nav-section{font-size:.6rem;font-weight:700;color:var(--muted-strong);text-transform:uppercase;letter-spacing:.08em;padding:.5rem .85rem;margin-top:.5rem}
.sidebar-footer{padding:1rem 1.25rem;border-top:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:.75rem}
.user-avatar{width:32px;height:32px;border-radius:8px;background:var(--accent-light);color:var(--accent);display:flex;align-items:center;justify-content:center;font-weight:600;font-size:.8rem}
.user-info{flex:1;min-width:0}.user-name{font-weight:600;font-size:.8rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.user-role{font-size:.65rem;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.main{margin-left:var(--sidebar-w);min-height:100vh;display:flex;flex-direction:column}
.header{position:sticky;top:0;z-index:50;height:var(--header-h);background:rgba(var(--card),.9);backdrop-filter:blur(12px);border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;padding:0 1.5rem;transition:all var(--transition)}
.header-left{display:flex;align-items:center;gap:1rem}.page-title{font-size:1.15rem;font-weight:700;color:var(--fg);margin:0}
.breadcrumbs{display:flex;align-items:center;gap:.4rem;font-size:.7rem;color:var(--muted)}.breadcrumbs a{color:var(--muted);font-weight:500}.breadcrumbs a:hover{color:var(--accent)}.breadcrumbs-sep{color:var(--border-strong)}
.header-right{display:flex;align-items:center;gap:.5rem}
.menu-toggle{display:none;padding:.5rem;border-radius:var(--radius-sm);background:transparent;border:1px solid var(--border);color:var(--muted)}.menu-toggle:hover{background:var(--card-hover);color:var(--fg)}
@media(max-width:980px){.sidebar{transform:translateX(-100%)}.sidebar.open{transform:translateX(0)}.main{margin-left:0}.menu-toggle{display:flex}}
.overlay{display:none;position:fixed;inset:0;background:var(--overlay);backdrop-filter:blur(2px);z-index:99;transition:opacity var(--transition)}.overlay.open{display:block}
.content{flex:1;padding:1.5rem;max-width:100%;width:100%}
.page-header{margin-bottom:1.5rem}.page-title-row{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:1rem;margin-bottom:.5rem}
.page-actions{display:flex;gap:.5rem}
.content-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(380px,1fr));gap:1rem}
@media(max-width:1100px){.content-grid{grid-template-columns:1fr}}
.data-table-container{overflow:auto;border-radius:var(--radius);border:1px solid var(--border);background:var(--card)}
.data-table-container table{min-width:600px}
.actions-cell{display:flex;gap:.35rem;align-items:center}
.icon-btn{padding:.35rem;border-radius:var(--radius-sm);background:transparent;border:1px solid transparent;color:var(--muted);display:flex;align-items:center;justify-content:center;transition:all var(--transition)}.icon-btn:hover{background:var(--card-hover);color:var(--fg);border-color:var(--border)}.icon-btn.danger:hover{background:var(--danger-light);color:var(--danger);border-color:rgba(239,68,68,.2)}
.confirm-dialog .modal-body{text-align:center}.confirm-dialog p{margin-bottom:1.5rem;color:var(--muted-strong)}.confirm-dialog .modal-footer{justify-content:center}
.table-skeleton td{height:48px}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.5}}.pulse{animation:pulse 1.5s ease-in-out infinite}
.tabs{display:flex;gap:.4rem;flex-wrap:wrap;padding:.75rem 1.25rem;border-bottom:1px solid var(--border);background:var(--bg)}
.tab{display:inline-flex;align-items:center;gap:.35rem;padding:.4rem .8rem;border-radius:999px;font-size:.78rem;font-weight:600;border:1px solid var(--border);background:var(--card);color:var(--muted);white-space:nowrap}
.tab:hover{color:var(--fg);border-color:var(--border-strong)}
.tab.active{background:var(--accent);color:#fff;border-color:var(--accent)}
.tab.tab-add{border-style:dashed;color:var(--accent)}
.check-row{display:flex;align-items:center;gap:.55rem;text-transform:none;letter-spacing:0;font-size:.87rem;font-weight:500;color:var(--fg);margin:0 0 .45rem;cursor:pointer}
.check-row input{width:auto;margin:0;accent-color:var(--accent)}
.vid-cell{display:flex;flex-direction:column;gap:.25rem;max-width:420px}
.vid-cell code{font-size:.72rem;word-break:break-all;word-break:break-all}
.vid-cap{font-size:.75rem;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:380px}
</style></head><body>
<div class="overlay" id="overlay" onclick="closeSidebar()"></div>
<aside class="sidebar" id="sidebar" role="navigation" aria-label="Main navigation">
  <div class="sidebar-header"><div class="sidebar-logo">🤖</div><span class="sidebar-title">tg-bot Admin</span></div>
  <nav class="sidebar-nav" id="sidebarNav"></nav>
  <div class="sidebar-footer"><div class="user-avatar" id="userAvatar">A</div><div class="user-info"><div class="user-name" id="userName">Admin</div><div class="user-role">Administrator</div></div><a href="/admin/logout" class="icon-btn" title="Logout" style="color:var(--muted)"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg></a></div>
</aside>
<div class="main">
  <header class="header" role="banner"><div class="header-left"><button class="menu-toggle" id="menuToggle" aria-label="Toggle menu" onclick="toggleSidebar()"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="18" x2="21" y2="18"/></svg></button><h1 class="page-title" id="pageTitle">Dashboard</h1><nav class="breadcrumbs" id="breadcrumbs" aria-label="Breadcrumb"></nav></div><div class="header-right"><div class="btn-group" id="headerActions"></div></div></header>
  <main class="content" id="content"><div id="toastContainer" class="toast-container" aria-live="polite"></div><div id="app"><div class="loading"><div class="spinner"></div><span>Loading dashboard…</span></div></div></main>
</div>
<div class="modal-overlay" id="postVideoModal" style="display:none">
  <div class="modal" role="dialog" aria-modal="true" aria-labelledby="postVideoTitle">
    <div class="modal-header"><h3 class="modal-title" id="postVideoTitle">Post Video to Channels</h3><button class="modal-close" data-close aria-label="Close">✕</button></div>
    <div class="modal-body">
      <div class="form-group"><label>Video</label><code id="postVideoFileId" style="display:block;padding:.5rem;word-break:break-all;font-size:.75rem"></code></div>
      <div class="form-group" id="postVideoTargets"><label>Select channels</label><div id="postVideoChannels"></div><p class="card-subtitle">Each selected channel gets its own post with a Get Video button.</p></div>
      <div class="form-group">
        <div style="display:flex;flex-direction:column;gap:.5rem">
          <label for="postVideoThumbFile">Upload a thumbnail image</label>
          <input type="file" id="postVideoThumbFile" accept="image/png,image/jpeg,image/webp">
          <label for="postVideoThumbText">Or create a thumbnail from text</label>
          <input type="text" id="postVideoThumbText" placeholder="Enter up to 120 characters" maxlength="120" autocomplete="off">
          <p class="card-subtitle" id="postVideoThumbStatus"></p>
        </div>
      </div>
    </div>
    <div class="modal-footer"><button class="ghost" data-close>Cancel</button><button class="ghost" id="saveVideoThumbnail">Save thumbnail</button><button class="primary" id="confirmPostVideo">Post</button></div>
  </div>
</div>
<div class="modal-overlay" id="deleteVideoModal" style="display:none">
  <div class="modal confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="deleteVideoTitle">
    <div class="modal-header"><h3 class="modal-title" id="deleteVideoTitle">Delete Video</h3><button class="modal-close" data-close aria-label="Close">✕</button></div>
    <div class="modal-body"><p>Remove <code id="deleteVideoId"></code> from the library? This cannot be undone.</p></div>
    <div class="modal-footer"><button class="ghost" data-close>Cancel</button><button class="danger" id="confirmDeleteVideo">Delete</button></div>
  </div>
</div>
<div class="modal-overlay" id="resetUserModal" style="display:none">
  <div class="modal confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="resetUserTitle">
    <div class="modal-header"><h3 class="modal-title" id="resetUserTitle">Reset User Progress</h3><button class="modal-close" data-close aria-label="Close">✕</button></div>
    <div class="modal-body"><p>Reset saved progress for user <code id="resetUserId"></code>?</p></div>
    <div class="modal-footer"><button class="ghost" data-close>Cancel</button><button class="danger" id="confirmResetUser">Reset</button></div>
  </div>
</div>
<div class="modal-overlay" id="addChannelModal" style="display:none">
  <div class="modal" role="dialog" aria-modal="true" aria-labelledby="addChannelTitle">
    <div class="modal-header"><h3 class="modal-title" id="addChannelTitle">Add Media Channel</h3><button class="modal-close" data-close aria-label="Close">✕</button></div>
    <div class="modal-body"><div class="form-group"><label for="newChannelId">Channel ID or @username</label><input type="text" id="newChannelId" placeholder="-1001234567890 or @mychannel" autocomplete="off"></div><div class="form-group"><label for="newChannelTitle">Label (optional)</label><input type="text" id="newChannelTitle" placeholder="My channel" autocomplete="off"></div></div>
    <div class="modal-footer"><button class="ghost" data-close>Cancel</button><button class="primary" id="confirmAddChannel">Add Channel</button></div>
  </div>
</div>
<script>
const csrf = ${JSON.stringify(csrf)};
const config = ${JSON.stringify(cfg)};
let currentView = 'dashboard';
let currentPage = 1;
const pageSize = 25;
const views = [
  {id:'dashboard',label:'Dashboard',icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>'},
  {id:'videos',label:'Videos',icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg>'},
  {id:'users',label:'Users',icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>'},
  {id:'support',label:'Support',icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>'},
  {id:'logs',label:'Logs',icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>'},
  {id:'channel',label:'Setup Channel',icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>'},
  {id:'membership',label:'Membership Channels',icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>'},
  {id:'settings',label:'Settings',icon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>'}
];
let deleteVideoId = null, resetUserId = null, postVideoId = null;

function $(sel, ctx=document){ return ctx.querySelector(sel) }
function $$(sel, ctx=document){ return [...ctx.querySelectorAll(sel)] }
const escapeHtml = (str) => { if(str===null||str===undefined) return ''; return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;'); };
const formatDate = (iso) => { if(!iso) return '—'; try{ return new Date(iso).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}) }catch{ return iso } };
const formatRelative = (iso) => { if(!iso) return '—'; const diff = Date.now() - new Date(iso).getTime(); if(diff<60000) return 'Just now'; if(diff<3600000) return Math.floor(diff/60000)+'m ago'; if(diff<86400000) return Math.floor(diff/3600000)+'h ago'; return formatDate(iso); };

function renderSidebar(){
  const nav = $('#sidebarNav');
  nav.innerHTML = views.map((v,i) => {
    const active = v.id === currentView ? ' active' : '';
    return '<a href="#'+v.id+'" class="nav-item'+active+'" data-view="'+v.id+'" onclick="event.preventDefault(); navigate(\\''+v.id+'\\')">'+v.icon+'<span>'+escapeHtml(v.label)+'</span></a>';
  }).join('');
}

function navigate(view){
  if(!views.some(v=>v.id===view)) view = 'dashboard';
  currentView = view; currentPage = 1;
  history.pushState(null, '', '/admin?view='+view);
  renderSidebar(); loadView(view); closeSidebar();
}
window.addEventListener('popstate', () => { const params = new URLSearchParams(location.search); navigate(params.get('view') || 'dashboard'); });
function toggleSidebar(){ $('#sidebar').classList.toggle('open'); $('#overlay').classList.toggle('open'); }
function closeSidebar(){ $('#sidebar').classList.remove('open'); $('#overlay').classList.remove('open'); }

function showToast(message, type='info'){
  const container = $('#toastContainer');
  const icons = {success:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"/></svg>',error:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',info:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',warning:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>'};
  const toast = document.createElement('div');
  toast.className = 'toast '+type;
  toast.innerHTML = '<span class="toast-icon">'+icons[type]+'</span><span class="toast-message">'+escapeHtml(message)+'</span><button class="toast-close" onclick="this.parentElement.remove()"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>';
  container.appendChild(toast);
  setTimeout(() => { toast.style.animation = 'toastIn .3s cubic-bezier(.2,.8,.2,1) reverse'; setTimeout(() => toast.remove(), 300); }, 4500);
}

async function api(path, options={}){
  const method = (options.method || 'GET').toUpperCase();
  let url, fetchOpts;
  if(method === 'GET'){
    const [resource, query] = path.split('?');
    const params = new URLSearchParams(query || '');
    params.set('resource', resource);
    url = '/admin/api?' + params.toString();
    fetchOpts = { method: 'GET', credentials: 'include' };
  } else {
    const headers = { 'content-type': 'application/json', 'x-csrf-token': csrf, ...(options.headers || {}) };
    url = '/admin/' + path.replace(/^\\//, '');
    fetchOpts = { method, headers, credentials: 'include', body: options.body || '{}' };
  }
  const res = await fetch(url, fetchOpts);
  if(res.status === 401){ window.location.href = '/admin/login'; return null; }
  if(res.status === 403){ showToast('Session expired. Please sign in again.', 'error'); setTimeout(()=>window.location.href='/admin/login',1500); return null; }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  if(!res.ok){ showToast((data && (data.error || data.message)) || 'Request failed', 'error'); return null; }
  return data;
}

function renderPagination(total, onPageChange){
  const totalPages = Math.ceil(total / pageSize);
  if(totalPages <= 1) return '';
  let html = '<div class="pagination">';
  for(let i=1;i<=totalPages;i++){
    if(i===1||i===totalPages||(i>=currentPage-2&&i<=currentPage+2)) html += '<button '+(i===currentPage?'class="active"':'')+' data-page="'+i+'" aria-label="Page '+i+'">'+i+'</button>';
    else if(i===currentPage-3||i===currentPage+3) html += '<span class="pagination-ellipsis" aria-hidden="true">…</span>';
  }
  html += '</div>';
  return { html, bind(root){ $$('button[data-page]', root).forEach(btn => btn.addEventListener('click', () => { currentPage = parseInt(btn.dataset.page); onPageChange(); })); } };
}

async function loadView(view){
  $('#pageTitle').textContent = views.find(v=>v.id===view)?.label || view;
  const crumb = views.find(v=>v.id===view);
  $('#breadcrumbs').innerHTML = '<a href="/admin">Admin</a><span class="breadcrumbs-sep">/</span><span>'+(crumb?.label||view)+'</span>';
  $('#app').innerHTML = '<div class="loading"><div class="spinner"></div><span>Loading '+view+'…</span></div>';
  try{
    switch(view){
      case 'dashboard': await loadDashboard(); break;
      case 'videos': await loadVideos(); break;
      case 'users': await loadUsers(); break;
      case 'support': await loadSupport(); break;
      case 'logs': await loadLogs(); break;
      case 'channel': await loadChannel(); break;
      case 'membership': await loadMembership(); break;
      case 'settings': await loadSettings(); break;
    }
  }catch(e){
    $('#app').innerHTML = '<div class="card"><div class="card-body" style="text-align:center"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="color:var(--danger);margin-bottom:1rem"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><h3 style="margin:0 0 .5rem">Failed to load</h3><p style="color:var(--muted);margin:0">'+escapeHtml(e.message)+'</p></div></div>';
  }
}

// ===== VIEWS =====

async function loadDashboard(){
  const [stats, vh, tstats] = await Promise.all([api('stats'), api('video-health'), api('tickets-stats')]);
  if(!stats) return;
  const todayVideos = stats.daily_videos || 0;
  const pendingDel = stats.pending_user_deletions || 0;
  const chatCleanup = stats.chat_message_deletions || { queued: 0, due: 0, retrying: 0 };
  const openTickets = tstats?.open || 0;
  $('#app').innerHTML =
    '<div class="stats-grid" id="statsGrid">' +
      '<article class="stat-card"><div class="stat-header"><span class="stat-label">Total Videos</span><div class="stat-icon blue">🎬</div></div><div class="stat-value">'+stats.total_videos+'</div></article>' +
      '<article class="stat-card"><div class="stat-header"><span class="stat-label">Total Users</span><div class="stat-icon green">👥</div></div><div class="stat-value">'+stats.total_users+'</div></article>' +
      '<article class="stat-card"><div class="stat-header"><span class="stat-label">Avg Completion</span><div class="stat-icon orange">📈</div></div><div class="stat-value">'+stats.average_progress+'%</div></article>' +
      '<article class="stat-card"><div class="stat-header"><span class="stat-label">Videos Today</span><div class="stat-icon purple">📊</div></div><div class="stat-value">'+todayVideos+'</div></article>' +
      '<article class="stat-card"><div class="stat-header"><span class="stat-label">Pending User Deletions</span><div class="stat-icon orange">⏳</div></div><div class="stat-value">'+pendingDel+'</div>' +
        '<button type="button" class="danger" id="deletePendingUsersBtn"'+(pendingDel ? '' : ' disabled')+'>Delete All Now</button></article>' +
      '<article class="stat-card"><div class="stat-header"><span class="stat-label">Chat Message Cleanup</span><div class="stat-icon orange">🧹</div></div><div class="stat-value">'+chatCleanup.queued+'</div>' +
        '<p class="card-subtitle">'+chatCleanup.due+' ready to delete · '+chatCleanup.retrying+' retrying</p>' +
        '<button type="button" id="cleanChatMessagesBtn"'+(chatCleanup.due ? '' : ' disabled')+'>Delete Due Messages</button></article>' +
      '<article class="stat-card"><div class="stat-header"><span class="stat-label">Open Tickets</span><div class="stat-icon red">🎫</div></div><div class="stat-value">'+openTickets+'</div></article>' +
    '</div>' +
    '<div class="content-grid">' +
      '<section class="card"><div class="card-header"><h2 class="card-title">Video Health</h2></div><div class="card-body"><div class="stats-grid" style="margin:0">' +
        '<article class="stat-card"><div class="stat-label">Total IDs</div><div class="stat-value" style="font-size:2rem">'+((vh&&vh.total)||0)+'</div></article>' +
        '<article class="stat-card"><div class="stat-label">Legacy Pattern</div><div class="stat-value" style="font-size:2rem">'+((vh&&vh.legacy_pattern_matching)||0)+'</div></article>' +
        '<article class="stat-card"><div class="stat-label">Last Checked</div><div class="stat-value" style="font-size:1.1rem">'+(vh&&vh.last_checked?formatRelative(vh.last_checked):'Never')+'</div></article>' +
      '</div><div class="card-footer"><button class="primary" id="checkVideosBtn"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>Check Sample (2)</button></div></section>' +
      '<section class="card"><div class="card-header"><h2 class="card-title">Quick Actions</h2></div><div class="card-body"><div class="btn-group" style="display:flex;flex-wrap:wrap;gap:.5rem">' +
        '<button class="primary" data-go="videos"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="5" width="15" height="14" rx="2"/><polygon points="23 7 16 12 23 17 23 7"/></svg>Manage Videos</button>' +
        '<button data-go="users"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>View Users</button>' +
        '<button data-go="channel"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>Setup Channel</button>' +
        '<button data-go="membership"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>Membership Channels</button>' +
        '<button data-go="support"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>Support Tickets</button>' +
      '</div></div></section>' +
    '</div>';
  $$('[data-go]').forEach(b => b.addEventListener('click', () => navigate(b.dataset.go)));
  $('#cleanChatMessagesBtn').addEventListener('click', async event => {
    const btn = event.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Cleaning up…';
    try {
      const res = await api('clean-due-chat-messages', { method: 'POST' });
      if (!res) return;
      showToast('Cleared '+res.deleted+' due chat message(s) or videos.', 'success');
      if (currentView === 'dashboard') await loadDashboard();
    } catch {
      showToast('Could not confirm cleanup. Refresh the dashboard to check the queue.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Delete Due Messages';
    }
  });
  $('#deletePendingUsersBtn').addEventListener('click', async event => {
    if (!confirm('Permanently delete data for all users currently pending deletion, without waiting for the grace period? This cannot be undone.')) return;
    const btn = event.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Deleting…';
    try {
      const res = await api('delete-pending-users', { method: 'POST', body: JSON.stringify({ confirmed: true }) });
      if (!res?.success) return;
      showToast(res.deleted ? 'Deleted '+res.deleted+' pending user(s).' : 'No users are pending deletion.', 'success');
      if (currentView === 'dashboard') await loadDashboard();
    } catch {
      showToast('Could not confirm deletion. Refresh the dashboard to check the pending count.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Delete All Now';
    }
  });
  $('#checkVideosBtn')?.addEventListener('click', async () => {
    const btn = $('#checkVideosBtn'); btn.disabled = true; btn.innerHTML = '<div class="spinner" style="width:16px;height:16px"></div><span>Checking…</span>';
    const res = await api('check-videos', { method: 'POST', body: JSON.stringify({ limit: 2 }) });
    if(res) showToast('Video health check completed', 'success');
    btn.disabled = false; btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>Check Sample (2)';
    if(res) loadDashboard();
  });
}

function fileToThumbDataUrl(file){
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const W = 640, H = 360;
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        const ctx = c.getContext('2d');
        const scale = Math.max(W / img.width, H / img.height);
        const dw = img.width * scale, dh = img.height * scale;
        ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
        resolve(c.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
async function thumbnailFromInputs(textId, fileId){
  const text = ($(textId)?.value || '').trim();
  const file = $(fileId)?.files?.[0];
  if(text){
    const res = await api('thumb-text', { method: 'POST', body: JSON.stringify({ text }) });
    return (res && res.url) || '';
  }
  if(file){
    let dataUrl;
    try { dataUrl = await fileToThumbDataUrl(file); }
    catch(e){ showToast(e.message || 'Invalid image', 'error'); return ''; }
    const res = await api('thumb-upload', { method: 'POST', body: JSON.stringify({ data: dataUrl }) });
    return (res && res.url) || '';
  }
  return '';
}
let videoChannelFilter = '';
function channelCheckboxes(channels, selected){
  return channels.map(c => '<label class="check-row"><input type="checkbox" value="'+escapeHtml(c.id)+'"'+(selected.includes(c.id)?' checked':'')+'><span>'+escapeHtml(c.title||c.id)+' <code style="font-size:.7rem">'+escapeHtml(c.id)+'</code></span></label>').join('');
}
async function loadVideos(){
  const channelFilter = videoChannelFilter;
  const query = new URLSearchParams({source:'setup', page:currentPage, limit:pageSize, channel_id:channelFilter});
  const [data, chData] = await Promise.all([api('videos?'+query), api('media-channels')]);
  if(channelFilter !== videoChannelFilter) return;
  if(!data) return;
  const items = data.items || [], check = data.last_check || null;
  const channels = (chData && chData.channels) || [];
  if(chData && channelFilter && !channels.some(c => c.id === channelFilter)){
    videoChannelFilter = ''; currentPage = 1; return loadVideos();
  }
  const selectedChannel = channels.find(c => c.id === channelFilter);
  const cleanup = data.channel_cleanup;
  const bulkLabel = channelFilter ? 'Delete All Channel Posts' : 'Delete All Videos';
  const bulkEnabled = channelFilter ? cleanup?.posts : data.library_total && data.library_revision;
  const blockedPosts = cleanup?.blocked_messages || [];
  const channelPostUrl = /^-100[0-9]+$/.test(channelFilter)
    ? 'https://t.me/c/'+channelFilter.slice(4)+'/'
    : /^@[A-Za-z0-9_]+$/.test(channelFilter) ? 'https://t.me/'+channelFilter.slice(1)+'/' : '';
  const cleanupStatus = cleanup && (cleanup.pending || blockedPosts.length)
    ? '<div class="card-footer"><p class="card-subtitle">'+cleanup.pending+' post(s) queued for deletion. '+
      (blockedPosts.length ? 'Telegram refused '+blockedPosts.length+' post(s). Delete those in Telegram: '+
        blockedPosts.map(id => channelPostUrl ? '<a href="'+channelPostUrl+escapeHtml(id)+'" target="_blank" rel="noopener">#'+escapeHtml(id)+'</a>' : '#'+escapeHtml(id)).join(', ') : '')+'</p></div>'
    : '';
  currentPage = data.page;
  const rows = items.map((it, i) => {
    const idx = (currentPage-1)*pageSize + i + 1;
    const badges = (it.posts||[]).map(p => {
      const ch = channels.find(c => c.id === p.channel_id);
      return '<a class="badge badge-info" style="text-decoration:none" target="_blank" rel="noopener" href="'+escapeHtml(p.link||'#')+'" title="'+escapeHtml(p.link||'')+'">'+escapeHtml((ch && (ch.title||ch.id)) || p.channel_id)+'</a>';
    }).join(' ');
    const cap = it.caption ? '<span class="vid-cap" title="'+escapeHtml(it.caption)+'">'+escapeHtml(it.caption)+'</span>' : '';
    const id = escapeHtml(it.file_id);
    const editThumbnail = '<button class="ghost" data-edit-thumbnail="'+id+'"'+(it.has_posted_thumbnail ? ' aria-label="Edit thumbnail (posted with a thumbnail)"><span aria-hidden="true">🖼️</span> ' : '>')+'Edit thumbnail</button>';
    return '<tr><td>'+idx+'</td><td><div class="vid-cell"><code>'+id+'</code>'+(it.thumb?'<span class="badge badge-success" style="width:fit-content">Library thumbnail</span>':'')+cap+'</div></td><td>'+(badges||'<span style="color:var(--muted);font-size:.78rem">Not posted</span>')+'</td><td><div class="actions-cell">'+editThumbnail+'<button class="primary" style="padding:.35rem .7rem;font-size:.75rem" data-post="'+id+'">Post…</button><button class="icon-btn danger" data-delete="'+id+'" title="Delete" aria-label="Delete video"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button></div></td></tr>';
  }).join('');
  const tabs = '<button class="tab'+(!videoChannelFilter?' active':'')+'" data-tab="">All</button>' + channels.map(c => '<button class="tab'+(videoChannelFilter===c.id?' active':'')+'" data-tab="'+escapeHtml(c.id)+'">'+escapeHtml(c.title||c.id)+'</button>').join('') + '<button class="tab tab-add" id="addChannelTab">+ Add Channel</button>';
  const checkHtml = check ? '<div class="card" style="margin:1rem"><div class="card-header"><h3 class="card-title">Last Sample Check</h3><span class="badge badge-info">'+formatRelative(check.checked_at)+'</span></div><div class="card-body"><p style="color:var(--muted);font-size:.8rem;margin:0 0 .75rem">Failed checks are unknown, not invalid.</p><ul style="margin:0;padding-left:1.25rem">'+check.results.map(r => '<li style="margin:.35rem 0;font-family:var(--font-mono);font-size:.8rem"><code>'+escapeHtml(r.file_id)+'</code>: <span style="color:'+(r.result==='accepted'?'var(--success)':'var(--muted)')+'">'+escapeHtml(r.result)+'</span></li>').join('')+'</ul></div></div>' : '';
  $('#app').innerHTML =
    '<div class="card"><div class="card-header"><div><h2 class="card-title">Video Library</h2><p class="card-subtitle">'+(data.total||0)+' videos from the setup channel • Manage thumbnails or post to media channels</p></div>' +
      '<button type="button" class="danger" id="deleteAllVideosBtn"'+(bulkEnabled ? '' : ' disabled')+'>'+bulkLabel+'</button></div>' +
    '<div class="tabs" id="channelTabs">'+tabs+'</div>' +
    cleanupStatus +
    '<div class="card-body" style="padding:0">'+checkHtml+
    (rows ? '<div class="data-table-container"><table><thead><tr><th style="width:50px">#</th><th>Video</th><th>Posted Channels</th><th style="width:150px"></th></tr></thead><tbody id="videosTable">'+rows+'</tbody></table></div>' : '<div class="empty"><div class="empty-icon">🎬</div><h3 style="margin:0 0 .5rem">'+(videoChannelFilter?'No videos in this channel':'No videos yet')+'</h3><p style="margin:0;color:var(--muted)">New videos come from the setup channel in Telegram.</p></div>')+
    '</div></div>';
  const pag = renderPagination(data.total||0, loadVideos);
  if(pag){ const w = document.createElement('div'); w.className='card-footer'; w.innerHTML = pag.html; $('#app .card').appendChild(w); pag.bind(w); }
  setupModals();
  $('#deleteAllVideosBtn').addEventListener('click', async event => {
    const warning = channelFilter
      ? 'Delete all '+cleanup.posts+' bot video posts and thumbnails from '+(selectedChannel?.title || channelFilter)+'? Links from this channel will stop working. The library and other channels will stay in place.'
      : 'Remove all '+data.library_total+' videos from the bot library? Get Video links will stop working. Original uploads and channel posts will remain.';
    const confirmation = prompt(warning+' Type DELETE ALL to confirm.');
    if (confirmation === null) return;
    if (confirmation !== 'DELETE ALL') return showToast('Type DELETE ALL to confirm.', 'error');
    const btn = event.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Deleting…';
    try {
      const action = channelFilter ? 'delete-all-channel-posts' : 'delete-all-videos';
      const body = channelFilter ? { confirmation, channel_id: channelFilter, channel_revision: cleanup.revision } : { confirmation, library_revision: data.library_revision };
      const result = await api(action, { method: 'POST', body: JSON.stringify(body) });
      if (result?.success) {
        const text = channelFilter ? 'Cleared '+result.deleted+' of '+result.scheduled+' Telegram post(s). See this tab for cleanup status.' : 'Removed '+result.deleted+' videos from the library.';
        showToast(text, 'success');
      }
      if (currentView === 'videos') await loadVideos();
    } catch {
      showToast('Could not confirm deletion. Refresh this tab to check.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = bulkLabel;
    }
  });
  $$('#channelTabs button[data-tab]').forEach(btn => btn.addEventListener('click', () => { videoChannelFilter = btn.dataset.tab || ''; currentPage = 1; loadVideos(); }));
  $('#addChannelTab')?.addEventListener('click', () => { $('#addChannelModal').style.display = 'flex'; });
  $$('button[data-post], button[data-edit-thumbnail]').forEach(btn => btn.addEventListener('click', () => {
    if($('#confirmPostVideo').disabled || $('#saveVideoThumbnail').disabled) return;
    const editOnly = btn.hasAttribute('data-edit-thumbnail');
    const id = editOnly ? btn.dataset.editThumbnail : btn.dataset.post;
    const item = items.find(x => x.file_id === id);
    postVideoId = id; $('#postVideoFileId').textContent = id;
    $('#postVideoThumbFile').value = ''; $('#postVideoThumbText').value = '';
    $('#postVideoTitle').textContent = editOnly ? 'Edit thumbnail' : 'Post Video to Channels';
    $('#postVideoTargets').hidden = editOnly;
    $('#confirmPostVideo').hidden = editOnly;
    $('#postVideoThumbStatus').textContent = item?.thumb ? 'A thumbnail is already set. Saving updates future posts and every existing channel post for this video.' : 'No thumbnail set. Choose an image or enter text.';
    const posted = (item && item.posts || []).map(p => p.channel_id);
    $('#postVideoChannels').innerHTML = channelCheckboxes(channels, posted);
    $('#postVideoModal').style.display = 'flex';
    if(editOnly) $('#postVideoThumbFile').focus();
  }));
  $$('button[data-delete]').forEach(btn => btn.addEventListener('click', () => { deleteVideoId = btn.dataset.delete; $('#deleteVideoId').textContent = deleteVideoId; $('#deleteVideoModal').style.display = 'flex'; }));
  const hasThumbnailInput = () => !!($('#postVideoThumbText').value.trim() || $('#postVideoThumbFile').files?.[0]);
  const saveThumbnail = async videoId => {
    const thumb = await thumbnailFromInputs('#postVideoThumbText', '#postVideoThumbFile');
    if(!thumb) return null;
    const result = await api('set-video-thumbnail', { method: 'POST', body: JSON.stringify({ video_id: videoId, thumb }) });
    return result?.success ? result : null;
  };
  $('#saveVideoThumbnail').onclick = async () => {
    const btn = $('#saveVideoThumbnail'), videoId = postVideoId;
    if(btn.disabled || $('#confirmPostVideo').disabled || !videoId) return;
    if(!hasThumbnailInput()) return showToast('Choose an image or enter thumbnail text.', 'error');
    btn.disabled = true;
    try {
      const result = await saveThumbnail(videoId);
      if(result){
        $('#postVideoModal').style.display = 'none';
        const p = result.posts || {};
        const changed = (p.updated || 0) + (p.reposted || 0);
        if(p.failed) showToast('Thumbnail saved. '+changed+' channel post(s) updated, '+p.failed+' failed.', 'warning');
        else if(changed) showToast('Thumbnail saved and '+changed+' channel post(s) updated', 'success');
        else showToast('Thumbnail saved', 'success');
        await loadVideos();
      }
    } catch { showToast('Could not save thumbnail. Try again.', 'error'); }
    finally { btn.disabled = false; }
  };
  $('#confirmPostVideo').onclick = async () => {
    const btn = $('#confirmPostVideo'), videoId = postVideoId;
    if(btn.disabled || $('#saveVideoThumbnail').disabled || !videoId) return;
    const channelIds = $$('#postVideoChannels input:checked').map(i => i.value);
    if(!channelIds.length) return showToast('Select at least one channel', 'error');
    btn.disabled = true; btn.textContent = 'Posting…';
    try {
      if(hasThumbnailInput() && !await saveThumbnail(videoId)) return;
      const res = await api('post-video', { method: 'POST', body: JSON.stringify({ video_ids: [videoId], channel_ids: channelIds }) });
      if(res?.success){
        showToast('Posted to '+channelIds.length+' channel(s)', 'success');
        $('#postVideoModal').style.display = 'none';
        await loadVideos();
      }
    } catch { showToast('Could not finish posting. Check the channel before retrying.', 'error'); }
    finally { btn.disabled = false; btn.textContent = 'Post'; }
  };
  $('#confirmAddChannel').onclick = async () => {
    const id = $('#newChannelId').value.trim(); if(!id) return showToast('Enter a channel ID', 'error');
    const title = $('#newChannelTitle').value.trim();
    const btn = $('#confirmAddChannel'); btn.disabled = true; btn.textContent = 'Adding…';
    const res = await api('add-channel', { method: 'POST', body: JSON.stringify({ channel_id: id, title }) });
    if(res && res.success){ showToast('Channel added', 'success'); $('#addChannelModal').style.display = 'none'; $('#newChannelId').value=''; $('#newChannelTitle').value=''; loadVideos(); }
    btn.disabled = false; btn.textContent = 'Add Channel';
  };
  $('#confirmDeleteVideo').onclick = async () => {
    if(!deleteVideoId) return;
    const btn = $('#confirmDeleteVideo'); btn.disabled = true; btn.textContent = 'Deleting…';
    const res = await api('delete-video', { method: 'POST', body: JSON.stringify({ video_id: deleteVideoId }) });
    if(res && res.success){ showToast('Video removed from library', 'success'); $('#deleteVideoModal').style.display = 'none'; deleteVideoId = null; loadVideos(); }
    btn.disabled = false; btn.textContent = 'Delete';
  };
}

function userStatusInfo(u){
  if(u.status === 'admin') return { badge:'badge-info', label:u.owner ? 'Owner' : 'Bot admin', detail:'Unlimited videos · no GP Links verification' };
  if(u.premium_plan){
    const plan = u.premium_plan;
    const label = u.status === 'premium_expired' ? 'Premium expired' : u.status === 'premium_complete' ? 'Premium used up' : 'Premium active';
    return { badge:u.status === 'premium' ? 'badge-success' : 'badge-warning', label, detail:Math.max(0,plan.limit-plan.used)+' of '+plan.limit+' deliveries left · expires '+formatDate(plan.expires_at) };
  }
  if(u.status === 'pass') return { badge:'badge-success', label:'Pass active', detail:u.pass_remaining+' of '+u.pass_limit+' videos left · expires '+formatDate(u.pass_expires_at) };
  if(u.status === 'free') return { badge:'badge-info', label:'Free demo', detail:u.free_remaining+' of '+u.free_limit+' free videos left' };
  if(u.status === 'pass_expired') return { badge:'badge-warning', label:'Verification needed', detail:'3-hour pass expired · '+u.pass_used+' / '+u.pass_limit+' used' };
  if(u.status === 'pass_complete') return { badge:'badge-warning', label:'Verification needed', detail:u.pass_limit+' videos completed in this pass' };
  return { badge:'badge-warning', label:'Verification needed', detail:'Free demo finished · '+u.free_used+' / '+u.free_limit+' used' };
}

async function loadUsers(){
  const data = await api('users?page='+currentPage+'&limit='+pageSize);
  if(!data) return;
  const users = data.users || [];
  const sm = data.summary || {};
  let subtitle = (data.total||0)+' known user'+((data.total||0)===1?'':'s');
  if(sm.pass) subtitle += ' · '+sm.pass+' active pass'+(sm.pass===1?'':'es');
  const needVerify = (sm.free_exhausted||0)+(sm.pass_complete||0)+(sm.pass_expired||0);
  if(needVerify) subtitle += ' · '+needVerify+' need verification';
  if(sm.members) subtitle += ' · '+sm.members+' member'+(sm.members===1?'':'s');
  const rows = users.map(u => {
    const info = userStatusInfo(u);
    const name = u.name ? escapeHtml(u.name) : 'Telegram user';
    const username = u.username ? '<span style="font-size:.75rem;color:var(--muted)">@'+escapeHtml(u.username)+'</span>' : '';
    const member = u.membership_ok === true
      ? '<span class="badge badge-success">Member</span>'
      : u.membership_ok === false
        ? '<span class="badge badge-danger">Not joined</span>'
        : '<span class="badge badge-neutral">Unknown</span>';
    const memberDetail = u.membership_checked_at ? ' · checked '+formatRelative(u.membership_checked_at) : '';
    const activity = '<strong>'+Number(u.requests||0)+'</strong> delivered' +
      (u.has_progress
        ? '<div style="display:flex;align-items:center;gap:.5rem;margin-top:.35rem"><span class="badge badge-neutral">'+u.progress+' / '+u.total_videos+'</span><div style="flex:1;height:6px;background:var(--border);border-radius:3px;overflow:hidden"><div style="width:'+u.percentage+'%;height:100%;background:var(--accent);border-radius:3px;transition:width .3s ease"></div></div><span style="font-weight:600;min-width:40px">'+u.percentage+'%</span></div>'
        : '');
    const reset = u.has_progress
      ? '<button class="icon-btn danger" data-reset="'+escapeHtml(u.id)+'" title="Reset progress" aria-label="Reset user progress"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-9 9z"/><path d="M3 9v6h6"/></svg></button>'
      : '';
    const accessActions = u.owner ? '' :
      (u.premium_plan ? '<button type="button" class="ghost" data-edit-plan="'+escapeHtml(u.id)+'">Edit Premium</button><button type="button" class="ghost" data-remove-plan="'+escapeHtml(u.id)+'">Remove Premium</button>' : '') +
      (u.bot_admin ? '<button type="button" class="ghost" data-remove-admin="'+escapeHtml(u.id)+'">Remove Admin</button>' : '');
    return '<tr>' +
      '<td><div style="display:flex;flex-direction:column;gap:.2rem"><strong>'+name+'</strong>'+username+'<code style="width:fit-content;font-size:.72rem">'+escapeHtml(u.id)+'</code><div class="card-subtitle">Last seen: '+(u.last_seen ? formatRelative(u.last_seen) : '—')+'</div></div></td>' +
      '<td><span class="badge '+info.badge+'">'+info.label+'</span><div class="card-subtitle">'+escapeHtml(info.detail)+'</div><div class="card-subtitle" style="margin-top:.35rem">Membership: '+member+escapeHtml(memberDetail)+'</div></td>' +
      '<td>'+activity+'</td>' +
      '<td><div class="actions-cell">'+accessActions+reset+'</div></td>' +
      '</tr>';
  }).join('');
  $('#app').innerHTML =
    '<div class="card"><div class="card-header"><div><h2 class="card-title">Users</h2><p class="card-subtitle">'+escapeHtml(subtitle)+'</p></div>' +
      '<div class="actions-cell"><button type="button" id="addBotAdmin">Add Admin</button><button type="button" class="primary" id="addPremiumUser">Add Premium User</button></div></div>' +
    '<div class="card-body" style="padding:0">'+
    (rows ? '<div class="data-table-container"><table><thead><tr><th>User</th><th>Access / Quota</th><th>Activity</th><th style="width:60px"></th></tr></thead><tbody id="usersTable">'+rows+'</tbody></table></div>' : '<div class="empty"><div class="empty-icon">👥</div><h3 style="margin:0 0 .5rem">No users yet</h3><p style="margin:0;color:var(--muted)">Users appear here after they message the bot or open a video link.</p></div>')+
    '</div></div>' +
    '<dialog id="userAccessDialog" class="modal" aria-labelledby="userAccessTitle"><form id="userAccessForm">' +
      '<div class="modal-header"><h3 id="userAccessTitle" class="modal-title">Manage access</h3></div>' +
      '<div class="modal-body"><div class="form-group"><label for="accessUser">Telegram user ID</label><input id="accessUser" required maxlength="33" autocomplete="off"></div>' +
      '<div id="premiumFields"><div class="form-row"><div class="form-group"><label for="accessLimit">Total video allowance</label><input type="number" id="accessLimit" min="1" max="1000000" value="100"></div>' +
      '<div class="form-group"><label for="accessHours">Validity from now (hours)</label><input type="number" id="accessHours" min="1" max="87600" value="720"></div></div>' +
      '<p class="card-subtitle">Each delivery counts once. Editing a plan preserves deliveries already used. Premium bot messages and videos are deleted after 36 hours.</p></div>' +
      '<p class="card-subtitle" id="userAccessHint"></p></div>' +
      '<div class="modal-footer"><button type="button" id="cancelUserAccess">Cancel</button><button type="submit" class="primary">Save Access</button></div></form></dialog>';
  const pag = renderPagination(data.total||0, loadUsers);
  if(pag){ const w = document.createElement('div'); w.className='card-footer'; w.innerHTML = pag.html; $('#app .card').appendChild(w); pag.bind(w); }
  setupModals();
  const accessDialog = $('#userAccessDialog'), accessForm = $('#userAccessForm');
  const saveAccess = async (body, btn) => {
    btn.disabled = true;
    try {
      const result = await api('user-access', { method:'POST', body:JSON.stringify(body) });
      if(!result?.success) return;
      if(accessDialog.open) accessDialog.close();
      showToast(result.notified === false ? 'Premium saved. The user can open the bot and send /start to see the plan.' : 'User access saved.', 'success');
      if(currentView === 'users') await loadUsers();
    } catch {
      showToast('Could not confirm the change. Refresh Users before retrying.', 'error');
    } finally { btn.disabled = false; }
  };
  const openAccess = (action, user) => {
    const premium = action === 'premium';
    const plan = user?.premium_plan;
    accessForm.dataset.action = action;
    $('#userAccessTitle').textContent = premium ? (plan ? 'Edit Premium Plan' : 'Add Premium User') : 'Add Bot Admin';
    $('#accessUser').value = user?.id || '';
    $('#accessUser').readOnly = Boolean(user);
    $('#accessUser').placeholder = premium ? 'Telegram ID or known @username' : '123456789';
    $('#premiumFields').hidden = !premium;
    $('#accessLimit').required = premium;
    $('#accessHours').required = premium;
    $('#accessLimit').disabled = !premium;
    $('#accessHours').disabled = !premium;
    $('#accessLimit').value = plan?.limit || 100;
    $('#accessHours').value = plan ? Math.max(1, Math.ceil((plan.expires_at-Date.now())/3600000)) : 720;
    $('#userAccessHint').textContent = premium ? 'The user must have started the bot to receive the unlock message.' : 'Bot admins can use bot controls and get videos without GP Links. This does not give them a web admin login.';
    accessDialog.showModal();
  };
  $('#addBotAdmin').onclick = () => openAccess('admin');
  $('#addPremiumUser').onclick = () => openAccess('premium');
  $('#cancelUserAccess').onclick = () => accessDialog.close();
  accessForm.onsubmit = event => {
    event.preventDefault();
    const action = accessForm.dataset.action;
    const user = $('#accessUser').value.trim();
    const plan = action === 'premium' ? { limit: Number($('#accessLimit').value), hours: Number($('#accessHours').value) } : {};
    return saveAccess({ user, action, ...plan }, event.submitter);
  };
  $$('[data-edit-plan]').forEach(btn => btn.onclick = () => openAccess('premium', users.find(u => u.id === btn.dataset.editPlan)));
  $$('[data-remove-plan], [data-remove-admin]').forEach(btn => btn.onclick = () => {
    const action = btn.dataset.removePlan ? 'remove_premium' : 'remove_admin';
    if(confirm('Remove this user’s '+(btn.dataset.removePlan ? 'premium' : 'bot admin')+' access?')) {
      return saveAccess({ user: btn.dataset.removePlan || btn.dataset.removeAdmin, action }, btn);
    }
  });
  $$('button[data-reset]').forEach(btn => btn.addEventListener('click', () => { resetUserId = btn.dataset.reset; $('#resetUserId').textContent = resetUserId; $('#resetUserModal').style.display = 'flex'; }));
  $('#confirmResetUser').addEventListener('click', async () => {
    if(!resetUserId) return;
    const btn = $('#confirmResetUser'); btn.disabled = true; btn.textContent = 'Resetting…';
    const res = await api('reset-user', { method: 'POST', body: JSON.stringify({ user_id: resetUserId }) });
    if(res && res.success){ showToast('Progress reset for user '+resetUserId, 'success'); $('#resetUserModal').style.display = 'none'; resetUserId = null; loadUsers(); }
    btn.disabled = false; btn.textContent = 'Reset';
  });
}

async function loadSupport(){
  const data = await api('tickets?page='+currentPage+'&limit='+pageSize);
  if(!data) return;
  const tickets = data.tickets || [];
  const html = tickets.map(t => {
    const badgeClass = { open:'badge-info', in_progress:'badge-warning', resolved:'badge-success' }[t.status] || 'badge-neutral';
    const repliesHtml = (t.replies || []).map(r => '<div class="card" style="margin-top:.75rem;padding:.85rem"><p style="margin:0 0 .5rem">'+escapeHtml(r.text)+'</p><div style="display:flex;align-items:center;gap:.75rem;font-size:.7rem;color:var(--muted)"><span>'+escapeHtml(r.actor)+'</span><span>'+formatRelative(r.created_at)+'</span><span class="badge badge-outline '+badgeClass+'" style="font-size:.6rem">'+r.status+'</span><span>Attempts: '+r.attempts+'</span></div></div>').join('');
    return '<article class="card" style="margin-bottom:.75rem"><div class="card-header"><div style="display:flex;align-items:center;gap:.75rem;flex-wrap:wrap"><h3 class="card-title" style="margin:0">'+escapeHtml(t.ticket_id)+': '+escapeHtml(t.subject)+'</h3><span class="badge '+badgeClass+'">'+t.status+'</span></div></div><div class="card-body"><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:.75rem;font-size:.8rem;margin-bottom:.75rem"><div><span style="color:var(--muted)">User</span><br><strong>'+escapeHtml(t.name||'')+'</strong> <span style="color:var(--muted)">('+escapeHtml(t.telegram_id||'')+')</span></div><div><span style="color:var(--muted)">Category</span><br><strong>'+escapeHtml(t.category)+'</strong></div><div><span style="color:var(--muted)">Priority</span><br><strong>'+escapeHtml(t.priority)+'</strong></div><div><span style="color:var(--muted)">Created</span><br><strong>'+formatRelative(t.created_at)+'</strong></div></div><p style="margin:0 0 .75rem;color:var(--muted-strong)">'+escapeHtml(t.description)+'</p>'+repliesHtml+'</div><div class="card-footer"><form class="ticket-status-form" data-ticket="'+escapeHtml(t.ticket_id)+'"><select name="status" class="status-select" style="width:auto;min-width:140px"><option value="open"'+(t.status==='open'?' selected':'')+'>Open</option><option value="in_progress"'+(t.status==='in_progress'?' selected':'')+'>In Progress</option><option value="resolved"'+(t.status==='resolved'?' selected':'')+'>Resolved</option></select><button type="submit" class="primary" style="padding:.4rem .8rem;font-size:.75rem">Update</button></form></div></article>';
  }).join('');
  $('#app').innerHTML =
    '<div class="card"><div class="card-header"><div><h2 class="card-title">Support Tickets</h2><p class="card-subtitle">'+(data.total||0)+' total</p></div></div>' +
    '<div class="card-body" style="padding:1rem">'+(html || '<div class="empty"><div class="empty-icon">🎫</div><h3 style="margin:0 0 .5rem">No support tickets</h3><p style="margin:0;color:var(--muted)">Tickets appear when users submit them via the bot.</p></div>')+'</div></div>';
  const pag = renderPagination(data.total||0, loadSupport);
  if(pag){ const w = document.createElement('div'); w.className='card-footer'; w.innerHTML = pag.html; $('#app .card').appendChild(w); pag.bind(w); }
  $$('.ticket-status-form').forEach(form => form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ticketId = form.dataset.ticket;
    const status = form.querySelector('select').value;
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Updating…';
    const res = await api('ticket', { method: 'POST', body: JSON.stringify({ ticket_id: ticketId, status }) });
    if(res && res.success){ showToast('Ticket status updated', 'success'); loadSupport(); }
    btn.disabled = false; btn.textContent = 'Update';
  }));
}

async function loadLogs(){
  const data = await api('logs?limit=100');
  if(!data) return;
  const logs = data.logs || [];
  const rows = logs.map(l => '<tr><td>'+formatRelative(l.timestamp)+'</td><td><span class="badge badge-neutral">'+escapeHtml(l.type)+'</span></td><td style="font-family:var(--font-mono);font-size:.75rem;color:var(--muted-strong)">'+escapeHtml(l.message)+'</td></tr>').join('');
  $('#app').innerHTML =
    '<div class="card"><div class="card-header"><div style="display:flex;align-items:center;justify-content:space-between"><div><h2 class="card-title">Recent Logs</h2><p class="card-subtitle">'+logs.length+' entries</p></div><button class="danger" id="clearLogsBtn"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>Clear All</button></div></div>' +
    '<div class="card-body" style="padding:0">'+
    (rows ? '<div class="data-table-container"><table><thead><tr><th>Time</th><th>Type</th><th>Message</th></tr></thead><tbody>'+rows+'</tbody></table></div>' : '<div class="empty"><div class="empty-icon">📋</div><h3 style="margin:0 0 .5rem">No logs</h3></div>')+
    '</div></div>';
  $('#clearLogsBtn').addEventListener('click', async () => {
    if(!confirm('Clear all logs? This cannot be undone.')) return;
    const res = await api('clear-logs', { method: 'POST', body: JSON.stringify({}) });
    if(res && res.success){ showToast('Logs cleared', 'success'); loadLogs(); }
  });
}

async function loadSettings(){
  $('#app').innerHTML =
    '<div class="content-grid">' +
      '<section class="card"><div class="card-header"><h2 class="card-title">Bot Configuration</h2></div><div class="card-body"><dl style="margin:0;display:grid;grid-template-columns:auto 1fr;gap:.5rem 1.5rem;font-size:.85rem"><dt style="color:var(--muted)">Bot Username</dt><dd><strong>@'+escapeHtml(config.botUsername||'—')+'</strong></dd><dt style="color:var(--muted)">Setup Channel ID</dt><dd><code style="background:var(--code-bg);padding:.2rem .5rem;border-radius:4px">'+escapeHtml(config.channelId||'Not configured')+'</code></dd><dt style="color:var(--muted)">Base URL</dt><dd><code style="background:var(--code-bg);padding:.2rem .5rem;border-radius:4px">'+escapeHtml(config.baseUrl||'—')+'</code></dd><dt style="color:var(--muted)">Mode</dt><dd><span class="badge '+(config.serverless?'badge-info':'badge-success')+'">'+(config.serverless?'Serverless (Vercel)':'Self-hosted')+'</span></dd></dl></div></section>' +
      '<section class="card"><div class="card-header"><h2 class="card-title">Admin Account</h2></div><div class="card-body"><p style="margin:0 0 1rem;color:var(--muted)">Credentials are managed via Vercel environment variables.</p><div class="form-row"><div class="form-group"><label>Admin Username</label><input type="text" value="'+escapeHtml(config.adminUsername||'—')+'" disabled></div><div class="form-group"><label>Admin Password</label><input type="password" value="••••••••" disabled></div></div><p style="margin:1rem 0 0;color:var(--muted);font-size:.8rem">Set <code>ADMIN_USERNAME</code> and <code>ADMIN_PASSWORD</code> (≥16 chars) in Vercel project settings, then redeploy.</p></div></section>' +
      '<section class="card"><div class="card-header"><h2 class="card-title">Danger Zone</h2></div><div class="card-body"><p style="margin:0 0 1rem;color:var(--muted)">Irreversible actions.</p><div class="btn-group"><button class="danger" id="clearLogsBtn2"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>Clear All Logs</button></div></div></section>' +
    '</div>';
  $('#clearLogsBtn2').addEventListener('click', async () => {
    if(!confirm('Clear all logs? This cannot be undone.')) return;
    const res = await api('clear-logs', { method: 'POST', body: JSON.stringify({}) });
    if(res && res.success){ showToast('Logs cleared', 'success'); }
  });
}

async function loadChannel(){
  const [me, webhook, channel] = await Promise.all([api('telegram?sub=me'), api('telegram?sub=webhook'), api('telegram?sub=channel')]);
  if(!me) return;
  const status = (channel && channel.bot_status) || 'unknown';
  const isAdmin = ['creator','administrator'].includes(status);
  const canPost = channel && channel.can_post_messages === true;
  const statusBadge = isAdmin ? '<span class="badge badge-success">'+escapeHtml(status)+'</span>' : '<span class="badge badge-danger">'+escapeHtml(status)+'</span>';
  $('#app').innerHTML =
    '<div class="content-grid">' +
      '<section class="card"><div class="card-header"><h2 class="card-title">Bot Info</h2></div><div class="card-body"><dl style="margin:0;display:grid;grid-template-columns:auto 1fr;gap:.5rem 1.5rem;font-size:.85rem"><dt style="color:var(--muted)">Bot ID</dt><dd><code style="background:var(--code-bg);padding:.2rem .5rem;border-radius:4px">'+me.id+'</code></dd><dt style="color:var(--muted)">Username</dt><dd><strong>@'+escapeHtml(me.username)+'</strong></dd><dt style="color:var(--muted)">Name</dt><dd>'+escapeHtml(me.first_name)+'</dd></dl></div></section>' +
      '<section class="card"><div class="card-header"><h2 class="card-title">Webhook Status</h2></div><div class="card-body"><dl style="margin:0;display:grid;grid-template-columns:auto 1fr;gap:.5rem 1.5rem;font-size:.85rem"><dt style="color:var(--muted)">URL</dt><dd><code style="background:var(--code-bg);padding:.2rem .5rem;border-radius:4px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:block">'+escapeHtml((webhook&&webhook.url)||'Not set')+'</code></dd><dt style="color:var(--muted)">Pending Updates</dt><dd><strong>'+((webhook&&webhook.pending_update_count)||0)+'</strong></dd><dt style="color:var(--muted)">Max Connections</dt><dd><strong>'+((webhook&&webhook.max_connections)||40)+'</strong></dd><dt style="color:var(--muted)">Allowed Updates</dt><dd><code style="background:var(--code-bg);padding:.2rem .5rem;border-radius:4px;font-size:.7rem">'+escapeHtml(((webhook&&webhook.allowed_updates)||[]).join(', '))+'</code></dd><dt style="color:var(--muted)">IP Address</dt><dd><code style="background:var(--code-bg);padding:.2rem .5rem;border-radius:4px">'+escapeHtml((webhook&&webhook.ip_address)||'—')+'</code></dd></dl><div class="card-footer"><button class="primary" id="registerWebhookBtn"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>Register/Update Webhook</button></div></section>' +
      '<section class="card"><div class="card-header"><h2 class="card-title">Setup Channel Status</h2></div><div class="card-body"><dl style="margin:0;display:grid;grid-template-columns:auto 1fr;gap:.5rem 1.5rem;font-size:.85rem"><dt style="color:var(--muted)">Setup Channel ID</dt><dd><code style="background:var(--code-bg);padding:.2rem .5rem;border-radius:4px">'+escapeHtml(config.channelId||'Not configured')+'</code></dd><dt style="color:var(--muted)">Bot Status</dt><dd>'+statusBadge+'</dd><dt style="color:var(--muted)">Is Member</dt><dd><span class="badge '+(channel&&channel.bot_is_member?'badge-success':'badge-danger')+'">'+(channel&&channel.bot_is_member?'Yes':'No')+'</span></dd><dt style="color:var(--muted)">Can Post Messages</dt><dd><span class="badge '+(canPost?'badge-success':'badge-danger')+'">'+(canPost?'Yes ✓':'No ✗')+'</span></dd>'+(channel&&channel.error?'<dt style="color:var(--muted)">Error</dt><dd style="color:var(--danger)"><code style="background:var(--danger-light);padding:.2rem .5rem;border-radius:4px;display:block">'+escapeHtml(channel.error)+'</code></dd>':'')+'</dl><p style="margin:1rem 0 0;color:var(--muted);font-size:.8rem">Private setup channel for video uploads. It is never shown to users or used for membership checks. Bot must be an admin with <strong>Post Messages</strong> permission.</p></div></section>' +
    '</div>';
  $('#registerWebhookBtn').addEventListener('click', async () => {
    const btn = $('#registerWebhookBtn'); btn.disabled = true; btn.innerHTML = '<div class="spinner" style="width:16px;height:16px"></div><span>Registering…</span>';
    const res = await api('register-webhook', { method: 'POST' });
    if(res) showToast('Webhook registered: '+res.url, 'success');
    btn.disabled = false; btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>Register/Update Webhook';
    if(res) loadChannel();
  });
}

async function loadMembership(){
  const data = await api('membership-channels');
  if(!data) return;
  const channels = Array.isArray(data.channels) ? data.channels : [];
  const rows = channels.length ? channels.map(c =>
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:.75rem 0;border-bottom:1px solid var(--border)">' +
      '<label class="check-row" style="margin:0;display:flex;align-items:flex-start;gap:.65rem;cursor:pointer"><input type="checkbox" data-membership-active="'+escapeHtml(c.id)+'"'+(c.active !== false ? ' checked' : '')+' style="margin-top:.2rem"><span><strong>'+escapeHtml(c.title||c.id)+'</strong> <code style="font-size:.72rem">'+escapeHtml(c.id)+'</code><br><a href="'+escapeHtml(c.join_url)+'" target="_blank" rel="noopener" style="font-size:.75rem;color:var(--accent)">'+escapeHtml(c.join_url)+'</a></span></label>' +
      '<button class="icon-btn danger" data-remove-membership="'+escapeHtml(c.id)+'" title="Remove" aria-label="Remove membership channel">✕</button>' +
    '</div>'
  ).join('') : '<div class="empty" style="padding:1.5rem"><p style="margin:0;color:var(--muted)">No membership channels added yet. Add channels below to require users to join them.</p></div>';
  const activeChannels = channels.filter(c => c.active !== false);
  const activeCount = activeChannels.length;
  $('#app').innerHTML =
    '<div class="content-grid">' +
      '<section class="card"><div class="card-header"><h2 class="card-title">Add Membership Channel</h2></div><div class="card-body">' +
        '<div class="form-group"><label for="membershipChannelId">Channel ID or @username</label><input type="text" id="membershipChannelId" placeholder="-1001234567890 or @channel" autocomplete="off"></div>' +
        '<div class="form-row"><div class="form-group"><label for="membershipChannelTitle">Label (optional)</label><input type="text" id="membershipChannelTitle" placeholder="My channel" autocomplete="off"></div><div class="form-group"><label for="membershipJoinUrl">Join link (optional)</label><input type="text" id="membershipJoinUrl" placeholder="https://t.me/+InviteLink" autocomplete="off"></div></div>' +
        '<p style="margin:0 0 1rem;color:var(--muted);font-size:.8rem">The bot must be an administrator of this channel so it can verify membership. Public channels get a join link automatically; private channels can use an invite link or let the bot create one. The setup channel cannot be added here.</p>' +
        '<button class="primary" id="addMembershipChannelBtn">Add Channel</button>' +
      '</div></section>' +
      '<section class="card"><div class="card-header"><div><h2 class="card-title">Required Channels</h2><p class="card-subtitle">'+activeCount+' selected. Users must join or request to join every checked channel.</p></div></div><div class="card-body" id="membershipChannelList">'+rows+'</div><div class="card-footer"><button class="primary" id="saveMembershipSelectionBtn">Save Selection</button></div></section>' +
      '<section class="card"><div class="card-header"><div><h2 class="card-title">Test Membership</h2><p class="card-subtitle">Check bot access for a Telegram user ID.</p></div></div><div class="card-body">' +
        '<div class="form-group"><label for="testMembershipUserId">Telegram user ID</label><input type="text" id="testMembershipUserId" placeholder="123456789" autocomplete="off"></div>' +
        '<button class="ghost" id="testMembershipBtn">Check Membership</button>' +
        '<p id="testMembershipResult" class="card-subtitle" style="margin-top:.75rem"></p>' +
      '</div></section>' +
      (activeCount ? '<section class="card"><div class="card-header"><h2 class="card-title">Record an Existing Join Request</h2></div><div class="card-body">' +
        '<p class="card-subtitle">If you can see the user’s pending request in Telegram, select that channel and use the Telegram user ID above. This grants bot access for that channel; the Telegram request stays pending.</p>' +
        '<div class="form-group"><label for="recordRequestChannel">Required channel</label><select id="recordRequestChannel">' +
        activeChannels.map(c => '<option value="'+escapeHtml(c.id)+'">'+escapeHtml(c.title || c.id)+'</option>').join('') + '</select></div>' +
        '<button class="primary" id="recordRequestBtn">Record Request</button></div></section>' : '') +
    '</div>';
  $('#addMembershipChannelBtn').addEventListener('click', async () => {
    const channelId = $('#membershipChannelId').value.trim();
    if(!channelId) return showToast('Enter a channel ID or @username', 'error');
    const title = $('#membershipChannelTitle').value.trim();
    const join_url = $('#membershipJoinUrl').value.trim();
    const btn = $('#addMembershipChannelBtn'); btn.disabled = true; btn.textContent = 'Adding...';
    const res = await api('add-membership-channel', { method: 'POST', body: JSON.stringify({ channel_id: channelId, title, join_url }) });
    if(res && res.success){ showToast('Membership channel added', 'success'); return loadMembership(); }
    btn.disabled = false; btn.textContent = 'Add Channel';
  });
  $('#saveMembershipSelectionBtn').addEventListener('click', async () => {
    const list = $$('[data-membership-active]').map(i => ({ id: i.dataset.membershipActive, active: i.checked }));
    const btn = $('#saveMembershipSelectionBtn'); btn.disabled = true; btn.textContent = 'Saving...';
    const res = await api('save-membership-channels', { method: 'POST', body: JSON.stringify({ channels: list }) });
    btn.disabled = false; btn.textContent = 'Save Selection';
    if(res && res.success){ showToast('Membership selection saved', 'success'); loadMembership(); }
  });
  $$('[data-remove-membership]').forEach(btn => btn.addEventListener('click', async () => {
    if(!confirm('Remove this channel from membership checks?')) return;
    const res = await api('remove-membership-channel', { method: 'POST', body: JSON.stringify({ id: btn.dataset.removeMembership }) });
    if(res && res.success){ showToast('Membership channel removed', 'success'); loadMembership(); }
  }));
  $('#testMembershipBtn')?.addEventListener('click', async () => {
    const userId = $('#testMembershipUserId').value.trim();
    if(!/^[1-9]\d{0,19}$/.test(userId)) return showToast('Enter a numeric Telegram user ID', 'error');
    const btn = $('#testMembershipBtn'); btn.disabled = true; btn.textContent = 'Checking...';
    const res = await api('membership-check?user_id='+encodeURIComponent(userId));
    btn.disabled = false; btn.textContent = 'Check Membership';
    const out = $('#testMembershipResult');
    if(!res){ if(out) out.textContent = ''; return; }
    out.textContent = res.ok
      ? '✅ User '+res.user_id+' satisfies all channel requirements.'
      : '❌ User '+res.user_id+' is missing: '+res.missing.map(c => c.title || c.id).join(', ');
  });
  $('#recordRequestBtn')?.addEventListener('click', async () => {
    const user_id = $('#testMembershipUserId').value.trim();
    if(!/^[1-9][0-9]{0,19}$/.test(user_id)) return showToast('Enter a numeric Telegram user ID in Test Membership', 'error');
    const channel_id = $('#recordRequestChannel').value;
    const btn = $('#recordRequestBtn');
    btn.disabled = true;
    try {
      const res = await api('record-membership-request', { method: 'POST', body: JSON.stringify({ user_id, channel_id }) });
      if(res?.success) showToast('Request recorded. The user can tap Check membership again.', 'success');
    } finally {
      btn.disabled = false;
    }
  });
}

let modalsBound = false;
function setupModals(){
  if(modalsBound) return;
  modalsBound = true;
  $$('[data-close]').forEach(b => b.addEventListener('click', () => $$('.modal-overlay').forEach(m => m.style.display = 'none')));
  $$('.modal-overlay').forEach(m => m.addEventListener('click', e => { if(e.target === m) m.style.display = 'none'; }));
  document.addEventListener('keydown', (e) => { if(e.key==='Escape') $$('.modal-overlay').forEach(m => m.style.display = 'none'); });
}

document.addEventListener('DOMContentLoaded', () => {
  const params = new URLSearchParams(location.search);
  currentView = params.get('view') || 'dashboard';
  renderSidebar(); loadView(currentView);
});
</script></body></html>`;
}
