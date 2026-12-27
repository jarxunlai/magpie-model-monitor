import { request as httpRequest } from 'node:http';
import { parseNumbers } from 'lmfpd-sdk';
import { createHmac, randomUUID } from 'node:crypto';

export type Wire = 'responses' | 'chat' | 'messages';
export type Model = { id: string; wire: Wire; levels: string[] };
export type Account = {
  ref: string;
  provider: string;
  kind: string;
  label: string;
  on: boolean;
  pin: string;
  user?: string;
  models: Model[];
  issue: string;
};
export type Choice = { ref: string; model: string; effort: string };
export type Target = { account: Account; model: Model; effort: string };
export type Evidence = {
  status: string;
  tries: number;
  model?: string;
  effort?: string;
  served?: string;
  ms?: number;
  http?: number;
  tokens?: number;
  inputTokens?: number;
  ttftMs?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  wireModel?: string;
  tier?: string;
  timeoutPhase?: string;
  conflict?: 'pin' | 'kind';
  providerKeyPin?: boolean;
};
export type Answer = { evidence: Evidence; text?: string };
export type Progress = {
  elapsed: number;
  phase: 'waiting' | 'stream' | 'route';
  numbers?: number;
  ttftMs?: number;
};
export type SampleOptions = { expected?: number; progress?: (value: Progress) => void };
export interface Gateway {
  catalog(): Promise<Account[]>;
  enable?(target: Account, admin: string): Promise<void>;
  ask(t: Target, prompt: string, limit: number, signal: AbortSignal, opts?: SampleOptions): Promise<Answer>;
}

const array = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const valid = (s: unknown): s is string =>
  typeof s === 'string' && s.length > 0 && s.length <= 400 && !/[\x00-\x1f\x7f]/.test(s);
const safeId = (s: unknown) =>
  valid(s) && /^[\w.\-/:+@]+$/.test(s) && !String(s).includes('@') ? s : undefined;
const routes: Record<Wire, string> = {
  responses: '/v1/responses',
  chat: '/v1/chat/completions',
  messages: '/v1/messages',
};
export const publicAccount = ({ pin, user, ...row }: Account) => row;

export function accounts(rows: any[], secret: Buffer): Account[] {
  const pins = new Set<string>(),
    duplicates = new Set<string>();
  for (const r of rows) {
    if (pins.has(r.pin)) duplicates.add(r.pin);
    pins.add(r.pin);
  }
  return rows.map((r, i) => {
    const { provider, kind, id, pin } = r;
    const ref = createHmac('sha256', secret)
      .update(JSON.stringify([provider, kind, id]))
      .digest('hex');
    const identity =
      valid(provider) &&
      !provider.includes('/') &&
      !['group', 'auto'].includes(provider) &&
      valid(id) &&
      typeof r.on === 'boolean' &&
      valid(pin) &&
      pin === provider + '/' + id &&
      ['key', 'account'].includes(kind);
    const models: Model[] = [];
    const names = new Set<string>();
    if (identity)
      for (const v of array(r.models)) {
        const name = typeof v === 'string' ? provider + '/' + v : v?.id;
        if (
          !valid(name) ||
          !name.startsWith(provider + '/') ||
          name.length <= provider.length + 1 ||
          names.has(name)
        )
          continue;
        const native = array(v?.native_endpoints);
        const wire: Wire =
          native.includes(routes.responses) || provider === 'codex'
            ? 'responses'
            : native.includes(routes.chat)
              ? 'chat'
              : native.includes(routes.messages) || provider === 'claude'
                ? 'messages'
                : 'chat';
        if (native.length && !native.includes(routes[wire])) continue;
        const levels =
          wire === 'messages' ? [] : array(v?.reasoning_levels).filter((x) => valid(x) && /^[\w-]+$/.test(x));
        names.add(name);
        models.push({ id: name, wire, levels });
      }
    const issue = !identity
      ? 'invalid_id'
      : duplicates.has(pin)
        ? 'duplicate_pin'
        : r.on !== true
          ? 'disabled'
          : !models.length
            ? 'no_models'
            : '';
    // Labels and account pins stay out of reports. A masked hint is only used in the picker.
    const name = typeof r.label === 'string' ? r.label.trim() : '';
    const clipped = Array.from(name.split('@')[0]);
    const hint = clipped.length > 3 && !name.startsWith('sk-') ? clipped[0] + '•••' + clipped.at(-1) : '';
    return {
      ref: issue === 'invalid_id' || issue === 'duplicate_pin' ? ref + '-' + i : ref,
      provider: valid(provider) ? provider : '?',
      kind,
      label: hint + ' #' + ref.slice(0, 8),
      on: r.on === true,
      pin: identity ? pin : '',
      user: identity && valid(r.user) ? r.user : undefined,
      models,
      issue,
    };
  });
}

