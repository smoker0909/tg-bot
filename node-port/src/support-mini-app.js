import { createHmac } from 'node:crypto';
import { equal, token } from './services.js';
import { performAdminAction } from './admin-actions.js';

const categories = ['technical_issues', 'channel', 'video', 'other'];
const priorities = ['low', 'normal', 'high'];
const text = (value, limit) => typeof value === 'string' && value.trim().length <= limit ? value.trim() : '';

// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
export function telegramSupportUser(raw, botToken, now) {
  if (typeof raw !== 'string' || raw.length > 8192 || !botToken) return null;
  const params = new URLSearchParams(raw);
  if (new Set(params.keys()).size !== [...params].length) return null;
  const hash = params.get('hash'), authDate = params.get('auth_date');
  if (!/^[a-f0-9]{64}$/.test(hash || '') || !/^\d{1,12}$/.test(authDate || '')) return null;
  const age = now - Number(authDate) * 1000;
  if (age < -60_000 || age > 60 * 60_000) return null;
  params.delete('hash');
  params.sort();
  const payload = [...params].map(([key, value]) => `${key}=${value}`).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(botToken).digest();
  if (!equal(hash, createHmac('sha256', key).update(payload).digest('hex'))) return null;
  try {
    const user = JSON.parse(params.get('user'));
    if (!Number.isSafeInteger(user?.id) || user.id <= 0) return null;
    return { id: String(user.id), name: text(user.first_name, 100) || 'Telegram user' };
  } catch { return null; }
}

function publicTicket(ticket) {
  return {
    id: ticket.ticket_id, subject: ticket.subject, status: ticket.status, category: ticket.category,
    priority: ticket.priority, createdAt: ticket.created_at
  };
}

export async function performSupportMiniAction(app, body) {
  const user = telegramSupportUser(body.initData, app.config.botToken, app.clock());
  if (!user || user.id !== body.telegramUserId) return [401, { error: 'Reopen Support from the Telegram bot.' }];
  const admin = app.isBotAdmin(await app.store.snapshot(), user.id);
  if (!admin) {
    let membership;
    try { membership = await app.checkMembership(user.id); }
    catch { return [503, { error: 'Could not check channel membership right now. Reopen Support in a moment.' }]; }
    if (!membership.ok) return [403, { error: 'Join all required channels in the bot, then reopen Support.' }];
  }
  const own = t => String(t.verified_telegram_id || '') === user.id;
  const visible = t => admin || own(t);
  const canReply = t => admin && /^[1-9]\d{0,19}$/.test(String(t.verified_telegram_id || ''));

  if (body.action === 'list') {
    const state = await app.store.snapshot();
    const tickets = state.tickets.filter(visible);
    const count = tickets.length;
    const page = Math.min(Math.max(1, Math.ceil(count / 20)), Number.isSafeInteger(body.page) && body.page > 0 ? body.page : 1);
    return [200, { admin, page, count, tickets: tickets.reverse().slice((page - 1) * 20, page * 20).map(publicTicket) }];
  }

  if (body.action === 'create') {
    const subject = text(body.subject, 150), description = text(body.description, 3500);
    const requestId = text(body.requestId, 64);
    if (!subject || !description || !categories.includes(body.category) || !priorities.includes(body.priority) || !requestId) {
      return [400, { error: 'Enter a subject, description, category and priority.' }];
    }
    const saved = await app.store.transaction(state => {
      const prior = state.tickets.find(t => own(t) && t.mini_request_id === requestId);
      if (prior) return { ticket: prior };
      const now = app.clock(), key = `mini-support:${user.id}`;
      if (now - (state.httpLimits[key] ?? -Infinity) < 10_000) return null;
      state.httpLimits[key] = now;
      const ticket = {
        ticket_id: `TKT-${token().slice(0, 12)}`, mini_request_id: requestId, name: user.name,
        telegram_id: user.id, verified_telegram_id: user.id, email: '', subject, description,
        category: body.category, priority: body.priority, created_at: new Date(now).toISOString(),
        status: 'open', admin_notes: '', resolved_at: null, notifications: {}
      };
      if (app.config.adminTelegramId) ticket.notifications.admin = { recipient: app.config.adminTelegramId, status: 'pending', attempts: 0 };
      state.tickets.push(ticket);
      return { ticket, created: true };
    });
    if (!saved) return [429, { error: 'Wait a few seconds before opening another ticket.' }];
    if (saved.created && saved.ticket.notifications.admin) {
      await app.deliverTicketNotification(saved.ticket.ticket_id, 'admin').catch(() => {});
    }
    return [saved.created ? 201 : 200, { ticket: publicTicket(saved.ticket) }];
  }

  const ticketId = text(body.ticketId, 100);
  if (!ticketId) return [400, { error: 'Select a ticket first.' }];
  const state = await app.store.snapshot();
  const ticket = state.tickets.find(t => t.ticket_id === ticketId && visible(t));
  if (!ticket) return [404, { error: 'Ticket not found.' }];

  if (body.action === 'detail') {
    const replies = (ticket.replies || []).map(reply => ({
      text: reply.text, createdAt: reply.created_at, from: 'Support', ...(admin ? { delivery: reply.status } : {})
    }));
    const followups = (ticket.support_messages || []).map(entry => ({
      text: entry.text, createdAt: entry.createdAt, from: admin ? 'Requester' : 'You'
    }));
    const messages = [...replies, ...followups].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return [200, { ticket: { ...publicTicket(ticket), description: ticket.description, messages, canReply: admin ? canReply(ticket) : ticket.status !== 'resolved' } }];
  }
  if (body.action === 'status') {
    if (!admin) return [403, { error: 'Only support admins can change ticket status.' }];
    const result = await performAdminAction(app, 'update_ticket_status', { ticket_id: ticketId, status: body.status });
    return result.success ? [200, { success: true }] : [400, { error: result.message }];
  }
  if (body.action === 'reply') {
    const message = text(body.message, 3500), requestId = text(body.requestId, 64);
    if (!message || !requestId) return [400, { error: 'Enter a message first.' }];
    if (canReply(ticket)) {
      const delivery = await app.createReply(ticketId, message, 'Telegram Support', requestId);
      return [200, { success: true, delivery }];
    }
    if (admin || !own(ticket)) return [403, { error: 'This ticket has no verified Telegram recipient.' }];
    const saved = await app.store.transaction(s => {
      const current = s.tickets.find(t => t.ticket_id === ticketId && own(t) && t.status !== 'resolved');
      if (!current) return false;
      const messages = current.support_messages ||= [];
      if (!messages.some(entry => entry.requestId === requestId)) {
        messages.push({ requestId, text: message, createdAt: new Date(app.clock()).toISOString() });
      }
      return true;
    });
    return saved ? [200, { success: true }] : [409, { error: 'This ticket has been closed.' }];
  }
  return [400, { error: 'Unknown support action.' }];
}
