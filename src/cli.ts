import { randomBytes } from 'node:crypto';
import { createMonitor, dataDir, serve } from './server.js';
import { report } from './monitor.js';
import { modes, type Mode } from './probes.js';
async function main() {
  const [, , cmd = 'list', short = '', model = '', mode = 'route', effort = 'default', flag = ''] =
    process.argv;
  const demo = cmd === 'demo',
    m = createMonitor(demo ? ':memory:' : dataDir(), demo, Number(process.env.MAGPIE_PORT || 3425));
  if (cmd === 'demo' || cmd === 'serve') {
    const port = Number(process.env.MONITOR_PORT || 4399);
    const token = process.env.MONITOR_TOKEN || randomBytes(32).toString('hex');
    const server = await serve(m, token, port);
    const url = 'http://127.0.0.1:' + port + '/';
    console.log(
      (demo ? 'DEMO' : 'LIVE') + ' • ' + url + (process.env.MONITOR_TOKEN ? '' : '#token=' + token),
    );
    const close = async () => {
      server.close();
      server.closeAllConnections();
      await m.wait();
      m.store.close();
    };
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
    return;
  }
  try {
    if (cmd === 'history') {
      console.log(JSON.stringify(m.history().map(report), null, 2));
      return;
    }
    const list = (await m.catalog()).accounts;
    if (cmd === 'list') {
      console.table(
        list.map((a) => ({
          id: a.ref.slice(0, 8),
          provider: a.provider,
          kind: a.kind,
          models: a.models.length,
          status: a.issue || 'ready',
        })),
      );
      return;
    }
    const candidates = list.filter((a) => short.length >= 8 && a.ref.startsWith(short));
    if (candidates.length !== 1) throw Error('Select one account ID from list');
    const a = candidates[0];
    if (cmd === 'models') {
      console.table(a.models.map((x) => ({ model: x.id, wire: x.wire, effort: x.levels.join(',') })));
      return;
    }
    if (cmd !== 'probe' || !Object.hasOwn(modes, mode))
      throw Error('Usage: probe ID MODEL MODE EFFORT [--send]');
    const plan = await m.plan(mode as Mode, [
      { ref: a.ref, model, effort: effort === 'default' ? '' : effort },
    ]);
    console.log('Model requests:', plan.count, 'Output cap:', plan.maxOutput);
    if (flag !== '--send') {
      console.log('Preview only. No requests sent.');
      return;
    }
    const run = await m.start(plan.id);
    process.once('SIGINT', () => m.cancel(run.id));
    await m.wait();
    console.log(JSON.stringify(report(run), null, 2));
    if (run.state !== 'done') process.exitCode = 2;
  } finally {
    m.store.close();
  }
}
main().catch((e) => {
  console.error(
    'Model Monitor:',
    /^[\w -]{1,60}$/.test(e.message) ? e.message : 'Local service or gateway unavailable',
  );
  process.exitCode = 1;
});
