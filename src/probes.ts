import { tokenQuestions } from './tokenizer.js';
import { join } from 'node:path';
import { check, sha, type Entry, type Metadata } from './reference.js';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { generateChallenges, loadDetector, parseNumbers, type Output } from 'lmfpd-sdk';

export const modes = {
  route: 1,
  quick: 4,
  standard: 8,
  fingerprint: 3,
  both: 7,
  double: 6,
  triple: 9,
  deep: 13,
  tokenizer: 12,
} as const;
export type Mode = keyof typeof modes;
export const rounds = (mode: Mode) =>
  ({ fingerprint: 1, both: 1, double: 2, triple: 3, deep: 3, route: 0, quick: 0, standard: 0, tokenizer: 0 })[
    mode
  ];
type Grade = 'correct' | 'wrong' | 'format' | 'empty' | 'sample' | 'short_sample';
export type Question = {
  id: string;
  label: string;
  prompt: string;
  limit: number;
  count?: number;
  solution?: string;
  check?: (s: string) => Grade;
};
const single =
  (n: number) =>
  (s: string): Grade =>
    !/^\d+$/.test(s) ? 'format' : String(n) === s ? 'correct' : 'wrong';
export function candy([a, b, c, d, e, f]: number[]) {
  // Forbid all four ways to avoid a cross-shape A/B pair. Counts are chosen in advance.
  let best = Infinity;
  for (let r = c + 1; r <= a + b + c; r++)
    for (let s = f + 1; s <= d + e + f; s++)
      if ((r > b + c || s > e + f) && (r > a + c || s > d + f)) best = Math.min(best, r + s);
  return best;
}
export function quick(seed: number): Question[] {
  let state = seed;
  const draw = (max: number) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return 1 + ((state >>> 8) % max);
  };
  const x = Array.from({ length: 6 }, () => draw(9));
  const names = ['A', 'B', 'C', 'D', 'E', 'F'];
  for (let i = 5; i; i--) {
    const j = draw(i + 1) - 1;
    [names[i], names[j]] = [names[j], names[i]];
  }
  const deps = [
    [0, 2],
    [1, 2],
    [2, 3],
    [2, 4],
    [3, 5],
    [4, 5],
  ].map(([i, j]) => [names[i], names[j]]);
  const rows = Array.from({ length: 10 }, (_, i) => [draw(5), draw(9), i % 3 ? 1 : 0]);
  const sum = [...new Map(rows.filter((r) => r[2] === 1).map((r) => [r[0], r[1]])).values()].reduce(
    (a, b) => a + b,
    0,
  );
  const nums = Array.from({ length: 8 }, () => draw(25)),
    min = draw(9) + 4;
  const expected = [...new Set(nums.filter((n) => n > min))].sort((a, b) => b - a);
  return [
    {
      id: 'Q1',
      label: '组合推理',
      limit: 2048,
      prompt:
        '袋中两种形状的糖果可以用手区分，但无法靠触感区分口味。每行依次为苹果、桃子、西瓜数量。圆形 ' +
        x.slice(0, 3) +
        '，星形 ' +
        x.slice(3) +
        '。提前决定圆形和星形各摸多少颗，无放回。要保证拿到一颗苹果和一颗桃子且这两颗形状不同，最少共摸多少颗？只输出一个阿拉伯整数，不要解释。',
      solution: String(candy(x)),
      check: single(candy(x)),
    },
    {
      id: 'Q2',
      label: '约束排序',
      solution: '示例 ' + names.join('') + '（满足所有约束的排列均可）',
      limit: 1024,
      prompt:
        'ABCDEF 各出现一次。以下每组左边字母必须排在右边字母之前。' +
        deps.map((d) => d.join('<')).join('，') +
        '。任意可行排列均可。只输出六个连续大写字母。',
      check: (s) => {
        if (!/^[A-F]{6}$/.test(s)) return 'format';
        return new Set(s).size === 6 && deps.every(([a, b]) => s.indexOf(a) < s.indexOf(b))
          ? 'correct'
          : 'wrong';
      },
    },
    {
      id: 'Q3',
      label: '分组计算',
      limit: 1024,
      prompt:
        '按时间从早到晚的 [组号,数值,有效标记] 记录如下 ' +
        JSON.stringify(rows) +
        '。先只保留有效标记为1的记录，再对每组只取保留记录中的最后一条，计算这些数值之和。只输出一个阿拉伯整数。',
      solution: String(sum),
      check: single(sum),
    },
    {
      id: 'Q4',
      label: '精确指令',
      solution: JSON.stringify({ values: expected, count: expected.length }),
      limit: 1024,
      prompt:
        '在 ' +
        JSON.stringify(nums) +
        ' 中取严格大于 ' +
        min +
        ' 的数字，去重并降序。只返回含 values 和 count 两个字段的 JSON 对象，分别为数字数组及其长度，不加代码围栏。',
      check: (s) => {
        try {
          const v = JSON.parse(s);
          if (!Array.isArray(v?.values) || !Number.isInteger(v.count) || Object.keys(v).length !== 2)
            return 'format';
          return v.count === expected.length && JSON.stringify(v.values) === JSON.stringify(expected)
            ? 'correct'
            : 'wrong';
        } catch {
          return 'format';
        }
      },
    },
  ];
}
export function grade(q: Question, text: string): { grade: Grade; numbers?: number } {
  const value = text.trim();
  if (!value) return { grade: 'empty' };
  if (q.count) {
    const numbers = parseNumbers(value).length;
    return { grade: numbers >= Math.ceil(0.55 * q.count) ? 'sample' : 'short_sample', numbers };
  }
  return { grade: q.check!(value) };
}
const bankDir = fileURLToPath(new URL('bank/', import.meta.url));
export async function openBank(dir: string, expected?: string) {
  const raw = await readFile(join(dir, 'public.json'));
  if (expected) check(sha(raw) === expected);
  const info: Metadata = JSON.parse(raw.toString());
  const meta = JSON.parse(await readFile(join(dir, 'unified_bank.json'), 'utf8'));
  const digest = sha(await readFile(join(dir, 'shared_detector.bin')));
  check(
    info.digest === digest &&
      meta.files['shared_detector.bin'].sha256 === digest &&
      info.build === meta.built_at &&
      info.entries.length === meta.models.length &&
      info.entries.every((e, i) => e.id === meta.models[i].id && e.count === meta.models[i].response_count),
  );
  const detector = await loadDetector({ source: dir });
  return { ...info, detector, models: info.entries.map((e) => e.id) };
}
export type Bank = Awaited<ReturnType<typeof openBank>>;
let loading: Promise<Bank> | undefined;
export function bank() {
  return (loading ??= openBank(bankDir).catch(() => {
    loading = undefined;
    throw Error('bank_unavailable');
  }));
}
// Accept only explicit shared entries or documented Claude spellings.
export function referenceTarget(id: string, models: string[], entries: Entry[] = []) {
  const requested = id.slice(id.indexOf('/') + 1).toLowerCase();
  const merged = entries.find((e) => e.shared.includes(requested));
  if (merged)
    return { requested, reference: merged.id, alias: merged.id !== requested, shared: merged.shared };
  if (models.includes(requested)) return { requested, reference: requested, alias: false };
  const alternate = requested.replace(/^(claude-(?:opus|sonnet|haiku|fable)-\d+)-(\d+)$/, '$1.$2');
  if (alternate !== requested && models.includes(alternate))
    return { requested, reference: alternate, alias: true };
  return { requested, reference: null, alias: false };
}
export function bankVerdict(
  target: ReturnType<typeof referenceTarget>,
  top: { model: string; p: number | null }[],
) {
  if (!target.reference) return 'out_of_bank';
  if (top[0]?.p == null || top[1]?.p == null || top[0].p - top[1].p < 0.01) return 'ambiguous';
  return top[0].model === target.reference ? (target.shared ? 'shared' : 'match') : 'different';
}

