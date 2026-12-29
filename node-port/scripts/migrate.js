import fs from 'node:fs/promises';
import path from 'node:path';
import { Store, initialState, validateState } from '../src/store.js';

const [source, destination] = process.argv.slice(2);
if (!source || !destination) throw new Error('Usage: node scripts/migrate.js <php-data-directory> <new-empty-data-directory>');
const src = await fs.realpath(path.resolve(source)), dest = path.resolve(destination);
const inside = (candidate, root) => {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
};
if (inside(dest, src)) throw new Error('Destination must be separate from the PHP data directory');
// Resolve existing ancestor symlinks before creating anything in the destination.
let ancestor = dest, suffix = [];
for (;;) {
  try { ancestor = await fs.realpath(ancestor); break; }
  catch (e) {
    if (e.code !== 'ENOENT') throw e;
    const parent = path.dirname(ancestor);
    if (parent === ancestor) throw e;
    suffix.unshift(path.basename(ancestor)); ancestor = parent;
  }
}
if (inside(path.join(ancestor, ...suffix), src)) throw new Error('Destination resolves inside the PHP data directory');
await fs.access(path.join(src, 'file_ids.json'));
try { await fs.access(path.join(dest, 'state.json')); throw new Error('Destination state already exists; migration refuses to overwrite it'); }
catch (e) { if (e.code !== 'ENOENT') throw e; }
const read = async (name, fallback) => {
  try { return JSON.parse(await fs.readFile(path.join(src, name), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
};
const input = {
  videos: await read('file_ids.json', []), progress: await read('progress.json', {}),
  requests: await read('user_requests.json', {}), tickets: await read('support_tickets.json', []),
  logs: await read('logs.json', []), queue: await read('deletion_queue.json', [])
};
if (!Array.isArray(input.videos) || !Array.isArray(input.tickets) || !Array.isArray(input.logs) || !Array.isArray(input.queue) || typeof input.progress !== 'object' || !input.progress || typeof input.requests !== 'object' || !input.requests) throw new Error('Invalid legacy data shape');
// PHP tickets do not have authenticated Node support-link identities.
const tickets = input.tickets.map(ticket => {
  if (!ticket || typeof ticket !== 'object' || Array.isArray(ticket)) throw new Error('Invalid legacy ticket');
  const { verified_telegram_id, replies, notifications, ...legacy } = ticket;
  return legacy;
});
const queue = input.queue.map((item, i) => {
  if (!item || typeof item !== 'object' || Array.isArray(item) || item.chat_id == null || item.message_id == null || item.delete_time == null || !Number.isFinite(Number(item.delete_time))) throw new Error('Invalid legacy deletion queue');
  return { ...item, id: `legacy-${i}`, delete_time: Number(item.delete_time) * 1000, attempts: 0 };
});
const legacyCount = value => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Invalid legacy count');
  return n;
};
const migrated = {
  ...initialState(),
  videos: input.videos,
  progress: Object.fromEntries(Object.entries(input.progress).map(([id, value]) => [id, legacyCount(value)])),
  requests: Object.fromEntries(Object.entries(input.requests).map(([id, value]) => [id, legacyCount(value && typeof value === 'object' ? value.count : value)])),
  tickets, logs: input.logs.slice(-1000), queue
};
// Validate the entire result before creating an output state file.
validateState(migrated);
const store = await new Store(dest).init();
await store.transaction(s => Object.assign(s, migrated));
console.log('Migration completed. Verification and premium tokens were deliberately not imported.');
