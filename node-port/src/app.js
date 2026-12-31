import { token, equal } from './services.js';

const DAY = 86400000;
const buttons = rows => ({ inline_keyboard: rows.map(row => row.map(([text, data]) => ({ text, callback_data: data }))) });
const menu = buttons([[['Next video','next'],['Random video','random']],[['Stats','stats'],['Help','help']],[['Premium','premium_access'],['Support','support_ticket']]]);

export class App {
  constructor(store, telegram, shortener, config, clock = Date.now) {
    Object.assign(this, { store, telegram, shortener, config, clock });
    this.userLocks = new Map();
    this.replyLocks = new Set();
    this.notificationLocks = new Set();
    this.libraryLock = Promise.resolve();
    this.broadcastBusy = false;
  }
  async log(message, type = 'info') {
    await this.store.transaction(s => { s.logs.push({ timestamp: new Date(this.clock()).toISOString(), type, message }); s.logs = s.logs.slice(-1000); });
  }
  async send(chat, text, keyboard = menu, minutes = 1) {
    const params = { chat_id: chat, text };
    if (keyboard) params.reply_markup = keyboard;
    const result = await this.telegram.call('sendMessage', params);
    if (result?.message_id) await this.schedule(chat, result.message_id, minutes, 'message');
    return result;
  }
  async schedule(chat, message, minutes, type) {
    await this.store.transaction(s => s.queue.push({ id: token(), chat_id: chat, message_id: message, delete_time: this.clock() + minutes * 60000, type, attempts: 0 }));
  }
  async makeLink(user, name, kind) {
    const raw = token(), now = this.clock();
    const url = new URL(kind === 'verification' ? '/verification' : '/premium', this.config.baseUrl);
    url.searchParams.set('user', user); url.searchParams.set('token', raw);
    // Fail closed: never substitute a fake shortener.
    const short = await this.shortener.shorten(url.href);
    await this.store.transaction(s => { s[kind][user] = { user_name: name, token: raw, short_url: short, created_at: now, expires_at: now + DAY, verified: false }; });
    return short;
  }
  async verified(user) {
    const s = await this.store.snapshot(), v = s.verification[user];
    return !!(v?.verified && v.expires_at > this.clock());
  }
  async verify(user, raw) {
    return this.store.transaction(s => {
      const v = s.verification[user];
      if (!v || v.expires_at <= this.clock() || !equal(v.token, raw)) return false;
      v.verified = true; v.last_verification = this.clock(); return true;
    });
  }
  async canVerify(user, raw) {
    const v = (await this.store.snapshot()).verification[user];
    return !!(v && v.expires_at > this.clock() && equal(v.token, raw));
  }
  async member(user) {
    if (!this.config.channelId) return true;
    const r = await this.telegram.call('getChatMember', { chat_id: this.config.channelId, user_id: user });
    return ['creator','administrator','member'].includes(r.status) || (r.status === 'restricted' && r.is_member === true);
  }
  async withUser(user, fn) {
    if (this.store.withLock) return this.store.withLock(`user:${user}`, fn);
    const prior = this.userLocks.get(user) || Promise.resolve();
    const current = prior.catch(() => {}).then(fn);
    this.userLocks.set(user, current);
    try { return await current; } finally { if (this.userLocks.get(user) === current) this.userLocks.delete(user); }
  }
  async withLibrary(fn) {
    if (this.store.withLock) return this.store.withLock('library', fn);
    const current = this.libraryLock.catch(() => {}).then(fn);
    this.libraryLock = current.catch(() => {});
    return current;
  }
  rememberUpdate(s, updateId) {
    const key = String(updateId ?? '');
    if (!key) return;
    s.updates[key] = this.clock();
    const keys = Object.keys(s.updates);
    for (const k of keys.slice(0, Math.max(0, keys.length - 2000))) delete s.updates[k];
  }
  async handleUpdate(update) {
    const m = update.message || update.callback_query?.message;
    const from = update.message?.from || update.callback_query?.from;
    if (!m?.chat?.id || !from?.id) return;
    const user = String(from.id), chat = m.chat.id, name = String(from.first_name || 'User').slice(0, 100);
    // Duplicate delivery is recorded after successful handling. Serialize same-user updates.
    return this.withUser(user, async () => {
      const key = String(update.update_id ?? '');
      if (key && (await this.store.snapshot()).updates[key]) return;
      try {
        await this.dispatch(update, user, chat, name);
        if (key) await this.store.transaction(s => this.rememberUpdate(s, key));
      } finally {
        if (update.callback_query?.id) await this.telegram.call('answerCallbackQuery', { callback_query_id: update.callback_query.id }).catch(() => {});
      }
    });
  }
  async dispatch(update, user, chat, name) {
    const message = update.message;
    let action = update.callback_query?.data || (message?.text || '').trim().split(/\s+/)[0].replace(/@[\w]+$/, '').replace(/^\//, '').toLowerCase();
    if (message?.video) {
      if (user !== this.config.adminTelegramId) return this.send(chat, 'Only the administrator can add videos.');
      const id = message.video.file_id;
      if (typeof id !== 'string' || !id || id.length > 1024) return this.send(chat, 'Invalid video ID.');
      const added = await this.withLibrary(() => this.store.transaction(s => { if (s.videos.includes(id)) return false; s.videos.push(id); return true; }));
      return this.send(chat, added ? 'Video added.' : 'Video already exists.');
    }
    if (action === 'support' || action === 'support_ticket') {
      if (String(chat) !== user) return this.send(chat, 'Open a private chat with the bot to request support.', null);
      const link = token();
      await this.store.transaction(s => { s.supportLinks[user] = { token: link, expires_at: this.clock() + 30 * 60000 }; });
      const url = new URL('/support', this.config.baseUrl); url.searchParams.set('user_id', user); url.searchParams.set('link', link); url.searchParams.set('name', name);
      return this.send(chat, 'Create a support ticket:', { inline_keyboard: [[{ text: 'Open support', url: url.href }]] });
    }
    if (!await this.verified(user)) {
      if (action === 'check_verification') return this.send(chat, 'Verification is not complete. Follow your link or request a new one.', buttons([[['Get new link','request_verification']]]));
      try {
        const url = await this.makeLink(user, name, 'verification');
        return this.send(chat, 'Complete verification, then return to the bot.', { inline_keyboard: [[{ text: 'Verify', url }],[{ text: 'Check verification', callback_data: 'check_verification' }]] });
      } catch { return this.send(chat, 'Verification is currently unavailable. Please try later.', null); }
    }
    if (action === 'check_verification') return this.send(chat, 'Verification is active for up to 24 hours.');
    if (!await this.member(user)) {
      const keyboard = this.config.channelJoinUrl ? { inline_keyboard: [[{ text: 'Join channel', url: this.config.channelJoinUrl }],[{ text: 'Check membership', callback_data: 'check_membership' }]] } : null;
      return this.send(chat, 'Channel membership is required.', keyboard);
    }
    if (action === 'check_membership' || action === 'start_verified') action = 'start';
    const state = await this.store.snapshot(), progress = Number(state.progress[user] || 0), count = state.videos.length;
    const percentage = count ? Math.min(100, Math.round(progress / count * 10000) / 100) : 0;
    switch (action) {
      case 'start': return this.send(chat, `Welcome, ${name}! Choose an action.`);
      case 'help': return this.send(chat, '/next /random /stats /reset /premium /support /help');
      case 'stats': return this.send(chat, `Progress: ${percentage}%\nVideos requested: ${Number(state.requests[user] || 0)}`, buttons([[['Reset progress','reset_confirm'],['Menu','start']]]));
      case 'reset_confirm': return this.send(chat, 'Reset your progress?', buttons([[['Yes, reset','reset'],['Cancel','stats']]]));
      case 'reset': await this.store.transaction(s => { s.progress[user] = 0; }); return this.send(chat, 'Progress reset.');
      case 'next':
      case 'random': {
        const allowed = await this.store.transaction(s => {
          const key = `${user}_${action}`, now = this.clock();
          if (s.rates[key] && now - s.rates[key] < 2000) return false;
          s.rates[key] = now; return true;
        });
        if (!allowed) return this.send(chat, 'Please wait before requesting another video.');
        const delivered = await this.withLibrary(async () => {
          const current = await this.store.snapshot(), size = current.videos.length;
          const index = action === 'next' ? Number(current.progress[user] || 0) : Math.floor(Math.random() * size);
          if (!size || index >= size) return size ? 'complete' : 'empty';
          const result = await this.telegram.call('sendVideo', { chat_id: chat, video: current.videos[index], caption: 'Video delivered!', protect_content: true });
          await this.store.transaction(s => {
            if (action === 'next') s.progress[user] = index + 1;
            s.requests[user] = Number(s.requests[user] || 0) + 1;
            const today = new Date(this.clock()).toISOString().slice(0, 10);
            s.dailyVideos[today] = Number(s.dailyVideos[today] || 0) + 1;
            if (result?.message_id) s.queue.push({ id: token(), chat_id: chat, message_id: result.message_id, delete_time: this.clock() + 15 * 60000, type: 'video', attempts: 0 });
            this.rememberUpdate(s, update.update_id);
          });
          return 'sent';
        });
        if (delivered !== 'sent') return this.send(chat, delivered === 'complete' ? 'You have completed the video library. Try /premium.' : 'No videos are available.');
        return this.send(chat, 'Your video is ready.');
      }
      case 'premium':
      case 'premium_access': {
        if (percentage < 100) return this.send(chat, 'Complete the video library to unlock premium access.');
        const active = state.premium[user];
        if (active?.expires_at > this.clock()) return this.send(chat, 'Your premium access is active.', { inline_keyboard: [[{ text: 'Open premium', url: active.short_url }]] });
        try {
          const url = await this.makeLink(user, name, 'premium');
          return this.send(chat, 'Your premium access is valid for 24 hours.', { inline_keyboard: [[{ text: 'Open premium', url }]] });
        } catch { return this.send(chat, 'Premium access is temporarily unavailable.'); }
      }
      case 'request_verification': return this.send(chat, 'Your verification is already active.');
      case 'retry': return this.send(chat, 'Choose an action.');
      default: return this.send(chat, 'Unknown command. Use /help.');
    }
  }
  async createReply(ticketId, text, actor) {
    if (typeof text !== 'string' || !text.trim() || text.trim().length > 3500) throw new Error('Invalid reply text');
    const id = token();
    await this.store.transaction(s => {
      const ticket = s.tickets.find(t => t.ticket_id === ticketId);
      if (!ticket || !ticket.verified_telegram_id) throw new Error('Ticket does not have a verified Telegram recipient');
      (ticket.replies ||= []).push({ id, text: text.trim(), actor, created_at: new Date(this.clock()).toISOString(), status: 'pending', attempts: 0 });
    });
    return this.deliverReply(ticketId, id);
  }
  async deliverTicketNotification(ticketId, kind) {
    const key = `${ticketId}:${kind}`;
    if (!['user','admin'].includes(kind) || this.notificationLocks.has(key)) throw new Error('Notification cannot be sent');
    this.notificationLocks.add(key);
    try {
      const work = await this.store.transaction(s => {
        const t = s.tickets.find(x => x.ticket_id === ticketId), n = t?.notifications?.[kind];
        if (!n || !['pending','failed','unknown'].includes(n.status)) throw new Error('Notification cannot be sent');
        const recipient = kind === 'user' ? t.verified_telegram_id : n.recipient;
        if (!recipient || (kind === 'user' && recipient !== n.recipient)) throw new Error('Notification recipient not verified');
        n.status = 'sending'; n.attempts++; n.last_attempt_at = new Date(this.clock()).toISOString();
        return { recipient, text: kind === 'user' ? `Support ticket ${t.ticket_id} was created. Our team will review it.` : `New support ticket ${t.ticket_id}: ${t.subject}` };
      });
      let status = 'sent';
      try { await this.telegram.call('sendMessage', { chat_id: work.recipient, text: work.text }); }
      catch { status = 'failed'; }
      await this.store.transaction(s => {
        const n = s.tickets.find(x => x.ticket_id === ticketId)?.notifications?.[kind];
        if (n) { n.status = status; n.finished_at = new Date(this.clock()).toISOString(); }
      });
      return status;
    } finally { this.notificationLocks.delete(key); }
  }
  async createBroadcast(text) {
    if (typeof text !== 'string' || !text.trim() || text.trim().length > 4000) return { success:false, message:'Message must contain 1–4000 characters' };
    if (this.broadcastBusy) return { success:false, message:'Another broadcast is in progress' };
    this.broadcastBusy = true;
    try {
      const id = token();
      const allUsers = Object.keys((await this.store.snapshot()).requests);
      const users = allUsers.filter(user => /^[1-9]\d{0,19}$/.test(user)), skipped = allUsers.length - users.length;
      if (users.length > 1000) return { success:false, message:'Broadcast exceeds the 1000-recipient limit; use a dedicated delivery system' };
      await this.store.transaction(s => {
        s.broadcasts.push({ id, text:text.trim(), created_at:new Date(this.clock()).toISOString(), recipients:users.map(user => ({ user, status:'pending', attempts:0 })) });
      });
      let sent = 0, failed = 0;
      for (const [index, user] of users.entries()) {
        if (await this.sendBroadcastRecipient(id, user) === 'sent') sent++; else failed++;
        if (index + 1 < users.length) await new Promise(resolve => setTimeout(resolve, 100));
      }
      await this.log(`Broadcast: ${sent} sent, ${failed} failed, ${skipped} skipped`);
      return { success:failed === 0 && skipped === 0, message:`Broadcast sent to ${sent} users; ${failed} failed; ${skipped} invalid recipients skipped`, sent, failed, skipped, broadcast_id:id };
    } finally { this.broadcastBusy = false; }
  }
  async retryBroadcastRecipient(id, user) {
    if (this.broadcastBusy) throw new Error('Another broadcast is in progress');
    this.broadcastBusy = true;
    try { return await this.sendBroadcastRecipient(id, user); }
    finally { this.broadcastBusy = false; }
  }
  async sendBroadcastRecipient(id, user) {
    const text = await this.store.transaction(s => {
      const b = s.broadcasts.find(x => x.id === id), r = b?.recipients.find(x => x.user === user);
      if (!r || !['pending','failed','unknown'].includes(r.status) || !/^[1-9]\d{0,19}$/.test(user)) throw new Error('Broadcast recipient cannot be sent');
      r.status = 'sending'; r.attempts++; r.last_attempt_at = new Date(this.clock()).toISOString();
      return b.text;
    });
    let status = 'sent';
    try { await this.telegram.call('sendMessage', { chat_id:user, text }); } catch { status = 'failed'; }
    await this.store.transaction(s => {
      const r = s.broadcasts.find(x => x.id === id)?.recipients.find(x => x.user === user);
      if (r) { r.status = status; r.finished_at = new Date(this.clock()).toISOString(); }
    });
    return status;
  }
  async deliverReply(ticketId, replyId) {
    if (this.replyLocks.has(replyId)) throw new Error('Reply is already being sent');
    this.replyLocks.add(replyId);
    try {
      const work = await this.store.transaction(s => {
        const t = s.tickets.find(x => x.ticket_id === ticketId), r = t?.replies?.find(x => x.id === replyId);
        if (!t?.verified_telegram_id || !r || !['pending','failed','unknown'].includes(r.status)) throw new Error('Reply cannot be sent');
        r.status = 'sending'; r.attempts++; r.last_attempt_at = new Date(this.clock()).toISOString();
        return { recipient: t.verified_telegram_id, text: r.text };
      });
      let status = 'sent', messageId = null;
      try {
        const result = await this.telegram.call('sendMessage', { chat_id: work.recipient, text: `Support reply (${ticketId}):\n\n${work.text}` });
        messageId = result?.message_id ?? null;
      } catch { status = 'failed'; }
      await this.store.transaction(s => {
        const r = s.tickets.find(x => x.ticket_id === ticketId)?.replies?.find(x => x.id === replyId);
        if (r) { r.status = status; r.message_id = messageId; r.finished_at = new Date(this.clock()).toISOString(); }
      });
      return status;
    } finally { this.replyLocks.delete(replyId); }
  }
  async checkVideoSample(limit = 5) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new Error('Sample must be between 1 and 10');
    const s = await this.store.snapshot(), results = [];
    for (const id of s.videos.slice(0, limit)) {
      try { await this.telegram.call('getFile', { file_id: id }); results.push({ file_id: id, result: 'accepted' }); }
      catch { results.push({ file_id: id, result: 'unknown' }); }
    }
    await this.store.transaction(state => { state.videoCheck = { checked_at: new Date(this.clock()).toISOString(), results }; });
    return results;
  }
  async processQueue(limit = Infinity) {
    const state = await this.store.snapshot();
    for (const item of state.queue.filter(x => x.delete_time <= this.clock()).slice(0, limit)) {
      try {
        await this.telegram.call('deleteMessage', { chat_id: item.chat_id, message_id: item.message_id });
        await this.store.transaction(s => { s.queue = s.queue.filter(x => x.id !== item.id); });
      } catch {
        await this.store.transaction(s => { const q = s.queue.find(x => x.id === item.id); if (q) { q.attempts++; q.delete_time = this.clock() + Math.min(3600000, 60000 * 2 ** Math.min(q.attempts, 5)); } });
      }
    }
  }
}
