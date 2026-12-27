import { randomUUID } from 'node:crypto';
import type { Monitor } from './monitor.js';
import { resolveChoice, type Choice, type Wire } from './gateway.js';
import type { Mode } from './probes.js';
type Timing = { time: string; date?: string; days?: number[] };
export type Schedule = Timing & {
  id: string;
  revision: number;
  enabled: boolean;
  mode: Mode;
  choices: Choice[];
  wires: Wire[];
  offRef?: string;
  next: number | null;
  last?: number;
  lastStatus?: string;
  lastRun?: string;
  lastDate?: string;
};
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const dateOf = (d: Date) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join(
    '-',
  );
export function timing(b: Timing): Timing {
  if (typeof b?.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time)) throw Error('bad_time');
  if (b.date) {
    if (
      typeof b.date !== 'string' ||
      !/^\d{4}-\d\d-\d\d$/.test(b.date) ||
      dateOf(new Date(b.date + 'T12:00:00')) !== b.date
    )
      throw Error('bad_time');
    return { time: b.time, date: b.date };
  }
  if (
    !Array.isArray(b.days) ||
    b.days.length < 1 ||
    b.days.length > 7 ||
    b.days.some((n) => !Number.isInteger(n) || n < 0 || n > 6)
  )
    throw Error('bad_time');
  return { time: b.time, days: [...new Set(b.days)].sort() };
}
export function nextAt(t: Timing, now: number, lastDate = ''): number | null {
  const [hh, mm] = t.time.split(':').map(Number);
  for (let i = 0; i <= 7; i++) {
    const d = t.date ? new Date(t.date + 'T' + t.time + ':00') : new Date(now);
    if (!t.date) {
      d.setDate(d.getDate() + i);
      d.setHours(hh, mm, 0, 0);
    }
    if (
      d.getTime() > now &&
      dateOf(d) !== lastDate &&
      d.getHours() === hh &&
      d.getMinutes() === mm &&
      (t.date || t.days!.includes(d.getDay()))
    )
      return d.getTime();
    if (t.date) break;
  }
  return null;
}
const safeFailures = new Set(['target_changed', 'busy', 'bank_unavailable', 'cancelled', 'expired']);
export class Scheduler {
  private ticking = false;
  private timer?: ReturnType<typeof setInterval>;
  constructor(
    readonly m: Monitor,
    readonly now: () => number = Date.now,
  ) {}
  private get tasks(): Schedule[] {
    return this.m.store.schedules();
  }
  list() {
    const schedules = this.tasks;
    for (const task of schedules) {
      if (task.lastStatus === 'running' && task.lastRun && !this.m.store.live(task.lastRun)) {
        task.lastStatus = this.m.history().find((r) => r.id === task.lastRun)?.state || 'interrupted';
      } else if (task.lastStatus === 'claimed' && task.last !== undefined && this.now() - task.last > 60000)
        task.lastStatus = 'interrupted';
    }
    return { zone: zone(), schedules, clock: this.now() };
  }
  add(planId: string, when: Timing, confirmOff = false) {
    const time = timing(when),
      next = nextAt(time, this.now());
    if (!next) throw Error('bad_time');
    const p = this.m.consumePlan(planId, confirmOff);
    const tasks = this.tasks;
    if (tasks.length >= 40) throw Error('too_many');
    // Store HMAC references only. Never persist the pin, login name or a management key.
    const item: Schedule = {
      ...time,
      id: randomUUID(),
      revision: 1,
      enabled: true,
      mode: p.mode,
      choices: p.choices,
      wires: p.wires,
      offRef: p.offRef,
      next,
    };
    this.ensureUnique(item);
    if (!this.m.store.putSchedule(item)) throw Error('stale');
    return item;
  }
  private ensureUnique(s: Schedule) {
    const normalized = (c: Choice[]) =>
      JSON.stringify(c.map((x) => JSON.stringify([x.ref, x.model, x.effort])).sort());
    if (
      this.tasks.some(
        (x) =>
          x.id !== s.id &&
          x.enabled &&
          x.time === s.time &&
          x.mode === s.mode &&
          x.date === s.date &&
          JSON.stringify(x.days) === JSON.stringify(s.days) &&
          normalized(x.choices) === normalized(s.choices),
      )
    )
      throw Error('duplicate_schedule');
  }
  private commit(s: Schedule, part: Partial<Schedule>) {
    const next = { ...s, ...part, revision: s.revision + 1 };
    if (!this.m.store.putSchedule(next, s.revision)) throw Error('stale');
    return next;
  }
  change(id: string, revision: number, action: string, when?: Timing) {
    const s = this.tasks.find((x) => x.id === id && x.revision === revision);
    if (!s) throw Error('stale');
    if (action === 'delete') {
      if (!this.m.store.deleteSchedule(id, revision)) throw Error('stale');
      return { deleted: true };
    }
    if (action === 'pause') return this.commit(s, { enabled: false, next: null });
    if (!['resume', 'edit'].includes(action)) throw Error('bad_plan');
    const t = timing(action === 'edit' ? when! : s);
    const next = nextAt(t, this.now(), s.time === t.time ? s.lastDate : '');
    if (next == null) throw Error('bad_time');
    const patch = {
      date: undefined,
      days: undefined,
      ...t,
      next,
      enabled: true,
      lastDate: s.time === t.time ? s.lastDate : undefined,
    };
    this.ensureUnique({ ...s, ...patch });
    return this.commit(s, patch);
  }
  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      for (const s of this.tasks) {
        const now = this.now();
        if (!s.enabled || !s.next || s.next > now) continue;
        const local = new Date(s.next),
          lastDate = dateOf(local);
        const next = nextAt(s, now, lastDate);
        // A minute is the due slot. Moving the cursor before any await prevents replays.
        const late =
          now - s.next >= 60000 ||
          lastDate === s.lastDate ||
          local.getHours() * 60 + local.getMinutes() !==
            Number(s.time.slice(0, 2)) * 60 + Number(s.time.slice(3));
        let claimed: Schedule;
        try {
          claimed = this.commit(s, {
            next,
            enabled: !!next,
            last: now,
            lastStatus: late ? 'missed' : 'claimed',
            lastDate,
            lastRun: undefined,
          });
        } catch {
          continue;
        }
        if (late) continue;
        try {
          const live = await this.m.gateway.catalog();
          if (s.choices.some((c, i) => resolveChoice(live, c, s.offRef).model.wire !== s.wires[i]))
            throw Error('target_changed');
          const plan = await this.m.plan(s.mode, s.choices, s.offRef);
          const run = await this.m.start(
            plan.id,
            !!s.offRef,
            s.id,
            () =>
              this.now() >= s.next! &&
              this.now() - s.next! < 60000 &&
              this.tasks.some((x) => x.id === s.id && x.revision === claimed.revision),
          );
          const running = this.commit(claimed, { lastRun: run.id, lastStatus: 'running' });
          await this.m.wait();
          const mismatch = run.rows.some(
            (r) =>
              r.items.some((i) =>
                [
                  'target_changed',
                  'wrong_account',
                  'unverified',
                  'auth',
                  'wrong_model',
                  'served_changed',
                  'missing',
                  'effort_changed',
                ].includes(i.state),
              ) ||
              (r.startedOff && r.finalSwitch !== 'off'),
          );
          this.commit(running, {
            lastStatus: run.state,
            ...(mismatch ? { enabled: false, next: null } : {}),
          });
        } catch (e) {
          const code = e instanceof Error && safeFailures.has(e.message) ? e.message : 'unavailable';
          try {
            this.commit(claimed, {
              lastStatus: code,
              ...(code === 'target_changed' ? { enabled: false, next: null } : {}),
            });
          } catch {
            /* user changed the task */
          }
        }
      }
    } finally {
      this.ticking = false;
    }
  }
  start() {
    if (this.timer) return;
    const pulse = () => this.tick().catch(() => console.warn('Model Monitor: schedule check unavailable'));
    void pulse();
    this.timer = setInterval(pulse, 10000);
    this.timer.unref();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
