import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { accounts, verify, resolveChoice, LocalGateway } from '../dist/gateway.js';
import { Store } from '../dist/store.js';
import { Monitor } from '../dist/monitor.js';
import { bank } from '../dist/probes.js';

const id = 'fixture-relay/gpt-6.3-astra';
const fixture = {
  provider: 'fixture-relay',
  id: 'synthetic',
  pin: 'fixture-relay/synthetic',
  kind: 'key',
  on: true,
  models: [{ id, native_endpoints: ['/v1/responses'], reasoning_levels: ['high'] }],
};
const seat = { account: fixture.pin, kind: 'provider', model: id, effort: 'high', done: true, status: 200 };
const route = {
  id: '9223372036854775001',
  done: true,
  status: 200,
  model: id,
  asked: id,
  asked_effort: 'high',
  served: 'gpt-6.3-astra',
  tries: [seat],
};
test('direct relay provider is acceptable only with exact API Key pin on every try', () => {
  const entries = accounts([fixture], Buffer.alloc(32));
  const t = resolveChoice(entries, { ref: entries[0].ref, model: id, effort: 'high' });
  const run = (tries, override = {}, target = t) =>
    verify(target, 's', { session: 's', route: { ...route, tries, ...override } });
  assert.equal(run([seat]).status, 'verified');
  assert.equal(run([seat]).providerKeyPin, true);
  assert.equal(run([{ ...seat, kind: 'key' }]).status, 'verified');
  assert.equal(run([{ ...seat, kind: 'account' }]).conflict, 'kind');
  assert.equal(run([{ ...seat, account: '' }]).status, 'unverified');
  assert.equal(run([{ ...seat, account: 'fixture-relay/other' }, seat]).conflict, 'pin');
  assert.equal(run([seat], { model: 'fixture-relay/other' }).status, 'wrong_model');
  assert.equal(run([seat], { served: 'other' }).status, 'served_changed');
  assert.equal(run([{ ...seat, effort: 'low' }]).status, 'effort_changed');
  assert.equal(
    run([seat], {}, { ...t, account: { ...t.account, kind: 'account' } }).status,
    'wrong_account',
  );
});
test('synthetic relay: complete three responses through HTTP, verify account, score, read back local history', async () => {
  const db = new Store(':memory:'),
    seen = new Set();
  const relay = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    const json = (x) => res.end(JSON.stringify(x));
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/hello') return json({ name: 'magpie' });
    if (url.pathname === '/v1/magpie/accounts') return json({ data: [fixture] });
    if (url.pathname === '/v1/magpie/route') {
      const session = url.searchParams.get('session');
      assert.ok(seen.has(session));
      return json({ session, route });
    }
    assert.equal(url.pathname, '/v1/responses');
    assert.equal(decodeURIComponent(req.headers['x-magpie-account']), fixture.pin);
    const session = req.headers['x-magpie-session'];
    assert.ok(!seen.has(session));
    seen.add(session);
    let text = '';
    for await (const chunk of req) text += chunk;
    assert.equal(JSON.parse(text).reasoning.effort, 'high');
    json({
      status: 'completed',
      output_text: Array.from({ length: 332 }, (_, i) => (i % 2 ? 310 - (i % 45) : 19 + (i % 36))).join(
        ',',
      ),
    });
  });
  await new Promise((ok) => relay.listen(0, '127.0.0.1', ok));
  try {
    const m = new Monitor(new LocalGateway(db.secret, relay.address().port), db);
    const { ref } = (await m.catalog()).accounts[0];
    const plan = await m.plan('fingerprint', [{ ref, model: id, effort: 'high' }]);
    assert.equal(seen.size, 0);
    const run = await m.start(plan.id);
    await m.wait();
    assert.equal(seen.size, 3);
    assert.equal(run.state, 'done');
    const r = m.history()[0].rows[0];
    assert.ok(r.items.every((i) => i.evidence.providerKeyPin && i.evidence.status === 'verified'));
    assert.equal(r.fp.used, 3);
    assert.ok(r.fp.top.length);
    assert.ok(!JSON.stringify(r).includes(fixture.pin));
  } finally {
    db.close();
    relay.closeAllConnections();
    relay.close();
  }
});
test('published replay counts are tied to this installed snapshot', async () => {
  const b = await bank();
  assert.equal(b.models.length, 89);
  assert.equal(
    b.entries.reduce((n, v) => n + v.count, 0),
    4285,
  );
  assert.equal(b.entries.filter((v) => v.id === 'gpt-6.3-astra')[0].count, 108);
  assert.equal(b.holdout.top1, 166);
  assert.equal(b.holdout.complete, 178);
  assert.equal(b.holdout.firstHit, 101);
  assert.equal(b.holdout.highMiss, 1);
});
