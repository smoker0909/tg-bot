// Shared by the compatibility API and the Node HTML forms.
export function legacyStats(s) {
  const progress = Object.values(s.progress).map(Number);
  const average = progress.length ? Math.round((progress.reduce((sum, n) => sum + n, 0) / progress.length) * 100) / 100 : 0;
  return { total_videos: s.videos.length, total_users: progress.length, average_progress: average };
}

export const readActions = new Set(['get_stats', 'get_logs', 'get_support_tickets', 'get_videos']);
export const writeActions = new Set(['clear_logs', 'update_ticket_status', 'broadcast_message', 'reset_user_progress', 'add_video', 'delete_video']);

export function readAdminAction(s, action) {
  switch (action) {
    case 'get_stats': return legacyStats(s);
    case 'get_logs': return s.logs.slice(-100).reverse();
    case 'get_support_tickets': return s.tickets.slice().reverse();
    case 'get_videos': return s.videos;
    default: throw new Error('Unknown read action');
  }
}

export async function performAdminAction(app, action, body) {
  if (action === 'broadcast_message') {
    if (app.config.serverless) return { success:false, message:'Broadcast is disabled on serverless deployment; use a durable worker.' };
    return app.createBroadcast(body.message);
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
        return { success: true };
      }
      default: throw new Error('Unknown write action');
    }
  });
  if (action === 'add_video' || action === 'delete_video') return app.withLibrary(mutate);
  if (action === 'reset_user_progress' && typeof body.user_id === 'string' && /^\d+$/.test(body.user_id)) return app.withUser(body.user_id, mutate);
  return mutate();
}
