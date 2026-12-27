import { Worker } from 'node:worker_threads';
let ready: Promise<void> | undefined;
export async function ModelMonitor(_host: unknown, options: Record<string, unknown> = {}) {
  const token = String(options.authToken || '');
  if (!/^[a-f0-9]{64}$/.test(token)) return {};
  if (!ready)
    ready = new Promise((resolve, reject) => {
      const w = new Worker(new URL('./worker.js', import.meta.url), {
        workerData: {
          token,
          port: Number(options.port || 4399),
          gatewayPort: Number(options.gatewayPort || 3425),
        },
      });
      w.once('message', (v) => {
        if (v.ok) {
          w.unref();
          resolve();
        } else reject(Error('Model Monitor local service failed ' + v.code));
      });
      w.on('error', reject);
      w.once('exit', () => {
        ready = undefined;
        reject(Error('Model Monitor worker stopped'));
      });
    });
  await ready;
  return {};
}
