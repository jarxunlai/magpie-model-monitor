import { readFile, mkdir, writeFile, unlink, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { bank, openBank, type Bank } from './probes.js';
import { check, sha, summarize, manifest, replay, type Metadata } from './reference.js';
import type { Store } from './store.js';

type Pointer = { dir: string; hash: string; build: string; digest: string };
type Remote = { commit: string; hash: string; date: string };
type State = {
  current?: Pointer;
  previous?: Pointer | null;
  prepared?: Pointer;
  latest?: Remote;
  checked?: number;
  attempt?: number;
  auto?: boolean;
  failure?: string;
};
const root = 'https://api.github.com/repos/Ikaleio/dubias';
const files = {
  'data/unified_bank.json': 48,
  'data/shared_detector.bin': 36,
  'data/unified_reference.jsonl': 64,
  'holdout/samples.jsonl': 32,
  'holdout/report/latest.json': 5,
};
type FileName = keyof typeof files;
async function get(url: string, max: number, signal: AbortSignal) {
  const r = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(max <= 5 ? 20000 : 90000)]),
    redirect: 'error',
    headers: {
      'User-Agent': 'magpie-model-monitor/0.5',
      ...(url.startsWith(root + '/contents/') ? { Accept: 'application/vnd.github.raw+json' } : {}),
    },
  });
  if (!r.ok || !r.body) {
    await r.body?.cancel();
    throw Error('bank_network');
  }
  const limit = max * 1024 * 1024,
    reader = r.body.getReader(),
    parts: Buffer[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw Error('bank_invalid');
    }
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts);
}
const validCommit = (v: string) => /^[a-f0-9]{40}$/.test(v);
export class PublicSource {
  async latest(signal: AbortSignal) {
    const commit = JSON.parse((await get(root + '/commits/main', 4, signal)).toString()).sha;
    check(validCommit(commit));
    const report = JSON.parse((await this.raw(commit, 'holdout/report/latest.json', signal)).toString());
    check(/^[a-f0-9]{64}$/.test(report.bank_sha256) && Number.isFinite(Date.parse(report.generated_at)));
    return { commit, hash: String(report.bank_sha256), date: String(report.generated_at) };
  }
  private async raw(commit: string, name: FileName, signal: AbortSignal, size?: number) {
    check(validCommit(commit) && Object.hasOwn(files, name));
    try {
      const data = await get(
        'https://raw.githubusercontent.com/Ikaleio/dubias/' + commit + '/' + name,
        files[name],
        signal,
      );
      if (!size || size === data.length) return data;
    } catch {
      signal.throwIfAborted();
    }
    return get(root + '/contents/' + name + '?ref=' + commit, files[name], signal);
  }
  async download(remote: Remote, signal: AbortSignal, phase: (s: string) => void) {
    check(validCommit(remote.commit));
    const tree = JSON.parse(
      (await get(root + '/git/trees/' + remote.commit + '?recursive=1', 8, signal)).toString(),
    ).tree;
    const data = {} as Record<FileName, Buffer>;
    for (const name of Object.keys(files) as FileName[]) {
      phase(name);
      const blob = tree.find((v: any) => v.path === name && v.type === 'blob');
      check(blob && blob.size <= files[name] * 1024 * 1024);
      const raw = await this.raw(remote.commit, name, signal, blob.size);
      check(
        raw.length === blob.size &&
          createHash('sha1')
            .update('blob ' + raw.length + '\0')
            .update(raw)
            .digest('hex') === blob.sha,
      );
      data[name] = raw;
    }
    return data;
  }
}
export function difference(a: Metadata, b: Metadata) {
  const old = new Map(a.entries.map((x) => [x.id, x.count])),
    next = new Map(b.entries.map((x) => [x.id, x.count]));
  return {
    added: [...next.keys()].filter((id) => !old.has(id)),
    removed: [...old.keys()].filter((id) => !next.has(id)),
    changed: b.entries
      .filter((e) => old.has(e.id) && old.get(e.id) !== e.count)
      .map((e) => ({ id: e.id, before: old.get(e.id), after: e.count })),
    delta: b.entries.reduce((n, e) => n + e.count, 0) - a.entries.reduce((n, e) => n + e.count, 0),
  };
}
const publicError = (e: unknown) =>
  e instanceof Error && ['bank_invalid', 'bank_network', 'busy', 'stale', 'bank_storage'].includes(e.message)
    ? e.message
    : 'bank_network';
