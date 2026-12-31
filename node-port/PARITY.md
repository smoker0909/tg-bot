# PHP feature parity and gaps

This table describes the standalone Node implementation. The Vercel adaptation has offline mocked tests only; see VERCEL_SETUP.md for its differences and limitations. Live integrations have not been verified. The Node application is a rewrite: routes, data formats, text and UI differ.

| PHP area / feature | Node status | Differences or remaining gap |
| --- | --- | --- |
| Webhook updates and inline callbacks | Ported | `POST /webhook` requires Telegram's webhook secret. Successful video delivery commits update deduplication with progress before sending the confirmation; bounded deduplication is still not exactly-once across an external-send/local-write failure. |
| Start, help, menu, membership checks | Ported | Uses one configured channel; an empty channel ID disables the gate. PHP's alternative/bypass/debug checks are omitted. |
| Next/random videos, counts, statistics, reset | Ported | Progress advances after successful send, not before; library edits and admin resets serialize with in-flight delivery. Text and layout differ. |
| Two-second video rate limit | Ported | Per user and action; not a distributed limiter. |
| Admin capture and duplicate detection | Ported | Admin Telegram ID is configured, not hard-coded. |
| Video library health/pattern check | Ported as advisory | Reports the PHP prefix heuristic, which is not a reliable validity check; never automatically filters IDs. |
| Telegram `getFile` sample test | Ported as explicit admin action | First 1–10 IDs, sequential, on-demand only; failures are `unknown`, never automatically removed. No automatic six-hour live sampling. |
| Library cleanup/removal | Partial | Admin can delete individual entries and adjust positions. No automatic/bulk cleanup, no unsafe assumption that network/API failures mean expired IDs. |
| GPLinks verification and check button | Ported with confirmation | Shortener outage fails closed. GET displays an explicit confirmation form; POST activates verification, reducing automatic link-scanner activation. Possession of URL is not proof of completing the external interstitial; expiry starts at link creation. |
| Premium completion/link/page | Ported placeholder | No real premium content existed in PHP and none is invented. |
| Auto-delete queue | Ported | In-process schedule, failure backoff. Permanent failures remain queued; deletion timing depends on service uptime. |
| Public support form, storage and admin notification | Ported | Bot links prefill name and ID. Confirmation goes only to a recipient bound through a bot-issued link; anonymous claimed IDs are not authenticated. Notification attempts are persisted and can be retried explicitly by an admin. |
| Support status updates | Ported | Admin session and CSRF required. |
| Support replies | Added | PHP support UI and AJAX code only list tickets and update status; no functioning reply path was found. Node adds admin replies only to tickets bound by a one-time bot support link. Persistent attempt history and explicit retry; migrated/anonymous tickets cannot receive replies. |
| Admin dashboard, video/user management, logs, broadcast | Ported | Per-user reset, video controls, ticket status and reply history are accessible in the UI. Broadcasts are synchronous, capped at 1000 recipients, with persistent per-recipient outcomes and explicit retry. Settings are read-only environment configuration. |
| Admin AJAX API | All ten handler actions have secured equivalents | `/admin/index.php?action=...` (also `/admin/` or `/admin`) supports PHP-like JSON action shapes; authentication, POST for changes and CSRF are mandatory. See action table below. The original JavaScript is not served and needs changes to provide CSRF. |
| Daily statistics and backup | Ported with differences | Scheduler runs while online, sends counts after 09:00 UTC once daily, snapshots complete Node state. The daily counter includes confirmed next and random deliveries, unlike PHP's log-derived next-only approximation; counts are not reconstructed for earlier data. |
| PHP JSON data / backups | Migration tool | Imports IDs, progress, request counts, tickets, logs and deletion queue; rejects malformed counts and queue entries before creating output. Does not import premium/verification tokens, historical backups, or trust old ticket IDs for replies. |
| Setup/webhook registration | Explicit operator action | `node scripts/register-webhook.js --confirm` registers the HTTPS URL and secret and replaces the bot's current webhook; startup does not register automatically. |
| PHP debug, tests, simulator, unsafe unauthenticated scripts | Intentionally omitted | No debug endpoints, simulator fallback or publicly callable maintenance scripts. |

## API and operational notes

### PHP AJAX action comparison

The PHP dashboard's `admin/includes/ajax_handlers.php` implements exactly these ten actions. Each compatibility path below is relative to `/admin/index.php?action=...`; `/admin/?action=...` and `/admin?action=...` are aliases. All require an admin session. Changes require POST and CSRF via `csrf` in the body or `X-CSRF-Token`. Authenticated clients can obtain the session token from `GET /admin/api?resource=csrf`; it must not be exposed to untrusted origins. URL-encoded, JSON and string-only multipart form bodies are supported. Responses for normal action results use PHP-like JSON shapes; authentication, bad methods, CSRF failures and unknown actions use HTTP errors.

| PHP action | Node method | Behavior and intentional differences |
| --- | --- | --- |
| `get_stats` | GET | `total_videos`, `total_users` (users with progress), `average_progress` (mean video index, not percentage), matching PHP calculation. |
| `get_logs` | GET | Last 100, newest first, as an array. |
| `get_support_tickets` | GET | Tickets newest first, as an array; Node-specific reply fields may be present. |
| `get_videos` | GET | File ID array. |
| `clear_logs` | POST | Clears logs; unlike PHP, GET cannot mutate. |
| `update_ticket_status` | POST | Requires existing ticket and one of `open`, `in_progress`, `resolved`; reopening clears `resolved_at`. PHP allowed arbitrary status and reported success even for missing tickets. |
| `broadcast_message` | POST | Sends plain text to users with request counts; skips invalid IDs and caps at 1000 recipients. Reports `sent`, `failed`, `skipped` and `broadcast_id`; partial failure returns `success: false`. Sequential and synchronous with persisted outcomes and manual per-recipient retry; no automatic retry. |
| `reset_user_progress` | POST | Removes a numeric existing user's progress; missing users return `success: false`. |
| `add_video` | POST | Trims ID, rejects empty, overlong, and duplicate IDs. |
| `delete_video` | POST | Deletes an existing explicit ID and adjusts affected progress; unlike PHP, does not leave position shifts uncorrected. |

The PHP dashboard controls for add user, saving settings, clearing all progress, and exporting data only display alerts; they have no functional PHP backend. They are not implemented as new operations in Node. PHP also exposes no admin ticket-reply action. The Node UI and its separately added reply routes do not replicate the old JavaScript, styling or modal behavior. The PHP AJAX handler was included before PHP initialized its bot/video-manager objects; the Node routes initialize the application first.

`GET /admin/api?resource=stats|videos|users|tickets|logs` provides additional Node-shaped read resources. Admin mutations, including `POST /admin/reply`, `POST /admin/retry-reply`, `POST /admin/retry-notification`, `POST /admin/retry-broadcast`, and `POST /admin/check-videos`, require the same session and CSRF token as the HTML forms. API output may contain personal data and file IDs; keep the admin interface network-restricted. The old JS uses unsafe HTML interpolation, does not send CSRF, and is not served or directly compatible. No debug or simulator route is exposed.

`GET /healthz` is an added liveness-only endpoint; it does not prove storage, scheduler, or external-service readiness.

No automatic support notification, reply or broadcast retry is attempted. A crash or network error after sending can leave an uncertain outcome; the administrator must decide whether to retry and risk a duplicate. Only one Node process may access the JSON store. See README for setup, migration, offline tests, and other security limitations.
