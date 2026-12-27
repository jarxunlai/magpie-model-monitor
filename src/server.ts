import { createServer, type IncomingMessage } from 'node:http';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { timingSafeEqual } from 'node:crypto';
import { Scheduler } from './schedules.js';
import { Monitor, report, type Run } from './monitor.js';
import { LocalGateway } from './gateway.js';
import { Demo } from './demo.js';
import { Store } from './store.js';

import { homedir } from 'node:os';
import { join } from 'node:path';

export const dataDir = () => join(process.env.LOCALAPPDATA || homedir(), 'MagpieModelMonitor');
export const createMonitor = (home: string, demo = false, port = 3425) => {
  const db = new Store(home);
  return new Monitor(demo ? new Demo(db.secret) : new LocalGateway(db.secret, port), db, demo);
};
async function readBody(req: IncomingMessage) {
  let data = '',
    size = 0;
  req.setEncoding('utf8');
  for await (const part of req) {
    size += part.length;
    if (size > 65536) throw Error('bad_request');
    data += part;
  }
  return JSON.parse(data);
}
const publicErrors = new Set([
  'bank_network',
  'bank_invalid',
  'bank_storage',
  'bad_time',
  'too_many',
  'duplicate_schedule',
  'stale',
  'single_off',
  'confirm_off',
  'admin_required',
  'enable_unconfirmed',
  'enable_failed',
  'provider_off',
  'expired',
  'busy',
  'target_changed',
  'bad_plan',
  'duplicate_target',
  'not_running',
  'bank_unavailable',
  'catalog_unavailable',
  'not_magpie',
]);
export async function serve(m: Monitor, token: string, port: number) {
  if (!/^[a-f0-9]{64}$/.test(token) || !Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error('bad_config');
  const clock = new Scheduler(m);
  const auth = Buffer.from('Bearer ' + token);
  const assets: Record<string, [string, Buffer]> = {};
  for (const [path, name, type] of [
    ['/', 'index.html', 'text/html'],
    ['/app.js', 'app.js', 'text/javascript'],
    ['/style.css', 'style.css', 'text/css'],
  ])
    assets[path] = [type, readFileSync(new URL('../ui/' + name, import.meta.url))];
  const srv = createServer(async (req, res) => {
    const json = (data: unknown, code = 200) => {
      res.writeHead(code, { 'Content-Type': 'application/json;charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    try {
      const path = req.url || '',
        host = '127.0.0.1:' + port;
      if (req.headers.host !== host && req.headers.host !== 'localhost:' + port) return json({}, 403);
      const origin = req.headers.origin;
      if (origin && origin !== 'null' && origin !== 'http://' + req.headers.host) return json({}, 403);
      if (origin === 'null') {
        res.setHeader('Access-Control-Allow-Origin', 'null');
        res.setHeader('Vary', 'Origin');
      }
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.writeHead(204);
        return res.end();
      }
      if (req.method === 'GET' && Object.hasOwn(assets, path)) {
        const [mime, body] = assets[path];
        res.setHeader('Content-Type', mime + ';charset=utf-8');
        const self = " 'self' http://" + host + ' http://localhost:' + port;
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'none'; script-src" +
            self +
            '; img-src data:; style-src' +
            self +
            '; connect-src' +
            self +
            "; base-uri 'none'; form-action 'none'; object-src 'none'",
        );
        return res.end(body);
      }
      const got = Buffer.from(req.headers.authorization || '');
      if (got.length !== auth.length || !timingSafeEqual(got, auth)) return json({ error: 'pairing' }, 401);
      if (req.method === 'GET') {
        if (path === '/api/schedules') return json(clock.list());
        if (path === '/api/catalog') return json(await m.catalog());
        if (path === '/api/progress') return json(m.progress());
        if (path === '/api/history') return json(m.history());
        if (path === '/api/bank') return json(await m.library.view());
        if (path.startsWith('/api/report/')) {
          const run = m.history().find((r: Run) => r.id === path.slice(12));
          return run ? json(report(run)) : json({}, 404);
        }
      }
      if (req.method === 'POST' && req.headers['content-type']?.startsWith('application/json')) {
        const b = await readBody(req);
        if (path === '/api/bank/change') {
          await m.library.action(b.action, b.expect);
          return json(await m.library.view());
        }
        if (path === '/api/review') return json(m.review(b.id, b.index));
        if (path === '/api/plan') return json(await m.plan(b.mode, b.choices, b.offRef));
        if (path === '/api/schedules') return json(clock.add(b.id, b.when, b.confirmOff), 201);
        if (path === '/api/schedule/change') return json(clock.change(b.id, b.revision, b.action, b.when));
        if (path === '/api/decision') return json(await m.decision(b.id, b.index, b.action));
        if (path === '/api/enable') return json(await m.enable(b.nonce, b.confirm, b.key));
        if (path === '/api/start') return json(await m.start(b.id, b.confirmOff), 202);
        if (path === '/api/export') {
          const run = m.history().find((v: Run) => v.id === b.id);
          if (!run || ['running', 'external'].includes(run.state) || m.demo)
            return json({ error: 'not_exportable' }, 409);
          const dir = join(dataDir(), 'reports');
          await mkdir(dir, { recursive: true, mode: 0o700 });
          const name = 'run-' + randomUUID() + '.json';
          await writeFile(join(dir, name), JSON.stringify(report(run), null, 2), {
            flag: 'wx',
            mode: 0o600,
          });
          return json({ name });
        }
        if (path === '/api/cancel') {
          m.cancel(b.id, b.ref);
          return json({ ok: true });
        }
      }
      json({}, 404);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      json({ error: publicErrors.has(msg) ? msg : 'unavailable' }, 409);
    }
  });
  await new Promise<void>((ok, no) => {
    srv.once('error', no);
    srv.listen(port, '127.0.0.1', ok);
  });
  clock.start();
  m.library.start();
  srv.once('close', () => {
    clock.stop();
    m.library.stop();
  });
  return srv;
}
