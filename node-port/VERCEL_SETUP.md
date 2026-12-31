3. An external scheduler capable of making an HTTPS **GET** request at least once a minute with an `Authorization: Bearer <CRON_SECRET>` header. Vercel Hobby cron limits prevent that frequency. This repository includes `.github/workflows/cron.yml`, which uses a repository secret named `CRON_SECRET` and runs nine one-minute calls per job with serialized runs; GitHub may delay scheduled jobs, and public-repository Actions usage is free while private-repository minutes are metered. The Vercel project also declares a fallback schedule in `vercel.json` using the Schedules beta, running every 15 minutes on Hobby (the most frequent allowed). Without a working scheduler, message deletions and expiry cleanup will not run. Each invocation handles at most two queued deletions and timing is not guaranteed.# Vercel adaptation — setup and limitations

This is a **serverless adaptation with offline mocked tests**. A Vercel deployment and Neon PostgreSQL instance are provisioned. `/healthz`, the admin login page, verification failure handling and cron authorization rejection were checked live; Telegram, GPLinks, the scheduler and full bot flows have not yet been verified. Do not point a live bot at it until separate staging tests succeed. The original PHP and its credentials are not used.

## Required services

1. A Vercel project whose root directory is `node-port` (or the repository root if the repository contains only the contents of that directory). Vercel installs the `pg` dependency during its build; no dependency was installed locally.
2. A persistent PostgreSQL database accessible from Vercel with a publicly trusted TLS certificate and **direct or session-pooled connections**. Transaction-pooling proxies are not suitable: the app uses session-level PostgreSQL advisory locks. The database user needs permission to create and update the `bot_state` table. Provider pricing and availability vary.
3. An external scheduler capable of making an HTTPS **GET** request at least once a minute with an `Authorization: Bearer <CRON_SECRET>` header. Vercel Hobby cron limits prevent that frequency. This repository includes `.github/workflows/cron.yml`, which uses a repository secret named `CRON_SECRET` and runs nine one-minute calls per job with serialized runs; GitHub may delay scheduled jobs, and public-repository Actions usage is free while private-repository minutes are metered. Without a working scheduler, message deletions and expiry cleanup will not run. Each invocation handles at most two queued deletions and timing is not guaranteed.

## Private Vercel environment variables

Set these in the Vercel project settings, not in source control or chat:

| Variable | Value |
| --- | --- |
| `PUBLIC_BASE_URL` | Your Vercel HTTPS origin, without a trailing path |
| `BOT_USERNAME` | Your bot username without `@` |
| `BOT_TOKEN` | Your **new** Telegram bot token; rotate the old exposed token |
| `ADMIN_TELEGRAM_ID` | Your numeric admin user ID |
| `CHANNEL_ID` | Your channel's negative numeric ID |
| `CHANNEL_JOIN_URL` | Your private HTTPS channel invite link |
| `GPLINKS_API_KEY` | Your GPLinks key |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | New admin login; password at least 16 characters |
| `WEBHOOK_SECRET` | Unique random 32–256-character Telegram-compatible secret |
| `DATABASE_URL` | PostgreSQL connection URL including username and password |
| `CRON_SECRET` | Separate random 32–256-character bearer secret |

Secrets must consist of letters, digits, `_` or `-` where required. `CHANNEL_ID` and `CHANNEL_JOIN_URL` must be set together. `DATA_DIR` is not used by the Vercel adapter. The bot must be an administrator in the channel to check membership.

## After deployment, only when explicitly authorized

1. Verify HTTPS `/healthz`; it exercises service initialization, including database connection and schema setup, but not the scheduler or external services. Protect `/admin` with additional Vercel/network access controls, not just its password. Persistent admin sessions and rate-limit records are stored in PostgreSQL.
2. Configure the external scheduler to call `https://YOUR-VERCEL-DOMAIN/api/cron` with the bearer header. Keep `CRON_SECRET` out of URLs and logs.
3. Register the webhook for a **separate staging bot** only after the service is reachable, using the documented `scripts/register-webhook.js --confirm` with the matching private environment. This replaces that bot's existing webhook.
4. Add video IDs belonging to that bot through `/admin` or send videos from the configured admin account. Test verification, channel membership, video delivery, deletion, support and restart behavior with a staging user.
5. Configure and test provider-level database backups and restore. The local JSON backup job does not run on Vercel. There is no automated import of the old PHP/Node JSON data to PostgreSQL in this adaptation.

## Important gaps

- Adapter logic and cron authorization have offline mocked tests, but Vercel's rewrite/body-parser behavior and real PostgreSQL, Telegram and GPLinks have **not** been tested.
- Broadcast and broadcast retries are disabled on Vercel because the existing synchronous implementation can exceed a serverless function's time limit. Video sample checks are limited to two IDs.
- The whole bot state is one PostgreSQL JSON row. Writes serialize and performance/row size will become a limit. It is not a scalable database schema. Session-level locks protect selected operations, but failures between Telegram delivery and a database commit can still duplicate messages.
- External scheduler frequency, function timeouts, plan restrictions and retries can delay deletion beyond the requested time. Pending/failed support messages are not automatically resent. Interrupted sends are marked uncertain by a later scheduled job; retries can duplicate messages.
- A Vercel function instance can be interrupted at any time. Configure independent monitoring, database backup, IP/access restrictions and rate limits. The local JSON directory lock and local backups do not apply.
- The app uses the runtime's direct socket address for login and support rate limiting. Depending on Vercel's networking this may group visitors together; do not trust arbitrary forwarded headers. Enforce additional platform-level limits and test the deployed topology.
- The function's configured `maxDuration` and the available external scheduling frequency depend on the chosen Vercel plan. A plan may reject the setting or be unable to provide timely deletion; no paid plan or scheduler has been selected.
