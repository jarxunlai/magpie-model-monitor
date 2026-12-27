import { Library } from './library.js';
import { tokenResult } from './tokenizer.js';
import { trends, type Trend } from './compare.js';
import { review, type Review } from './probes.js';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  publicAccount,
  resolveChoice,
  signature,
  type Target,
  type Gateway,
  type Choice,
  type Evidence,
  type Progress,
} from './gateway.js';
import {
  referenceTarget,
  bankVerdict,
  rounds,
  type Bank,
  grade,
  fingerprint,
  modes,
  questions,
  type Mode,
  type Question,
} from './probes.js';
import { Store } from './store.js';
import type { Output } from 'lmfpd-sdk';

interface Plan {
  bankDigest?: string;
  offRef?: string;
  id: string;
  expires: number;
  mode: Mode;
  choices: Choice[];
  signatures: string[];
  wires: Target['model']['wire'][];
  count: number;
  maxOutput: number;
}
interface Item {
  id: string;
  label: string;
  state: string;
  expected?: number;
  numbers?: number;
  evidence?: Evidence;
  progress?: Progress;
  sentAt?: number;
  review?: Review;
}
export interface Row {
  startedOff?: boolean;
  finalSwitch?: 'off' | 'on' | 'unknown';
  trend?: Trend;
  decision?: string;
  flags?: string[];
  ref: string;
  model: string;
  wire: string;
  effort: string;
  state: string;
  items: Item[];
  tokenCheck?: ReturnType<typeof tokenResult>;
  fpRounds?: Awaited<ReturnType<typeof fingerprint>>[];
  consensus?: string;
  fp?: Awaited<ReturnType<typeof fingerprint>>;
}
export interface Run {
  library?: { digest: string; build: string; dataVersion: string };
  schedule?: string;
  id: string;
  at: number;
  state: string;
  mode: Mode;
  seed: number;
  version: string;
  rows: Row[];
}
export function summary(row: Row) {
  const verified = row.items.filter((i) => i.evidence?.status === 'verified');
  const scored = verified.filter(
    (i) => i.id.startsWith('Q') && ['correct', 'wrong', 'format', 'empty'].includes(i.state),
  );
  return {
    verified: verified.length,
    passed: scored.filter((i) => i.state === 'correct').length,
    scored: scored.length,
  };
}
export function report(run: Run) {
  const ids = new Map<string, string>();
  return {
    ...run,
    rows: run.rows.map((row) => {
      if (!ids.has(row.ref)) ids.set(row.ref, 'account-' + (ids.size + 1));
      return {
        ...row,
        items: row.items.map((item) =>
          item.review
            ? { ...item, review: { expected: item.review.expected, reason: item.review.reason } }
            : item,
        ),
        ref: ids.get(row.ref),
        summary: summary(row),
      };
    }),
  };
}
// A host reload can occur between an upstream send and committing its result.
// A fresh process must never infer success, replay a POST or display infinite progress.
export function interrupted(run: Run): Run {
  return {
    ...run,
    state: 'interrupted',
    rows: run.rows.map((row) => {
      const items = row.items.map((item) => {
        if (item.state === 'sending') return { ...item, state: 'unknown_delivery' };
        if (['queued', 'checking'].includes(item.state)) return { ...item, state: 'skipped' };
        return item;
      });
      return {
        ...row,
        items,
        state: ['queued', 'running'].includes(row.state) ? 'interrupted' : row.state,
      };
    }),
  };
}
// Older reports used literal model IDs. Reinterpret only against candidates actually present
// in that run, keeping the old verdict in the report and never re-scoring with a newer bank.
export function displayRun(r: Run) {
  for (const row of r.rows) {
    const old = row.fp;
    if (old && old.status === 'out_of_bank' && !old.target && old.used === 3) {
      const target = referenceTarget(
        row.model,
        old.top.map((v) => v.model),
      );
      if (target.alias)
        Object.assign(old, { originalStatus: old.status, target, status: bankVerdict(target, old.top) });
    }
  }
  return r;
}
type Fingerprint = Awaited<ReturnType<typeof fingerprint>>;
export function consensus(list: Fingerprint[]) {
  if (
    !list.length ||
    list.some(
      (f) =>
        !f.top.length || f.used !== 3 || !['match', 'different', 'shared', 'out_of_bank'].includes(f.status),
    )
  )
    return 'insufficient';
  if (list.some((f) => f.status === 'out_of_bank')) return 'out_of_bank';
  if (new Set(list.map((f) => f.top[0].model)).size !== 1) return 'unstable';
  return list[0].status;
}
export class Monitor {
  readonly library: Library;
  private plans = new Map<string, Plan>();
  private active?: Run;
  private activating = false;
  private intents = new Map<string, { id: string; index: number; ref: string; expires: number }>();
  private stops = new Map<string, AbortController>();
  private job?: Promise<void>;
  constructor(
    readonly gateway: Gateway,
    readonly store: Store,
    readonly demo = false,
  ) {
    this.library = new Library(store);
  }
  async catalog() {
    this.store.reap();
    return {
      accounts: (await this.gateway.catalog()).map((a) => ({
        ...publicAccount(a),
        used: this.store.used(a.ref),
      })),
      used: this.store.used(),
      demo: this.demo,
    };
  }
  progress() {
    return this.active?.state === 'running' ? this.active : null;
  }
  history() {
    const rows = this.store
      .history()
      .map((r: Run) =>
        displayRun(
          r.state === 'running' && this.active?.id !== r.id
            ? this.store.live(r.id)
              ? { ...r, state: 'external' }
              : interrupted(r)
            : r,
        ),
      );
    const decisions = this.store.decisions();
    for (const r of trends(rows))
      r.rows.forEach((row, index) => {
        row.decision = String(decisions.find((d) => d.run === r.id && d.rownum === index)?.result ?? '');
        row.flags = [];
        if (['running', 'external'].includes(r.state)) return;
        if (row.state !== 'done') row.flags.push('incomplete');
        if (row.startedOff && row.finalSwitch !== 'off') row.flags.push('switch_changed');
        if ((row.consensus ?? row.fp?.status) === 'different') row.flags.push('different');
        if (row.consensus === 'unstable' || row.consensus === 'conditions_changed')
          row.flags.push(row.consensus);
        if (row.tokenCheck && !['consistent', 'unpublished'].includes(row.tokenCheck.status))
          row.flags.push(row.tokenCheck.status);
        if (
          row.consensus === 'insufficient' ||
          (row.fp && ['insufficient', 'atypical', 'ambiguous'].includes(row.fp.status))
        )
          row.flags.push('insufficient');
        if (row.trend?.warning) row.flags.push('trend');
        if (
          row.items.some(
            (i) =>
              i.id?.startsWith('Q') &&
              i.evidence?.status === 'verified' &&
              ['wrong', 'format', 'empty'].includes(i.state),
          )
        )
          row.flags.push('misses');
      });
    return rows;
  }
  review(id: string, index: number) {
    const run = this.history().find((r) => r.id === id);
    if (!run || !Number.isInteger(index) || !run.rows[index] || !['v1', 'v2'].includes(run.version))
      throw Error('bad_plan');
    const row = run.rows[index];
    const mode = run.mode === 'both' || run.mode === 'deep' ? 'quick' : run.mode;
    if (rounds(mode) || mode === 'tokenizer') return [];
    return questions(mode, run.seed).map((q) => {
      const item = row.items.find((i) => i.id === q.id);
      return {
        label: q.label,
        prompt: q.prompt,
        expected: q.solution,
        answer: item?.review?.answer,
        reason: item?.review?.reason,
        state: item?.state,
      };
    });
  }
  async decision(id: string, index: number, action: string) {
    const run = this.history().find((r) => r.id === id),
      row = run?.rows[index];
    if (!Number.isInteger(index) || !run || !row || ['running', 'external'].includes(run.state))
      throw Error('bad_plan');
    if (action === 'acknowledge' || action === 'keep') {
      if (row.decision === 'enabled') throw Error('stale');
      if (action === 'keep' && !row.startedOff) throw Error('bad_plan');
      this.store.decide(id, index, action);
      for (const [key, x] of this.intents) if (x.ref === row.ref) this.intents.delete(key);
      return { ok: true };
    }
    if (
      action !== 'prepare' ||
      !row.startedOff ||
      row.finalSwitch !== 'off' ||
      row.decision === 'enabled' ||
      this.active ||
      this.activating
    )
      throw Error('bad_plan');
    const latest = this.history().find((r) => r.rows.some((x) => x.ref === row.ref));
    if (latest?.id !== id) throw Error('stale');
    const a = (await this.gateway.catalog()).find((a) => a.ref === row.ref);
    if (!a || a.issue !== 'disabled') throw Error('target_changed');
    for (const [key, prev] of this.intents)
      if (prev.expires < Date.now() || prev.ref === row.ref) this.intents.delete(key);
    const nonce = randomUUID();
    this.intents.set(nonce, { id, index, ref: row.ref, expires: Date.now() + 90000 });
    return { nonce, label: a.label, provider: a.provider, kind: a.kind, alert: row.flags };
  }
  async enable(nonce: string, confirmation: boolean, admin: string) {
    const intent = this.intents.get(nonce);
    this.intents.delete(nonce);
    if (!intent || intent.expires < Date.now() || confirmation !== true) throw Error('stale');
    if (this.active || this.activating) throw Error('busy');
    this.activating = true;
    const lock = randomUUID();
    try {
      this.store.reserve(lock, new Map(), true);
      try {
        const latest = this.history().find((r) => r.rows.some((x) => x.ref === intent.ref));
        if (latest?.id !== intent.id) throw Error('stale');
        const current = (await this.gateway.catalog()).find((a) => a.ref === intent.ref);
        if (!current || current.issue !== 'disabled' || !this.gateway.enable) throw Error('target_changed');
        try {
          await this.gateway.enable(current, admin);
        } catch (e) {
          if (
            e instanceof Error &&
            ['admin_required', 'target_changed', 'provider_off', 'enable_failed'].includes(e.message)
          )
            throw e;
          throw Error('enable_unconfirmed');
        }
        let found = false;
        for (let i = 0; i < 3; i++) {
          if (i) await new Promise((r) => setTimeout(r, 300));
          if ((await this.gateway.catalog().catch(() => [])).some((a) => a.ref === intent.ref && a.on)) {
            found = true;
            break;
          }
        }
        if (!found) throw Error('enable_unconfirmed');
        this.store.decide(intent.id, intent.index, 'enabled');
        return { ok: true };
      } finally {
        this.store.settle(lock);
      }
    } finally {
      this.activating = false;
    }
  }
  async plan(mode: Mode, choices: Choice[], offRef?: string) {
    if (typeof mode !== 'string' || !Object.hasOwn(modes, mode) || !Array.isArray(choices) || !choices.length)
      throw Error('bad_plan');
    const list = await this.gateway.catalog();
    if (
      offRef !== undefined &&
      (!offRef || typeof offRef !== 'string' || choices.length !== 1 || choices[0].ref !== offRef)
    )
      throw Error('single_off');
    choices = choices.map(({ ref, model, effort }) => ({ ref, model, effort }));
    const targets = choices.map((c) => resolveChoice(list, c, offRef));
    const signatures = targets.map(signature);
    if (new Set(signatures).size !== signatures.length) throw Error('duplicate_target');
    const count = targets.length * modes[mode];
    const maxOutput =
      targets.length *
      {
        route: 512,
        quick: 5120,
        standard: 10240,
        fingerprint: 12288,
        both: 17408,
        double: 24576,
        triple: 36864,
        deep: 41984,
        tokenizer: 6144,
      }[mode];
    const id = randomUUID(),
      expires = Date.now() + 180000;
    for (const [key, p] of this.plans)
      if (p.expires < Date.now() || this.plans.size >= 32) this.plans.delete(key);
    const snapshot = rounds(mode) ? await this.library.current() : undefined;
    this.plans.set(id, {
      bankDigest: snapshot?.digest,
      id,
      offRef,
      mode,
      expires,
      signatures,
      wires: targets.map((t) => t.model.wire),
      count,
      maxOutput,
      choices: structuredClone(choices),
    });
    this.store.reap();
    const used = this.store.used();
    // Retain the preview response shape for existing clients. Validation errors throw above.
    return { id, expires, count, maxOutput, mode, allowed: true, blocked: '', used, off: !!offRef };
  }
  consumePlan(id: string, confirmOff = false) {
    const plan = this.plans.get(id);
    this.plans.delete(id);
    if (!plan || plan.expires < Date.now()) throw Error('expired');
    if (plan.offRef && confirmOff !== true) throw Error('confirm_off');
    return plan;
  }
  async start(id: string, confirmOff = false, schedule?: string, valid?: () => boolean) {
    if (this.active || this.activating) throw Error('busy');
    const plan = this.consumePlan(id, confirmOff);
    const list = await this.gateway.catalog();
    const ts = plan.choices.map((c) => resolveChoice(list, c, plan.offRef));
    if (ts.some((t, i) => signature(t) !== plan.signatures[i])) throw Error('target_changed');
    const snapshot = rounds(plan.mode) ? await this.library.current() : undefined;
    if (snapshot?.digest !== plan.bankDigest) throw Error('stale');
    const seed = randomBytes(4).readUInt32LE(),
      qs = questions(plan.mode, seed);
    const counts = new Map<string, number>();
    for (const t of ts) counts.set(t.account.ref, (counts.get(t.account.ref) || 0) + qs.length);
    if (this.active || this.activating) throw Error('busy');
    const rows = ts.map((t) => ({
      ref: t.account.ref,
      startedOff: !t.account.on,
      model: t.model.id,
      wire: t.model.wire,
      effort: t.effort,
      state: 'queued',
      items: qs.map((q) => ({ id: q.id, label: q.label, state: 'queued', expected: q.count })),
    }));
    const run: Run = { id, at: Date.now(), mode: plan.mode, seed, version: 'v2', state: 'running', rows };
    if (valid && !valid()) throw Error('cancelled');
    run.schedule = schedule;
    if (snapshot)
      run.library = { digest: snapshot.digest, build: snapshot.build, dataVersion: snapshot.dataVersion };
    const day = this.store.reserve(id, counts, true);
    for (const ref of counts.keys()) this.stops.set(ref, new AbortController());
    this.active = run;
    const pulse = setInterval(() => {
      try {
        if (this.store.heartbeat(id)) return;
      } catch {}
      for (const c of this.stops.values()) c.abort();
    }, 8000);
    this.job = this.execute(run, plan, qs, ts, day, snapshot)
      .catch(() => {
        run.state = 'failed';
      })
      .finally(() => {
        try {
          clearInterval(pulse);
          try {
            this.store.save(run);
          } finally {
            this.store.settle(run.id);
          }
        } finally {
          this.active = undefined;
          this.stops.clear();
        }
      });
    return run;
  }
  cancel(id: string, ref?: string) {
    if (id !== this.active?.id) throw Error('not_running');
    for (const [k, controller] of this.stops) if (!ref || ref === k) controller.abort();
  }
  async wait() {
    await this.job;
  }
  private async execute(run: Run, plan: Plan, qs: Question[], ts: Target[], day: string, snapshot?: Bank) {
    const samples: Output[][][] = ts.map(() => Array.from({ length: rounds(plan.mode) }, () => []));
    const paused = new Set<string>();
    this.store.save(run);
    const step = async (i: number, j: number) => {
      const row = run.rows[i],
        item = row.items[j],
        q = qs[j],
        ref = row.ref;
      const signal = this.stops.get(ref)!.signal;
      if (signal.aborted || paused.has(ref)) {
        item.state = signal.aborted ? 'cancelled' : 'skipped';
        return;
      }
      row.state = 'running';
      item.state = 'checking';
      this.store.save(run);
      try {
        const current = resolveChoice(await this.gateway.catalog(), plan.choices[i], plan.offRef);
        if (signature(current) !== signature(ts[i])) throw Error('target_changed');
        if (signal.aborted) {
          item.state = 'cancelled';
          return;
        }
        item.state = 'sending';
        item.sentAt = Date.now();
        item.progress = { elapsed: 0, phase: 'waiting' };
        this.store.save(run);
        this.store.sent(run.id, ref, day);
        const reply = await this.gateway.ask(current, q.prompt, q.limit, signal, {
          expected: q.count,
          progress: (p) => {
            if (signal.aborted) return;
            item.progress = { ...item.progress, ...p };
            this.store.save(run);
          },
        });
        if (signal.aborted) {
          item.state = 'cancelled';
          return;
        }
        item.evidence = reply.evidence;
        if (reply.evidence.status !== 'verified') {
          item.state = reply.evidence.status;
          paused.add(ref);
          return;
        }
        if (plan.mode === 'tokenizer') {
          item.state = reply.evidence.inputTokens && reply.evidence.inputTokens > 0 ? 'usage' : 'no_usage';
          if (item.state === 'no_usage') paused.add(ref);
          return;
        }
        const value = grade(q, reply.text ?? '');
        item.state = value.grade;
        item.numbers = value.numbers;
        item.review = review(q, reply.text ?? '', value.grade);
        if (q.count && value.grade === 'sample')
          samples[i][Math.floor((Number(q.id.slice(1)) - 1) / 3)].push({
            text: reply.text!,
            expected_count: q.count,
          });
      } catch (e) {
        item.state = signal.aborted
          ? 'cancelled'
          : e instanceof Error && e.message === 'target_changed'
            ? 'target_changed'
            : 'unavailable';
        paused.add(ref);
      } finally {
        this.store.save(run);
      }
    };
    // One queue per account, at most two active accounts. Every question forms a barrier.
    const byAccount = new Map<string, number[]>();
    for (const [i, t] of ts.entries()) {
      const indices = byAccount.get(t.account.ref) ?? [];
      indices.push(i);
      byAccount.set(t.account.ref, indices);
    }
    const groups = [...byAccount.values()];
    for (let j = 0; j < qs.length; j++) {
      let next = 0;
      const lane = async () => {
        while (next < groups.length) {
          const indices = groups[next++];
          for (const i of indices) await step(i, j);
        }
      };
      const settled = await Promise.allSettled([lane(), lane()]);
      if (settled.some((s) => s.status === 'rejected')) throw Error('storage_failed');
    }
    for (const [i, row] of run.rows.entries()) {
      if (row.startedOff) {
        try {
          const fresh = (await this.gateway.catalog()).find((a) => a.ref === row.ref);
          row.finalSwitch = !fresh ? 'unknown' : fresh.on ? 'on' : 'off';
        } catch {
          row.finalSwitch = 'unknown';
        }
      }
      const cancelled = this.stops.get(row.ref)!.signal.aborted;
      row.state = cancelled
        ? 'cancelled'
        : (row.startedOff && row.finalSwitch !== 'off') ||
            row.items.some((x) => x.evidence?.status !== 'verified')
          ? 'partial'
          : 'done';
      if (!cancelled && snapshot) {
        const results = await Promise.all(samples[i].map((s) => fingerprint(row.model, s, snapshot)));
        row.fp = results[0];
        if (results.length > 1) {
          row.fpRounds = results;
          row.consensus = consensus(results);
        }
        const conditions = new Set(
          row.items
            .filter((v) => v.expected && v.evidence?.status === 'verified')
            .map((v) =>
              JSON.stringify([
                v.evidence?.effort,
                v.evidence?.tier,
                v.evidence?.wireModel,
                v.evidence?.served,
              ]),
            ),
        );
        if (conditions.size > 1) row.consensus = 'conditions_changed';
      }
      if (!cancelled && plan.mode === 'tokenizer') {
        const routes = new Set(
          row.items
            .filter((v) => v.evidence?.status === 'verified')
            .map((v) =>
              JSON.stringify([
                v.evidence?.effort,
                v.evidence?.tier,
                v.evidence?.wireModel,
                v.evidence?.served,
              ]),
            ),
        );
        row.tokenCheck = tokenResult(
          row.model,
          row.items.map((v) => (v.evidence?.status === 'verified' ? v.evidence.inputTokens : undefined)),
        );
        if (routes.size > 1) row.tokenCheck = { build: row.tokenCheck.build, status: 'conditions_changed' };
        if (row.tokenCheck.status === 'no_usage' && row.state === 'done') row.state = 'partial';
      }
    }
    run.state = run.rows.every((r) => r.state === 'done')
      ? 'done'
      : run.rows.every((r) => r.state === 'cancelled')
        ? 'cancelled'
        : 'partial';
  }
}
