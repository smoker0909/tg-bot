import { createHash } from 'node:crypto';
import { token, equal } from './services.js';
import { renderTextThumbnail } from './thumbnails.js';

const DAY = 86400000;
const BOT_MESSAGE_LIFETIME_MS = 30 * 60 * 1000;
const PREMIUM_MESSAGE_LIFETIME_MS = 36 * 60 * 60 * 1000;
export const FREE_DEMO_VIDEOS = 3;
export const PASS_VIDEO_LIMIT = 20;
export const PASS_DURATION_MS = 3 * 60 * 60 * 1000;
export const USER_DELETE_GRACE_MS = 24 * 60 * 60 * 1000;
export const WEBHOOK_ALLOWED_UPDATES = ['message', 'callback_query', 'channel_post', 'my_chat_member', 'chat_member', 'chat_join_request'];
export const videoLibraryRevision = videos => createHash('sha256').update(JSON.stringify(videos)).digest('hex');
export const channelPostRevision = posts => videoLibraryRevision(posts.map(p => [p.id, p.message_id]));
const buttons = rows => ({ inline_keyboard: rows.map(row => row.map(([text, data]) => ({ text, callback_data: data }))) });
const activeMember = member => ['creator','administrator','member'].includes(member?.status) || (member?.status === 'restricted' && member?.is_member === true);
const leftMember = member => ['left','kicked'].includes(member?.status) || (member?.status === 'restricted' && member?.is_member !== true);
const VIDEO_BUTTON_TEXT = '🎬 Get Video';
const videoCaption = meta => (typeof meta?.caption === 'string' && meta.caption.trim() ? meta.caption.trim() : 'Tap the button below to watch this video.').slice(0, 800);
const videoButton = url => ({ inline_keyboard: [[{ text: VIDEO_BUTTON_TEXT, url }]] });
const menu = buttons([[['💬 Support','support_ticket']]]);
const accessMenu = buttons([[['🎬 Get Videos', 'premium_get']], [['💬 Support', 'support_ticket']]]);
const deliveryMenu = buttons([[['⏭️ Next Video', 'premium_next'], ['🔁 Get Again', 'premium_again']], [['💬 Support', 'support_ticket']]]);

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
  async send(chat, text, keyboard = menu) {
    const params = { chat_id: chat, text };
    if (keyboard) params.reply_markup = keyboard;
    const result = await this.telegram.call('sendMessage', params);
    if (result?.message_id) await this.store.transaction(s => this.queueDeliveredMessage(s, chat, result));
    return result;
  }
  queueDeliveredMessage(s, chat, result, type = 'message', videoId) {
    if (!result?.message_id) return;
    const deliveredAt = result.date > 0 ? result.date * 1000 : this.clock();
    const premium = s.premiumPlans?.[String(chat)]?.expires_at > deliveredAt;
    s.queue.push({ id: token(), chat_id: chat, message_id: result.message_id, delivered_at: deliveredAt, delete_time: deliveredAt + (premium ? PREMIUM_MESSAGE_LIFETIME_MS : BOT_MESSAGE_LIFETIME_MS), type, attempts: 0, ...(videoId ? { video_id: videoId } : {}) });
  }
  isBotAdmin(state, user) {
    return String(this.config.adminTelegramId || '') === user || state.botAdmins?.[user] === true;
  }
  async setUserAccess(user, action, limit, hours) {
    if (!/^[1-9]\d{0,19}$/.test(user) || user === String(this.config.adminTelegramId)) return null;
    if (action === 'premium' && (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000000 ||
      !Number.isSafeInteger(hours) || hours < 1 || hours > 87600)) return null;
    if (!['premium', 'admin', 'remove_premium', 'remove_admin'].includes(action)) return null;
    return this.withUser(user, async () => {
      const plan = await this.store.transaction(s => {
        s.premiumPlans ??= {};
        s.botAdmins ??= {};
        if (action === 'admin') s.botAdmins[user] = true;
        if (action === 'remove_admin') delete s.botAdmins[user];
        if (action === 'remove_premium') delete s.premiumPlans[user];
        if (action === 'premium') {
          s.premiumPlans[user] = {
            ...s.premiumPlans[user], limit, used: s.premiumPlans[user]?.used || 0,
            expires_at: this.clock() + hours * 3600000
          };
        }
        return s.premiumPlans[user];
      });
      if (action !== 'premium') return {};
      try {
        await this.send(user, this.premiumPlanText(plan, '⭐ Premium unlocked'), accessMenu);
        return { notified: true };
      } catch { return { notified: false }; }
    });
  }
  premiumPlanText(plan, heading = '⭐ Your premium plan') {
    return `${heading}\n\nVideos remaining: ${Math.max(0, plan.limit - plan.used)} of ${plan.limit}\nValid until: ${new Date(plan.expires_at).toISOString().slice(0, 16).replace('T', ' ')} UTC\nBot messages and videos auto-delete after 36 hours.\n\nTap Get Videos to receive one video at a time.`;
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
  async ensureVerificationLink(user, name) {
    const existing = (await this.store.snapshot()).verification[user];
    if (existing && !existing.verified && !existing.used_at && existing.expires_at > this.clock() && existing.short_url) return existing.short_url;
    return this.makeLink(user, name, 'verification');
  }
  playAccessState(state, user) {
    if (this.isBotAdmin(state, user)) return { allowed: true, mode: 'admin' };
    const premium = state.premiumPlans?.[user];
    if (premium) {
      if (premium.expires_at <= this.clock()) return { allowed: false, reason: 'premium_expired' };
      const remaining = premium.limit - premium.used;
      return remaining > 0 ? { allowed: true, mode: 'premium', remaining } : { allowed: false, reason: 'premium_complete' };
    }
    const access = state.playAccess?.[user] || {};
    const now = this.clock();
    const freeUsed = Number(access.free_used || 0);
    const passUsed = Number(access.pass_used || 0);
    const passExpiresAt = Number(access.pass_expires_at || 0);
    const passStartedAt = Number(access.pass_started_at || 0);
    if (passExpiresAt > now) {
      if (passUsed < PASS_VIDEO_LIMIT) {
        return { allowed: true, mode: 'pass', remaining: PASS_VIDEO_LIMIT - passUsed, free_used: freeUsed, pass_used: passUsed, pass_expires_at: passExpiresAt };
      }
      return { allowed: false, reason: 'pass_complete', free_used: freeUsed, pass_used: passUsed, pass_expires_at: passExpiresAt };
    }
    if (passStartedAt > 0) return { allowed: false, reason: 'pass_expired', free_used: freeUsed, pass_used: passUsed, pass_expires_at: passExpiresAt };
    if (freeUsed < FREE_DEMO_VIDEOS) {
      return { allowed: true, mode: 'free', remaining: FREE_DEMO_VIDEOS - freeUsed, free_used: freeUsed, pass_used: passUsed, pass_expires_at: 0 };
    }
    return { allowed: false, reason: 'free_exhausted', free_used: freeUsed, pass_used: passUsed, pass_expires_at: 0 };
  }
  async verified(user) {
    const access = this.playAccessState(await this.store.snapshot(), user);
    return !!(access.allowed && access.mode === 'pass');
  }
  async verify(user, raw) {
    return this.store.transaction(s => {
      if (s.premiumPlans?.[user] || this.isBotAdmin(s, user)) return false;
      const now = this.clock(), v = s.verification[user];
      if (!v || v.expires_at <= now || v.verified || v.used_at || !equal(v.token, raw)) return false;
      v.verified = true; v.last_verification = now; v.used_at = now;
      if (!s.playAccess) s.playAccess = {};
      const access = s.playAccess[user] || { free_used: 0, pass_started_at: 0, pass_expires_at: 0, pass_used: 0 };
      access.free_used = Math.max(Number(access.free_used || 0), FREE_DEMO_VIDEOS);
      access.pass_started_at = now;
      access.pass_expires_at = now + PASS_DURATION_MS;
      access.pass_used = 0;
      access.passes = Number(access.passes || 0) + 1;
      s.playAccess[user] = access;
      return true;
    });
  }
  async canVerify(user, raw) {
    const state = await this.store.snapshot();
    if (state.premiumPlans?.[user] || this.isBotAdmin(state, user)) return false;
    const v = state.verification[user];
    return !!(v && !v.verified && !v.used_at && v.expires_at > this.clock() && equal(v.token, raw));
  }
  requiredMembershipChannels(state) {
    return (state.membershipChannels || []).filter(c => c && typeof c.id === 'string' && c.id && c.active !== false &&
      !this.isSetupChannel(c.id, c.username) && String(c.id) !== String(this.config.channelId || ''));
  }
  async checkMembership(user) {
    const state = await this.store.snapshot();
    const required = this.requiredMembershipChannels(state);
    const requests = state.membershipRequests?.[user] || {};
    const joined = [], requestedChannels = [], missing = [];
    for (const channel of required) {
      let isMember = false;
      try {
        const r = await this.telegram.call('getChatMember', { chat_id: channel.id, user_id: user });
        isMember = activeMember(r);
      } catch (e) {
        await this.log(`getChatMember failed for user ${user} in channel ${channel.id}: ${String(e?.message || e).slice(0, 180)}`, 'warn');
      }
      const chanId = String(channel.id);
      const requested = Object.hasOwn(requests, chanId) || (channel.username && Object.hasOwn(requests, '@' + channel.username.toLowerCase()));
      if (isMember) joined.push(channel);
      else if (requested) requestedChannels.push(channel);
      else missing.push(channel);
    }
    return { required, joined, requested: requestedChannels, missing, ok: missing.length === 0, userId: user };
  }
  async member(user) {
    return (await this.checkMembership(user)).ok;
  }
  async resolveMembershipChannel(rawId, rawJoinUrl, rawTitle) {
    const input = String(rawId || '').trim();
    if (!/^(?:-[1-9]\d{0,19}|@[A-Za-z0-9_]{5,32})$/.test(input)) throw new Error('Invalid channel ID or @username');
    let chat;
    try { chat = await this.telegram.call('getChat', { chat_id: input }); }
    catch { throw new Error('Bot cannot access this channel. Add the bot as an administrator first.'); }
    const resolvedId = String(chat?.id ?? '');
    if (!/^-?[1-9]\d{0,19}$/.test(resolvedId)) throw new Error('Could not resolve channel ID');
    if (!['channel','supergroup','group'].includes(chat.type)) throw new Error('Add a Telegram channel or group, not a private chat');
    const username = typeof chat.username === 'string' ? chat.username.trim().replace(/^@/, '') : '';
    if (this.isSetupChannel(resolvedId, username) || String(resolvedId) === String(this.config.channelId || '')) {
      throw new Error('The setup channel cannot be used for membership.');
    }
    const me = await this.telegram.call('getMe');
    const botMember = await this.telegram.call('getChatMember', { chat_id: resolvedId, user_id: me.id });
    const botCanCheck = ['creator','administrator'].includes(botMember?.status) || (chat.type === 'group' && botMember?.status === 'member');
    if (!botCanCheck) throw new Error('Add the bot to this channel as an administrator so it can verify membership.');
    const validJoinUrl = value => {
      try {
        const u = new URL(value);
        return u.protocol === 'https:' && ['t.me','telegram.me'].includes(u.hostname.toLowerCase()) && !u.username && !u.password;
      } catch { return false; }
    };
    let joinUrl = String(rawJoinUrl || '').trim();
    if (joinUrl) {
      if (!validJoinUrl(joinUrl)) throw new Error('Join link must be an HTTPS t.me or telegram.me link');
    } else if (username) joinUrl = `https://t.me/${username}`;
    else if (typeof chat.invite_link === 'string' && validJoinUrl(chat.invite_link)) joinUrl = chat.invite_link;
    else {
      try { joinUrl = String(await this.telegram.call('exportChatInviteLink', { chat_id: resolvedId })); } catch { joinUrl = ''; }
    }
    if (!validJoinUrl(joinUrl)) throw new Error('Could not create a join link. Enter the channel join link manually.');
    const title = (String(rawTitle || '').trim() || String(chat.title || '').trim() || username || resolvedId).slice(0, 200);
    return { id: resolvedId, title, username, join_url: joinUrl, active: true, added_at: new Date(this.clock()).toISOString() };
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
  rememberUser(s, user, from, membershipOk) {
    if (!/^\d{1,20}$/.test(user)) return;
    if (!s.users) s.users = {};
    const nowIso = new Date(this.clock()).toISOString();
    const prev = s.users[user] || {};
    const fullName = [from?.first_name, from?.last_name].filter(part => typeof part === 'string' && part.trim()).join(' ').trim().slice(0, 120);
    const username = typeof from?.username === 'string' ? from.username.trim().replace(/^@/, '').slice(0, 64) : '';
    const next = {
      ...prev,
      name: fullName || prev.name || '',
      username: username || prev.username || '',
      first_seen: prev.first_seen || nowIso,
      last_seen: nowIso
    };
    if (typeof membershipOk === 'boolean') {
      next.membership_ok = membershipOk;
      next.membership_checked_at = nowIso;
    }
    s.users[user] = next;
  }
  rememberMembership(s, user, membershipOk) {
    if (!s.users?.[user] || typeof membershipOk !== 'boolean') return;
    s.users[user] = { ...s.users[user], membership_ok: membershipOk, membership_checked_at: new Date(this.clock()).toISOString() };
  }
  hasUserData(s, user) {
    for (const group of ['users','progress','requests','verification','premium','playAccess','supportLinks','pending','membershipPending','membershipRequests']) {
      if (s[group] && Object.hasOwn(s[group], user)) return true;
    }
    if (s.rates && Object.hasOwn(s.rates, `play_${user}`)) return true;
    if ((s.queue || []).some(item => !item.delivered_at && String(item.chat_id) === user)) return true;
    if ((s.tickets || []).some(ticket => String(ticket?.verified_telegram_id ?? '') === user || String(ticket?.telegram_id ?? '') === user)) return true;
    if ((s.broadcasts || []).some(b => (b.recipients || []).some(r => String(r?.user ?? '') === user))) return true;
    return false;
  }
  removeUserData(s, user, reason = 'left') {
    let changed = false;
    for (const group of ['users','progress','requests','verification','premium','playAccess','supportLinks','pending','membershipPending','membershipRequests']) {
      if (s[group] && Object.hasOwn(s[group], user)) { delete s[group][user]; changed = true; }
    }
    const rateKey = `play_${user}`;
    if (s.rates && Object.hasOwn(s.rates, rateKey)) { delete s.rates[rateKey]; changed = true; }
    if (Array.isArray(s.queue)) {
      const before = s.queue.length;
      // Chat messages still need to be deleted after an account is purged.
      s.queue = s.queue.filter(item => item.delivered_at || String(item.chat_id) !== user);
      if (s.queue.length !== before) changed = true;
    }
    if (Array.isArray(s.tickets)) {
      const before = s.tickets.length;
      s.tickets = s.tickets.filter(ticket => String(ticket?.verified_telegram_id ?? '') !== user && String(ticket?.telegram_id ?? '') !== user);
      if (s.tickets.length !== before) changed = true;
    }
    if (Array.isArray(s.broadcasts)) {
      for (const broadcast of s.broadcasts) {
        if (!Array.isArray(broadcast.recipients)) continue;
        const before = broadcast.recipients.length;
        broadcast.recipients = broadcast.recipients.filter(recipient => String(recipient?.user ?? '') !== user);
        if (broadcast.recipients.length !== before) changed = true;
      }
    }
    if (changed) {
      s.logs.push({ timestamp: new Date(this.clock()).toISOString(), type: 'info', message: `Deleted user data for ${user} (${reason}).` });
      s.logs = s.logs.slice(-1000);
    }
    return changed;
  }
  async scheduleUserDeletion(user, reasonKey, membershipOk) {
    if (!/^\d{1,20}$/.test(user) || !reasonKey) return false;
    return this.store.transaction(s => {
      if (!this.hasUserData(s, user)) return false;
      if (!s.deletions) s.deletions = {};
      const entry = s.deletions[user] || {};
      if (!Object.hasOwn(entry, reasonKey)) entry[reasonKey] = this.clock();
      s.deletions[user] = entry;
      if (typeof membershipOk === 'boolean') this.rememberMembership(s, user, membershipOk);
      return true;
    });
  }
  expireUserDeletionIfDue(s, user, now = this.clock()) {
    const entry = s.deletions?.[user];
    if (!entry) return false;
    const times = Object.values(entry).filter(Number.isFinite);
    if (!times.length) { delete s.deletions[user]; return false; }
    if (Math.max(...times) + USER_DELETE_GRACE_MS > now) return false;
    this.removeUserData(s, user, `left over 24 hours ago: ${Object.keys(entry).join(', ')}`);
    delete s.deletions[user];
    return true;
  }
  purgeDueDeletions(s, now = this.clock()) {
    if (!s.deletions) return 0;
    let deleted = 0;
    for (const user of Object.keys(s.deletions)) {
      if (this.expireUserDeletionIfDue(s, user, now)) deleted++;
    }
    return deleted;
  }
  async deletePendingUsers() {
    return this.store.transaction(s => {
      const users = Object.keys(s.deletions || {});
      for (const user of users) {
        this.removeUserData(s, user, 'pending deletion completed by admin');
        delete s.deletions[user];
      }
      return users.length;
    });
  }
  releaseUserDeletionReason(s, user, reasonKey) {
    if (!s.deletions?.[user]) return;
    if (this.expireUserDeletionIfDue(s, user)) return;
    const entry = s.deletions[user];
    delete entry[reasonKey];
    if (!Object.keys(entry).length) delete s.deletions[user];
  }
  resolveUserDeletion(s, user, membershipOk) {
    if (!s.deletions?.[user]) return;
    if (this.expireUserDeletionIfDue(s, user)) return;
    const entry = s.deletions[user];
    delete entry.bot;
    if (membershipOk === true) { delete s.deletions[user]; return; }
    if (!Object.keys(entry).length) delete s.deletions[user];
  }
  membershipMessage(membership) {
    const total = membership.required.length;
    const joinedCount = membership.joined.length;
    const requestedCount = membership.requested.length;
    if (!joinedCount && !requestedCount) {
      return `Channel membership is required.\n\nJoin or request to join each channel below, then tap Check membership. A recorded request counts immediately.`;
    }
    const lines = [];
    if (joinedCount) {
      const joined = membership.joined.map(c => `- ✅ ${String(c.title || c.id).slice(0, 80)}`).join('\n');
      lines.push(`You joined ${joinedCount} of ${total} required channel${total === 1 ? '' : 's'}:\n${joined}`);
    }
    if (requestedCount) {
      const requested = membership.requested.map(c => `- ✅ ${String(c.title || c.id).slice(0, 80)}`).join('\n');
      lines.push(`Request recorded${requestedCount === 1 ? '' : ' for ' + requestedCount + ' channels'} (counts toward bot access):\n${requested}`);
    }
    const missingCount = membership.missing.length;
    if (missingCount) {
      lines.push(`Join the remaining ${missingCount} channel${missingCount === 1 ? '' : 's'} or send a join request, then tap Check membership.`);
    }
    return `Channel membership is required.\n\n${lines.join('\n\n')}`;
  }
  membershipRows(membership, pendingPlay = '') {
    const rows = membership.missing.map(c => [{ text: `↗ ${c.title || 'Open channel'}`.slice(0, 60), url: c.join_url }]);
    rows.push([{ text: '✅ Check membership', callback_data: pendingPlay ? `check_membership:play:${pendingPlay}` : 'check_membership' }]);
    return rows;
  }
  async rememberMembershipPending(user, action, playToken = '') {
    if (!/^\d{1,20}$/.test(user)) return;
    const safeAction = /^[a-z_]{1,40}$/.test(action) ? action : 'start';
    const safeToken = /^[a-f0-9]{16,64}$/.test(playToken) ? playToken : '';
    await this.store.transaction(s => {
      if (!s.membershipPending) s.membershipPending = {};
      const entry = { action: safeToken ? 'check_membership' : safeAction, expires_at: this.clock() + DAY };
      if (safeToken) entry.play_token = safeToken;
      s.membershipPending[user] = entry;
    });
  }
  async notifyMembershipProgress(user) {
    if (!/^\d{1,20}$/.test(user)) return false;
    const state = await this.store.snapshot();
    if (!state.users?.[user]) return false;
    let membership;
    try { membership = await this.checkMembership(user); }
    catch { return false; }
    await this.store.transaction(s => { this.rememberMembership(s, user, membership.ok); });
    const pending = state.membershipPending?.[user];
    const pendingPlay = pending && pending.expires_at > this.clock() && /^[a-f0-9]{16,64}$/.test(String(pending.play_token || '')) ? pending.play_token : '';
    if (membership.ok) {
      return this.send(user, 'Membership verified. All required channels are joined or requested. Tap Continue to proceed.', {
        inline_keyboard: [[{ text: 'Continue', callback_data: pendingPlay ? `check_membership:play:${pendingPlay}` : 'check_membership' }]]
      });
    }
    return this.send(user, this.membershipMessage(membership), { inline_keyboard: this.membershipRows(membership, pendingPlay) });
  }
  mediaChannelIds(s) {
    const ids = new Set();
    for (const c of s.channels || []) if (c && c.id) ids.add(String(c.id));
    if (this.config.channelId) ids.add(String(this.config.channelId));
    return [...ids];
  }
  isSetupChannel(id, username) {
    const configured = String(this.config.channelId || '').toLowerCase();
    return !!configured && (configured === String(id ?? '').toLowerCase() ||
      !!username && configured === `@${String(username).toLowerCase()}`);
  }
  setupVideoIds(state) {
    const fromSetup = new Set();
    for (const control of Object.values(state.controlPosts || {})) {
      if (this.isSetupChannel(control.chat_id)) fromSetup.add(control.video_id);
    }
    return state.videos.filter(id => {
      const meta = state.videoMeta[id];
      return fromSetup.has(id) || this.isSetupChannel(meta?.source_channel, meta?.source_channel_username);
    });
  }
  async extractVideoMeta(video) {
    const meta = { thumb: video.thumbnail?.file_id || video.thumb?.file_id || '' };
    // The hosted Bot API cannot get a download path for files above 20 MB.
    // Telegram already supplied the file ID needed for playback.
    if (video.file_size > 20_000_000) return meta;
    try {
      const info = await this.telegram.call('getFile', { file_id: video.file_id });
      if (info?.file_path) meta.file_path = String(info.file_path).slice(0, 500);
    } catch { /* metadata lookup is best-effort */ }
    return meta;
  }
  async handleChannelPost(post) {
    const channelId = String(post.chat.id);
    if (!this.isSetupChannel(channelId, post.chat.username)) return;
    const document = post.document?.mime_type === 'video/mp4' ? post.document : null;
    const video = post.video || document;
    if (!video) return; // photo-only posts are media notifications, not library uploads
    const id = video.file_id;
    if (typeof id !== 'string' || !id || id.length > 1024) return;
    const meta = await this.extractVideoMeta(video);
    await this.withLibrary(() => this.store.transaction(st => {
      if (!st.videos.includes(id)) st.videos.push(id);
      const prev = st.videoMeta[id] || {};
      st.videoMeta[id] = {
        ...prev,
        media_type: post.video ? 'video' : 'document',
        thumb: prev.thumb || meta.thumb || '',
        file_path: meta.file_path || prev.file_path || '',
        caption: typeof post.caption === 'string' ? post.caption.slice(0, 900) : (prev.caption || ''),
        source_channel: channelId,
        source_channel_username: post.chat.username || '',
        added_at: prev.added_at || new Date(this.clock()).toISOString()
      };
    }));
    await this.sendControlMessage(channelId, id);
  }
  async sendControlMessage(channelId, videoId) {
    const s = await this.store.snapshot();
    const channels = s.channels || [];
    const controlId = token().slice(0, 10);
    const rows = channels.map((c, i) => [{ text: '📤 ' + (c.title || c.id), callback_data: `pub:${controlId}:${i}` }]);
    rows.push([{ text: '🖼 Set Thumbnail', callback_data: 'thumb:' + controlId }]);
    rows.push([{ text: '➕ Add Channel', callback_data: 'addch:' + controlId }]);
    try {
      const sent = await this.telegram.call('sendMessage', {
        chat_id: channelId,
        text: '🎬 Video saved to library.\nTap a channel to post it. 🖼 Set Thumbnail to replace thumbnail with an image or text.',
        reply_markup: { inline_keyboard: rows }
      });
      await this.store.transaction(st => {
        if (!st.videos.includes(videoId)) return;
        st.controlPosts[controlId] = { video_id: videoId, channel_ids: channels.map(c => String(c.id)), chat_id: String(channelId), message_id: sent?.message_id || null, created_at: new Date(this.clock()).toISOString() };
        const keys = Object.keys(st.controlPosts);
        for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete st.controlPosts[k];
      });
    } catch (e) { /* control message is best-effort */ }
  }
  async publishVideo(videoId, channelIds) {
    const s = await this.store.snapshot();
    if (!s.videos.includes(videoId)) return { success: false, message: 'Video not found in library', posted: {}, failed: {} };
    const meta = s.videoMeta[videoId] || {};
    const caption = videoCaption(meta);
    const posted = {}, failed = {};
    for (const rawId of channelIds || []) {
      const channelId = String(rawId);
      if (!s.channels.some(c => String(c.id) === channelId)) { failed[channelId] = 'Channel not configured'; continue; }
      try {
        const linkToken = token().slice(0, 32);
        const botUrl = `https://t.me/${this.config.botUsername}?start=play_${linkToken}`;
        const reply_markup = videoButton(botUrl);
        let msg = null;
        if (meta.thumb) msg = await this.telegram.call('sendPhoto', { chat_id: channelId, photo: meta.thumb, caption, reply_markup }).catch(() => null);
        const hasThumbnail = Boolean(msg);
        if (!msg) msg = await this.telegram.call('sendMessage', { chat_id: channelId, text: caption, reply_markup });
        const saved = await this.store.transaction(st => {
          if (!st.videos.includes(videoId)) return false;
          st.playLinks[linkToken] = { video_id: videoId, channel_id: channelId, created_at: new Date(this.clock()).toISOString(), expires_at: this.clock() + 30 * 86400000 };
          if (!Array.isArray(st.channelPosts[channelId])) st.channelPosts[channelId] = [];
          st.channelPosts[channelId].push({ id: token().slice(0, 12), video_id: videoId, message_id: msg.message_id, has_thumbnail: hasThumbnail, link: botUrl, token: linkToken, posted_at: new Date(this.clock()).toISOString() });
          return true;
        });
        if (!saved) {
          await this.telegram.call('deleteMessage', { chat_id: channelId, message_id: msg.message_id }).catch(() => {});
          failed[channelId] = 'Video was removed before posting finished';
          continue;
        }
        posted[channelId] = { message_id: msg.message_id, link: botUrl };
      } catch (e) { failed[channelId] = String(e?.message || e).slice(0, 200); }
    }
    return { success: Object.keys(posted).length > 0 && Object.keys(failed).length === 0, posted, failed };
  }
  async refreshChannelPosts() {
    const s = await this.store.snapshot();
    const result = { updated: 0, unchanged: 0, failed: 0, errors: [] };
    for (const [channelId, posts] of Object.entries(s.channelPosts || {})) {
      for (const post of posts || []) {
        if (!post?.token || !post?.message_id) { result.unchanged++; continue; }
        const botUrl = `https://t.me/${this.config.botUsername}?start=play_${post.token}`;
        const caption = videoCaption(s.videoMeta?.[post.video_id] || {});
        const reply_markup = videoButton(botUrl);
        let outcome = 'failed', failure = '';
        try {
          try {
            await this.telegram.call('editMessageCaption', { chat_id: channelId, message_id: post.message_id, caption, reply_markup });
            outcome = 'updated';
          } catch (captionError) {
            const captionMessage = String(captionError?.message || captionError);
            if (/message is not modified/i.test(captionMessage)) outcome = 'unchanged';
            else {
              try {
                await this.telegram.call('editMessageText', { chat_id: channelId, message_id: post.message_id, text: caption, reply_markup });
                outcome = 'updated';
              } catch (textError) {
                const textMessage = String(textError?.message || textError);
                if (/message is not modified/i.test(textMessage)) outcome = 'unchanged';
                else failure = textMessage;
              }
            }
          }
          if (outcome === 'updated' && post.link !== botUrl) {
            await this.store.transaction(st => {
              const target = (st.channelPosts?.[channelId] || []).find(p => p.id === post.id);
              if (target) target.link = botUrl;
            });
          }
        } catch (e) { outcome = 'failed'; failure = String(e?.message || e); }
        if (outcome === 'failed') {
          result.failed++;
          result.errors.push({ channel_id: channelId, message_id: post.message_id, error: failure.slice(0, 180) });
        } else result[outcome]++;
      }
    }
    return result;
  }
  async updateVideoThumbnail(videoId, thumb) {
    const value = typeof thumb === 'string' ? thumb.trim().slice(0, 1024) : '';
    if (!value) return null;
    const updated = await this.store.transaction(st => {
      if (!st.videos.includes(videoId)) return false;
      st.videoMeta[videoId] = { ...(st.videoMeta[videoId] || {}), thumb: value };
      return true;
    });
    if (!updated) return null;
    return this.syncVideoThumbnailPosts(videoId);
  }
  async syncVideoThumbnailPosts(videoId) {
    const s = await this.store.snapshot();
    const meta = s.videoMeta?.[videoId] || {};
    const result = { updated: 0, reposted: 0, unchanged: 0, failed: 0, errors: [] };
    if (!meta.thumb) return result;
    const caption = videoCaption(meta);
    for (const [channelId, posts] of Object.entries(s.channelPosts || {})) {
      for (const post of posts || []) {
        if (!post || post.video_id !== videoId || !post.token || !post.message_id) continue;
        const botUrl = `https://t.me/${this.config.botUsername}?start=play_${post.token}`;
        const reply_markup = videoButton(botUrl);
        let publishedMessageId = post.message_id;
        try {
          await this.telegram.call('editMessageMedia', {
            chat_id: channelId,
            message_id: post.message_id,
            media: { type: 'photo', media: meta.thumb, caption },
            reply_markup
          });
          result.updated++;
        } catch (editError) {
          const editMessage = String(editError?.message || editError);
          if (/message is not modified/i.test(editMessage)) {
            result.unchanged++;
          } else if (!/no media in the message/i.test(editMessage)) {
            result.failed++;
            result.errors.push({ channel_id: channelId, message_id: post.message_id, error: editMessage.slice(0, 180) });
            continue;
          } else {
            try {
              const sent = await this.telegram.call('sendPhoto', { chat_id: channelId, photo: meta.thumb, caption, reply_markup });
              publishedMessageId = sent.message_id;
              result.reposted++;
            } catch (repostError) {
              result.failed++;
              result.errors.push({ channel_id: channelId, message_id: post.message_id, error: String(repostError?.message || repostError).slice(0, 180) });
              continue;
            }
          }
        }
        const saved = await this.store.transaction(st => {
          const target = (st.channelPosts?.[channelId] || []).find(p => p.id === post.id && p.message_id === post.message_id);
          if (!target) return false;
          target.has_thumbnail = true;
          if (publishedMessageId !== post.message_id) {
            target.message_id = publishedMessageId;
            target.updated_at = new Date(this.clock()).toISOString();
          }
          return true;
        });
        if (publishedMessageId !== post.message_id) {
          await this.telegram.call('deleteMessage', { chat_id: channelId, message_id: saved ? post.message_id : publishedMessageId }).catch(() => {});
        }
      }
    }
    return result;
  }
  async deleteVideo(videoId) {
    const posts = [];
    await this.store.transaction(st => {
      const index = st.videos.indexOf(videoId);
      if (index < 0) throw new Error('Video not found');
      st.videos.splice(index, 1);
      for (const user of Object.keys(st.progress)) if (st.progress[user] > index) st.progress[user]--;
      delete st.videoMeta[videoId];
      for (const [k, v] of Object.entries(st.playLinks)) if (v.video_id === videoId) delete st.playLinks[k];
      for (const [cid, list] of Object.entries(st.channelPosts || {})) {
        for (const p of list) if (p.video_id === videoId) posts.push({ chat_id: cid, message_id: p.message_id });
        st.channelPosts[cid] = list.filter(p => p.video_id !== videoId);
        if (!st.channelPosts[cid].length) delete st.channelPosts[cid];
      }
    });
    for (const p of posts) await this.telegram.call('deleteMessage', p).catch(() => {});
  }
  async deleteAllVideos(expectedRevision) {
    return this.withLibrary(() => this.store.transaction(s => {
      if (videoLibraryRevision(s.videos) !== expectedRevision) return null;
      const deleted = s.videos.length;
      if (!deleted) return 0;
      s.videos = [];
      for (const key of ['videoMeta', 'videoLinks', 'playLinks', 'controlPosts', 'activeMessages', 'progress']) s[key] = {};
      s.activeVideo = '';
      delete s.videoCheck;
      for (const [user, pending] of Object.entries(s.pending || {})) {
        if (pending?.type === 'set_thumb') delete s.pending[user];
      }
      return deleted;
    }));
  }
  async deleteAllChannelPosts(channelId, expectedRevision) {
    const state = await this.store.snapshot();
    const channel = state.channels.find(c => String(c.id) === channelId);
    if (!channel || this.isSetupChannel(channelId, channel.username)) return { error: 'Select a media channel.' };
    let telegramId = channelId;
    // Resolve aliases before deleting anything, so the source channel is excluded even if saved by another name.
    if (channelId.startsWith('@') || String(this.config.channelId).startsWith('@')) {
      const chat = await this.telegram.call('getChat', { chat_id: channelId });
      if (!chat?.id || this.isSetupChannel(chat.id, chat.username)) return { error: 'Select a media channel.' };
      telegramId = String(chat.id);
    }
    return this.withLibrary(() => this.store.transaction(s => {
      if (!s.channels.some(c => String(c.id) === channelId)) return { error: 'Media channel no longer exists.' };
      const posts = s.channelPosts[channelId] || [];
      if (channelPostRevision(posts) !== expectedRevision) return { stale: true };
      const messageIds = new Set(posts.map(post => Number(post.message_id)).filter(id => Number.isSafeInteger(id) && id > 0));
      const tokens = new Set(posts.map(post => post.token).filter(Boolean));
      const now = this.clock();
      for (const messageId of messageIds) {
        s.queue.push({
          id: token(), chat_id: telegramId, channel_id: channelId, message_id: messageId,
          delete_time: now, type: 'media_post', attempts: 0
        });
      }
      for (const [key, link] of Object.entries(s.playLinks)) {
        if (String(link.channel_id) === channelId || tokens.has(key)) delete s.playLinks[key];
      }
      delete s.channelPosts[channelId];
      return { scheduled: messageIds.size };
    }));
  }
  async handleControlCallback(cb, user) {
    const [kind, controlId, idxText] = String(cb.data).split(':');
    const s = await this.store.snapshot();
    const control = s.controlPosts?.[controlId];
    const chatId = cb.message?.chat?.id;
    let allowed = this.isBotAdmin(s, user);
    if (!allowed && chatId) {
      try {
        const m = await this.telegram.call('getChatMember', { chat_id: chatId, user_id: user });
        allowed = ['creator', 'administrator'].includes(m.status);
      } catch { /* not authorized */ }
    }
    if (!allowed) {
      await this.telegram.call('answerCallbackQuery', { callback_query_id: cb.id, text: 'Not authorized' }).catch(() => {});
      return;
    }
    if (!control) {
      await this.telegram.call('answerCallbackQuery', { callback_query_id: cb.id, text: 'Control message expired' }).catch(() => {});
      return;
    }
    if (kind === 'pub') {
      const channelId = control.channel_ids?.[Number(idxText)];
      if (!channelId) {
        await this.telegram.call('answerCallbackQuery', { callback_query_id: cb.id, text: 'Channel missing' }).catch(() => {});
        return;
      }
      const res = await this.publishVideo(control.video_id, [channelId]);
      const ok = res.posted?.[channelId];
      const text = ok ? 'Posted ✓' : ('Failed: ' + String(res.failed?.[channelId] || res.message || 'error').slice(0, 150));
      await this.telegram.call('answerCallbackQuery', { callback_query_id: cb.id, text }).catch(() => {});
      return;
    }
    if (kind === 'thumb') {
      await this.telegram.call('answerCallbackQuery', { callback_query_id: cb.id, text: 'Check bot DM' }).catch(() => {});
      await this.store.transaction(st => { st.pending[user] = { type: 'set_thumb', video_id: control.video_id, at: this.clock() }; });
      await this.send(user, 'Thumbnail setup for this video:\n• Send an image (attach photo) — used as post thumbnail.\n• Or send text (max 120 chars) — rendered as a thumbnail image.\nSend /cancel to abort.', null).catch(() => {});
      return;
    }
    if (kind === 'addch') {
      await this.telegram.call('answerCallbackQuery', { callback_query_id: cb.id, text: 'Check bot DM' }).catch(() => {});
      await this.store.transaction(st => { st.pending[user] = { type: 'add_channel', at: this.clock() }; });
      await this.send(user, 'Send the new channel ID or @username now (optional label: <id> | Title). Bot must be admin there with Post Messages permission.', null).catch(() => {});
    }
  }
  async completeSetThumbPhoto(user, videoId, photoList) {
    const fileId = photoList[photoList.length - 1]?.file_id;
    if (!fileId) return this.send(user, 'No photo found. Send an image or text.', null);
    await this.store.transaction(st => { delete st.pending[user]; });
    const posts = await this.updateVideoThumbnail(videoId, String(fileId));
    if (!posts) return this.send(user, 'Video no longer exists.', null);
    const changed = posts.updated + posts.reposted;
    return this.send(user, changed ? `Thumbnail updated from photo. ${changed} channel post(s) updated.` : 'Thumbnail updated from photo. It will be used the next time this video is posted.', null);
  }
  async completeSetThumbText(user, videoId, rawText) {
    const text = String(rawText).trim().slice(0, 120);
    if (!text) return this.send(user, 'Send text for the thumbnail (1-120 chars), an image, or /cancel.', null);
    let url = '';
    try {
      const png = renderTextThumbnail(text);
      const id = token().slice(0, 32);
      await this.store.putBlob(id, 'image/png', png);
      url = String(this.config.baseUrl || '').replace(/\/+$/, '') + '/thumb/' + id;
    } catch { return this.send(user, 'Could not create thumbnail image. Try an image instead.', null); }
    await this.store.transaction(st => { delete st.pending[user]; });
    const posts = await this.updateVideoThumbnail(videoId, url);
    if (!posts) return this.send(user, 'Video no longer exists.', null);
    const changed = posts.updated + posts.reposted;
    return this.send(user, changed ? `Text thumbnail created. ${changed} channel post(s) updated.` : 'Text thumbnail created. It will be used the next time this video is posted.', null);
  }
  async completeAddChannel(user, raw) {
    const parts = String(raw).split('|');
    const id = parts[0].trim();
    const title = (parts[1] || '').trim().slice(0, 200);
    if (!/^(?:-[1-9]\d{0,19}|@[A-Za-z0-9_]{5,32})$/.test(id)) return this.send(user, 'Invalid channel ID. Send numeric ID like -1001234567890 or @username.', null);
    const result = await this.store.transaction(st => {
      delete st.pending[user];
      if (st.channels.some(c => c.id === id)) return 'duplicate';
      st.channels.push({ id, title, added_at: new Date(this.clock()).toISOString() });
      return 'added';
    });
    return this.send(user, result === 'duplicate' ? 'Channel already added.' : 'Channel added: ' + id + (title ? ' (' + title + ')' : ''), null);
  }
  async sendVerificationPrompt(chat, user, name, access, pendingPlay) {
    const intro = access.reason === 'pass_expired'
      ? 'Your 3-hour access has expired.'
      : access.reason === 'pass_complete'
        ? 'You have completed 20 videos in this pass.'
        : 'Your 3 free demo videos are complete.';
    let url;
    try { url = await this.ensureVerificationLink(user, name); }
    catch { return this.send(chat, 'Verification is currently unavailable. Please try again later.', null); }
    const rows = [[{ text: '🔓 Unlock More Videos', url }]];
    rows.push([{ text: 'Check verification', callback_data: pendingPlay ? `check_verification:play:${pendingPlay}` : 'check_verification' }]);
    return this.send(chat, `${intro} Verify with GP Links to unlock 20 more videos for 3 hours.`, { inline_keyboard: rows });
  }
  async handlePlayLink(update, rawToken) {
    const s = await this.store.snapshot();
    const entry = s.playLinks[rawToken];
    const videoId = entry?.video_id;
    if (!entry || entry.expires_at <= this.clock() || !videoId || !s.videos.includes(videoId)) {
      const chat = update.message.chat.id;
      await this.send(chat, 'This video link is invalid or the video was removed.', null);
      return;
    }
    return this.handleRegularUpdate({ ...update, __playVideo: videoId, __playToken: rawToken });
  }
  async handleMyChatMember(member) {
    const chat = member?.chat;
    const user = String(chat?.id ?? '');
    if (chat?.type !== 'private' || !/^\d{1,20}$/.test(user)) return false;
    const status = member?.new_chat_member;
    if (leftMember(status)) {
      return this.withUser(user, () => this.scheduleUserDeletion(user, 'bot'));
    }
    if (!activeMember(status)) return false;
    return this.withUser(user, () => this.store.transaction(s => {
      this.releaseUserDeletionReason(s, user, 'bot');
      return true;
    }));
  }
  async handleChatMember(member) {
    const chatId = String(member?.chat?.id ?? '');
    const target = member?.new_chat_member;
    const user = String(target?.user?.id ?? '');
    if (!/^-?[1-9]\d{0,19}$/.test(chatId) || !/^\d{1,20}$/.test(user)) return false;
    if (target?.user?.is_bot) return false;
    const leaving = leftMember(target);
    const joined = activeMember(target);
    if (!leaving && !joined) return false;
    const newlyJoined = joined && !activeMember(member?.old_chat_member);
    const state = await this.store.snapshot();
    const channel = this.requiredMembershipChannels(state).find(channel => channel.id === chatId);
    if (!channel) return false;
    const reasonKey = `channel:${chatId}`;
    return this.withUser(user, async () => {
      if (leaving) {
        await this.store.transaction(s => {
          const requests = s.membershipRequests?.[user];
          if (!requests) return;
          delete requests[chatId];
          if (channel.username) delete requests[`@${channel.username.toLowerCase()}`];
          if (!Object.keys(requests).length) delete s.membershipRequests[user];
        });
        return this.scheduleUserDeletion(user, reasonKey);
      }
      const released = await this.store.transaction(s => {
        this.releaseUserDeletionReason(s, user, reasonKey);
        return true;
      });
      if (newlyJoined) await this.notifyMembershipProgress(user).catch(() => {});
      return released;
    });
  }
  async handleChatJoinRequest(request) {
    const chatId = String(request?.chat?.id ?? '');
    const user = String(request?.from?.id ?? '');
    if (request?.from?.is_bot) return false;
    return this.recordMembershipRequest(user, chatId);
  }
  async recordMembershipRequest(user, chatId) {
    if (!/^-?[1-9]\d{0,19}$/.test(chatId) || !/^[1-9]\d{0,19}$/.test(user)) return false;
    return this.withUser(user, () => this.store.transaction(s => {
      if (!this.requiredMembershipChannels(s).some(channel => channel.id === chatId)) return false;
      this.releaseUserDeletionReason(s, user, `channel:${chatId}`);
      s.membershipRequests ??= {};
      s.membershipRequests[user] ??= {};
      s.membershipRequests[user][chatId] ??= this.clock();
      return true;
    }));
  }
  async handleUpdate(update) {
    // Schedule stored user data deletion 24 hours after a user blocks the bot or leaves a required channel.
    if (update.my_chat_member) return this.handleMyChatMember(update.my_chat_member);
    if (update.chat_member) return this.handleChatMember(update.chat_member);
    // Handle chat join requests for required membership channels
    if (update.chat_join_request) return this.handleChatJoinRequest(update.chat_join_request);
    // Handle channel posts: video ingestion from main or media channels
    const post = update.channel_post;
    if (post?.chat?.id && (post.video || post.document?.mime_type === 'video/mp4')) {
      return this.handleChannelPost(post);
    }
    // Points: deep link t.me/<bot>?start=play_<token>
    if (update.message?.text && update.message.chat?.id === update.message.from?.id) {
      const hit = /^\/start\s+play_([a-f0-9]{16,64})$/.exec(update.message.text.trim());
      if (hit) return this.handlePlayLink(update, hit[1]);
    }
    return this.handleRegularUpdate(update);
  }
  async handleRegularUpdate(update) {
    // Handle regular messages and callback queries
    const m = update.message || update.callback_query?.message;
    const from = update.message?.from || update.callback_query?.from;
    if (!m?.chat?.id || !from?.id) return;
    const user = String(from.id), chat = m.chat.id, name = String(from.first_name || 'User').slice(0, 100);
    return this.withUser(user, async () => {
      const key = String(update.update_id ?? '');
      if (key && (await this.store.snapshot()).updates[key]) return;
      try {
        await this.dispatch(update, user, chat, name);
        await this.store.transaction(s => {
          if (key) this.rememberUpdate(s, key);
          this.resolveUserDeletion(s, user, update.__membershipOk);
          this.rememberUser(s, user, from, update.__membershipOk);
        });
      } finally {
        if (update.callback_query?.id) await this.telegram.call('answerCallbackQuery', { callback_query_id: update.callback_query.id }).catch(() => {});
      }
    });
  }
  async dispatch(update, user, chat, name) {
    const message = update.message;
    // Admin control callbacks from setup-channel control messages (bypass user gates)
    const cb = update.callback_query;
    if (cb && typeof cb.data === 'string' && /^(pub|addch|thumb):/.test(cb.data)) {
      return this.handleControlCallback(cb, user);
    }
    // Admin pending input in private chat (adding a channel, setting a thumbnail)
    const pre = await this.store.snapshot();
    if (message && String(chat) === user) {
      const pending = pre.pending?.[user];
      const isCommand = typeof message.text === 'string' && message.text.startsWith('/');
      if (pending?.type === 'add_channel' && typeof message.text === 'string' && !isCommand) return this.completeAddChannel(user, message.text);
      if (pending?.type === 'set_thumb') {
        if (isCommand && /^\/cancel\b/i.test(message.text.trim())) {
          await this.store.transaction(st => { delete st.pending[user]; });
          return this.send(user, 'Thumbnail setup cancelled.', null);
        }
        if (Array.isArray(message.photo) && message.photo.length) return this.completeSetThumbPhoto(user, pending.video_id, message.photo);
        if (typeof message.text === 'string' && !isCommand) return this.completeSetThumbText(user, pending.video_id, message.text);
      }
    }
    let action = cb?.data || (message?.text || '').trim().split(/\s+/)[0].replace(/@[\w]+$/, '').replace(/^\//, '').toLowerCase();
    let replayToken = '';
    if (cb && typeof cb.data === 'string') {
      const replay = /^check_membership:play:([a-f0-9]{16,64})$/.exec(cb.data);
      const verificationReplay = /^check_verification:play:([a-f0-9]{16,64})$/.exec(cb.data);
      if (replay) { action = 'check_membership'; replayToken = replay[1]; }
      else if (verificationReplay) { action = 'check_verification'; replayToken = verificationReplay[1]; }
    }
    if (action === 'addchannel' && String(chat) === user) {
      if (!this.isBotAdmin(pre, user)) return this.send(chat, 'Not authorized.', null);
      const rest = (message?.text || '').trim().replace(/^\/addchannel(@\w+)?\s*/i, '');
      if (!rest) return this.send(chat, 'Usage: /addchannel <channel_id> | <optional title>', null);
      return this.completeAddChannel(user, rest);
    }
    // Required membership channels gate every user action, including existing and unverified users.
    let pendingAction = '';
    if (action === 'check_membership' || action === 'start_verified') {
      const pending = pre.membershipPending?.[user];
      if (pending && pending.expires_at > this.clock()) {
        if (!replayToken && pending.play_token) replayToken = pending.play_token;
        if (pending.action && pending.action !== 'check_membership') pendingAction = pending.action;
      }
    }
    const isAdmin = this.isBotAdmin(pre, user);
    let membership;
    try { membership = isAdmin ? { ok: true } : await this.checkMembership(user); }
    catch (e) {
      await this.log(`Membership check failed for ${user}: ${String(e?.message || e).slice(0, 180)}`, 'error');
      return this.send(chat, 'Could not check channel membership right now. Please try again in a moment.', null);
    }
    if (!isAdmin) update.__membershipOk = membership.ok;
    if (!membership.ok) {
      const pendingPlay = replayToken || (/^[a-f0-9]{16,64}$/.test(String(update.__playToken || '')) ? update.__playToken : '');
      const nextPending = action === 'check_membership' || action === 'start_verified'
        ? (pendingAction || 'check_membership')
        : action;
      await this.rememberMembershipPending(user, nextPending, pendingPlay);
      const text = this.membershipMessage(membership);
      const reply_markup = { inline_keyboard: this.membershipRows(membership, pendingPlay) };
      if (action === 'check_membership' && cb?.message?.message_id && String(chat) === user) {
        try {
          return await this.telegram.call('editMessageText', { chat_id: chat, message_id: cb.message.message_id, text, reply_markup });
        } catch (error) {
          if (/message is not modified/i.test(error.message)) return;
        }
      }
      return this.send(chat, text, reply_markup);
    }
    if (pre.membershipPending?.[user]) await this.store.transaction(s => { delete s.membershipPending?.[user]; });
    if (action === 'check_membership' || action === 'start_verified') action = pendingAction || 'start';
    if (action === 'support' || action === 'support_ticket') {
      if (String(chat) !== user) return this.send(chat, 'Open a private chat with the bot to request support.', null);
      if (this.config.supportMiniAppName) {
        const appLink = this.config.supportMiniAppName === 'main' ? '?startapp=support' : `/${this.config.supportMiniAppName}`;
        const url = `https://t.me/${this.config.botUsername}${appLink}`;
        return this.send(chat, 'Open Support inside Telegram:', { inline_keyboard: [[{ text: 'Open support', url }]] });
      }
      const link = token();
      await this.store.transaction(s => { s.supportLinks[user] = { token: link, expires_at: this.clock() + 30 * 60000 }; });
      const url = new URL('/support', this.config.baseUrl); url.searchParams.set('user_id', user); url.searchParams.set('link', link); url.searchParams.set('name', name);
      return this.send(chat, 'Create a support ticket:', { inline_keyboard: [[{ text: 'Open support', url: url.href }]] });
    }
    const pendingPlay = replayToken || (/^[a-f0-9]{16,64}$/.test(String(update.__playToken || '')) ? update.__playToken : '');
    if (replayToken) {
      const entry = (await this.store.snapshot()).playLinks?.[replayToken];
      if (!entry || entry.expires_at <= this.clock() || !entry.video_id) return this.send(chat, 'This video link is invalid or the video was removed.', null);
      update = { ...update, __playVideo: entry.video_id };
    }
    const state = await this.store.snapshot();
    const access = this.playAccessState(state, user);
    const managed = access.mode === 'admin' || Boolean(state.premiumPlans?.[user]);
    const getVideo = ['premium_get', 'premium_next', 'premium_again'].includes(action);
    if (getVideo && !managed) return this.send(chat, 'This video menu is no longer available. Open a video link from a media channel.');
    if (managed) {
      if (String(chat) !== user) return this.send(chat, 'Open a private chat with the bot to use your video access.', null);
      if (!access.allowed) return this.send(chat, access.reason === 'premium_expired'
        ? 'Your premium plan has expired. Contact Support to renew.'
        : 'You’ve used all deliveries in your premium plan. Contact Support to add more.');
      if (getVideo) {
        const last = state.premiumPlans?.[user]?.last_video || state.playAccess?.[user]?.last_admin_video;
        const index = state.videos.indexOf(last);
        const previous = action === 'premium_again' && state.queue.find(item =>
          item.type === 'video' && String(item.chat_id) === user && item.message_id === cb?.message?.message_id);
        const videoId = action === 'premium_again' ? previous?.video_id : state.videos[(index + 1) % state.videos.length];
        if (action === 'premium_again' && !state.videos.includes(videoId)) return this.send(chat, 'That video is no longer available. Tap Get Videos to continue.', accessMenu);
        if (!videoId) return this.send(chat, 'No videos are available right now.', accessMenu);
        update = { ...update, __playVideo: videoId };
      } else if (!update.__playVideo) {
        return this.send(chat, access.mode === 'admin'
          ? '🛡️ Admin access is active. Videos do not require GP Links verification.'
          : this.premiumPlanText(state.premiumPlans[user]), accessMenu);
      }
    }
    if (!update.__playVideo && ['check_verification', 'request_verification', 'verify'].includes(action)) {
      if (access.allowed && access.mode === 'pass') {
        const expires = new Date(access.pass_expires_at).toISOString();
        return this.send(chat, `Verification is active. You have ${access.remaining} video(s) left in this pass, valid until ${expires}.`);
      }
      if (access.allowed && access.mode === 'free') return this.send(chat, `You still have ${access.remaining} free demo video(s). Open a video link from a media channel to watch.`);
      return this.sendVerificationPrompt(chat, user, name, access, '');
    }
    // Direct play link from a media channel post: deliver this specific video in private chat.
    if (update.__playVideo) {
      const videoId = update.__playVideo;
      if (!state.videos.includes(videoId)) return this.send(chat, 'This video is no longer available.', null);
      if (!access.allowed) return this.sendVerificationPrompt(chat, user, name, access, pendingPlay);
      const rateKey = `play_${user}`, last = state.rates[rateKey];
      if (last && this.clock() - last < 2000) return this.send(chat, 'Please wait a moment before opening another video link.');
      await this.store.transaction(s => { s.rates[rateKey] = this.clock(); });
      let result;
      try {
        const document = state.videoMeta[videoId]?.media_type === 'document';
        result = await this.telegram.call(document ? 'sendDocument' : 'sendVideo', {
          chat_id: chat, [document ? 'document' : 'video']: videoId,
          caption: access.mode === 'premium' ? `Video delivered! ${access.remaining - 1} premium deliveries left.` : 'Video delivered!',
          protect_content: true, ...(managed ? { reply_markup: deliveryMenu } : {})
        });
      } catch (e) {
        await this.log(`Play delivery failed for video ${videoId.slice(0, 24)}: ${String(e?.message || e).slice(0, 180)}`, 'error');
        return this.send(chat, 'This video is unavailable right now. Please open another video link from the channel.', null);
      }
      await this.store.transaction(s => {
        s.requests[user] = Number(s.requests[user] || 0) + 1;
        const today = new Date(this.clock()).toISOString().slice(0, 10);
        s.dailyVideos[today] = Number(s.dailyVideos[today] || 0) + 1;
        this.queueDeliveredMessage(s, chat, result, 'video', managed ? videoId : undefined);
        if (update.update_id != null) this.rememberUpdate(s, update.update_id);
        if (access.mode === 'premium') {
          const plan = s.premiumPlans[user];
          plan.used++;
          if (action !== 'premium_again') plan.last_video = videoId;
          return;
        }
        if (!s.playAccess) s.playAccess = {};
        const a = s.playAccess[user] || { free_used: 0, pass_started_at: 0, pass_expires_at: 0, pass_used: 0 };
        if (access.mode === 'free') a.free_used = Math.min(FREE_DEMO_VIDEOS, Number(a.free_used || 0) + 1);
        else if (access.mode === 'pass') a.pass_used = Number(a.pass_used || 0) + 1;
        else if (access.mode === 'admin' && action !== 'premium_again') a.last_admin_video = videoId;
        s.playAccess[user] = a;
      });
      if (!managed) return this.send(chat, 'Your video is ready.');
      return;
    }
    switch (action) {
      case 'start': {
        if (access.allowed && access.mode === 'pass') {
          return this.send(chat, `Welcome, ${name}! Your pass is active: ${access.remaining} video(s) remaining. Open a video link from a media channel to watch it here.`);
        }
        if (access.allowed && access.mode === 'free') {
          return this.send(chat, `Welcome, ${name}! You have ${access.remaining} free demo video(s). Open a video link from a media channel to watch it here.`);
        }
        return this.sendVerificationPrompt(chat, user, name, access, '');
      }
      case 'help': return this.send(chat, 'Open a video link from a media channel to watch it here. Use /support for help.');
      default: return this.send(chat, 'Open a video link from a media channel to watch it here.');
    }
  }
  async createReply(ticketId, text, actor, requestId) {
    if (typeof text !== 'string' || !text.trim() || text.trim().length > 3500) throw new Error('Invalid reply text');
    const id = token();
    const previous = await this.store.transaction(s => {
      const ticket = s.tickets.find(t => t.ticket_id === ticketId);
      if (!ticket || !ticket.verified_telegram_id) throw new Error('Ticket does not have a verified Telegram recipient');
      const replies = ticket.replies ||= [];
      const prior = requestId && replies.find(reply => reply.request_id === requestId && reply.actor === actor);
      if (prior) return prior.status;
      replies.push({ id, text: text.trim(), actor, request_id: requestId, created_at: new Date(this.clock()).toISOString(), status: 'pending', attempts: 0 });
      return null;
    });
    if (previous) return previous;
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
      let status = 'sent', result;
      try { result = await this.telegram.call('sendMessage', { chat_id: work.recipient, text: work.text }); }
      catch { status = 'failed'; }
      await this.store.transaction(s => {
        this.queueDeliveredMessage(s, work.recipient, result);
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
    let status = 'sent', result;
    try { result = await this.telegram.call('sendMessage', { chat_id:user, text }); } catch { status = 'failed'; }
    await this.store.transaction(s => {
      this.queueDeliveredMessage(s, user, result);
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
      let status = 'sent', result;
      try {
        result = await this.telegram.call('sendMessage', { chat_id: work.recipient, text: `Support reply (${ticketId}):\n\n${work.text}` });
      } catch { status = 'failed'; }
      await this.store.transaction(s => {
        this.queueDeliveredMessage(s, work.recipient, result);
        const r = s.tickets.find(x => x.ticket_id === ticketId)?.replies?.find(x => x.id === replyId);
        if (r) { r.status = status; r.message_id = result?.message_id ?? null; r.finished_at = new Date(this.clock()).toISOString(); }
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
  async processQueue(limit = Infinity, budgetMs = Infinity, include = () => true) {
    const deadline = Date.now() + budgetMs;
    const state = await this.store.snapshot();
    const now = this.clock();
    let deleted = 0;
    for (const item of state.queue.filter(x => !x.blocked && x.delete_time <= now && include(x)).sort((a, b) => a.delete_time - b.delete_time).slice(0, limit)) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      try {
        await this.telegram.call('deleteMessage', { chat_id: item.chat_id, message_id: item.message_id }, Math.min(15000, remaining));
      } catch (error) {
        if (!/message to delete not found/i.test(error?.message || '')) {
          await this.store.transaction(s => {
            const job = s.queue.find(x => x.id === item.id);
            if (!job) return;
            job.attempts++;
            if (job.type === 'media_post' && /message can(?:'t|not) be deleted/i.test(error?.message || '')) {
              job.blocked = true;
            } else {
              job.delete_time = this.clock() + Math.min(3600000, 60000 * 2 ** Math.min(job.attempts, 5));
            }
          });
          continue;
        }
      }
      await this.store.transaction(s => { s.queue = s.queue.filter(x => x.id !== item.id); });
      deleted++;
    }
    return deleted;
  }
}
