import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import {
  accounts,
  verify,
  LocalGateway,
  resolveChoice,
  decodeReply,
  publicAccount,
} from '../dist/gateway.js';

const rows = ['甲 / 50%', 'B'].map((id) => ({
  provider: 'demo',
  id,
  pin: 'demo/' + id,
  kind: 'account',
  label: 'same@example.com',
  on: true,
  models: [{ id: 'demo/m', native_endpoints: ['/v1/responses'] }],
}));
const key = Buffer.alloc(32);
const list = accounts(rows, key);
const pick = (i = 0) => resolveChoice(list, { ref: list[i].ref, model: 'demo/m', effort: '' });
function trace(pin) {
  return {
    done: true,
    id: '987654321891009134',
    asked: 'demo/m',
    model: 'demo/m',
    status: 200,
    tries: [{ kind: 'account', account: pin, model: 'demo/m', status: 200, done: true }],
  };
}
test('same label, stable after rename, no exposure; duplicate, disabled and outside model rejected', () => {
  assert.notEqual(list[0].ref, list[1].ref);
  assert.equal(accounts([{ ...rows[1], label: 'renamed' }], key)[0].ref, list[1].ref);
  assert.doesNotMatch(JSON.stringify(list.map(publicAccount)), /same@|50%|pin"/);
  for (const data of [[rows[0], rows[0]], [{ ...rows[0], on: false }], [{ ...rows[0], models: [] }]]) {
    assert.throws(() =>
      resolveChoice(accounts(data, key), { ref: list[0].ref, model: 'demo/m', effort: '' }),
    );
  }
  assert.throws(() => resolveChoice(list, { ref: list[0].ref, model: 'demo/other', effort: '' }));
});
test('A/B three requests each on loopback, out-of-order replies still map by session to the chosen seat', async () => {
  const seen = new Map(),
    completed = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const json = (v) => res.end(JSON.stringify(v));
    if (url.pathname === '/api/hello') return json({ name: 'magpie' });
    if (url.pathname.endsWith('/accounts')) return json({ data: rows });
    if (url.pathname.endsWith('/route')) {
      const session = url.searchParams.get('session'),
        rec = seen.get(session);
      return json({ session, seq: ++rec.reads, route: { ...trace(rec.pin), done: rec.reads > 1 } });
    }
    assert.equal(url.pathname, '/v1/responses');
    const session = req.headers['x-magpie-session'],
      pin = decodeURIComponent(req.headers['x-magpie-account']);
    assert.ok(rows.some((r) => r.pin === pin));
    assert.ok(!seen.has(session));
    seen.set(session, { pin, reads: 0 });
    let raw = '';
    for await (const b of req) raw += b;
    const prompt = JSON.parse(raw).input[0].content;
    setTimeout(
      () => {
        completed.push(prompt);
        json({ status: 'completed', output_text: (pin === rows[0].pin ? 'A' : 'B') + prompt });
      },
      (6 - Number(prompt)) * 15,
    );
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const api = new LocalGateway(key, server.address().port);
    assert.deepEqual(await api.catalog(), list);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        api.ask(pick(i % 2), String(i), 128, new AbortController().signal),
      ),
    );
    assert.deepEqual(
      results.map((x) => x.text),
      ['A0', 'B1', 'A2', 'B3', 'A4', 'B5'],
    );
    assert.equal(seen.size, 6);
    assert.ok(results.every((x) => x.evidence.status === 'verified'));
    assert.notEqual(completed[0], '0');
    console.log('mock completion order', completed.join(','), 'verified', seen.size);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
test('session, attempts, route state, hidden account and effort are independently verified', () => {
  const a = trace(rows[0].pin),
    b = trace(rows[1].pin);
  const check = (route, effort = '') => verify({ ...pick(), effort }, 's', { session: 's', route }).status;
  assert.equal(check(b), 'wrong_account');
  assert.equal(check({ ...a, tries: b.tries.concat(a.tries) }), 'wrong_account');
  assert.equal(check({ ...a, tries: [{ ...a.tries[0], account: '' }] }), 'unverified');
  assert.equal(check({ ...a, done: false }), 'unverified');
  assert.equal(check({ ...a, model: 'demo/g' }), 'wrong_model');
  assert.equal(check(a, 'high'), 'effort_changed');
  assert.equal(verify(pick(), 's', { session: 'x', route: a }).status, 'unverified');
  assert.equal(
    check({ ...a, tries: [{ ...a.tries[0], status: 429, fail: 'limited' }, ...a.tries] }),
    'verified',
  );
});
test('SSE requires a completed response, accounting uses total tokens, supports three protocols', () => {
  const sse = (...es) => es.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join('');
  const part = { type: 'response.output_text.delta', delta: '42' };
  assert.throws(() => decodeReply(sse(part), 'responses'));
  assert.throws(() => decodeReply(sse(part, { type: 'response.incomplete' }), 'responses'));
  assert.equal(decodeReply(sse(part, { type: 'response.completed' }), 'responses').text, '42');
  assert.equal(
    decodeReply(sse({ choices: [{ delta: { content: '42' }, finish_reason: 'stop' }] }), 'chat').text,
    '42',
  );
  assert.equal(
    decodeReply(
      sse(
        { type: 'content_block_delta', delta: { type: 'text_delta', text: '42' } },
        { type: 'message_stop' },
      ),
      'messages',
    ).text,
    '42',
  );
  assert.equal(
    decodeReply(
      JSON.stringify({
        choices: [{ message: { content: '42' }, finish_reason: 'stop' }],
        usage: { input_tokens: 5, output_tokens: 2 },
      }),
      'chat',
    ).tokens,
    7,
  );
});