export async function fingerprint(id: string, outputs: Output[], snapshot?: Bank) {
  const { detector, digest, build, models, entries, dataVersion } = snapshot ?? (await bank());
  const a = outputs.length ? detector.analyze(outputs) : null;
  const target = referenceTarget(id, models, entries);
  const top = a?.results.slice(0, 3).map((v) => ({ model: v.model, p: v.probability })) || [];
  let status = 'insufficient';
  if (a?.decision === 'not_model') status = 'atypical';
  else if (
    a?.decision === 'scored' &&
    a.used_outputs === 3 &&
    a.probability_status === 'reference_calibrated'
  ) {
    status = bankVerdict(target, top);
  }
  const source = entries.find((e) => e.id === target.reference),
    candidate = entries.find((e) => e.id === top[0]?.model);
  return {
    status,
    target,
    top,
    source,
    candidate,
    dataVersion,
    used: a?.used_outputs || 0,
    build,
    digest,
    sdk: '0.4.0',
  };
}
export function questions(mode: Mode, seed = randomBytes(4).readUInt32LE()): Question[] {
  if (mode === 'tokenizer') return tokenQuestions();
  if (mode === 'route')
    return [
      {
        id: 'R1',
        label: '路由核验',
        limit: 512,
        prompt: 'Calculate 3 × 60 + 7. Output only the final integer without other text.',
        solution: '187',
        check: single(187),
      },
    ];
  if (mode === 'standard')
    return [
      ...quick(seed),
      ...quick(seed ^ 0x39c24d35).map((q) => ({ ...q, id: q.id + 'b', label: q.label + ' Ⅱ' })),
    ];
  const q = mode === 'quick' || mode === 'both' || mode === 'deep' ? quick(seed) : [];
  for (let r = 0; r < rounds(mode); r++)
    generateChallenges(3).forEach((c, i) =>
      q.push({
        id: 'F' + (3 * r + i + 1),
        label: (rounds(mode) > 1 ? '第 ' + (r + 1) + ' 轮 · ' : '') + '数字指纹 ' + (i + 1),
        prompt: c.prompt,
        limit: 4096,
        count: c.expected_count,
      }),
    );
  return q;
}

