import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../dist/store.js';
import { Monitor, report, summary } from '../dist/monitor.js';
import { accounts } from '../dist/gateway.js';
import { bank, candy, quick, grade, fingerprint, referenceTarget, bankVerdict } from '../dist/probes.js';
import { serve } from '../dist/server.js';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function make() {
  const db = new Store(':memory:'),
    seen = [];
  const rows = Array.from('ABCDE', (id) => ({
    kind: 'key',
    provider: 'p',
    id,
    pin: 'p/' + id,
    label: 'private-label',
    on: true,
    models: ['m', 'n'],
  }));
  const gateway = {
    catalog: async () => accounts(rows, db.secret),
    ask: async (t, q, limit) => {
      seen.push([t.account.pin, q]);
      const status =
        t.account.pin === 'p/B' ? 'wrong_account' : t.account.pin === 'p/C' ? 'limited' : 'verified';
      return { evidence: { status, tries: 1 }, text: '187' };
    },
  };
  const m = new Monitor(gateway, db);
  const choices = accounts(rows, db.secret).map((a) => ({ ref: a.ref, model: 'p/m', effort: '' }));
  return { db, m, choices, gateway, rows, seen };
}
test('wrong seat and 429 pause only that account. Shared questions, separate grades and reserved budget', async () => {
  const { db, m, choices, seen } = make();
  const p = await m.plan('quick', choices);
  assert.equal(p.count, 20);
  assert.equal(seen.length, 0);
  const run = await m.start(p.id);
  await m.wait();
  assert.equal(run.state, 'partial');
  assert.equal(seen.length, 14);
  assert.equal(db.used(), 14);
  assert.equal(db.used(choices[1].ref), 1);
  assert.equal(run.rows[1].items[0].state, 'wrong_account');
  assert.equal(run.rows[2].items[0].state, 'limited');
  assert.deepEqual(
    run.rows.map((r) => summary(r).scored),
    [4, 0, 0, 4, 4],
  );
  assert.deepEqual(
    seen.filter((v) => v[0] === 'p/A').map((v) => v[1]),
    seen.filter((v) => v[0] === 'p/D').map((v) => v[1]),
  );
  const text = JSON.stringify(report(run));
  assert.ok(!text.includes(choices[0].ref));
  assert.doesNotMatch(text, /private-label|p\/A|"187"/);
  await assert.rejects(m.start(p.id), /expired/);
  db.close();
});
test('changed snapshot, empty plans and duplicate choices still fail before dispatch', async () => {
  const { db, m, choices, rows, seen } = make();
  await assert.rejects(m.plan('route', []), /bad_plan/);
  await assert.rejects(m.plan('route', [choices[0], choices[0]]), /duplicate/);
  const p2 = await m.plan('route', [choices[0]]);
  rows[0].on = false;
  await assert.rejects(m.start(p2.id), /target_changed/);
  assert.equal(seen.length, 0);
  assert.equal(db.used(), 0);
  db.close();
});
test('one 35-request batch completes in full, keeps two lanes and consumes its confirmation once', async () => {
  const { db, m, choices, gateway } = make();
  let sent = 0,
    peak = 0;
  const active = new Set();
  gateway.ask = async (target) => {
    assert.ok(!active.has(target.account.ref));
    active.add(target.account.ref);
    peak = Math.max(peak, active.size);
    await new Promise((resolve) => setImmediate(resolve));
    active.delete(target.account.ref);
    sent++;
    return { evidence: { status: 'verified', tries: 1 }, text: '187' };
  };
  try {
    const p = await m.plan('both', choices);
    assert.equal(p.count, 35);
    assert.equal(p.allowed, true);
    assert.equal(sent, 0);
    const run = await m.start(p.id);
    await m.wait();
    assert.equal(peak, 2);
    assert.equal(run.state, 'done');
    assert.equal(sent, 35);
    assert.equal(db.used(), 35);
    assert.deepEqual(
      report(run).rows.map((a) => a.summary.verified),
      [7, 7, 7, 7, 7],
    );
    await assert.rejects(m.start(p.id), /expired/);
  } finally {
    db.close();
  }
});
test('daily statistics survive restart past 60 and never override the approved batch size', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mm-store-'));
  try {
    const s = new Store(dir),
      secret = s.secret;
    for (const run of ['r1', 'r2', 'r3']) {
      const day = s.reserve(run, new Map([['a', 25]]), true);
      for (let i = 0; i < 25; i++) s.sent(run, 'a', day);
      assert.throws(() => s.sent(run, 'a', day), /budget/);
      s.settle(run);
    }
    s.close();
    const again = new Store(dir);
    assert.equal(again.used(), 75);
    assert.equal(again.used('a'), 75);
    assert.deepEqual(again.secret, secret);
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('a batch crossing local midnight continues without losing the send guard', () => {
  let now = '2026-12-26';
  const db = new Store(':memory:', () => now);
  const day = db.reserve('overnight', new Map([['a', 3]]), true);
  db.sent('overnight', 'a', day);
  assert.equal(db.used(), 1);
  now = '2026-12-27';
  assert.equal(db.used(), 0);
  db.sent('overnight', 'a', day);
  db.sent('overnight', 'a', day);
  assert.throws(() => db.sent('overnight', 'a', day), /budget/);
  db.settle('overnight');
  assert.equal(db.used('a'), 2);
  now = day;
  assert.equal(db.used('a'), 1);
  db.close();
});
test('cancel does not grade late response or release its spend', async () => {
  const { db, m, choices, gateway } = make();
  let unblock, signal;
  const entered = new Promise((r) => (signal = r));
  gateway.ask = () => {
    signal();
    return new Promise((r) => (unblock = r));
  };
  const p = await m.plan('quick', [choices[0]]);
  const run = await m.start(p.id);
  await entered;
  m.cancel(run.id);
  unblock({ evidence: { status: 'verified' }, text: '21' });
  await m.wait();
  assert.equal(db.used(), 1);
  assert.equal(run.state, 'cancelled');
  assert.equal(summary(run.rows[0]).scored, 0);
  db.close();
});
test('1,000 candy variants against an independent enumeration of all flavor-presence combinations', () => {
  function possible(x, y, z) {
    const sets = [];
    for (let i = 0; i <= x; i++)
      for (let j = 0; j <= y; j++)
        for (let k = 0; k <= z; k++) (sets[i + j + k] ??= new Set()).add((i ? 1 : 0) + (j ? 2 : 0));
    return sets;
  }
  let state = 20261225;
  for (let n = 0; n < 1000; n++) {
    const xs = Array.from(
      { length: 6 },
      () => 1 + ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % 9),
    );
    const r = possible(...xs),
      s = possible(...xs.slice(3));
    let best = Infinity;
    r.forEach((a, i) =>
      s.forEach((b, j) => {
        for (const x of a) for (const y of b) if (!((x & 1 && y & 2) || (x & 2 && y & 1))) return;
        best = Math.min(best, i + j);
      }),
    );
    assert.equal(candy(xs), best);
  }
  const q = quick(4);
  assert.deepEqual(
    q.map((x) => x.prompt),
    quick(4).map((x) => x.prompt),
  );
  const answer = String(candy(q[0].prompt.match(/\d+/g).map(Number)));
  assert.equal(grade(q[0], answer).grade, 'correct');
  assert.equal(grade(q[0], answer + '0').grade, 'wrong');
  assert.equal(grade(q[0], answer + ' then 22').grade, 'format');
  assert.equal(grade(q[3], '{"count":0}').grade, 'format');
});
test('offline detector scores reference-shaped samples, rejects insufficient evidence and unknown names', async () => {
  const b = await bank();
  assert.ok(b.models.length > 0);
  const text = Array.from({ length: 300 }, (_, i) => (i % 2 ? 300 - (i % 42) : 24 + (i % 30))).join(',');
  const samples = Array(3).fill({ text, expected_count: 300 });
  const r = await fingerprint('p/not-in-bank', samples);
  assert.equal(r.used, 3);
  assert.equal(r.status, 'out_of_bank');
  assert.equal(r.top[0].model, b.detector.analyze(samples).prediction);
  assert.equal((await fingerprint('p/' + r.top[0].model, samples.slice(0, 2))).status, 'insufficient');
  assert.equal((await fingerprint('p/test', [])).used, 0);
});
test('reopening a run never replays or displays orphaned requests as running', () => {
  const { m, db, seen } = make();
  db.save({
    id: 'crash',
    at: Date.now(),
    state: 'running',
    rows: [
      {
        state: 'running',
        items: [
          { state: 'correct', evidence: { status: 'verified' } },
          { state: 'sending' },
          { state: 'queued' },
          { state: 'checking' },
        ],
      },
    ],
  });
  const run = m.history()[0];
  assert.equal(run.state, 'interrupted');
  assert.equal(run.rows[0].state, 'interrupted');
  assert.deepEqual(
    run.rows[0].items.map((i) => i.state),
    ['correct', 'unknown_delivery', 'skipped', 'skipped'],
  );
  assert.deepEqual(seen, []);
  db.close();
});
test('fingerprint cohort reuses challenges across verified accounts, no mixing on failure', async () => {
  const { db, m, choices, gateway } = make();
  const promptsA = [],
    promptsB = [];
  const pattern = Array.from({ length: 340 }, (_, i) => (i % 2 ? 300 - (i % 42) : 24 + (i % 30))).join(',');
  gateway.ask = async (t, prompt) => {
    const seq = t.account.pin === 'p/A' ? promptsA : promptsB;
    seq.push(prompt);
    const mismatch = seq === promptsB && seq.length === 2;
    return { evidence: { status: mismatch ? 'wrong_account' : 'verified', tries: 1 }, text: pattern };
  };
  const plan = await m.plan('fingerprint', choices.slice(0, 2));
  const run = await m.start(plan.id);
  await m.wait();
  assert.equal(run.rows[0].fp.used, 3);
  assert.equal(run.rows[1].fp.used, 1);
  assert.equal(run.rows[1].fp.status, 'insufficient');
  assert.deepEqual(promptsA.slice(0, 2), promptsB);
  assert.equal(db.used(), 5);
  assert.equal(JSON.stringify(m.history()).includes(pattern), false);
  db.close();
});
test('Claude version aliases require an exact bank entry and top candidates need a real margin', () => {
  const names = ['claude-haiku-5.5'];
  const t = referenceTarget('claude/claude-haiku-5-5', names);
  assert.equal(t.reference, names[0]);
  assert.equal(t.alias, true);
  assert.equal(referenceTarget('claude/claude-haiku-5-5-preview', names).reference, null);
  assert.equal(referenceTarget('other/unknown-5-5', ['unknown-5.5']).reference, null);
  assert.equal(
    bankVerdict(t, [
      { model: names[0], p: 0.98 },
      { model: 'other', p: 0.01 },
    ]),
    'match',
  );
  assert.equal(
    bankVerdict(t, [
      { model: names[0], p: 0.501 },
      { model: 'other', p: 0.499 },
    ]),
    'ambiguous',
  );
});
test('HTTP pairing, origin, history and report readback', async () => {
  const { m, db, choices } = make(),
    token = randomBytes(32).toString('hex');
  const probe = createServer();
  await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  const srv = await serve(m, token, port);
  const call = (url, payload, headers = {}) =>
    fetch('http://127.0.0.1:' + port + '/api/' + url, {
      method: payload ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', ...headers },
      body: payload && JSON.stringify(payload),
    });
  try {
    assert.equal((await call('catalog', null, { authorization: 'Bearer other' })).status, 401);
    assert.equal((await call('catalog', null, { origin: 'https://example.org' })).status, 403);
    assert.equal((await call('catalog', null, { origin: 'null' })).status, 200);
    const p = await (await call('plan', { choices: [choices[0]], mode: 'route' })).json();
    assert.equal((await call('start', { id: p.id })).status, 202);
    await m.wait();
    const r = await (await call('report/' + p.id)).json();
    assert.equal(r.rows[0].summary.verified, 1);
    assert.equal(r.rows[0].ref, 'account-1');
    assert.equal((await (await call('history')).json())[0].state, 'done');
  } finally {
    srv.closeAllConnections();
    srv.close();
    db.close();
  }
});
