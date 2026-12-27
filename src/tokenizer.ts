import { readFileSync } from 'node:fs';
import { assertTokenizerBank, wrapProbe, type TokenizerBank } from './dubias/tokenizer-bank.js';
import { nextProbes, tokenizerPosterior, tokenizerVerdict } from './dubias/tokenizer-posterior.js';
import { sha, check } from './reference.js';

let cache: TokenizerBank | undefined;
export function tokenizerData() {
  if (!cache) {
    const raw = readFileSync(new URL('bank/tokenizer_bank.json', import.meta.url));
    check(sha(raw) === '6dbf15a693deabfc36c4dfab9da64e9cdeee518f54eecf9cc69567ff5af26723');
    const data: unknown = JSON.parse(raw.toString());
    assertTokenizerBank(data);
    cache = data;
  }
  return cache;
}
// Ten common probes between two identical anchors. All accounts get the same questions.
export function tokenQuestions() {
  const b = tokenizerData(),
    ids = nextProbes(b, null, new Set(), 10);
  check(ids.length === 10);
  return [null, ...ids, null].map((id, i) => ({
    id: 'T' + (i + 1),
    label: id ? '分词探测 ' + i : i ? '结束基准' : '起始基准',
    probe: id,
    prompt: wrapProbe(b, id ? b.probes.find((p) => p.id === id)!.text : ''),
    limit: 512,
  }));
}
export function tokenResult(model: string, counts: (number | undefined)[]) {
  const b = tokenizerData(),
    build = b.generated_at;
  if (counts.length !== 12 || counts.some((x) => !x || !Number.isSafeInteger(x) || x < 1))
    return { status: 'no_usage', build };
  if (counts[0] !== counts.at(-1)) return { status: 'drift', build };
  const observations = tokenQuestions().map((q, i) => ({ probe: q.probe, tokens: counts[i]! }));
  const posterior = tokenizerPosterior(b, observations);
  if (!posterior) return { status: 'uncertain', build };
  const v = tokenizerVerdict(b, posterior, model);
  const c = b.classes.find((c) => c.id === v.top.id)!;
  return {
    build,
    kind: v.kind,
    closest: c.lab_name + ' · ' + c.series_zh,
    confidence: v.confidence,
    status: v.claim?.expected.length ? v.claim.status : 'unpublished',
    classId: c.id,
  };
}
