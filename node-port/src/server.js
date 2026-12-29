import { loadConfig } from './config.js';
import { startRuntime } from './runtime.js';

const config = loadConfig(process.env);
const runtime = await startRuntime(config);
console.log(`Listening on ${config.host}:${config.port}`);
const shutdown = async () => {
  try { await runtime.stop(); process.exitCode = 0; }
  catch (e) { console.error('Shutdown failed:', e.message); process.exitCode = 1; }
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
