// Shared by the compatibility API and the Node HTML forms.
export function legacyStats(s) {
  const progress = Object.values(s.progress).map(Number);
  const average = progress.length ? Math.round((progress.reduce((sum, n) => sum + n, 0) / progress.length) * 100) / 100 : 0;
  return { total_videos: s.videos.length, total_users: progress.length, average_progress: average };
}

export const readActions = new Set(['get_stats', 'get_logs', 'get_support_tickets', 'get_videos', 'get_channels', 'get_video_meta', 'get_membership_channels']);
export const writeActions = new Set(['clear_logs', 'update_ticket_status', 'broadcast_message', 'reset_user_progress', 'add_video', 'delete_video', 'add_channel', 'remove_channel', 'post_video', 'refresh_channel_posts', 'add_membership_channel', 'remove_membership_channel', 'save_membership_channels', 'record_membership_request']);

export function readAdminAction(s, action) {
  switch (action) {
    case 'get_stats': return legacyStats(s);
    case 'get_logs': return s.logs.slice(-100).reverse();
    case 'get_support_tickets': return s.tickets.slice().reverse();
    case 'get_videos': return s.videos;
    case 'get_channels': return s.channels || [];
    case 'get_video_meta': return { meta: s.videoMeta || {}, posts: s.channelPosts || {} };
    case 'get_membership_channels': return s.membershipChannels || [];
    default: throw new Error('Unknown read action');
  }
}

async function removeChannel(app, channelId) {
  const posts = [];
  const removed = await app.store.transaction(s => {
    const before = s.channels.length;
    s.channels = s.channels.filter(c => c.id !== channelId);
    for (const p of s.channelPosts[channelId] || []) posts.push({ chat_id: channelId, message_id: p.message_id });
    const tokens = new Set((s.channelPosts[channelId] || []).map(p => p.token).filter(Boolean));
    for (const [k, v] of Object.entries(s.playLinks || {})) if (v.channel_id === channelId || tokens.has(k)) delete s.playLinks[k];
    delete s.channelPosts[channelId];
    return s.channels.length !== before;
  });
  for (const p of posts) await app.telegram.call('deleteMessage', p).catch(() => {});
  return removed;
}

