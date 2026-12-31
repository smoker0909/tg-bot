import { escapeHtml as esc } from './services.js';
import { legacyPatternMatches, videoHealth } from './video-health.js';
import { legacyStats } from './admin-actions.js';

export const form = (action, csrf, fields, label) => `<form method="post" action="${action}"><input type="hidden" name="csrf" value="${esc(csrf)}">${fields}<button>${esc(label)}</button></form>`;
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${esc(value)}">`;
const empty = text => `<p>${esc(text)}</p>`;
const row = (label, value) => `<dt>${esc(label)}</dt><dd>${esc(value ?? '')}</dd>`;

export function renderAdminView(view, s, csrf, now = Date.now(), config = {}) {
  if (view === 'dashboard') {
    const stats = legacyStats(s), today = new Date(now).toISOString().slice(0, 10);
    return `<h2>Dashboard</h2><dl>${row('Videos', stats.total_videos)}${row('Users with progress', stats.total_users)}${row('Average progress (videos)', stats.average_progress)}${row('Videos delivered today (UTC)', s.dailyVideos?.[today] || 0)}${row('Pending deletions', s.queue.length)}${row('Support tickets', s.tickets.length)}</dl><p><a href="/admin?view=logs">View recent activity</a></p>`;
  }
  if (view === 'users') {
    const users = Object.entries(s.progress).map(([id, value]) => {
      const progress = Number(value) || 0;
      const percent = s.videos.length ? Math.min(100, Math.round(progress / s.videos.length * 10000) / 100) : 0;
      return `<tr><td>${esc(id)}</td><td>${esc(progress)} / ${s.videos.length}</td><td>${percent}%</td><td>${esc(s.requests[id] || 0)}</td><td>${form('/admin/reset-user',csrf,hidden('user_id',id),'Reset progress')}</td></tr>`;
    }).join('');
    return `<h2>Users</h2><p>Resetting progress removes the saved position; it does not delete the request count.</p>${users ? `<table><thead><tr><th>User ID</th><th>Progress</th><th>Completion</th><th>Requests</th><th>Action</th></tr></thead><tbody>${users}</tbody></table>` : empty('No users have saved progress.')}`;
  }
  if (view === 'videos') {
    const health = videoHealth(s.videos);
    const check = s.videoCheck ? `<h3>Last sample</h3><p>Checked ${esc(s.videoCheck.checked_at)}. A failed check is unknown, not proof of an invalid ID.</p><ul>${s.videoCheck.results.map(r => `<li><code>${esc(r.file_id)}</code>: ${esc(r.result)}</li>`).join('')}</ul>` : '';
    const videos = s.videos.map((v, i) => `<tr><td>${i + 1}</td><td><code>${esc(v)}</code></td><td>${legacyPatternMatches(v) ? 'Legacy pattern match' : 'Other pattern'}</td><td>${form('/admin/delete-video',csrf,hidden('video_id',v),'Delete video')}</td></tr>`).join('');
    const sampleLimit = config.serverless ? 2 : 10;
    return `<h2>Videos</h2><p>${health.total} IDs; ${health.legacy_pattern_matching} match the legacy heuristic. Pattern matching does not establish validity.</p>${form('/admin/check-videos',csrf,`<label>Sample first <input type="number" name="limit" value="${config.serverless ? 2 : 5}" min="1" max="${sampleLimit}" required> IDs using Telegram getFile</label>`,'Check sample')}${check}<h3>Add video</h3>${form('/admin/add-video',csrf,'<label>Telegram file ID <input name="video_id" maxlength="1024" required></label>','Add video')}<h3>Library</h3><p>Deleting an ID changes library order and adjusts saved progress.</p>${videos ? `<table><thead><tr><th>#</th><th>File ID</th><th>Pattern</th><th>Action</th></tr></thead><tbody>${videos}</tbody></table>` : empty('No videos in the library.')}`;
  }
  if (view === 'logs') {
    const logs = s.logs.slice(-100).reverse().map(log => `<tr><td>${esc(log.timestamp)}</td><td>${esc(log.type)}</td><td>${esc(log.message)}</td></tr>`).join('');
    return `<h2>Recent logs</h2>${form('/admin/clear-logs',csrf,'','Clear all logs')}${logs ? `<table><thead><tr><th>Time</th><th>Type</th><th>Message</th></tr></thead><tbody>${logs}</tbody></table>` : empty('No logs available.')}`;
  }
  if (view === 'support') {
    const tickets = s.tickets.slice().reverse().map(t => {
      const statuses = ['open','in_progress','resolved'].map(status => `<option value="${status}"${t.status === status ? ' selected' : ''}>${status}</option>`).join('');
      const details = row('User', `${t.name ?? ''} (${t.telegram_id ?? ''})`) + row('Email', t.email || 'Not provided') + row('Category', t.category) + row('Priority', t.priority) + row('Status', t.status) + row('Created', t.created_at) + row('Resolved', t.resolved_at || 'Not resolved') + row('Description', t.description);
      const replies = (t.replies || []).map(r => `<li><p>${esc(r.text)}</p><p>Status: ${esc(r.status)}; attempts: ${esc(r.attempts)}; by ${esc(r.actor)}</p>${['pending','failed','unknown'].includes(r.status) ? form('/admin/retry-reply',csrf,hidden('ticket_id',t.ticket_id) + hidden('reply_id',r.id),'Retry delivery') : ''}</li>`).join('');
      const notices = Object.entries(t.notifications || {}).map(([kind, n]) => `<li>${esc(kind)} notification: ${esc(n.status)} (${esc(n.attempts)} attempts)${['user','admin'].includes(kind) && ['pending','failed','unknown'].includes(n.status) ? form('/admin/retry-notification',csrf,hidden('ticket_id',t.ticket_id) + hidden('kind',kind),'Retry notification') : ''}</li>`).join('');
      const replyForm = t.verified_telegram_id ? form('/admin/reply',csrf,hidden('ticket_id',t.ticket_id) + '<label>Reply <textarea name="message" maxlength="3500" required></textarea></label>','Send reply') : empty('Unverified recipient: replies disabled.');
      return `<article><h3>${esc(t.ticket_id)}: ${esc(t.subject)}</h3><dl>${details}</dl>${form('/admin/ticket',csrf,hidden('ticket_id',t.ticket_id) + `<label>Ticket status <select name="status">${statuses}</select></label>`,'Update status')}<h4>Notifications</h4>${notices ? `<ul>${notices}</ul>` : empty('No notifications recorded.')}<h4>Reply history</h4>${replies ? `<ul>${replies}</ul>` : empty('No replies yet.')}${replyForm}</article>`;
    }).join('');
    return `<h2>Support tickets</h2><p>Replies require a verified support link. Retrying failed or uncertain delivery may duplicate messages.</p>${tickets || empty('No support tickets.')}`;
  }
  if (view === 'tools') {
    if (config.serverless) return '<h2>Broadcast</h2><p>Broadcast is disabled on serverless deployments; use a separate durable worker.</p>';
    const history = s.broadcasts.slice().reverse().map(b => `<article><p>${esc(b.created_at)}: ${esc(b.text)}</p><ul>${b.recipients.map(r => `<li>${esc(r.user)}: ${esc(r.status)} (${esc(r.attempts)} attempts)${['pending','failed','unknown'].includes(r.status) ? form('/admin/retry-broadcast',csrf,hidden('broadcast_id',b.id) + hidden('user_id',r.user),'Retry recipient') : ''}</li>`).join('')}</ul></article>`).join('');
    return `<h2>Broadcast</h2><p>Send plain text to up to 1000 users with a recorded video request. Delivery is synchronous; retrying uncertain outcomes may duplicate messages.</p>${form('/admin/broadcast',csrf,'<label>Message <textarea name="message" maxlength="4000" required></textarea></label>','Send broadcast')}<h3>Broadcast history</h3>${history || empty('No broadcasts recorded.')}`;
  }
  if (view === 'settings') return '<h2>Settings</h2><p>Settings are supplied through environment variables and are not editable here.</p>';
  return null;
}
