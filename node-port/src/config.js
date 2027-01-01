import path from 'node:path';

const placeholder = value => /^replace(?:[-_ ].*)?$/i.test(value.trim());
const required = (env, name) => {
  const value = env[name];
  if (typeof value !== 'string' || !value.trim() || placeholder(value)) throw new Error(`Set ${name} in the environment`);
  return value;
};
const httpsUrl = (value, name) => {
  let url;
  try { url = new URL(value); } catch { throw new Error(`Invalid ${name}`); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hostname.endsWith('.invalid')) throw new Error(`Invalid ${name}`);
  return url;
};

export function loadConfig(env) {
  const base = httpsUrl(required(env, 'PUBLIC_BASE_URL'), 'PUBLIC_BASE_URL');
  if (base.pathname !== '/' || base.search || base.hash) throw new Error('PUBLIC_BASE_URL must be an HTTPS origin without a path');
  const botToken = required(env, 'BOT_TOKEN');
  if (!/^\d{1,20}:[A-Za-z0-9_-]{20,200}$/.test(botToken)) throw new Error('Invalid BOT_TOKEN format');
  const botUsername = required(env, 'BOT_USERNAME');
  if (!/^[A-Za-z0-9_]{5,32}$/.test(botUsername)) throw new Error('Invalid BOT_USERNAME');
  const webhookSecret = required(env, 'WEBHOOK_SECRET');
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(webhookSecret)) throw new Error('WEBHOOK_SECRET must contain 32–256 Telegram-compatible characters');
  const adminUsername = required(env, 'ADMIN_USERNAME');
  const adminPassword = required(env, 'ADMIN_PASSWORD');
  if (adminUsername.length > 128 || adminPassword.length < 16 || adminPassword.length > 1024) throw new Error('Invalid admin credentials length');
  const gplinksKey = required(env, 'GPLINKS_API_KEY');
  if (/\s/.test(gplinksKey) || gplinksKey.length > 512) throw new Error('Invalid GPLINKS_API_KEY');
  const adminTelegramId = env.ADMIN_TELEGRAM_ID || '';
  if (adminTelegramId && !/^[1-9]\d{0,19}$/.test(adminTelegramId)) throw new Error('Invalid ADMIN_TELEGRAM_ID');
  const supportMiniAppName = env.SUPPORT_MINI_APP_NAME || '';
  if (supportMiniAppName && !/^[A-Za-z0-9_]{3,30}$/.test(supportMiniAppName)) throw new Error('Invalid SUPPORT_MINI_APP_NAME');
  const channelId = env.CHANNEL_ID || '', channelJoinUrl = env.CHANNEL_JOIN_URL || '';
  if (!!channelId !== !!channelJoinUrl) throw new Error('Set both CHANNEL_ID and CHANNEL_JOIN_URL, or leave both empty');
  if (channelId && !/^(?:-[1-9]\d{0,19}|@[A-Za-z0-9_]{5,32})$/.test(channelId)) throw new Error('Invalid CHANNEL_ID');
  if (channelJoinUrl) httpsUrl(channelJoinUrl, 'CHANNEL_JOIN_URL');
  const portText = env.PORT || '3000';
  if (!/^\d+$/.test(portText) || Number(portText) < 1 || Number(portText) > 65535) throw new Error('Invalid PORT');
  const host = env.HOST || '127.0.0.1';
  if (/\s/.test(host) || host.length > 255) throw new Error('Invalid HOST');
  const dataDir = path.resolve(env.DATA_DIR || './data');
  return { baseUrl: base.origin, botToken, botUsername, webhookSecret, adminUsername, adminPassword, gplinksKey, adminTelegramId, supportMiniAppName, channelId, channelJoinUrl, secureCookies: true, port: Number(portText), host, dataDir };
}
