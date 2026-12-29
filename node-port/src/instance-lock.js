import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

// Deliberately never steal a lock: PID reuse, shared volumes and crashes make
// automatic stale-lock detection unsafe. An operator must verify ownership.
export async function acquireInstanceLock(dir) {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const lock = path.join(dir, '.instance.lock'), owner = path.join(lock, 'owner.json');
  try { await fs.mkdir(lock, { mode: 0o700 }); }
  catch (e) {
    if (e.code === 'EEXIST') throw new Error('Data directory is locked; verify the previous instance is stopped before manual recovery');
    throw e;
  }
  const id = crypto.randomBytes(24).toString('hex');
  try { await fs.writeFile(owner, JSON.stringify({ id, pid: process.pid, started_at: new Date().toISOString() }), { mode: 0o600, flag: 'wx' }); }
  catch (e) { await fs.rmdir(lock).catch(() => {}); throw e; }
  let released = false;
  return async () => {
    if (released) return;
    const current = JSON.parse(await fs.readFile(owner, 'utf8'));
    if (current.id !== id) throw new Error('Lock ownership changed; refusing to release');
    await fs.unlink(owner);
    await fs.rmdir(lock);
    released = true;
  };
}
