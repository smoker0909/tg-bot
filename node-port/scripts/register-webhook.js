import { pathToFileURL } from 'node:url';
import { loadConfig } from '../src/config.js';
import { Telegram } from '../src/services.js';

export async function registerWebhook(telegram, config) {
  return telegram.call('setWebhook', {
    url: `${config.baseUrl}/webhook`,
    secret_token: config.webhookSecret,
    allowed_updates: ['message', 'callback_query', 'channel_post', 'my_chat_member', 'chat_member', 'chat_join_request']
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || process.argv[2] !== '--confirm') {
    console.error('Not registered. Use --confirm only after the public HTTPS service is ready; this replaces the bot’s existing webhook.');
    process.exitCode = 1;
  } else {
    try {
      const config = loadConfig(process.env);
      await registerWebhook(new Telegram(config.botToken), config);
      console.log('Telegram accepted the webhook configuration.');
    } catch {
      // Do not print an exception that could contain a credential or URL.
      console.error('Webhook registration failed. Check your private configuration, HTTPS endpoint and network access.');
      process.exitCode = 1;
    }
  }
}
