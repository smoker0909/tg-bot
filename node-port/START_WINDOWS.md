# Start the Node bot on Windows

This guide starts the **Node port**, not the PHP project. It uses placeholders: never paste real bot tokens, API keys, passwords or webhook secrets into source files, chat, screenshots or public logs. No credentials are supplied by the project.

## 1. What you need

1. Node.js 20 or newer. Either install it yourself or use the portable Windows x64 Node executable already downloaded for offline tests, if it still exists:

   ```
   C:\Users\idgir\AppData\Local\Temp\opencode\node-offline-b27042b44055463ba8ece9b411b07ae5\runtime\node-v26.15.1-win-x64\node.exe
   ```

   Temporary files can disappear; use your own persistent official Node installation/runtime for a long-running service. No npm dependencies or `npm install` are needed.
2. A **new Telegram bot** and its token and username. Create it through Telegram's official bot-management process. The username below is entered **without** `@`. Do not reuse the token exposed in the PHP configuration; revoke/rotate it if it was active.
3. A GPLinks API key. This application requires GPLinks for verification; it fails closed if GPLinks is unavailable.
4. A public domain and HTTPS reverse proxy that can forward requests to the machine running Node. Telegram cannot deliver webhooks to `localhost` on your computer. The machine must remain on and reachable. You need control of the domain/DNS and network/firewall; the application does not provide hosting or a TLS certificate.
5. A private persistent data directory. You will choose a full path below. Use an empty directory for a new bot, or migrate before the first start.

## 2. Open PowerShell in the project

```powershell
Set-Location 'C:\Users\idgir\Downloads\Compressed\clean\node-port'
$node = 'C:\Users\idgir\AppData\Local\Temp\opencode\node-offline-b27042b44055463ba8ece9b411b07ae5\runtime\node-v26.15.1-win-x64\node.exe'
& $node --version
& $node --test
```

If you installed Node instead, use `$node = 'node'`. The last command runs only offline mocked tests; it does not start or register a real bot.

## 3. Optional: migrate PHP data **before starting**

Skip this step for a new, empty library. First back up the PHP files and stop the old PHP webhook processing and cron. Pick a **new** Node data directory outside the PHP data directory, then run:

```powershell
& $node scripts/migrate.js 'C:\Users\idgir\Downloads\Compressed\clean\data' 'C:\PrivateBotData'
```

The tool refuses to overwrite existing Node state. Use the same destination as `DATA_DIR` in step 4. Review imported pending deletions before enabling the bot: they belong to the old bot. Telegram video file IDs can also be bot-specific, so they may not work with a new token/bot. Old verification and premium tokens are not migrated. Do not start both PHP and Node against the same bot/data.

## 4. Set configuration for this PowerShell session

The `.env.example` file is documentation only: the application does **not** automatically read it. The following prompts keep secret input off the visible command line. Store your chosen secrets safely in a password/secret manager; the **same webhook secret must be used after every restart** until you deliberately re-register the webhook.

```powershell
function Read-PrivateValue([string]$Prompt) {
    $secure = Read-Host $Prompt -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

$env:HOST = '127.0.0.1'
$env:PORT = '3000'
$env:DATA_DIR = 'C:\PrivateBotData'
$env:PUBLIC_BASE_URL = Read-Host 'Public HTTPS origin, e.g. https://bot.your-domain.example (no trailing path)'
$env:BOT_USERNAME = Read-Host 'Telegram bot username without @'
$env:BOT_TOKEN = Read-PrivateValue 'New Telegram bot token'
$env:GPLINKS_API_KEY = Read-PrivateValue 'GPLinks API key'
$env:WEBHOOK_SECRET = Read-PrivateValue 'Saved random webhook secret (32-256 letters, digits, underscore or hyphen)'
$env:ADMIN_USERNAME = Read-Host 'Choose admin username'
$env:ADMIN_PASSWORD = Read-PrivateValue 'Saved admin password (at least 16 characters)'
```

Choose a strong, independently generated webhook secret and admin password; never reuse the bot token as either. The prompts do not save environment variables between PowerShell sessions. For a supervised service, configure the **same values** in your host's secure environment/secret manager rather than putting them in a script.

Optional settings:

```powershell
# Only needed if this Telegram user should add videos by sending them to the bot:
$env:ADMIN_TELEGRAM_ID = Read-Host 'Admin Telegram numeric user ID'

# To require channel membership, set BOTH values. Otherwise omit BOTH:
$env:CHANNEL_ID = Read-Host 'Channel numeric chat ID (negative) or @channel_username'
$env:CHANNEL_JOIN_URL = Read-Host 'HTTPS channel join URL'
```

The bot needs Telegram permissions to check the specified channel. `ADMIN_TELEGRAM_ID` is a user ID, not the admin panel username. If you do not enable these options, do not execute those prompt lines.

## 5. Start the application and HTTPS proxy

```powershell
& $node src/server.js
```

Leave this window open. A successful start says it is listening on `127.0.0.1:3000`. In a second PowerShell window, check local **liveness**:

```powershell
Invoke-RestMethod 'http://127.0.0.1:3000/healthz'
```

This only checks that the HTTP handler responds, not Telegram, GPLinks, storage or the scheduler.

Configure your HTTPS reverse proxy/domain so the exact origin entered as `PUBLIC_BASE_URL` forwards to `127.0.0.1:3000`. It must forward `X-Telegram-Bot-Api-Secret-Token` unchanged and must not log tokens or bearer query strings. Restrict `/admin` to your own trusted network or VPN; login alone is not sufficient exposure protection. Check `https://YOUR-DOMAIN/healthz` in a browser after DNS, TLS and the proxy are working. Your domain must have a valid public certificate for Telegram.

For example, **if you already have or choose to set up Caddy**, a starting `Caddyfile` on the same machine could be:

```caddyfile
bot.example.com {
    @blockedAdmin {
        path /admin*
        not remote_ip 127.0.0.1 ::1 192.0.2.10
    }
    respond @blockedAdmin 403
    reverse_proxy 127.0.0.1:3000
}
```

Replace `bot.example.com` with your real domain and `192.0.2.10` with **your own trusted public IP**. Point that domain's DNS to the server, allow inbound TCP ports 80 and 443, and ensure Caddy can obtain and renew a certificate. Run Caddy using your host's instructions, for example `caddy run --config C:\path\to\Caddyfile`. This example assumes Caddy sees the client's actual network address directly; if another proxy or CDN sits in front, configure and verify trusted-proxy/IP access controls for that topology rather than relying blindly on this matcher. Do not expose `/admin` publicly while testing. Caddy is separate software and is not included with this project.

Open `https://YOUR-DOMAIN/admin` from the allowed network and log in using the username and password you chose. HTTPS is required because the login cookie is marked `Secure`.

## 6. Register the webhook — changes the bot

**Only after step 5 is working**, and only for the bot you intend to switch, open another PowerShell session, repeat step 2 and the **same** step 4 environment values, then run:

```powershell
& $node scripts/register-webhook.js --confirm
```

This calls Telegram `setWebhook`, registers `PUBLIC_BASE_URL/webhook`, and supplies `WEBHOOK_SECRET` as Telegram's `secret_token`. It **replaces the bot's existing webhook** and limits updates to messages and callback queries. It does not print the token or secret. Do not run it against an active PHP bot unless you intend to switch that bot. You must re-register if the public origin or webhook secret changes. Failure means to check the private values, external HTTPS reachability, certificate and network; the script intentionally does not print service errors that might contain secrets.

## 7. Add videos and test

In the admin panel's **Videos** page, add Telegram file IDs available to this bot. Alternatively, configure `ADMIN_TELEGRAM_ID`, restart the Node process with that setting, and send a video to the bot from that Telegram account. A new bot cannot be assumed to use old bot-specific IDs.

From an isolated Telegram test account, send `/start`, follow the GPLinks link, click the explicit **Confirm verification** button, return to the bot, and join the configured channel if the gate is enabled. Test `/next`, `/random`, `/stats`, `/reset`, `/support`, and the deletion timing. The premium page is a placeholder, as it was in PHP; there is no hidden premium collection to configure.

For a persistent service, use your host's supervisor configured for **one process**, persistent `DATA_DIR`, and the same secret values. The app's scheduler runs only while it is running. Read `RUNBOOK.md` for lock recovery, independent backups, restore precautions and remaining risks. The offline suite does not prove live Telegram, GPLinks, DNS, proxy or supervisor behavior.