export function resolveChoice(list: Account[], choice: Choice, offRef?: string): Target {
  const account = list.find((a) => a.ref === choice.ref);
  const model = account?.models.find((m) => m.id === choice.model);
  if (
    !account ||
    (offRef ? account.ref !== offRef || account.on || account.issue !== 'disabled' : !!account.issue) ||
    !model ||
    typeof choice.effort !== 'string' ||
    (choice.effort && !model.levels.includes(choice.effort))
  )
    throw Error('target_changed');
  return { account, model, effort: choice.effort };
}
export const signature = (t: Target) =>
  JSON.stringify([t.account.ref, t.account.on, t.account.pin, t.model.id, t.model.wire, t.effort]);

export function verify(t: Target, session: string, message: any): Evidence {
  const route = message?.route,
    tries = array(route?.tries),
    last = tries.at(-1);
  const base: Evidence = { status: 'unverified', tries: tries.length };
  if (
    message?.session !== session ||
    route?.done !== true ||
    !tries.length ||
    !last ||
    !/^[1-9]\d*$/.test(String(route.id))
  )
    return base;
  base.model = safeId(last.model);
  base.effort = safeId(last.effort);
  base.served = safeId(route.served);
  base.wireModel = safeId(last.wire);
  base.tier = safeId(last.tier_served ?? last.tier);
  if (tries.some((x) => x?.done !== true || !valid(x.account))) return base;
  if (tries.some((x) => x.account !== t.account.pin))
    return { ...base, status: 'wrong_account', conflict: 'pin' };
  // A direct API key can be described as a provider seat (Magpie 0.1.7325).
  // The stable account pin must still match on EVERY attempt, never match by provider alone.
  const providerKey = (x: any) =>
    t.account.kind === 'key' &&
    x.kind === 'provider' &&
    t.account.pin.startsWith(t.account.provider + '/') &&
    t.account.pin.length > t.account.provider.length + 1;
  if (tries.some((x) => x.kind !== t.account.kind && !providerKey(x)))
    return { ...base, status: 'wrong_account', conflict: 'kind' };
  if (tries.some(providerKey)) base.providerKeyPin = true;
  if (
    route.group ||
    route.asked !== t.model.id ||
    route.model !== t.model.id ||
    tries.some((x) => x.model !== t.model.id)
  )
    return { ...base, status: 'wrong_model' };
  if (
    route.error ||
    last.error ||
    last.fail ||
    !(route.status >= 200 && route.status < 300 && last.status >= 200 && last.status < 300)
  )
    return { ...base, status: 'route_failed' };
  if (
    t.effort &&
    ((route.asked_effort && route.asked_effort !== t.effort) || tries.some((x) => x.effort !== t.effort))
  )
    return { ...base, status: 'effort_changed' };
  const outgoing = base.wireModel ?? t.model.id.slice(t.account.provider.length + 1);
  // Only an explicit model name from the gateway or its wire mapping is admissible.
  if (
    route.served &&
    route.served !== outgoing &&
    route.served !== t.model.id &&
    route.served !== t.model.id.slice(t.account.provider.length + 1)
  )
    return { ...base, status: 'served_changed' };
  return { ...base, status: 'verified' };
}

