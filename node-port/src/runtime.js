import { Store } from './store.js';
import { Telegram, Shortener } from './services.js';
import { App } from './app.js';
import { createServer } from './http.js';
import { runJobs } from './jobs.js';
import { acquireInstanceLock } from './instance-lock.js';

// Services can be injected for offline lifecycle tests.
export async function startRuntime(config, services = {}) {
  const release = await acquireInstanceLock(config.dataDir);
  let server;
  try {
    const store = await new Store(config.dataDir).init();
    const app = new App(store, services.telegram || new Telegram(config.botToken), services.shortener || new Shortener(config.gplinksKey), config);
    server = createServer(app, config);
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, () => { server.off('error', reject); resolve(); });
    });
    let activeJob = null, closing = false, stopPromise;
    const tick = () => {
      if (closing || activeJob) return;
      activeJob = runJobs(app).catch(e => console.error('Scheduled job failed:', e.message)).finally(() => { activeJob = null; });
    };
    const timer = setInterval(tick, 15000);
    timer.unref();
    tick();
    const stop = () => {
      if (stopPromise) return stopPromise;
      closing = true;
      clearInterval(timer);
      stopPromise = (async () => {
        await new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
        if (activeJob) await activeJob;
        await store.snapshot();
        await release();
      })();
      return stopPromise;
    };
    return { server, store, app, stop };
  } catch (e) {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await release();
    throw e;
  }
}
