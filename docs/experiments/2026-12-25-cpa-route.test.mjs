// Offline policy experiment. No network, configuration access, live model or account identifiers.
// These checks describe the proposed CPA behavior. The installed v0.5.0 does not call this file.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHmac, randomBytes } from 'node:crypto';
const localSalt = randomBytes(32);
const derive = (purpose, site, value) =>
  createHmac('sha256', localSalt)
    .update(JSON.stringify([purpose, site, value]))
    .digest('hex');

// Only the v8.1.38 layout tested here. Unknown layouts and duplicated headers fail closed.
function evidence(site, header) {
  const p =
    /^(\d{14})-([0-9a-f]{16})-([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(
      header ?? '',
    );
  if (!p) return null;
  return {
    credential: derive('credential', site, p[2].toLowerCase()),
    request: derive('request', site, p[3].toLowerCase()),
  };
}

// No value returned by this helper authorizes account changes or proves the backend model.
function round(items, { trusted = true, expected = true, valid = true, top = 0.98, second = 0.01 } = {}) {
  if (items.some((x) => !x.verified)) return 'magpie-unverified';
  if (items.length !== 3 || !valid) return 'incomplete';
  if (items.some((x) => x.tries !== 1) || new Set(items.map((x) => x.conditions)).size !== 1)
    return 'route-changed';
  if (items.some((x) => !x.trace)) return 'endpoint-only';
  if (new Set(items.map((x) => x.trace.request)).size !== 3) return 'duplicate-request';
  if (new Set(items.map((x) => x.trace.credential)).size !== 1) return 'mixed-credentials';
  if (!trusted) return 'endpoint-only';
  if (!expected) return 'no-independent-reference';
  if (
    !Number.isFinite(top) ||
    !Number.isFinite(second) ||
    top > 1 ||
    second < 0 ||
    top < 0.9 ||
    top - second < 0.01
  )
    return 'low-evidence';
  return 'one-reported-credential';
}
function fixture(labels) {
  return [...labels].map((label, i) => ({
    verified: true,
    tries: 1,
    conditions: 'responses/high/lab',
    trace:
      label === '?'
        ? null
        : evidence(
            'site-one',
            '20261225101010-' +
              (label === 'A' ? '1' : '2').repeat(16) +
              '-01900000-0000-7000-8000-' +
              String(i + 1).padStart(12, '0'),
          ),
  }));
}
test('same local key with A,A,B cannot produce one account fingerprint', () => {
  assert.equal(round(fixture('AAB')), 'mixed-credentials');
  assert.equal(round(fixture('AAA')), 'one-reported-credential');
});
test('missing, ambiguous, invalid or untrusted evidence remains endpoint-only', () => {
  for (const a of ['???', 'AA?', 'A?A']) assert.equal(round(fixture(a)), 'endpoint-only');
  assert.equal(round(fixture('AAA'), { trusted: false }), 'endpoint-only');
  assert.equal(evidence('site-one', 'bad, duplicate'), null);
});
test('receipt reuse and cross-site auth index collisions do not merge', () => {
  const rows = fixture('AAA');
  rows[2].trace = rows[0].trace;
  assert.equal(round(rows), 'duplicate-request');
  assert.notEqual(derive('credential', 'one', 'a'), derive('credential', 'two', 'a'));
  assert.ok(!JSON.stringify(rows).includes('01900000-0000-7000'));
});
test('gateway mismatch, attempt changes or different tiers block aggregation', () => {
  const rows = fixture('AAA');
  rows[2].verified = false;
  assert.equal(round(rows), 'magpie-unverified');
  rows[2].verified = true;
  rows[0].tries = 2;
  assert.equal(round(rows), 'route-changed');
  rows[0].tries = 1;
  rows[1].conditions = 'responses/low/lab';
  assert.equal(round(rows), 'route-changed');
});
test('insufficient samples, unlisted models and low probabilities cannot trigger a mismatch warning', () => {
  assert.equal(round(fixture('AA')), 'incomplete');
  assert.equal(round(fixture('AAA'), { expected: false }), 'no-independent-reference');
  assert.equal(round(fixture('AAA'), { top: 0.46, second: 0.31 }), 'low-evidence');
  assert.equal(round(fixture('AAA'), { top: null }), 'low-evidence');
  assert.equal(round(fixture('AAA'), { top: 0.9, second: 0.09 }), 'one-reported-credential');
});