export class Library {
  private cache?: { hash: string; value: Promise<Bank> };
  private timer?: ReturnType<typeof setInterval>;
  private controller = new AbortController();
  phase = '';
  private fallback = false;
  constructor(
    private store: Store,
    private source = new PublicSource(),
  ) {}
  private read(): [string, State] {
    const raw = this.store.libraryConfig();
    return [raw, JSON.parse(raw)];
  }
  private write(old: string, next: State) {
    this.store.setLibraryConfig(old, JSON.stringify(next));
  }
  private path(p: Pointer) {
    check(/^[a-f0-9-]{36}$/.test(p.dir));
    return join(this.store.home, 'public-banks', p.dir);
  }
  private async load(p?: Pointer | null): Promise<Bank> {
    if (!p) return bank();
    const b = await openBank(this.path(p), p.hash);
    check(p.digest === b.digest && p.build === b.build);
    return b;
  }
  // Remove only our own generated files after a failed staging or when a pointer is retired.
  private async discard(p?: Pointer | null) {
    if (!p) return;
    const [, s] = this.read();
    if ([s.prepared, s.current, s.previous].some((x) => x?.dir === p.dir)) return;
    const dir = this.path(p);
    for (const name of ['shared_detector.bin', 'unified_bank.json', 'public.json'])
      await unlink(join(dir, name)).catch(() => {});
    await rmdir(dir).catch(() => {});
  }
  async current() {
    const [, s] = this.read(),
      p = s.current,
      hash = p?.hash ?? 'bundled';
    if (this.cache?.hash !== hash) {
      this.fallback = false;
      this.cache = {
        hash,
        value: this.load(p).catch(async () => {
          this.fallback = true;
          return bank();
        }),
      };
    }
    return this.cache.value;
  }
  async view() {
    const b = await this.current();
    const [, s] = this.read();
    let ready,
      damaged = false;
    if (s.prepared)
      try {
        const info = await readFile(join(this.path(s.prepared), 'public.json'));
        check(sha(info) === s.prepared.hash);
        const m: Metadata = JSON.parse(info.toString());
        ready = {
          build: m.build,
          digest: m.digest,
          changes: difference(b, m),
          holdout: m.holdout,
          entries: m.entries.map((e) => ({ id: e.id, shared: e.shared })),
        };
      } catch {
        damaged = true;
      }
    return {
      version: b.build,
      models: b.models.length,
      digest: b.digest,
      sdk: '0.4.0',
      dataVersion: b.dataVersion,
      entries: b.entries,
      holdout: b.holdout,
      update: {
        auto: s.auto !== false,
        checked: s.checked,
        attempt: s.attempt,
        latest: s.latest,
        available:
          !!s.latest && s.latest.hash !== b.bankHash && Date.parse(s.latest.date) >= Date.parse(b.build),
        previousDigest: s.previous === undefined ? undefined : (s.previous?.digest ?? (await bank()).digest),
        previous: s.previous === undefined ? undefined : (s.previous?.build ?? (await bank()).build),
        ready,
        phase: this.phase,
        failure: s.failure,
        damaged,
        fallback: this.fallback,
        localOnly: this.store.home === ':memory:',
      },
    };
  }
  start() {
    if (this.store.home === ':memory:') return;
    const tick = () => {
      const [, s] = this.read();
      if (!this.phase && s.auto !== false && Date.now() - (s.attempt ?? 0) >= 86400000)
        void this.action('check').catch(() => {});
    };
    this.timer = setInterval(tick, 600000);
    this.timer.unref();
    tick();
  }
  stop() {
    clearInterval(this.timer);
    this.controller.abort();
  }
  async action(action: string, expect?: string) {
    if (this.store.home === ':memory:') throw Error('bad_plan');
    if (this.phase) throw Error('busy');
    const [raw, s] = this.read();
    if (action === 'auto' || action === 'manual') {
      s.auto = action === 'auto';
      this.write(raw, s);
      return;
    }
    if (!['check', 'prepare', 'apply', 'rollback'].includes(action)) throw Error('bad_plan');
    this.phase = action;
    const signal = this.controller.signal;
    let staging: Pointer | undefined;
    const retired = [s.prepared, s.previous];
    try {
      const b = await this.current();
      if (action === 'check') {
        s.attempt = Date.now();
        const latest = await this.source.latest(signal);
        if (latest.hash !== s.latest?.hash || this.fallback) delete s.prepared;
        s.latest = latest;
        s.checked = Date.now();
      } else if (action === 'prepare') {
        const next = s.latest;
        if (!next || next.hash !== expect || next.hash === b.bankHash) throw Error('stale');
        const data = await this.source.download(next, signal, (phase) => {
          this.phase = phase;
        });
        this.phase = 'validate';
        const report = JSON.parse(data['holdout/report/latest.json'].toString()),
          binary = data['data/shared_detector.bin'];
        check(report.bank_sha256 === next.hash);
        const info = summarize(
          data['data/unified_bank.json'],
          data['data/unified_reference.jsonl'],
          report,
          next.commit,
          sha(binary),
        );
        check(Date.parse(info.build) > Date.parse(b.build));
        const p = { dir: randomUUID(), digest: info.digest, hash: '', build: info.build },
          dir = this.path(p);
        staging = p;
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, 'shared_detector.bin'), binary);
        await writeFile(join(dir, 'unified_bank.json'), JSON.stringify(manifest(info)));
        await writeFile(join(dir, 'public.json'), JSON.stringify(info));
        const candidate = await openBank(dir);
        this.phase = 'replay';
        await replay(candidate.detector, report, data['holdout/samples.jsonl'], info, signal);
        const saved = JSON.stringify(info);
        p.hash = sha(saved);
        await writeFile(join(dir, 'public.json'), saved);
        await this.load(p);
        s.prepared = p;
      } else {
        const apply = action === 'apply',
          p = apply ? s.prepared : s.previous;
        if (p === undefined || expect !== (p?.digest ?? (await bank()).digest)) throw Error('stale');
        if (apply && (!p || Date.parse(p.build) <= Date.parse(b.build))) throw Error('stale');
        this.phase = 'verify';
        const selected = await this.load(p);
        if (apply) check(selected.bankHash === s.latest?.hash);
        s.previous = this.fallback ? undefined : (s.current ?? null);
        s.current = p ?? undefined;
        delete s.prepared;
        // A short store lease prevents swaps in the middle of any scheduled/manual batch.
        const lock = randomUUID();
        this.store.reserve(lock, new Map(), true);
        try {
          delete s.failure;
          this.write(raw, s);
          this.cache = undefined;
        } finally {
          this.store.settle(lock);
        }
        return;
      }
      signal.throwIfAborted();
      delete s.failure;
      this.write(raw, s);
    } catch (e) {
      if (signal.aborted) throw Error('bank_network');
      const msg = publicError(e);
      if (!['busy', 'stale'].includes(msg)) {
        if (action === 'apply') delete s.prepared;
        s.failure =
          action === 'check'
            ? 'bank_network'
            : msg === 'bank_network' && !['validate', 'replay', 'verify'].includes(this.phase)
              ? msg
              : 'bank_invalid';
        this.write(raw, s);
        throw Error(s.failure);
      }
      throw Error(msg);
    } finally {
      if (!signal.aborted) for (const p of [...retired, staging]) await this.discard(p).catch(() => {});
      this.phase = '';
    }
  }
}
