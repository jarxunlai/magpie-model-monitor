import { parentPort, workerData } from 'node:worker_threads';
import { serve, createMonitor, dataDir } from './server.js';
const { port, token, gatewayPort } = workerData;
const m = createMonitor(dataDir(), false, gatewayPort);
try {
  // The host may restart twice when the first page pairing updates plugin options.
  async function listen() {
    for (let i = 0; ; i++) {
      try {
        return await serve(m, token, port);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || i >= 5) throw e;
        await new Promise((resolve) => setTimeout(resolve, 200 * (i + 1)));
      }
    }
  }
  const server = await listen();
  parentPort!.on('message', async (val) => {
    if (val !== 'stop') return;
    server.close();
    server.closeAllConnections();
    const run = m.history().find((r) => r.state === 'running');
    if (run) m.cancel(run.id);
    await m.wait();
    m.store.close();
    parentPort!.close();
  });
  parentPort!.postMessage({ ok: true });
} catch (e) {
  m.store.close();
  parentPort!.postMessage({ ok: false, code: (e as NodeJS.ErrnoException).code || 'FAIL' });
  parentPort!.close();
}
