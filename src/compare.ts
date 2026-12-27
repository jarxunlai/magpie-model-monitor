import type { Run, Row } from './monitor.js';

type Point = { at: number; passed: number; scores: boolean[]; seed: number; group: string };
function comparable(r: Run, row: Row): Point | undefined {
  if (r.state === 'running' || row.state !== 'done') return;
  const items = row.items.filter((x) => x.id.startsWith('Q'));
  if (
    ![4, 8].includes(items.length) ||
    items.some(
      (i) =>
        i.evidence?.status !== 'verified' || !['correct', 'format', 'wrong', 'empty'].includes(i.state),
    )
  )
    return;
  const scores = items.map((i) => i.state === 'correct');
  const routes = new Set(
    items.map((i) =>
      JSON.stringify([i.evidence?.effort, i.evidence?.tier, i.evidence?.wireModel, i.evidence?.served]),
    ),
  );
  if (routes.size !== 1) return;
  const group = JSON.stringify([
    row.ref,
    !!row.startedOff,
    row.model,
    row.wire,
    row.effort,
    r.version,
    [...routes][0],
    items.map((i) => i.id),
  ]);
  return { at: r.at, passed: scores.filter(Boolean).length, scores, group, seed: r.seed };
}

export type Trend = {
  n: number;
  window: number[];
  size: number;
  baseline?: number;
  recent?: number;
  warning?: boolean;
};
// First 40 comparable answers in the retained window vs the latest 24, no overlap.
// A repeated seed cannot silently increase effective sample size.
export function trends(runs: Run[]) {
  const tracks = new Map<string, Point[]>();
  for (const r of [...runs].sort((a, b) => a.at - b.at))
    for (const row of r.rows) {
      const point = comparable(r, row);
      if (!point) continue;
      const series = tracks.get(point.group) ?? [];
      if (!series.some((p) => p.seed === point.seed)) series.push(point);
      tracks.set(point.group, series);
      const size = point.scores.length;
      const n = series.length;
      const trend: Trend = { n, window: series.slice(-10).map((p) => p.passed), size };
      if (n * size >= 64) {
        const base = series.slice(0, 40 / size).flatMap((p) => p.scores);
        const last = series.slice(-24 / size).flatMap((p) => p.scores);
        const rate = (v: boolean[]) => v.filter(Boolean).length / v.length;
        const byCategory = (v: boolean[], k: number) => rate(v.filter((_, i) => i % 4 === k));
        trend.baseline = rate(base);
        trend.recent = rate(last);
        const weaker = [0, 1, 2, 3].filter((k) => byCategory(base, k) > byCategory(last, k)).length;
        trend.warning = trend.baseline - trend.recent >= 0.2 - 1e-10 && weaker >= 2;
      }
      row.trend = trend;
    }
  return runs;
}
