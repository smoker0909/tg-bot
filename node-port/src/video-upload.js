import { createHash } from 'node:crypto';
import { performAdminAction } from './admin-actions.js';

const CHUNK_BYTES = 2 * 1024 * 1024;
const MAX_BYTES = 50_000_000;
export const VIDEO_CHUNK_BODY_LIMIT = Math.ceil(CHUNK_BYTES / 3) * 4 + 1024;

export async function handleVideoUpload(app, action, body, sessionId) {
  const { upload_id: uploadId, size } = body;
  if (typeof uploadId !== 'string' || !/^[a-f0-9-]{36}$/.test(uploadId) ||
      !Number.isSafeInteger(size) || size < 12 || size > MAX_BYTES) {
    return { error: 'Choose an MP4 file up to 50 MB.' };
  }
  if (!app.config.channelId) return { error: 'Set up the main Telegram channel before uploading videos.' };

  const chunkCount = Math.ceil(size / CHUNK_BYTES);
  const blobId = part => createHash('sha256').update(`${sessionId}:${uploadId}:${size}:${part}`).digest('hex');
  const receiptId = blobId('receipt');
  const chunkIds = Array.from({ length: chunkCount }, (_, index) => blobId(index));

  if (action === 'upload-video-chunk') {
    const { index, data } = body;
    if (!Number.isInteger(index) || index < 0 || index >= chunkCount || typeof data !== 'string') {
      return { error: 'Invalid upload chunk.' };
    }
    const expected = Math.min(CHUNK_BYTES, size - index * CHUNK_BYTES);
    if (data.length !== Math.ceil(expected / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
      return { error: 'Invalid upload chunk.' };
    }
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length !== expected) return { error: 'Invalid upload chunk size.' };
    if (index === 0 && bytes.toString('ascii', 4, 8) !== 'ftyp') return { error: 'Choose an MP4 video.' };
    if (index === 0) await app.store.deleteUploadBlobs();
    await app.store.putBlob(chunkIds[index], 'application/octet-stream', bytes);
    return { success: true };
  }

  const pendingKey = `upload:${receiptId}`;
  const expires = await app.store.transaction(s => {
    const now = app.clock();
    for (const [key, value] of Object.entries(s.pending)) {
      if (key.startsWith('upload:') && value.expires_at <= now) delete s.pending[key];
    }
    if (s.pending[pendingKey]) return false;
    const expiresAt = now + 90000;
    s.pending[pendingKey] = { expires_at: expiresAt };
    return expiresAt;
  });
  if (!expires) return { error: 'This upload is already being saved. Try again in a moment.' };

  try {
    const receipt = await app.store.getBlob(receiptId);
    let video;
    if (receipt) {
      video = JSON.parse(receipt.data.toString('utf8'));
    } else {
      const chunks = [];
      for (const id of chunkIds) {
        const chunk = await app.store.getBlob(id);
        if (!chunk) return { error: 'Upload incomplete. Select the video and try again.' };
        chunks.push(chunk.data);
      }
      const form = new FormData();
      form.set('chat_id', app.config.channelId);
      form.set('disable_notification', 'true');
      form.set('supports_streaming', 'true');
      const caption = typeof body.caption === 'string' ? body.caption.trim().slice(0, 900) : '';
      if (caption) form.set('caption', caption);
      form.set('video', new Blob(chunks, { type: 'video/mp4' }), 'video.mp4');
      let sent;
      try { sent = await app.telegram.call('sendVideo', form, 45000); }
      catch { return { error: 'Telegram could not accept the video. Check the MP4 and the bot’s posting permission in the setup channel.' }; }
      if (!sent?.video?.file_id) return { error: 'Telegram did not return a video.' };
      video = sent.video;
      await app.store.putBlob(receiptId, 'application/json', Buffer.from(JSON.stringify(video)));
    }
    const result = await performAdminAction(app, 'add_video', {
      video_id: video.file_id,
      thumb: body.thumb || video.thumbnail?.file_id || video.thumb?.file_id,
      caption: body.caption
    });
    if (!result.success) return { error: result.message };
    await app.store.deleteUploadBlobs(chunkIds).catch(() => {});
    return { success: true, video_id: video.file_id };
  } finally {
    await app.store.transaction(s => {
      if (s.pending[pendingKey]?.expires_at === expires) delete s.pending[pendingKey];
    }).catch(() => {});
  }
}
