'use strict';

const telegram = window.Telegram?.WebApp;
const byId = id => document.getElementById(id);
const listView = byId('list-view'), detailView = byId('detail-view'), status = byId('status');
const newTicket = byId('new-ticket'), reply = byId('reply'), statusForm = byId('ticket-status');
const statusLabels = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved' };
let admin = false, page = 1, currentTicket = '', busy = false;
let createRequest, replyRequest;

function signedUserId() {
  let id = telegram.initDataUnsafe?.user?.id;
  if (!id) {
    try { id = JSON.parse(new URLSearchParams(telegram.initData).get('user') || 'null')?.id; } catch {}
  }
  return String(id || '');
}

async function api(action, input = {}) {
  if (!location.hostname.endsWith('.tgcloud.ai')) {
    let response;
    try {
      response = await fetch('/api/support', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...input, action, initData: telegram.initData, telegramUserId: signedUserId()
        })
      });
    } catch {
      throw new Error('Could not reach Support. Check your connection and try again.');
    }
    let result = null;
    try { result = await response.json(); } catch {}
    if (!response.ok) throw new Error(result?.error || 'Support is temporarily unavailable. Try again shortly.');
    if (!result) throw new Error('Support is temporarily unavailable. Try again shortly.');
    return result;
  }
  if (!telegram.Serverless?.call) throw new Error('Update Telegram and reopen Support.');
  return new Promise((resolve, reject) => {
    telegram.Serverless.call('support', { ...input, action, initData: telegram.initData }, (error, result) => {
      if (error) {
        const message = error.type === 'ENDPOINT_ERROR' ? error.message : 'Reopen Support in Telegram and try again.';
        reject(new Error(message));
      } else resolve(result);
    });
  });
}

async function run(operation) {
  if (busy) return;
  busy = true;
  document.querySelector('main').setAttribute('aria-busy', 'true');
  status.textContent = 'Working…';
  try {
    status.textContent = await operation() || '';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    busy = false;
    document.querySelector('main').removeAttribute('aria-busy');
  }
}

function element(tag, value) {
  const item = document.createElement(tag);
  item.textContent = value;
  return item;
}

function showListView() {
  listView.hidden = false;
  detailView.hidden = true;
  telegram.BackButton?.hide();
}

async function list(nextPage = page) {
  const result = await api('list', { page: nextPage });
  page = result.page;
  admin = result.admin;
  const pages = Math.max(1, Math.ceil(result.count / 20));
  byId('list-title').textContent = admin ? 'Support inbox' : 'My tickets';
  byId('pages').hidden = pages < 2;
  byId('page').textContent = `${page} of ${pages}`;
  byId('previous').disabled = page <= 1;
  byId('next').disabled = page >= pages;
  newTicket.hidden = admin;
  const rows = result.tickets.map(ticket => {
    const button = element('button', ticket.subject);
    button.type = 'button';
    const meta = element('span', `${ticket.id} · ${statusLabels[ticket.status] || ticket.status}`);
    meta.className = 'muted';
    button.append(meta);
    button.onclick = () => run(() => detail(ticket.id));
    const row = element('li', '');
    row.append(button);
    return row;
  });
  byId('tickets').replaceChildren(...(rows.length ? rows : [element('li', 'No tickets yet.')]));
  showListView();
}

async function detail(ticketId) {
  const { ticket } = await api('detail', { ticketId });
  if (ticketId !== currentTicket) {
    reply.reset();
    replyRequest = undefined;
  }
  currentTicket = ticketId;
  byId('subject').textContent = ticket.subject;
  byId('ticket-info').textContent = `${ticket.id} · ${statusLabels[ticket.status] || ticket.status}`;
  byId('description').textContent = ticket.description;
  const messages = ticket.messages.map(message => {
    const meta = element('p', message.delivery ? `${message.from} · ${message.delivery}` : message.from);
    meta.className = 'muted';
    const content = element('p', message.text);
    content.className = 'message';
    const row = element('li', '');
    row.append(meta, content);
    return row;
  });
  byId('conversation').replaceChildren(...(messages.length ? messages : [element('li', 'No replies yet.')]));
  reply.hidden = !ticket.canReply;
  statusForm.hidden = !admin;
  statusForm.elements.status.value = ticket.status;
  listView.hidden = true;
  detailView.hidden = false;
  telegram.BackButton?.show();
}

if (!telegram?.initData) {
  status.textContent = 'Open Support from the bot in an up-to-date Telegram app.';
  telegram?.ready();
} else {
  telegram.ready();
  telegram.expand?.();
  const back = () => run(showListView);
  byId('back').onclick = back;
  telegram.BackButton?.onClick(back);
  byId('refresh').onclick = () => run(() => list());
  byId('previous').onclick = () => run(() => list(page - 1));
  byId('next').onclick = () => run(() => list(page + 1));
  newTicket.oninput = () => { createRequest = undefined; };
  reply.oninput = () => { replyRequest = undefined; };
  newTicket.onsubmit = event => {
    event.preventDefault();
    run(async () => {
      const fields = Object.fromEntries(new FormData(newTicket));
      createRequest ||= crypto.randomUUID();
      const { ticket } = await api('create', { ...fields, requestId: createRequest });
      createRequest = undefined;
      newTicket.reset();
      await list(1);
      await detail(ticket.id);
      return 'Ticket created.';
    });
  };
  reply.onsubmit = event => {
    event.preventDefault();
    run(async () => {
      const message = reply.elements.message.value;
      replyRequest ||= crypto.randomUUID();
      const result = await api('reply', { ticketId: currentTicket, message, requestId: replyRequest });
      replyRequest = undefined;
      reply.reset();
      await detail(currentTicket);
      return result.delivery && result.delivery !== 'sent' ? 'Reply saved in Support. Chat delivery was not confirmed.' : 'Reply saved.';
    });
  };
  statusForm.onsubmit = event => {
    event.preventDefault();
    run(async () => {
      await api('status', { ticketId: currentTicket, status: statusForm.elements.status.value });
      await detail(currentTicket);
      return 'Status updated.';
    });
  };
  run(() => list(1));
}
