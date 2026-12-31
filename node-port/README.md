# Node.js video bot port

This is a separate Node.js implementation of the PHP project. The PHP files and their data are not modified by the port. It requires Node.js 20 or later. The optional Vercel adaptation uses PostgreSQL and the `pg` dependency. Do not expose the application to the Internet until the security and operational limitations below have been reviewed.

## Setup

1. Set the environment variables described in `.env.example` in your process manager. The file is an example only and is not automatically loaded. Use fresh credentials; do not reuse the credentials in the PHP source.
2. `PUBLIC_BASE_URL` is an HTTPS origin such as `https://bot.example.com` (no path). Put the application behind an HTTPS reverse proxy that routes this origin to the local listener. Keep `HOST=127.0.0.1` unless the network is otherwise protected. Use one process and one instance.
3. Set `BOT_TOKEN`, `BOT_USERNAME`, `WEBHOOK_SECRET`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, and `GPLINKS_API_KEY`. Use a random, unique webhook secret of 32–256 ASCII letters, digits, `_`, or `-`; use a unique admin password of at least 16 characters. Set `ADMIN_TELEGRAM_ID` as appropriate. Set both `CHANNEL_ID` and `CHANNEL_JOIN_URL`, or leave both empty to disable channel gating. The bot must have Telegram permissions needed to check the configured channel.
4. Set `DATA_DIR` to a private, writable directory outside the web root. Only the Node process should have access. Backups contain private data and bearer tokens. Set appropriate filesystem permissions, and encrypt or secure backups separately.
5. From this directory, run `node src/server.js`. The app does not register a webhook automatically. After the public HTTPS endpoint is ready, an operator can run `node scripts/register-webhook.js --confirm` with the same environment to set the webhook and secret. This replaces the bot's existing webhook. Never place the bot token in a command history or logs. This project does not automate credential provisioning.
6. Admin UI: `/admin`; login: `/admin/login`. Cookies are marked Secure, so use HTTPS. Sessions are stored in the selected private state store and expire after eight hours. Keep the admin UI network-restricted in addition to its password.

The standalone JSON mode uses built-in Node modules; the Vercel adaptation needs the declared `pg` dependency, installed by the deployment build. `node --test` runs local offline tests with mocked external services. HTTP tests listen on loopback only. Tests create and remove their own temporary data directory.

### Latest offline test result

The offline suite passed **34 of 34 tests** using the official Windows x64 portable Node.js v26.15.1 LTS ZIP. PostgreSQL, Telegram and GPLinks were mocked; no real database or Vercel deployment was tested. The ZIP's SHA-256 matched the published `SHASUMS256.txt`; the checksum file's signature was not independently verified.

Tests used isolated temporary state, mocked Telegram and GPLinks adapters, and loopback-only HTTP integration requests. A test-only fetch guard rejects non-loopback requests. Programmatic runtime start/stop and lock recovery paths were tested with injected mocks; actual OS signal/supervisor behavior was not. This does not establish live Telegram/GPLinks interoperability, production security, deployment readiness, migration correctness on real PHP data, or compatibility with every supported Node version. No live bot actions were tested.

## Migration

Back up the PHP data first. Stop the PHP bot and its cron before switching traffic. In the Node port directory, run:

```
node scripts/migrate.js <path-to-php-data-directory> <path-to-new-empty-node-data-directory>
```

Point `DATA_DIR` to the destination. Migration reads, but does not write to, the source; it refuses to overwrite an existing destination `state.json`. It validates counts and queue entries before creating the output and fails rather than silently dropping malformed entries. It imports video file IDs, `progress.json`, request counts, support tickets, logs, and pending message deletions. Verification and premium tokens are intentionally not imported; users must reverify. Rates and PHP runtime statistics are not imported. Check imported data before switching. Telegram file IDs are bot-specific: they may not work with a replacement bot, and must be re-added or recaptured if necessary. Queued deletion entries also pertain to the original bot and should only be retained if the new credentials control that same bot. There is no automatic rollback or merge.

## Feature map

See [VERCEL_SETUP.md](VERCEL_SETUP.md) for the untested PostgreSQL/serverless adaptation, [START_WINDOWS.md](START_WINDOWS.md) for standalone Windows instructions, [PARITY.md](PARITY.md) for feature mapping, and [RUNBOOK.md](RUNBOOK.md) for standalone operations and recovery.

The admin UI provides per-user progress resets, video add/delete and sample checks, ticket status and replies, log viewing/clearing, and broadcasts. Successful changes return to the relevant page; actions and displayed records still require an admin session, and changes require CSRF. Video deletion and progress resets take effect immediately.

## Ticket replies and file checks

Open support in a **private** bot chat to obtain a 30-minute, single-use bearer link. Submitting that link binds the ticket to the Telegram ID that requested it. A new link for the same user invalidates the previous one. Anonymous submissions and migrated PHP tickets remain visible, but cannot receive replies because their claimed Telegram IDs are not authenticated. Treat the link as a secret: anyone holding it can submit a ticket for that user until it expires or is used.

