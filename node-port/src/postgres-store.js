import { initialState, validateState } from './store.js';

// The single JSON row retains the existing schema while PostgreSQL serializes
// updates across serverless instances. This is not intended for large datasets.
export class PostgresStore {
  constructor(pool) { this.pool = pool; }
  async init() {
    await this.pool.query('CREATE TABLE IF NOT EXISTS bot_state (id integer PRIMARY KEY CHECK (id = 1), data jsonb NOT NULL)');
    await this.pool.query('INSERT INTO bot_state (id, data) VALUES (1, $1::jsonb) ON CONFLICT (id) DO NOTHING', [JSON.stringify(initialState())]);
    await this.pool.query('CREATE TABLE IF NOT EXISTS thumb_blobs (id text PRIMARY KEY, mime text NOT NULL, data bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now())');
    // One-time scrub: legacy videoMeta entries may contain tokenized Telegram file URLs.
    await this.transaction(s => {
      if (!s.videoMeta) return;
      for (const meta of Object.values(s.videoMeta)) {
        if (!meta || typeof meta !== 'object') continue;
        delete meta.url;
      }
    });
    await this.snapshot();
    return this;
  }
  async putBlob(id, mime, data) {
    await this.pool.query('INSERT INTO thumb_blobs (id, mime, data) VALUES ($1, $2, $3) ON CONFLICT (id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data', [id, mime, data]);
  }
  async getBlob(id) {
    const result = await this.pool.query('SELECT mime, data FROM thumb_blobs WHERE id = $1', [id]);
    const row = result.rows[0];
    return row ? { mime: row.mime, data: row.data } : null;
  }
  async deleteUploadBlobs(ids = []) {
    await this.pool.query(
      "DELETE FROM thumb_blobs WHERE mime IN ('application/octet-stream', 'application/json') AND (id = ANY($1::text[]) OR created_at < now() - interval '1 day')",
      [ids]
    );
  }
  async snapshot() {
    const result = await this.pool.query('SELECT data FROM bot_state WHERE id = 1');
    if (!result.rows[0]) throw new Error('Bot state missing');
    validateState(result.rows[0].data);
    const state = { ...initialState(), ...result.rows[0].data };
    validateState(state);
    return structuredClone(state);
  }
  async transaction(fn) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query('SELECT data FROM bot_state WHERE id = 1 FOR UPDATE');
      if (!result.rows[0]) throw new Error('Bot state missing');
      validateState(result.rows[0].data);
      const state = { ...initialState(), ...result.rows[0].data };
      validateState(state);
      const value = await fn(state);
      validateState(state);
      await client.query('UPDATE bot_state SET data = $1::jsonb WHERE id = 1', [JSON.stringify(state)]);
      await client.query('COMMIT');
      return value;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally { client.release(); }
  }
  async withLock(name, fn, { waitMs = 8000 } = {}) {
    const client = await this.pool.connect();
    let locked = false;
    try {
      const deadline = Date.now() + waitMs;
      while (!locked) {
        const result = await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS locked', [`node-port:${name}`]);
        locked = result.rows[0].locked;
        if (!locked) {
          if (Date.now() >= deadline) throw new Error('Operation busy; retry later');
          await new Promise(resolve => setTimeout(resolve, 150));
        }
      }
      return await fn();
    } finally {
      let releaseError;
      if (locked) {
        try { await client.query('SELECT pg_advisory_unlock(hashtext($1))', [`node-port:${name}`]); }
        catch (e) { releaseError = e; }
      }
      // Destroy a connection whose session lock might not have been released.
      client.release(releaseError);
    }
  }
}
