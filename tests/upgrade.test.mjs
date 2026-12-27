import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { streamReply, LocalGateway, resolveChoice, verify, accounts } from '../dist/gateway.js';
import { Store, today } from '../dist/store.js';
import { Monitor, report } from '../dist/monitor.js';
import { Demo } from '../dist/demo.js';
import { questions, grade, review } from '../dist/probes.js';
import { trends } from '../dist/compare.js';

const key = Buffer.alloc(32),
  rows = accounts([{ provider: 'p', kind: 'key', id: 'k', pin: 'p/k', on: true, models: ['m'] }], key);
const target = resolveChoice(rows, { ref: rows[0].ref, model: 'p/m', effort: '' });
const event = (x) => 'data: ' + JSON.stringify(x) + '\r\n\r\n';
test('byte-split UTF-8, mixed SSE metadata, token accounting and truncated stream', async () => {
  const payload =
    event({ type: 'response.output_text.delta', delta: '你好' }) +
    event({
      type: 'response.completed',
      response: {
        status: 'completed',
        usage: { input_tokens: 4, output_tokens: 3, output_tokens_details: { reasoning_tokens: 2 } },
      },
    });
  const stream = new ReadableStream({
    start(c) {
      for (const b of new TextEncoder().encode(payload)) c.enqueue(new Uint8Array([b]));
      c.close();
    },
  });
  const seen = [];
  const r = await streamReply(new Response(stream), 'responses', new AbortController().signal, (t) =>
    seen.push(t),
  );
  assert.equal(r.text, '你好');
  assert.equal(r.tokens, 7);
  assert.equal(r.reasoningTokens, 2);
  assert.ok(seen.includes('你好'));
  await assert.rejects(
    streamReply(
      new Response(event({ choices: [{ delta: { content: '42' } }] })),
      'chat',
      new AbortController().signal,
      () => {},
    ),
    /incomplete/,
  );
});
async function fixture(type) {
  let sends = 0,
    session;
  const updates = [],
    timers = [];
  const srv = createServer((req, res) => {
    if (req.method === 'GET') {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          session,
          route: {
            id: 1,
            done: true,
            status: 200,
            model: 'p/m',
            asked: 'p/m',
            tries: [{ done: true, account: 'p/k', model: 'p/m', kind: 'key', status: 200 }],
          },
        }),
      );
      return;
    }
    sends++;
    session = req.headers['x-magpie-session'];
    req.resume();
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(': hi\n\n');
    const write = () => res.write(event({ choices: [{ delta: { content: '12, 24, ' } }] }));
    if (type !== 'first') write();
    if (type === 'total') timers.push(setInterval(write, 10));
    if (type === 'good')
      timers.push(
        setTimeout(
          () => res.end(event({ choices: [{ delta: { content: '36' }, finish_reason: 'stop' }] })),
          30,
        ),
      );
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  try {
    const client = new LocalGateway(key, srv.address().port, { first: 250, idle: 120, total: 420 });
    const r = await client.ask(target, 'test', 512, new AbortController().signal, {
      expected: 300,
      progress: (p) => updates.push(p),
    });
    assert.equal(sends, 1);
    if (type === 'good') {
      assert.equal(r.evidence.status, 'verified');
      assert.ok(updates.some((p) => p.numbers === 2));
      assert.equal(r.text, '12, 24, 36');
    } else {
      assert.equal(r.evidence.timeoutPhase, type);
      assert.equal(r.evidence.status, 'timeout');
      assert.equal(r.text, undefined);
    }
  } finally {
    timers.forEach(clearInterval);
    srv.closeAllConnections();
    srv.close();
  }
}
for (const type of ['good', 'first', 'idle', 'total'])
  test('stream deadline, no implicit retries: ' + type, () => fixture(type));