function replyDecoder(wire: Wire) {
  let reasoning: number | undefined;
  let text = '',
    end = false,
    fail = false,
    input: number | undefined,
    output: number | undefined,
    total: number | undefined;
  const usage = (u: any) => {
    if (!u) return;
    const n = u.input_tokens ?? u.prompt_tokens;
    if (Number.isSafeInteger(n) && n >= 0)
      input =
        n +
        (wire === 'messages' ? (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) : 0);
    output = u.output_tokens ?? u.completion_tokens ?? output;
    total = u.total_tokens ?? total;
    reasoning =
      u.output_tokens_details?.reasoning_tokens ?? u.completion_tokens_details?.reasoning_tokens ?? reasoning;
  };
  const take = (e: any) => {
    if (
      e.error ||
      ['failed', 'incomplete', 'cancelled'].includes(e.status) ||
      ['error', 'response.failed', 'response.incomplete'].includes(e.type)
    )
      fail = true;
    usage(e.usage);
    usage(e.response?.usage);
    usage(e.message?.usage);
    if (wire === 'responses') {
      if (e.type === 'response.output_text.delta' || e.type === 'response.refusal.delta')
        text += e.delta || '';
      if (e.type === 'response.completed' || e.status === 'completed') {
        const v = e.response ?? e;
        if (v.status && v.status !== 'completed') fail = true;
        const full = array(v.output)
          .flatMap((m) => array(m?.content))
          .map((c) => c?.text || c?.refusal || '')
          .join('');
        text = full || v.output_text || text;
        end = true;
      }
    } else if (wire === 'chat') {
      const c = e.choices?.[0];
      text += c?.delta?.content ?? c?.message?.content ?? c?.message?.refusal ?? '';
      if (c?.finish_reason) {
        end = c.finish_reason === 'stop';
        if (!end) fail = true;
      }
    } else {
      if (e.type === 'content_block_start' && e.content_block?.type === 'text')
        text += e.content_block.text || '';
      if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') text += e.delta.text;
      if (e.type === 'message_stop') end = true;
      const reason = e.stop_reason ?? e.delta?.stop_reason;
      if (reason && !['end_turn', 'stop_sequence'].includes(reason)) fail = true;
      if (Array.isArray(e.content)) {
        text = e.content.map((c: any) => c.text || '').join('');
        end = !!reason;
      }
    }
  };
  let buf = '',
    json = false;
  function consume(line: string) {
    if (!line.startsWith('data:')) return;
    const d = line.slice(5).trim();
    if (d && d !== '[DONE]') take(JSON.parse(d));
  }
  function push(part: string) {
    buf += part;
    if (!json && buf.trimStart().startsWith('{')) json = true;
    if (!json) {
      const lines = buf.split('\n');
      buf = lines.pop()!;
      for (const line of lines) consume(line);
    }
    return text;
  }
  function finish() {
    if (json) take(JSON.parse(buf));
    else consume(buf);
    if (!end || fail) throw Error('incomplete');
    if (total === undefined && input !== undefined && output !== undefined) total = input + output;
    return {
      text: text.trim(),
      inputTokens: Number.isSafeInteger(input) ? input : undefined,
      tokens: Number.isSafeInteger(total) ? total : undefined,
      outputTokens: Number.isSafeInteger(output) ? output : undefined,
      reasoningTokens: Number.isSafeInteger(reasoning) ? reasoning : undefined,
    };
  }
  return { push, finish };
}
export function decodeReply(raw: string, wire: Wire) {
  const decoder = replyDecoder(wire);
  decoder.push(raw);
  return decoder.finish();
}

