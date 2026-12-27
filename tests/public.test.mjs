import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { bank, bankVerdict, referenceTarget, questions, modes, openBank } from '../dist/probes.js';
import { tokenizerData, tokenQuestions, tokenResult } from '../dist/tokenizer.js';
import { Library, difference } from '../dist/library.js';
import { manifest, replay, sha, summarize } from '../dist/reference.js';
import { Monitor, consensus, report } from '../dist/monitor.js';
import { Store } from '../dist/store.js';
import { accounts, decodeReply } from '../dist/gateway.js';
import { Scheduler } from '../dist/schedules.js';

const dbdir = () => mkdtempSync(join(tmpdir(), 'mm-public-test-'));
const id = 'test/gpt-6.3-astra';
function fixture(answer, off = false) {
  const db = new Store(':memory:'),
    seen = [];
  const catalog = async () =>
    accounts(
      [
        {
          id: 'synthetic',
          pin: 'test/synthetic',
          provider: 'test',
          kind: 'key',
          on: !off,
          models: [{ id, reasoning_levels: ['high', 'low'] }],
        },
      ],
      db.secret,
    );
  const m = new Monitor(
    {
      catalog,
      async ask(t, p, limit) {
        const n = seen.length;
        seen.push({ p, limit });
        return {
          evidence: { status: 'verified', tries: 1, effort: 'high', ...answer(n) },
          text:
            limit === 4096
              ? Array.from({ length: 332 }, (_, i) => (i % 2 ? 310 - (i % 45) : 19 + (i % 36))).join(',')
              : '0',
        };
      },
    },
    db,
  );
  return {
    db,
    m,
    seen,
    async choice() {
      return { model: id, ref: (await catalog())[0].ref, effort: 'high' };
    },
  };
}
test('public metadata is aligned with the bundled catalog and aliases stay non-exclusive', async () => {
  const b = await bank();
  assert.equal(b.entries.length, 89);
  for (const e of b.entries)
    for (const obj of [e.sources, e.efforts])
      assert.equal(
        Object.values(obj).reduce((a, v) => a + v, 0),
        e.count,
      );
  const g = b.entries.find((e) => e.id === 'gpt-6.3-astra');
  assert.deepEqual(g.efforts, { low: 36, xhigh: 36, max: 36 });
  assert.equal(g.groups, 2);
  for (const model of ['gpt-6.1-sol', 'gpt-6-astra']) {
    const t = referenceTarget('test/' + model, b.models, b.entries);
    assert.equal(t.reference, 'gpt-6-astra');
    assert.equal(
      bankVerdict(t, [
        { model: 'gpt-6-astra', p: 0.99 },
        { model: 'other', p: 0.01 },
      ]),
      'shared',
    );
  }
  assert.equal(referenceTarget(id, b.models, b.entries).shared, undefined);
  assert.equal(referenceTarget(id + '-v2', b.models, b.entries).reference, null);
});
test('multi-round aggregate cannot override uncertainty or give an identity verdict for a shared class', () => {
  const f = { status: 'match', used: 3, top: [{ model: 'a' }] };
  assert.equal(consensus([f, { ...f, used: 2 }]), 'insufficient');
  assert.equal(consensus([f, { ...f, status: 'different', top: [{ model: 'b' }] }]), 'unstable');
  for (const status of ['different', 'shared', 'match', 'out_of_bank'])
    assert.equal(consensus(Array(3).fill({ ...f, status })), status);
});
test('closed combined review reserves exactly 13 calls, checks the switch and exports per-round evidence', async () => {
  const { m, db, choice, seen } = fixture(() => ({}), true);
  const c = await choice();
  try {
    const p = await m.plan('deep', [c], c.ref);
    assert.equal(p.count, 13);
    assert.equal(p.maxOutput, 41984);
    await assert.rejects(() => m.start(p.id), /confirm_off/);
    assert.equal(seen.length, 0);
    const run = await m.start((await m.plan('deep', [c], c.ref)).id, true);
    await m.wait();
    const rec = m.history()[0],
      r = rec.rows[0];
    assert.equal(r.finalSwitch, 'off');
    assert.equal(seen.length, 13);
    assert.equal(r.fpRounds.length, 3);
    assert.ok(r.fpRounds.every((x) => x.digest === rec.library.digest && x.used === 3));
    assert.equal(m.review(run.id, 0).length, 4);
    assert.equal(db.used(c.ref), 13);
    const next = await m.plan('double', [c], c.ref);
    assert.equal(next.allowed, true);
    const again = await m.start(next.id, true);
    await m.wait();
    assert.equal(again.rows[0].finalSwitch, 'off');
    assert.equal(db.used(c.ref), 19);
    const json = JSON.stringify(report(rec));
    assert.ok(!json.includes(c.ref) && !json.includes('test/synthetic') && !json.includes(seen[4].p));
  } finally {
    db.close();
  }
});
test('separate samples per round, wrong route stops subsequent requests and cannot vote', async () => {
  const { m, choice, db, seen } = fixture((n) => (n === 4 ? { status: 'wrong_account' } : {}));
  try {
    const c = await choice();
    for (const key of Object.keys(modes)) assert.equal(questions(key).length, modes[key]);
    assert.equal((await m.plan('triple', [c, { ...c, effort: 'low' }])).allowed, true);
    const plan = await m.plan('triple', [c]);
    const run = await m.start(plan.id);
    await m.wait();
    assert.equal(run.state, 'partial');
    assert.equal(seen.length, 5);
    assert.equal(db.used(), 5);
    assert.equal(run.rows[0].consensus, 'insufficient');
    assert.deepEqual(
      run.rows[0].fpRounds.map((r) => r.used),
      [3, 1, 0],
    );
    assert.ok(!m.history()[0].rows[0].flags.includes('different'));
  } finally {
    db.close();
  }
});
test('multi-round schedule retains its mode without dispatching at creation', async () => {
  const { m, choice, db } = fixture(() => ({}));
  try {
    const c = await choice(),
      p = await m.plan('double', [c]);
    const scheduler = new Scheduler(m);
    const s = scheduler.add(p.id, { time: '10:15', days: [1, 2, 3, 4, 5] });
    assert.equal(s.mode, 'double');
    assert.equal(scheduler.list().schedules.length, 1);
    assert.equal(db.used(), 0);
  } finally {
    db.close();
  }
});
test('tokenizer counts, missing usage and drifting baselines have distinct outcomes', async () => {
  const data = tokenizerData(),
    q = tokenQuestions(),
    cl = data.classes.find((c) => c.id === 'o200k');
  const counts = q.map((t) =>
    t.probe === null ? 12 : 12 + cl.counts[data.probes.findIndex((p) => p.id === t.probe)],
  );
  assert.equal(tokenResult(id, counts).status, 'consistent');
  assert.equal(tokenResult('test/claude', counts).status, 'unpublished');
  assert.equal(tokenResult(id, [...counts.slice(0, 11), 13]).status, 'drift');
  assert.equal(tokenResult(id, counts.slice(1)).status, 'no_usage');
  const actual = decodeReply(
    JSON.stringify({
      content: [],
      stop_reason: 'end_turn',
      usage: { input_tokens: 12, cache_creation_input_tokens: 3, cache_read_input_tokens: 10 },
    }),
    'messages',
  );
  assert.equal(actual.inputTokens, 25);
  for (const missing of [true, false]) {
    const { m, db, choice, seen } = fixture((n) => ({ inputTokens: missing ? undefined : counts[n] }));
    try {
      const p = await m.plan('tokenizer', [await choice()]);
      assert.equal(p.count, 12);
      const r = await m.start(p.id);
      await m.wait();
      assert.equal(r.rows[0].tokenCheck.status, missing ? 'no_usage' : 'consistent');
      assert.equal(seen.length, missing ? 1 : 12);
      assert.equal(db.used(), seen.length);
    } finally {
      db.close();
    }
  }
});
test('check is data only, settings persist, mismatched samples and incompatible releases never activate', async () => {
  const dir = dbdir(),
    db = new Store(dir);
  let count = 0;
  const b = await bank(),
    stub = {
      async latest() {
        count++;
        return { commit: 'a'.repeat(40), date: '2027-01-01T00:00:00Z', hash: 'b'.repeat(64) };
      },
      async download() {
        return { 'holdout/report/latest.json': Buffer.from('{}') };
      },
    };
  const l = new Library(db, stub);
  try {
    await l.action('manual');
    l.start();
    assert.equal(count, 0);
    l.stop();
    const v = new Library(db, stub);
    await v.action('check');
    v.start();
    v.stop();
    assert.equal(count, 1);
    const lib = new Library(db, stub);
    assert.equal((await lib.view()).update.available, true);
    await assert.rejects(lib.action('prepare', 'incorrect'), /stale/);
    await assert.rejects(lib.action('prepare', 'b'.repeat(64)), /bank_invalid/);
    assert.equal((await lib.current()).digest, b.digest);
    assert.equal(db.used(), 0);
    assert.throws(() => summarize(Buffer.from('a'), Buffer.from('b'), {}, '', ''), /bank_invalid/);
    await assert.rejects(replay(b.detector, { dataset_sha256: 'x' }, Buffer.from('test'), b), /bank_invalid/);
    const diff = difference(
      {
        entries: [
          { id: 'a', count: 1 },
          { id: 'b', count: 3 },
        ],
      },
      {
        entries: [
          { id: 'b', count: 6 },
          { id: 'c', count: 5 },
        ],
      },
    );
    assert.deepEqual(diff, {
      added: ['c'],
      removed: ['a'],
      changed: [{ id: 'b', before: 3, after: 6 }],
      delta: 7,
    });
  } finally {
    l.stop();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('verified candidate can be switched, reopened and rolled back; active leases and disk corruption block switch', async () => {
  const home = dbdir(),
    db = new Store(home),
    dir = randomUUID(),
    dest = join(home, 'public-banks', dir);
  try {
    const data = JSON.parse(readFileSync('dist/bank/public.json'));
    data.dataVersion = 'isolated-fixture';
    mkdirSync(dest, { recursive: true });
    copyFileSync('dist/bank/shared_detector.bin', join(dest, 'shared_detector.bin'));
    writeFileSync(join(dest, 'unified_bank.json'), JSON.stringify(manifest(data)));
    const raw = JSON.stringify(data);
    writeFileSync(join(dest, 'public.json'), raw);
    const p = { build: data.build, digest: data.digest, hash: sha(raw), dir };
    const lib = new Library(db);
    db.setLibraryConfig('{}', JSON.stringify({ prepared: p, latest: { hash: data.bankHash } }));
    const original = await lib.current();
    lib.current = async () => ({ ...original, build: '2020-01-01T00:00:00Z' });
    db.reserve('live', new Map(), true);
    await assert.rejects(lib.action('apply', data.digest), /busy/);
    db.settle('live');
    await lib.action('apply', data.digest);
    const fresh = new Library(db);
    assert.equal((await fresh.current()).dataVersion, 'isolated-fixture');
    await fresh.action('rollback', data.digest);
    assert.equal((await fresh.current()).dataVersion, original.dataVersion);
    writeFileSync(join(dest, 'shared_detector.bin'), 'broken');
    await assert.rejects(openBank(dest), /bank_invalid/);
    await assert.rejects(fresh.action('rollback', data.digest), /bank_invalid/);
    assert.equal((await fresh.current()).dataVersion, original.dataVersion);
  } finally {
    db.close();
    rmSync(home, { recursive: true, force: true });
  }
});