test('known wrong served name cannot enter score; exact outgoing alias accepted', () => {
  const route = {
    id: 1,
    asked: 'p/m',
    model: 'p/m',
    served: 'n',
    done: true,
    status: 200,
    tries: [{ model: 'p/m', account: 'p/k', kind: 'key', status: 200, done: true }],
  };
  const read = () => verify(target, 's', { session: 's', route }).status;
  assert.equal(read(), 'served_changed');
  route.tries[0].wire = 'n';
  assert.equal(read(), 'verified');
});
test('orphan recovery only refunds unsent slots, fences the expired writer and blocks simultaneous runs', () => {
  const s = new Store(':memory:');
  const counts = new Map([['a', 7]]);
  s.reserve('a1', counts, true);
  s.sent('a1', 'a', today());
  assert.equal(s.live('a1'), true);
  assert.throws(() => s.reserve('a2', counts, true), /busy/);
  s.reap(Date.now() + 46000);
  assert.equal(s.used(), 1);
  assert.equal(s.live('a1'), false);
  assert.throws(() => s.sent('a1', 'a', today()), /budget/);
  s.reserve('a2', counts, true);
  assert.equal(s.used(), 1); // Reserved slots are not dispatched requests.
  s.settle('a2');
  assert.equal(s.used(), 1);
  s.close();
});
test('safe review, exact compact answers and two variants of each category', () => {
  const a = questions('standard', 86502017);
  assert.equal(a.length, 8);
  assert.deepEqual(
    a.slice(0, 4).map((q) => q.id),
    ['Q1', 'Q2', 'Q3', 'Q4'],
  );
  assert.equal(a[0].solution, '18');
  assert.equal(a[2].solution, '14');
  assert.equal(new Set(a.map((q) => q.id)).size, 8);
  for (const q of a) {
    const malicious = 'other@private.invalid';
    assert.equal(review(q, malicious, grade(q, malicious).grade).answer, undefined);
  }
  assert.equal(review(a[0], '18', 'correct').answer, '18');
  assert.equal(review(a[3], '{"values":["user@example.com"],"count":1}', 'wrong').answer, undefined);
});
test('multi-effort plans above 15 requests, blind report and per-question review', async () => {
  const store = new Store(':memory:'),
    gw = new Demo(store.secret),
    m = new Monitor(gw, store, true);
  const row = (await gw.catalog())[0];
  const choices = ['low', 'high'].map((effort) => ({ ref: row.ref, model: row.models[0].id, effort }));
  const both = await m.plan('standard', choices);
  assert.equal(both.count, 16);
  assert.equal(both.allowed, true);
  assert.equal(both.blocked, '');
  const plan = await m.plan('quick', choices);
  assert.equal(plan.count, 8);
  assert.equal(plan.allowed, true);
  const sent = [];
  gw.ask = async (t, prompt) => {
    sent.push(prompt);
    return { text: '18', evidence: { status: 'verified', tries: 1, effort: t.effort } };
  };
  const run = await m.start(plan.id);
  await m.wait();
  assert.equal(sent[0], sent[1]);
  assert.equal(m.review(run.id, 0)[0].answer, '18');
  assert.equal(m.review(run.id, 0)[0].prompt, sent[0]);
  assert.equal(report(run).rows[0].items[0].review.answer, undefined);
  assert.deepEqual(
    m.history()[0].rows.map((x) => x.trend.n),
    [1, 1],
  );
  assert.equal(store.used(row.ref), 8);
  store.close();
});
test('trend needs 40+24 distinct comparable questions, two categories; account, version, effort and failures are separated', () => {
  const sample = (n, k = 0) => ({
    seed: n,
    at: n,
    version: 'v2',
    state: 'done',
    rows: [
      {
        ref: 'a',
        model: 'm',
        wire: 'chat',
        effort: 'low',
        state: 'done',
        items: Array.from({ length: 4 }, (_, i) => ({
          id: 'Q' + (i + 1),
          state: i < k ? 'wrong' : 'correct',
          evidence: { status: 'verified', effort: 'low' },
        })),
      },
    ],
  });
  const set = Array.from({ length: 16 }, (_, i) => sample(i, i < 10 ? 0 : 2));
  const other = sample(17);
  other.rows[0].ref = 'b';
  const high = sample(18);
  high.rows[0].items.forEach((i) => (i.evidence.effort = 'high'));
  const failed = sample(19);
  failed.rows[0].items[1].evidence.status = 'wrong_account';
  const updated = sample(20);
  updated.version = 'v3';
  trends([...set, sample(4), other, high, failed, updated]);
  assert.equal(set[14].rows[0].trend.warning, undefined);
  const t = set[15].rows[0].trend;
  assert.equal(t.n, 16);
  assert.equal(t.recent, 0.5);
  assert.equal(t.baseline, 1);
  assert.equal(t.warning, true);
  for (const x of [other, high, updated]) assert.equal(x.rows[0].trend.n, 1);
  assert.equal(failed.rows[0].trend, undefined);
  const one = Array.from({ length: 16 }, (_, i) => sample(i, i < 10 ? 0 : 1));
  trends(one);
  assert.equal(one[15].rows[0].trend.warning, false);
});
