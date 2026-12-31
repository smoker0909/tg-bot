// Shared by the compatibility API and the Node HTML forms.
export function legacyStats(s) {
  const progress = Object.values(s.progress).map(Number);
  const average = progress.length ? Math.round((progress.reduce((sum, n) => sum + n, 0) / progress.length) * 100) / 100 : 0;
  return { total_videos: s.videos.length, total_users: progress.length, average_progress: average };
}

export const readActions = new Set(['get_stats', 'get_logs', 'get_support_tickets', 'get_videos', 'get_channels', 'get_video_meta']);
export const writeActions = new Set(['clear_logs', 'update_ticket_status', 'broadcast_message', 'reset_user_progress', 'add_video', 'delete_video', 'add_channel', 'remove_channel', 'post_active', 'set_active_video', 'clear_active_video']);

export function readAdminAction(s, action) {
  switch (action) {
    case 'get_stats': return legacyStats(s);
    case 'get_logs': return s.logs.slice(-100).reverse();
    case 'get_support_tickets': return s.tickets.slice().reverse();
    case 'get_videos': return s.videos;
    case 'get_channels': return s.channels || [];
    case 'get_video_meta': return { meta: s.videoMeta || {}, active: s.activeVideo || '', active_messages: s.activeMessages || {} };
    default: throw new Error('Unknown read action');
  }
}

export async function performAdminAction(app, action, body) {
  if (action === 'broadcast_message') {
    if (app.config.serverless) return { success:false, message:'Broadcast is disabled on serverless deployment; use a durable worker.' };
    return app.createBroadcast(body.message);
  }
  if (action === 'post_active' || action === 'set_active_video' || action === 'clear_active_video' || action === 'add_channel' || action === 'remove_channel') {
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
      const removed = await app.store.transaction(s => {
        const before = s.channels.length;
        s.channels = s.channels.filter(c => c.id !== id);
        if (s.activeMessages) delete s.activeMessages[id];
        return s.channels.length !== before;
      });
      return removed ? { success: true } : { success: false, message: 'Channel not found' };
    }
    if (action === 'set_active_video') {
      const videoId = typeof body.video_id === 'string' ? body.video_id.trim() : '';
      try { await app.setActiveVideo(videoId); } catch (e) { return { success: false, message: String(e?.message || e) }; }
      return await app.postActiveToChannels();
    }
    if (action === 'clear_active_video') {
      await app.setActiveVideo('');
      return { success: true };
    }
    if (action === 'post_active') return app.postActiveToChannels();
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
      case 'add_video': {
        const video = typeof body.video_id === 'string' ? body.video_id.trim() : '';
        if (!video || video.length > 1024) return { success: false, message: 'Invalid video ID' };
        if (s.videos.includes(video)) return { success: false, message: 'Video already exists' };
        s.videos.push(video); return { success: true, message: 'Video added successfully' };
      }
      case 'delete_video': {
        const index = typeof body.video_id === 'string' ? s.videos.indexOf(body.video_id) : -1;
        if (index < 0) return { success: false, message: 'Video not found' };
        s.videos.splice(index, 1);
        for (const user of Object.keys(s.progress)) if (s.progress[user] > index) s.progress[user]--;
        delete s.videoMeta[body.video_id];
        for (const [k, v] of Object.entries(s.playLinks || {})) if (v.video_id === body.video_id) delete s.playLinks[k];
        if (s.activeVideo === body.video_id) { s.activeVideo = ''; s.activeMessages = {}; }
        return { success: true };
      }
      default: throw new Error('Unknown write action');
    }
  });
  if (action === 'add_video' || action === 'delete_video') return app.withLibrary(mutate);
  if (action === 'reset_user_progress' && typeof body.user_id === 'string' && /^\d+$/.test(body.user_id)) return app.withUser(body.user_id, mutate);
  return mutate();
}
