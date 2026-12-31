# Host-neutral runbook

This is preparation guidance, not a claim of production readiness. No deployment or live test was performed.

This runbook covers the standalone JSON mode. For the separate, untested Vercel/PostgreSQL adaptation see `VERCEL_SETUP.md`; the local file lock and backup steps do not apply there.

## 1. Configure privately

- Use a supported Node.js runtime and a process supervisor. Supply variables through the host's secret/environment mechanism; `.env.example` is documentation and is **not** auto-loaded. Replace all placeholders. Do not put real credentials in the repository, shell history, screenshots, URLs in logs, or support tickets.
- Required: `PUBLIC_BASE_URL` (public HTTPS origin, no path or credentials), `BOT_TOKEN`, `BOT_USERNAME`, `WEBHOOK_SECRET`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, and `GPLINKS_API_KEY`. Without GPLinks, the bot's verification gate cannot work, so startup now fails. `WEBHOOK_SECRET` must be 32–256 ASCII letters, digits, `_` or `-`; the password must be 16–1024 characters. Generate both independently with a secure random source.
- `ADMIN_TELEGRAM_ID` is optional. Set **both** `CHANNEL_ID` and `CHANNEL_JOIN_URL` to enable channel gating, or leave both empty to disable it. `CHANNEL_ID` is a negative numeric chat ID or `@channel_username`; the join URL must use HTTPS.
- Use a private absolute `DATA_DIR` on persistent local storage; set its ownership and OS access controls to the application account. Keep `HOST=127.0.0.1` behind the proxy, and configure a valid `PORT` (1–65535). Start exactly one process, without cluster mode or multiple replicas. The directory lock is an additional guard, not a substitute for supervisor configuration, local storage, or a transactional database.

## 2. Migration and backup

- Back up the PHP project and data separately. Stop its bot, webhook processing, and cron before the final migration; keep the original files untouched. Run `node scripts/migrate.js <php-data-directory> <new-node-data-directory>` against a **new**, separate destination. The source must exist and contain `file_ids.json`. The tool refuses to replace existing Node state or place the destination inside the source. See README for imported fields and bot-specific Telegram file-ID/deletion-queue caveats.
- Back up the entire private Node data directory, including `state.json` and `backups/`, to separately secured, encrypted storage. A quiescent backup is simplest: stop the service cleanly before copying. Snapshots contain tickets, IDs and bearer tokens. The built-in daily snapshots are local, have limited retention, and are not independent disaster recovery.
- Test restoration to a separate private directory while the service is stopped; validate its JSON and review pending deletions and bearer tokens before allowing it to process traffic. Broadcast histories and notification outcomes are also private backup contents. Never run a restored copy against the same live bot alongside the primary. Do not blindly overwrite the only copy of current state.
- Invalid JSON, invalid top-level state shapes, malformed queue entries, invalid counts and certain malformed ticket structures cause startup to fail without replacing the file. Validation is not exhaustive. Migration similarly rejects malformed input before creating its output state. Preserve suspect state and investigate or restore a verified backup; do not delete it to force startup. State and backup writes use a temporary file and rename, but filesystem and power-loss guarantees vary; directory metadata is not explicitly synced.

## 3. Start, proxy and webhook

- Run `node src/server.js` under the supervisor, with one worker and the persistent data volume. Terminate using the supervisor's graceful SIGTERM/SIGINT and allow active requests and scheduled jobs to finish before restart. Login sessions are stored in the private state file and expire after eight hours.
- A clean shutdown removes `DATA_DIR/.instance.lock`. A crash or forced termination can leave it behind. If startup reports a lock, first verify through the host/supervisor that **no process on any host** can still access that data directory. Only then inspect and remove the lock directory and its `owner.json` as an explicit operator recovery step. Do not automatically delete locks, and do not treat the recorded PID as conclusive proof.
- Terminate TLS at a trusted HTTPS reverse proxy and forward to the private listener. Protect `/admin` with network restrictions in addition to login; configure proxy-level request limits and monitor errors, storage, and queue growth. Do not make the data directory or backups web-accessible.
- `GET /healthz` reports only that the HTTP handler is responding; it does not test readiness, external APIs, scheduler progress or whether the data directory remains writable. Monitor those separately.
- Only after the HTTPS route is verified, an authorized operator may run `node scripts/register-webhook.js --confirm` with the configured environment to register `<PUBLIC_BASE_URL>/webhook` and its secret. This replaces the bot's existing webhook; startup never registers automatically. Ensure the proxy preserves Telegram's `X-Telegram-Bot-Api-Secret-Token` header and does not log bearer URLs or credentials.

## 4. Separately authorized live validation

Use an isolated staging bot, separate GPLinks account/configuration where possible, separate data directory and a test channel/user. Do not reuse production tickets or deletion queues. Telegram file IDs can be bot-specific; seed staging content using that bot rather than assuming migrated IDs work. After explicit approval and webhook registration, check login and CSRF, the verification confirmation form, channel gating, next/random delivery, scheduled deletion, restart and backup/restore, and verified ticket confirmation and reply with a test user. Confirm failure/retry behavior without broadcasting to real users. Pending, failed, or interrupted support notifications, replies and broadcast deliveries are not retried automatically; assess uncertain outcomes before explicitly retrying because messages may duplicate. Remove staging webhook/configuration when finished, following the service's normal procedures.

The offline tests mock external services and cannot prove TLS/proxy configuration, third-party behavior, Telegram delivery, or recovery after a real power failure. Complete a separate security and operational review before public use.
