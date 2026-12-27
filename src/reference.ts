import { createHash } from 'node:crypto';
import { setImmediate as yieldThread } from 'node:timers/promises';
import type { loadDetector, Output } from 'lmfpd-sdk';

export const sha = (v: Buffer | string) => createHash('sha256').update(v).digest('hex');
export type Entry = {
  id: string;
  family: string;
  count: number;
  display: string;
  shared: string[];
  sources: Record<string, number>;
  efforts: Record<string, number>;
  groups: number;
  hits: number;
};
export type Replay = {
  commit: string;
  groups: number;
  complete: number;
  top1: number;
  top3: number;
  firstComplete: number;
  firstHit: number;
  high: number;
  highMiss: number;
};
export type Metadata = {
  bankHash: string;
  refHash: string;
  digest: string;
  build: string;
  dataVersion: string;
  entries: Entry[];
  holdout: Replay;
};
export function check(ok: unknown): asserts ok {
  if (!ok) throw Error('bank_invalid');
}
function field(s: unknown) {
  check(typeof s === 'string' && s.length > 0 && s.length <= 160 && !/[\x00-\x1f]/.test(s));
  return s;
}
function add(map: Record<string, number>, key: string, n: number) {
  map[key] = (map[key] ?? 0) + n;
}
// Only aggregate public labels and counts. Never persist the source prompts or completions.
export function summarize(
  rawBank: Buffer,
  rawRefs: Buffer,
  report: any,
  commit: string,
  digest: string,
): Metadata {
  check(sha(rawBank) === report.bank_sha256 && sha(rawRefs) === report.reference_sha256);
  const b = JSON.parse(rawBank.toString());
  check(
    b.reference_sha256 === report.reference_sha256 &&
      Number.isFinite(Date.parse(b.built_at)) &&
      /^[a-f0-9]{40}$/.test(commit),
  );
  const entries: Entry[] = b.models.map((m: any) => {
    const id = field(m.id),
      display = field(m.display_name || id);
    // Only apply upstream's documented merged label while there is no separate Sol identity.
    const shared =
      id === 'gpt-6-astra' &&
      display === 'gpt-6-astra/6.1-sol' &&
      !b.models.some((x: any) => x.id === 'gpt-6.1-sol')
        ? [id, 'gpt-6.1-sol']
        : [];
    check(Number.isSafeInteger(m.response_count) && m.response_count > 0);
    return {
      id,
      display,
      shared,
      family: field(m.family),
      count: m.response_count,
      sources: Object.create(null),
      efforts: Object.create(null),
      groups: 0,
      hits: 0,
    };
  });
  const index = new Map(entries.map((e) => [e.id, e]));
  check(entries.length >= 2 && index.size === entries.length);
  for (const line of rawRefs.toString().trim().split(/\r?\n/)) {
    const row = JSON.parse(line),
      entry = index.get(row.model.id);
    check(entry && row.purpose === 'reference' && Array.isArray(row.samples));
    add(entry.efforts, field(row.request.reasoning_effort || 'default').toLowerCase(), row.samples.length);
    for (const sample of row.samples)
      add(entry.sources, field(sample.actual_channel || row.source.channel), 1);
  }
  for (const e of entries) check(Object.values(e.sources).reduce((a, b) => a + b, 0) === e.count);
  for (const g of report.groups)
    if (g.complete) {
      const e = index.get(g.model);
      check(e);
      e.groups++;
      if (g.result.prediction === g.model) e.hits++;
    }
  const m = report.metrics;
  check(
    m.planned_groups === report.groups.length &&
      m.complete_groups > 0 &&
      m.complete_groups <= m.planned_groups,
  );
  return {
    digest,
    build: b.built_at,
    bankHash: report.bank_sha256,
    refHash: report.reference_sha256,
    dataVersion: 'git-' + commit.slice(0, 10),
    entries,
    holdout: {
      commit,
      groups: m.planned_groups,
      complete: m.complete_groups,
      top1: m.correct_complete_groups,
      top3: Math.round(m.full_group_top3_over_complete * m.complete_groups),
      firstComplete: m.first_pass_complete_groups,
      firstHit: Math.round(m.first_pass_ui_top1_over_planned * m.planned_groups),
      high: 0,
      highMiss: 0,
    },
  };
}
export function manifest(m: Metadata) {
  return {
    schema: 'lmfpd-data-v1',
    detector_schema: 'shared-detector-v2',
    built_at: m.build,
    models: m.entries.map((e) => ({
      id: e.id,
      display_name: e.display,
      family: e.family,
      response_count: e.count,
    })),
    files: { 'shared_detector.bin': { sha256: m.digest } },
  };
}
export async function replay(
  detector: Awaited<ReturnType<typeof loadDetector>>,
  report: any,
  samples: Buffer,
  info: Metadata,
  signal?: AbortSignal,
) {
  check(sha(samples) === report.dataset_sha256 && info.bankHash === report.bank_sha256);
  const rows = new Map<string, any[]>();
  for (const line of samples.toString().trim().split(/\r?\n/)) {
    const r = JSON.parse(line);
    if (r.test_set_id !== report.test_set_id) continue;
    const list = rows.get(r.sample_id) ?? [];
    list.push(r);
    rows.set(r.sample_id, list);
  }
  let hit = 0,
    complete = 0,
    three = 0,
    high = 0,
    miss = 0,
    first = 0,
    initial = 0;
  const score = (arr: Output[]) => {
    const a = detector.analyze(arr);
    check(a.used_outputs === 3 && a.results.length && a.probability_status === 'reference_calibrated');
    return a.results;
  };
  for (const group of report.groups) {
    signal?.throwIfAborted();
    check(group.samples.length === 3);
    const batch = (chosen: boolean) =>
      group.samples
        .map((s: any) => {
          const list = rows.get(s.id) ?? [];
          return chosen
            ? list.find((x) => x.attempt === s.selected_attempt)
            : list.sort((a, b) => a.attempt - b.attempt)[0];
        })
        .filter((v: any) => v?.status === 'accepted')
        .map(({ text, expected_count }: any) => ({ text, expected_count }));
    const orig = batch(false);
    if (orig.length === 3) {
      initial++;
      if (score(orig)[0].model === group.model) first++;
    }
    if (!group.complete) continue;
    const selected = batch(true);
    check(selected.length === 3);
    const result = score(selected),
      top = result[0];
    check(top.model === group.result.prediction);
    complete++;
    if (top.model === group.model) hit++;
    if (result.slice(0, 3).some((x) => x.model === group.model)) three++;
    if ((top.probability ?? 0) >= 0.95) {
      high++;
      if (top.model !== group.model) miss++;
    }
    await yieldThread();
  }
  const h = info.holdout;
  check(
    complete === h.complete &&
      hit === h.top1 &&
      three === h.top3 &&
      initial === h.firstComplete &&
      first === h.firstHit,
  );
  h.high = high;
  h.highMiss = miss;
  return h;
}