export async function performAdminAction(app, action, body) {
  if (action === 'broadcast_message') {
    if (app.config.serverless) return { success:false, message:'Broadcast is disabled on serverless deployment; use a durable worker.' };
    return app.createBroadcast(body.message);
  }
  if (action === 'add_channel') {
    const id = typeof body.channel_id === 'string' ? body.channel_id.trim() : '';
    if (!/^(?:-[1-9]\d{0,19}|@[A-Za-z0-9_]{5,32})$/.test(id)) return { success: false, message: 'Invalid channel ID or @username' };
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '';
    const added = await app.store.transaction(s => {
      if (s.channels.some(c => c.id === id)) return false;
      s.channels.push({ id, title, added_at: new Date(app.clock()).toISOString() });
      return true;
    });
    if (!added) return { success: false, message: 'Channel already added' };
    return { success: true, message: 'Channel added' };
  }
  if (action === 'remove_channel') {
    const id = typeof body.channel_id === 'string' ? body.channel_id.trim() : '';
    const removed = await removeChannel(app, id);
    return removed ? { success: true } : { success: false, message: 'Channel not found' };
  }
  if (action === 'add_membership_channel') {
    try {
      const channel = await app.resolveMembershipChannel(body.channel_id, body.join_url, body.title);
      const duplicate = await app.store.transaction(s => {
        if (!Array.isArray(s.membershipChannels)) s.membershipChannels = [];
        if (s.membershipChannels.some(c => c.id === channel.id)) return true;
        s.membershipChannels.push(channel);
        return false;
      });
      if (duplicate) return { success: false, message: 'Channel is already in the membership list' };
      return { success: true, message: 'Membership channel added', channel };
    } catch (e) {
      return { success: false, message: String(e?.message || e).slice(0, 220) };
    }
  }
  if (action === 'record_membership_request') {
    const user = typeof body.user_id === 'string' ? body.user_id.trim() : '';
    const channelId = typeof body.channel_id === 'string' ? body.channel_id.trim() : '';
    const recorded = await app.recordMembershipRequest(user, channelId);
    return recorded ? { success: true } : { success: false, message: 'Enter a valid Telegram user ID and select an active required channel.' };
  }
  if (action === 'remove_membership_channel') {
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const removed = await app.store.transaction(s => {
      if (!Array.isArray(s.membershipChannels)) s.membershipChannels = [];
      const before = s.membershipChannels.length;
      s.membershipChannels = s.membershipChannels.filter(c => c.id !== id);
      return s.membershipChannels.length !== before;
    });
    return removed ? { success: true } : { success: false, message: 'Membership channel not found' };
  }
  if (action === 'save_membership_channels') {
    const list = Array.isArray(body.channels) ? body.channels.slice(0, 100) : [];
    const selected = new Map();
    for (const item of list) if (item && typeof item.id === 'string' && item.id) selected.set(item.id, item.active !== false);
    const channels = await app.store.transaction(s => {
      if (!Array.isArray(s.membershipChannels)) s.membershipChannels = [];
      for (const channel of s.membershipChannels) if (selected.has(channel.id)) channel.active = selected.get(channel.id);
      return structuredClone(s.membershipChannels);
    });
    return { success: true, channels };
  }
  if (action === 'add_video') {
    const video = typeof body.video_id === 'string' ? body.video_id.trim() : '';
    if (!video || video.length > 1024) return { success: false, message: 'Invalid video ID' };
    const thumb = typeof body.thumb === 'string' ? body.thumb.trim().slice(0, 1024) : '';
    const caption = typeof body.caption === 'string' ? body.caption.trim().slice(0, 900) : '';
    const channels = Array.isArray(body.channel_ids) ? body.channel_ids.map(String) : [];
    const duplicate = await app.withLibrary(() => app.store.transaction(s => {
      const existed = s.videos.includes(video);
      if (!existed) s.videos.push(video);
      const prev = s.videoMeta[video] || {};
      s.videoMeta[video] = {
        ...prev,
        thumb: thumb || prev.thumb || '',
        caption: caption || prev.caption || '',
        added_at: prev.added_at || new Date(app.clock()).toISOString()
      };
      return existed;
    }));
    let publish = { success: true, posted: {}, failed: {} };
    if (channels.length) publish = await app.publishVideo(video, channels);
    const ok = publish.success !== false;
    return { success: ok, message: ok ? (duplicate ? 'Video updated and posted' : 'Video added and posted') : 'Video saved, but posting failed for some channels', posted: publish.posted, failed: publish.failed };
  }
  if (action === 'post_video') {
    const ids = Array.isArray(body.video_ids) ? body.video_ids.map(String) : (typeof body.video_id === 'string' ? [body.video_id] : []);
    const channels = Array.isArray(body.channel_ids) ? body.channel_ids.map(String) : [];
    if (!ids.length || !channels.length) return { success: false, message: 'Select at least one video and one channel' };
    const posted = {}, failed = {};
    for (const videoId of ids) {
      const res = await app.publishVideo(videoId, channels);
      for (const [cid, info] of Object.entries(res.posted || {})) posted[cid + '|' + videoId] = info;
      for (const [cid, err] of Object.entries(res.failed || {})) failed[cid + '|' + videoId] = err;
      if (res.message) failed[videoId] = res.message;
    }
    const ok = Object.keys(failed).length === 0;
    return { success: ok, message: ok ? 'Posted to selected channels' : 'Some videos could not be posted', posted, failed };
  }
  if (action === 'refresh_channel_posts') {
    const result = await app.refreshChannelPosts();
    return {
      success: result.failed === 0,
      message: result.failed === 0 ? `Updated ${result.updated} existing post${result.updated === 1 ? '' : 's'}` : `Updated ${result.updated}; ${result.failed} failed`,
      ...result
    };
  }
  if (action === 'delete_video') {
    const videoId = typeof body.video_id === 'string' ? body.video_id : '';
    try { await app.withLibrary(() => app.deleteVideo(videoId)); } catch (e) { return { success: false, message: String(e?.message || e) }; }
    return { success: true };
  }
  const mutate = () => app.store.transaction(s => {
    switch (action) {
      case 'clear_logs':
        s.logs = []; return { success: true };
      case 'update_ticket_status': {
        const ticket = s.tickets.find(t => t.ticket_id === body.ticket_id);
        if (!ticket || !['open', 'in_progress', 'resolved'].includes(body.status)) return { success: false, message: 'Ticket or status invalid' };
        ticket.status = body.status;
        ticket.resolved_at = body.status === 'resolved' ? new Date(app.clock()).toISOString() : null;
        return { success: true };
      }
      case 'reset_user_progress':
        if (typeof body.user_id !== 'string' || !/^\d+$/.test(body.user_id) || !Object.hasOwn(s.progress, body.user_id))
          return { success: false, message: 'User not found' };
        delete s.progress[body.user_id]; return { success: true };
      default: throw new Error('Unknown write action');
    }
  });
  if (action === 'reset_user_progress' && typeof body.user_id === 'string' && /^\d+$/.test(body.user_id)) return app.withUser(body.user_id, mutate);
  return mutate();
}
