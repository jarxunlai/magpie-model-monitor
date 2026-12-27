import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accounts, LocalGateway } from '../dist/gateway.js';
import { Store } from '../dist/store.js';
import { Monitor } from '../dist/monitor.js';
import { Scheduler, timing, nextAt } from '../dist/schedules.js';

const daily = { time: '09:00', days: [0, 1, 2, 3, 4, 5, 6] };
function setup(dir = ':memory:') {
  const store = new Store(dir);
  const raw = ['A', 'B'].map((id) => ({
    id,
    pin: 'test/' + id,
    kind: 'account',
    provider: 'test',
    user: id + '@example.invalid',
    label: 'same',
    models: ['m'],
    on: id === 'A',
  }));
  const catalog = () => accounts(raw, store.secret);
  const choices = catalog().map((x) => ({ ref: x.ref, model: 'test/m', effort: '' }));
  const sent = [],
    writes = [];
  const gw = {
    catalog: async () => catalog(),
    ask: async (t) => {
      sent.push(t.account.pin);
      return { evidence: { status: 'verified', tries: 1 }, text: '123' };
    },
    enable: async (a, k) => {
      if (k !== 'fixture') throw Error('admin_required');
      writes.push(a.pin);
      raw[1].on = true;
    },
  };
  const m = new Monitor(gw, store);
  const clock = { now: new Date(2026, 11, 25, 8, 59).getTime() };
  const timer = new Scheduler(m, () => clock.now);
  const off = () => m.plan('route', [choices[1]], choices[1].ref);
  return { m, store, gw, raw, choices, sent, writes, clock, timer, off };
}
test('closed seat requires exact single target, no mixed or unconfirmed run, no login leakage', async () => {
  const { m, store, choices, sent, off } = setup();
  const list = await m.catalog();
  assert.doesNotMatch(JSON.stringify(list), /example.invalid|test\/B/);
  await assert.rejects(m.plan('quick', [choices[1]]), /target_changed/);
  await assert.rejects(m.plan('route', choices, choices[1].ref), /single_off/);
  await assert.rejects(m.start((await off()).id), /confirm_off/);
  assert.deepEqual(sent, []);
  assert.equal(store.used(), 0);
  store.close();
});
test('disabled confirmation has one use, keeps the seat off and detects an external status change', async () => {
  const { m, raw, sent, off, writes, store } = setup();
  const p = await off();
  raw[1].on = true;
  await assert.rejects(m.start(p.id, true), /target_changed/);
  assert.equal(sent.length, 0);
  raw[1].on = false;
  const run = await m.start((await off()).id, true);
  await m.wait();
  assert.equal(run.rows[0].finalSwitch, 'off');
  assert.deepEqual(sent, ['test/B']);
  assert.deepEqual(writes, []);
  const pending = await m.decision(run.id, 0, 'prepare');
  await m.decision(run.id, 0, 'keep');
  await assert.rejects(m.enable(pending.nonce, true, 'fixture'), /stale/);
  assert.equal(raw[1].on, false);
  const second = await m.decision(run.id, 0, 'prepare');
  await assert.rejects(m.enable(second.nonce, false, 'fixture'), /stale/);
  assert.deepEqual(writes, []);
  const third = await m.decision(run.id, 0, 'prepare');
  await m.enable(third.nonce, true, 'fixture');
  await assert.rejects(m.enable(third.nonce, true, 'fixture'), /stale/);
  assert.deepEqual(writes, ['test/B']);
  assert.equal(raw[1].on, true);
  assert.equal(m.history()[0].rows[0].decision, 'enabled');
  assert.ok(!JSON.stringify(m.history()).includes('fixture'));
  store.close();
});
test('closed account changing between samples pauses, flags it and cannot be activated from the record', async () => {
  const { m, raw, choices, gw, store } = setup();
  gw.ask = async () => {
    raw[1].on = true;
    return { evidence: { status: 'verified', tries: 1 }, text: '0' };
  };
  const p = await m.plan('quick', [choices[1]], choices[1].ref);
  const run = await m.start(p.id, true);
  await m.wait();
  assert.equal(store.used(), 1);
  assert.equal(run.rows[0].finalSwitch, 'on');
  assert.ok(m.history()[0].rows[0].flags.includes('switch_changed'));
  await assert.rejects(m.decision(run.id, 0, 'prepare'), /bad_plan/);
  store.close();
});
test('a daily disabled probe is explicitly opted in, triggered once, and a schedule never enables', async () => {
  const { timer, clock, off, m, raw, sent, writes, store } = setup();
  assert.throws(() => timer.add('bad', { time: '99:88', days: [1] }), /bad_time/);
  const p = await off();
  assert.throws(() => timer.add(p.id, daily), /confirm_off/);
  const s = timer.add((await off()).id, daily, true);
  await timer.tick();
  assert.equal(sent.length, 0);
  clock.now = s.next;
  await Promise.all([timer.tick(), new Scheduler(m, () => clock.now).tick()]);
  await timer.tick();
  assert.deepEqual(sent, ['test/B']);
  assert.deepEqual(writes, []);
  assert.equal(raw[1].on, false);
  assert.equal(m.history()[0].schedule, s.id);
  assert.equal(timer.list().schedules[0].lastStatus, 'done');
  assert.doesNotMatch(JSON.stringify(timer.list()), /example.invalid|test\/B|authToken/);
  raw[1].on = true;
  clock.now += 86400000;
  await timer.tick();
  assert.equal(timer.list().schedules[0].enabled, false);
  assert.equal(sent.length, 1);
  store.close();
});
test('weekly local clock, invalid dates, pause, edit, resume, deletion and missed slots', async () => {
  const { m, timer, choices, clock, off, store, sent } = setup();
  assert.throws(() => timing({ time: '09:00', date: '2027-02-29' }), /bad_time/);
  assert.equal(nextAt({ time: '08:00', date: '2026-12-25' }, clock.now), null);
  const t = timer.add((await off()).id, { time: '09:00', days: [1, 2, 3, 4, 5] }, true);
  const paused = timer.change(t.id, t.revision, 'pause');
  clock.now = t.next;
  await timer.tick();
  assert.equal(sent.length, 0);
  const resumed = timer.change(t.id, paused.revision, 'resume');
  assert.equal(new Date(resumed.next).getDay(), 1);
  const edited = timer.change(t.id, resumed.revision, 'edit', { time: '10:15', date: '2026-12-26' });
  assert.throws(() => timer.change(t.id, paused.revision, 'delete'), /stale/);
  clock.now = edited.next + 62000;
  await timer.tick();
  const final = timer.list().schedules[0];
  assert.equal(final.enabled, false);
  assert.equal(final.lastStatus, 'missed');
  timer.change(t.id, final.revision, 'delete');
  assert.equal(timer.list().schedules.length, 0);
  assert.equal(sent.length, 0);
  store.close();
});
test('schedule survives process reload, refuses a changed account and never retries the same minute', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mm-task-'));
  try {
    const a = setup(dir);
    const t = a.timer.add((await a.m.plan('route', [a.choices[0]])).id, daily);
    a.store.close();
    const b = setup(dir);
    b.clock.now = t.next;
    b.raw[0].on = false;
    await b.timer.tick();
    assert.deepEqual(b.sent, []);
    assert.equal(b.timer.list().schedules[0].lastStatus, 'target_changed');
    b.store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('manual and scheduled probes keep working above both former daily caps', async () => {
  const { m, timer, choices, clock, store, sent, writes, raw } = setup();
  raw[0].models = ['m', 'n'];
  const pair = [choices[0], { ...choices[0], model: 'test/n' }];
  for (let i = 0; i < 5; i++) {
    const p = await m.plan('standard', pair);
    assert.equal(p.allowed, true);
    assert.equal(p.count, 16);
    const r = await m.start(p.id);
    await m.wait();
    assert.equal(r.state, 'done');
  }
  assert.equal(store.used(), 80);
  const t = timer.add((await m.plan('standard', pair)).id, daily);
  clock.now = t.next;
  await timer.tick();
  await timer.tick();
  assert.equal(timer.list().schedules[0].lastStatus, 'done');
  assert.equal(sent.length, 96);
  assert.equal(store.used(choices[0].ref), 96);
  assert.equal((await m.catalog()).used, 96);
  assert.deepEqual(writes, []);
  store.close();
});
test('a scheduled batch with 31 distinct targets sends all 124 probes exactly once', async () => {
  const { m, timer, raw, gw, clock, sent, store, writes } = setup();
  try {
    raw.splice(
      0,
      raw.length,
      ...Array.from({ length: 31 }, (_, i) => ({
        ...raw[0],
        id: 'mock' + i,
        pin: 'test/mock' + i,
      })),
    );
    const targets = (await gw.catalog()).map((a) => ({ ref: a.ref, model: 'test/m', effort: '' }));
    const p = await m.plan('quick', targets);
    assert.equal(p.count, 124);
    assert.equal(p.allowed, true);
    const scheduled = timer.add(p.id, daily);
    assert.equal(sent.length, 0);
    clock.now = scheduled.next;
    await timer.tick();
    await timer.tick();
    assert.equal(timer.list().schedules[0].lastStatus, 'done');
    assert.equal(sent.length, 124);
    assert.equal(new Set(sent).size, 31);
    assert.equal(store.used(), 124);
    assert.ok(targets.every((t) => store.used(t.ref) === 4));
    assert.equal(m.history().length, 1);
    assert.deepEqual(writes, []);
  } finally {
    store.close();
  }
});
test('admin client only posts the chosen disabled account by validated key reference or unique login', async () => {
  const state = { off: false, ambiguous: false, requests: [] };
  const raw = [
    {
      provider: 'fixture',
      kind: 'account',
      id: 'id1',
      user: 'x@example.invalid',
      pin: 'fixture/id1',
      on: false,
      models: ['m'],
    },
    { provider: 'vendor', kind: 'key', id: 'id2', pin: 'vendor/id2', on: false, models: ['m'] },
  ];
  const srv = createServer(async (req, res) => {
    const send = (data) => res.end(JSON.stringify(data));
    if (req.url === '/api/hello') return send({ name: 'magpie' });
    if (req.url.includes('accounts?')) return send({ data: raw });
    if (req.url.endsWith('/providers'))
      return send({
        providers: [
          {
            id: 'fixture',
            off: state.off,
            account: { agent: 'fixture', logins: [{ user: raw[0].user, on: false }] },
          },
          { id: 'vendor', off: false, keyList: [{ id: 'id2', on: false }] },
        ],
      });
    let txt = '';
    for await (const part of req) txt += part;
    state.requests.push([req.url, JSON.parse(txt)]);
    send({ ok: true });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  try {
    const gw = new LocalGateway(Buffer.alloc(32), srv.address().port);
    const rows = await gw.catalog();
    state.off = true;
    await assert.rejects(gw.enable(rows[0], 'test'), /provider_off/);
    state.off = false;
    await gw.enable(rows[0], 'test');
    await gw.enable(rows[1], 'test');
    assert.deepEqual(state.requests, [
      ['/v1/magpie/admin/login/on', { agent: 'fixture', user: raw[0].user }],
      ['/v1/magpie/admin/keys/on', { id: 'vendor', ref: 'id2' }],
    ]);
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});