export const deadlines = { first: 90000, idle: 45000, total: 240000 };
export async function streamReply(r: Response, wire: Wire, signal: AbortSignal, onText: (s: string) => void) {
  const reader = r.body?.getReader();
  if (!reader) throw Error('empty');
  const decoder = replyDecoder(wire),
    utf8 = new TextDecoder();
  let bytes = 0,
    length = 0;
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4 * 1024 * 1024) throw Error('oversize');
      const content = decoder.push(utf8.decode(value, { stream: true }));
      if (content.length > length) {
        length = content.length;
        onText(content);
      }
    }
    decoder.push(utf8.decode());
    const result = decoder.finish();
    if (result.text.length) onText(result.text);
    return result;
  } catch (e) {
    cancel();
    throw e;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

async function bounded(r: Response, limit: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  const reader = r.body?.getReader();
  if (!reader) throw Error('empty');
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw Error('oversize');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

export class LocalGateway implements Gateway {
  private readonly root: string;
  constructor(
    private secret: Buffer,
    port = 3425,
    private timeouts = deadlines,
  ) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('bad_port');
    this.root = 'http://127.0.0.1:' + port;
  }
  private request(path: string, signal: AbortSignal, headers: Record<string, string> = {}, data?: object) {
    return fetch(this.root + path, {
      method: data ? 'POST' : 'GET',
      redirect: 'error',
      signal,
      headers: {
        Authorization: 'Bearer magpie-model-monitor',
        ...(data ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: data ? JSON.stringify(data) : undefined,
    });
  }
  async catalog() {
    const signal = AbortSignal.timeout(8000);
    const hello = await this.request('/api/hello', signal);
    if (!hello.ok || JSON.parse(await bounded(hello, 65536)).name !== 'magpie') throw Error('not_magpie');
    let r = await this.request('/v1/magpie/accounts?models=full', signal);
    if ([400, 404, 422].includes(r.status)) {
      await r.body?.cancel();
      r = await this.request('/v1/magpie/accounts?models=1', signal);
    }
    if (!r.ok) throw Error('catalog_unavailable');
    const data = JSON.parse(await bounded(r, 24 * 1024 * 1024)).data;
    if (!Array.isArray(data)) throw Error('bad_catalog');
    return accounts(data, this.secret);
  }
  // Magpie's management API is server-side only. Use a native loopback HTTP client,
  // no redirects, browser headers, persistent auth state, user-selected host or arbitrary path.
  private adminCall(path: 'providers' | 'keys/on' | 'login/on', admin: string, body?: object): Promise<any> {
    const payload = body ? Buffer.from(JSON.stringify(body)) : undefined;
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        this.root + '/v1/magpie/admin/' + path,
        {
          method: payload ? 'POST' : 'GET',
          agent: false,
          signal: AbortSignal.timeout(10000),
          headers: {
            Authorization: 'Bearer ' + admin,
            Accept: 'application/json',
            ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}),
          },
        },
        (res) => {
          let size = 0;
          const data: Buffer[] = [];
          res.on('error', () => reject(Error('enable_unconfirmed')));
          res.on('data', (chunk) => {
            size += chunk.length;
            if (size > 32 * 1024 * 1024) {
              res.destroy();
              reject(Error('enable_unconfirmed'));
              return;
            }
            if (!payload) data.push(chunk);
          });
          res.on('end', () => {
            if (res.statusCode === 401 || res.statusCode === 403) return reject(Error('admin_required'));
            if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300)
              return reject(Error('enable_failed'));
            try {
              resolve(payload ? {} : JSON.parse(Buffer.concat(data).toString('utf8')));
            } catch {
              reject(Error('enable_unconfirmed'));
            }
          });
        },
      );
      req.on('error', () => reject(Error('enable_unconfirmed')));
      req.end(payload);
    });
  }
  // Only called by the explicit, two-step decision handler. Never used by the probe transport.
  async enable(target: Account, admin: string) {
    if (!admin || admin.length > 4096 || /\s/.test(admin)) throw Error('admin_required');
    const providers = array((await this.adminCall('providers', admin)).providers);
    const matches = providers.filter((x) => x.id === target.provider);
    if (matches.length !== 1 || matches[0].off !== false) throw Error('provider_off');
    const p = matches[0];
    const list = await this.catalog();
    const found = list.filter((a) => a.ref === target.ref);
    if (found.length !== 1 || found[0].issue !== 'disabled' || found[0].pin !== target.pin)
      throw Error('target_changed');
    const a = found[0];
    let path: 'login/on' | 'keys/on', body: object;
    if (a.kind === 'key') {
      const id = a.pin.slice(a.provider.length + 1);
      const keys = array(p.keyList).filter((k) => k.id === id);
      if (keys.length !== 1 || keys[0].on !== false) throw Error('target_changed');
      path = 'keys/on';
      body = { id: a.provider, ref: id };
    } else {
      if (
        !a.user ||
        a.user !== target.user ||
        !valid(p.account?.agent) ||
        list.filter((x) => x.provider === a.provider && x.user?.toLowerCase() === a.user!.toLowerCase())
          .length !== 1
      )
        throw Error('target_changed');
      const logins = array(p.account.logins).filter(
        (x) => typeof x.user === 'string' && x.user.toLowerCase() === a.user!.toLowerCase(),
      );
      if (logins.length !== 1 || logins[0].on !== false) throw Error('target_changed');
      path = 'login/on';
      body = { agent: p.account.agent, user: a.user };
    }
    await this.adminCall(path, admin, body);
  }
  private async confirm(t: Target, session: string, signal: AbortSignal): Promise<Evidence> {
    const wait = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
    let after = '0';
    try {
      for (let i = 0; i < 12; i++) {
        const r = await this.request('/v1/magpie/route?session=' + session + '&wait=1&after=' + after, wait);
        if (!r.ok) {
          await r.body?.cancel();
          break;
        }
        const v = JSON.parse(await bounded(r, 1024 * 1024), ((
          k: string,
          x: unknown,
          ctx?: { source: string },
        ) => ((k === 'id' || k === 'seq') && typeof x === 'number' && ctx?.source ? ctx.source : x)) as any);
        if (v.session !== session || v.route?.done) return verify(t, session, v);
        if (/^\d+$/.test(v.seq)) after = v.seq;
        await new Promise((r) => setTimeout(r, 90));
      }
    } catch {
      /* no inference retry if only the route read failed */
    }
    return { status: 'unverified', tries: 0 };
  }
  async ask(
    t: Target,
    prompt: string,
    limit: number,
    stop: AbortSignal,
    opts: SampleOptions = {},
  ): Promise<Answer> {
    const session = 'mm-' + randomUUID(),
      start = Date.now(),
      controller = new AbortController();
    const signal = AbortSignal.any([stop, controller.signal]);
    let timeoutPhase: string | undefined,
      ttftMs: number | undefined,
      lastReport = 0;
    const fail = (phase: string) => {
      if (!signal.aborted) {
        timeoutPhase = phase;
        controller.abort();
      }
    };
    const hard = setTimeout(
      () => fail('total'),
      opts.expected ? this.timeouts.total : Math.min(120000, this.timeouts.total),
    );
    let idle = setTimeout(() => fail('first'), this.timeouts.first);
    const onText = (text: string) => {
      clearTimeout(idle);
      idle = setTimeout(() => fail('idle'), this.timeouts.idle);
      const now = Date.now();
      ttftMs ??= now - start;
      if (now - lastReport < 350) return;
      lastReport = now;
      opts.progress?.({
        elapsed: now - start,
        phase: 'stream',
        ttftMs,
        numbers: opts.expected ? parseNumbers(text.slice(0, 24000)).length : undefined,
      });
    };
    const { wire, id } = t.model;
    const common = { model: id, stream: true };
    const body =
      wire === 'responses'
        ? {
            ...common,
            input: [{ role: 'user', content: prompt }],
            store: false,
            max_output_tokens: limit,
            ...(t.effort ? { reasoning: { effort: t.effort } } : {}),
          }
        : {
            ...common,
            messages: [{ role: 'user', content: prompt }],
            max_tokens: limit,
            ...(wire === 'chat' ? { stream_options: { include_usage: true } } : {}),
            ...(t.effort ? { reasoning_effort: t.effort } : {}),
          };
    let http = 0,
      reply: ReturnType<typeof decodeReply> | undefined,
      error = '';
    try {
      const r = await this.request(
        routes[wire],
        signal,
        {
          'X-Magpie-Session': session,
          'X-Magpie-Account': encodeURIComponent(t.account.pin),
          Accept: 'text/event-stream',
          ...(wire === 'messages' ? { 'anthropic-version': '2023-06-01' } : {}),
        },
        body,
      );
      http = r.status;
      if (!r.ok) {
        error =
          ({ 401: 'auth', 403: 'auth', 404: 'missing', 429: 'limited' } as Record<number, string>)[http] ||
          'http_error';
        await r.body?.cancel();
      } else reply = await streamReply(r, wire, signal, onText);
    } catch {
      error = stop.aborted ? 'cancelled' : signal.aborted ? 'timeout' : http ? 'incomplete' : 'network';
    } finally {
      clearTimeout(hard);
      clearTimeout(idle);
    }
    const ms = Date.now() - start;
    opts.progress?.({ elapsed: ms, phase: 'route', ttftMs });
    const route =
      stop.aborted || !http ? { status: 'unverified', tries: 0 } : await this.confirm(t, session, stop);
    const status = ['wrong_account', 'wrong_model', 'served_changed'].includes(route.status)
      ? route.status
      : error || route.status;
    return {
      evidence: {
        ...route,
        ms,
        http,
        tokens: reply?.tokens,
        inputTokens: reply?.inputTokens,
        outputTokens: reply?.outputTokens,
        reasoningTokens: reply?.reasoningTokens,
        ttftMs,
        timeoutPhase,
        status,
      },
      text: status === 'verified' ? reply?.text : undefined,
    };
  }
}