export type Review = { expected?: string; answer?: string; reason: string };
// Only materialize the answer type the synthetic task asked for. Explanations,
// arbitrary JSON fields and original upstream output never enter persistence.
export function review(q: Question, text: string, grade: Grade): Review | undefined {
  if (q.count) return;
  const x = text.trim();
  let answer: string | undefined;
  if (q.id.startsWith('Q2')) {
    if (/^[A-F]{6}$/.test(x)) answer = x;
  } else if (q.id.startsWith('Q4')) {
    try {
      const v = JSON.parse(x);
      if (
        Object.keys(v).length === 2 &&
        Number.isInteger(v.count) &&
        v.count >= 0 &&
        v.count <= 99 &&
        Array.isArray(v.values) &&
        v.values.length <= 12 &&
        v.values.every((n: unknown) => Number.isInteger(n) && Number(n) >= 0 && Number(n) <= 99)
      )
        answer = JSON.stringify({ values: v.values, count: v.count });
    } catch {}
  } else if (/^\d{1,5}$/.test(x)) answer = x;
  const reason =
    grade === 'correct'
      ? '答案满足题目约束'
      : grade === 'format'
        ? '输出不符合要求，原文未保存'
        : grade === 'empty'
          ? '没有可判定内容'
          : q.id.startsWith('Q2')
            ? '检查字母唯一性与先后顺序'
            : q.id.startsWith('Q4')
              ? '检查筛选、去重、顺序及计数'
              : '数值与参考结果不同';
  return { expected: q.solution, answer, reason };
}
