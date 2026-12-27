// Local replay against the frozen public Dubias holdout. No prompts, keys or model calls.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { bank, fingerprint } from '../dist/probes.js';
const root = process.argv[2];
if (!root) throw Error('Supply directory containing latest.json and samples.jsonl');
const text = (name) => readFileSync(join(root, name), 'utf8');
const report = JSON.parse(text('latest.json')),
  samples = text('samples.jsonl');
const sha256 = (input) => createHash('sha256').update(input).digest('hex');
if (sha256(samples) !== report.dataset_sha256) throw Error('Samples do not match the public report');
const data = samples
  .trim()
  .split(/\r?\n/)
  .map((s) => JSON.parse(s));
const groups = new Map();
for (const d of data) {
  if (d.test_set_id !== report.test_set_id) continue;
  if (!groups.has(d.sample_id)) groups.set(d.sample_id, []);
  groups.get(d.sample_id).push(d);
}
const b = await bank();
const stats = {
  bankDate: b.build,
  sha256: b.digest,
  models: b.models.length,
  testSet: report.test_set_id,
  sampleFileHash: sha256(samples),
  upstreamInsufficient: report.metrics.insufficient_evidence_complete_groups,
  groups: report.groups.length,
  complete: 0,
  hit: 0,
  top3: 0,
  firstComplete: 0,
  firstHit: 0,
  high: 0,
  highMiss: 0,
  agreement: 0,
  missing: 0,
  other: 0,
  examples: [],
};
// Optional full upstream reference bank. The SDK's compact manifest has a different format.
if (existsSync(join(root, 'unified_bank.json'))) {
  const raw = text('unified_bank.json');
  if (sha256(raw) !== report.bank_sha256) throw Error('Reference bank does not match the public report');
  const ref = JSON.parse(raw);
  if (
    ref.built_at !== b.build ||
    ref.reference_sha256 !== report.reference_sha256 ||
    ref.models.length !== b.entries.length ||
    !b.entries.every((e) =>
      ref.models.some((m) => m.id === e.id && m.family === e.family && m.response_count === e.count),
    )
  )
    throw Error('Installed catalog differs from the reference bank');
  const counts = b.entries.map((e) => e.count);
  const total = counts.reduce((n, c) => n + c, 0);
  if (Object.values(ref.sources).reduce((n, c) => n + c, 0) !== total)
    throw Error('Inconsistent source counts');
  stats.reference = {
    upstreamBankHash: report.bank_sha256,
    families: new Set(b.entries.map((e) => e.family)).size,
    total,
    minPerModel: Math.min(...counts),
    maxPerModel: Math.max(...counts),
    sources: ref.sources,
    openRouter: Object.entries(ref.sources).reduce(
      (n, [k, c]) => n + (k.startsWith('openrouter/') ? c : 0),
      0,
    ),
    examples: ref.models
      .filter((m) => ['gpt-6.3-astra', 'gpt-5.6-luna'].includes(m.id))
      .map((m) => ({
        id: m.id,
        sources: m.sources,
        groups: report.groups.filter((g) => g.model === m.id).length,
      })),
  };
}
for (const g of report.groups) {
  const rows = g.samples.map((s) => groups.get(s.id)?.sort((a, b) => a.attempt - b.attempt));
  const selected = rows.map((list, i) => list?.find((d) => d.attempt === g.samples[i].selected_attempt));
  const first = rows.map((x) => x?.[0]);
  const prepare = (arr) =>
    arr
      .filter((d) => d?.status === 'accepted')
      .map((d) => ({ text: d.text, expected_count: d.expected_count }));
  const initial = prepare(first);
  if (initial.length === 3) {
    stats.firstComplete++;
    if ((await fingerprint('replay/' + g.model, initial)).top[0]?.model === g.model) stats.firstHit++;
  }
  if (!g.complete) {
    stats.missing++;
    continue;
  }
  const usable = prepare(selected);
  if (usable.length !== 3) throw Error('Incomplete replay input: ' + g.id);
  const result = await fingerprint('replay/' + g.model, usable);
  const top = result.top[0];
  stats.complete++;
  if (result.used !== 3) stats.other++;
  if (top?.model === g.result.prediction) stats.agreement++;
  if (top?.model === g.model) stats.hit++;
  if (result.top.some((t) => t.model === g.model)) stats.top3++;
  if (top?.p >= 0.95) {
    stats.high++;
    if (top?.model !== g.model) {
      stats.highMiss++;
      stats.examples.push({ label: g.model, top: top.model, p: top.p });
    }
  }
}
console.log(JSON.stringify(stats, null, 2));