New verified tickets receive a Telegram confirmation, and an admin notification is sent if configured; anonymous ticket IDs never receive a message. The support page shows persisted confirmation, admin-notification and reply outcomes and offers explicit retries. An authenticated admin can send a plain-text reply. Each attempt is persisted before delivery. A failed or uncertain delivery is displayed for manual retry, not automatically sent again. After process restart, an interrupted `sending` attempt becomes `unknown`. Network failures and crashes can occur after Telegram accepted a message; retrying can produce duplicates. Notification and reply history and support links are private state and included in backups.

The video page reports the PHP legacy prefix/pattern heuristic, **not** proven validity. An authenticated administrator may explicitly check the first 1–10 IDs with Telegram `getFile`. A successful response is `accepted`; *any* error is `unknown`, not invalid. Results are saved for review and never delete videos. This action contacts Telegram only when an administrator invokes it on a running, configured application; the tests mock that service. The admin can remove individual IDs separately.

## Differences, security and remaining limitations

* This is a functional rewrite, not a byte-for-byte replacement. Admin presentation differs. PHP-style admin `?action=` routes are available with mandatory authentication and CSRF for changes; the original JavaScript must be adapted and is not served. Debug/test/simulator pages, settings editing and standalone maintenance scripts are not ported. Bot text and keyboard layout differ.
* GPLinks failure is fail-closed. There is no simulator fallback. Verification verifies possession of the destination bearer URL; like the PHP version it does **not** independently prove that a user completed a GPLinks interstitial. GET now displays a confirmation form and POST activates it, reducing automatic activation by GET-only scanners; scanners that submit forms can still activate it. Links can be shared until expiry; the site does not authenticate the Telegram user visiting the page. Premium content is not implemented beyond the PHP placeholder.
* Anonymous and migrated ticket Telegram IDs are user-supplied, not authenticated. To prevent arbitrary-message abuse, confirmations and replies are not sent to those IDs. Bot-issued support links bind a new ticket to the requester, but are bearer links rather than proof of the current browser user's identity. The form has in-memory rate limiting but no CAPTCHA or comprehensive spam protection.
* Telegram `protect_content` is a platform feature, not a guarantee against copying or recording. Deletion requires the process and scheduler to be running and Telegram to accept the request. Failures retry with backoff; permanent failures remain in the queue.
* Progress changes only after Telegram confirms delivery. The video update ID is persisted with progress before the follow-up confirmation, preventing that confirmation's failure from advancing the user twice. However delivery and local persistence cannot be an atomic transaction with Telegram. Crashes or errors between those steps can result in duplicate deliveries on retry. Webhook update deduplication is bounded, not exactly-once delivery.
* JSON transactions are serialized only **within one Node process**. Startup uses an exclusive directory guard, but it cannot protect against unrelated writers or make a network filesystem safe. Do not use cluster mode, multiple replicas, another writer, or a network filesystem without replacing the store with a transactional multi-process database. A crash may leave a stale lock requiring verified manual recovery; see the runbook. Snapshots are not a substitute for an independently secured, tested backup system.
* File-ID health and optional manual Telegram sampling are advisory; no automatic validation or cleanup is run, and IDs are not checked before every send. The PHP prefix heuristic and automatic removal could delete valid entries or shift progress; explicit admin removal adjusts affected progress. A `getFile` success is not a guarantee that a later video send succeeds.
* Rate-limit records and admin sessions are persisted in the configured state store; source-IP identification depends on the proxy/runtime and may group users together. Use proxy-level rate limits, TLS, network restrictions and monitoring. Admin passwords are environment-provided and compared directly rather than stored as a password hash; external secret management is recommended.
* Broadcast is synchronous and limited to 1000 valid recipients with a recorded video request. Per-recipient results are persisted; pending, failed or uncertain deliveries require an explicit admin retry, which can duplicate a message. There is no automatic Telegram rate-limit retry or automatic history retention. Broadcast content and recipients are private state included in backups. Daily statistics count confirmed sequential **and** random video deliveries in UTC; PHP counted only sequential requests from truncated logs. Counts begin with this version and are not reconstructed from earlier data. Reply history records the configured admin name, but other admin actions have no comprehensive audit trail.
* Scheduled jobs run only while the process is online. They execute after startup rather than using an external cron; daily statistics are sent once after 09:00 UTC. A failure is logged and retried on a later tick. No production process supervisor or deployment configuration is supplied.
* The public URL is a bearer-link origin; use a dedicated HTTPS host. The service sends links and Telegram file IDs to the configured external services as necessary. GPLinks receives the verification and premium destination URLs, including bearer tokens.

## Endpoint summary

`GET /healthz` is an unauthenticated, non-sensitive **liveness** check only; it does not check dependencies, scheduler health, storage writability, or readiness. `POST /webhook` requires Telegram's `X-Telegram-Bot-Api-Secret-Token`. `GET /verification` displays a form for an expiring bearer link; `POST /verification` activates it. `GET /premium` uses an expiring bearer link. `GET` and `POST /support` display and submit tickets. `/admin` and its POST actions require an admin session; mutating admin requests require a session-specific CSRF token. `GET /admin/api?resource=stats|videos|tickets|logs|users|csrf` provides authenticated JSON. PHP-style `/admin/index.php?action=...` routes are documented in [PARITY.md](PARITY.md). `POST /admin/login` is rate-limited. No static data directory is served.
