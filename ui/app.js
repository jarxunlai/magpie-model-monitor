'use strict';
const $ = (id) => document.getElementById(id);
const args = new URLSearchParams(location.hash.slice(1));
const token = args.get('token') || '';
try {
  history.replaceState(null, '', location.pathname);
} catch {}
document.documentElement.classList.toggle(
  'dark',
  args.get('dark') === '1' || (!args.has('dark') && matchMedia('(prefers-color-scheme: dark)').matches),
);
const title = {
  double: '双轮指纹',
  triple: '三轮指纹',
  deep: '综合复测',
  tokenizer: '分词器探测',
  route: '检查连接',
  quick: '能力快测',
  standard: '能力详测',
  fingerprint: '模型指纹',
  both: '指纹与快测',
};
const info = {
  double: '两组不同的数字题，分别评分，检查首选是否稳定。',
  triple: '三组独立数字题，逐轮列出候选。重复出现同一候选仍不能证明模型身份。',
  deep: '4 道能力题和 3 轮指纹共 13 次。逐项核实账号，分开显示两类证据。',
  tokenizer:
    '2 次基准与 10 次短文本探测。比较输入 Token 计数，只辅助核对分词器家族。服务不提供用量时提前停止。',
  route: '检查请求是否到达指定账号，不评估模型能力。',
  fingerprint: '用 3 道数字题查找最相似的模型，不能单独判断能力下降。',
  quick: '各测 1 道组合推理、排序、数据计算和 JSON 指令题。',
  standard: '四类题各测 2 次，记录同一账号的长期表现。',
  both: '先做 4 道能力题，再取 3 份指纹样本。两项单独判读。',
};
const costs = {
  double: 6,
  triple: 9,
  deep: 13,
  tokenizer: 12,
  route: 1,
  fingerprint: 3,
  quick: 4,
  standard: 8,
  both: 7,
};
const status = {
  bank_invalid: '数据校验或回放未通过，已保留当前参考库。',
  bank_network: '无法下载完整的官方数据，现有参考库仍可用。',
  bank_storage: '无法保存参考库。请检查本机存储空间。',
  shared: '仅匹配到共用指纹',
  unstable: '各轮首选不同',
  conditions_changed: '各轮路由条件有变化',
  consistent: '分词器与声明相符',
  inconsistent: '分词器与声明有差异',
  uncertain: '分词器证据不足',
  unpublished: '缺少可验证的分词器声明',
  no_usage: '缺少输入用量',
  drift: '前后基准不一致',
  usage: '已读取用量',
  bad_time: '请选择未来的本地日期、时间和有效星期。',
  too_many: '计划数量已达到上限，请先清理旧计划',
  stale: '操作已过期或有更新的检测结果，请刷新后再确认',
  single_off: '关闭账号只允许单独检测',
  confirm_off: '请单独确认关闭账号的检测授权',
  admin_required: '需要有本机管理权限的 Magpie 网关密钥。也可到供应商页手动启用。',
  enable_failed: '宿主拒绝启用。请到供应商页核实，不会自动重试。',
  enable_unconfirmed: '尚未核实是否已启用，请先刷新账号或检查供应商页面。',
  provider_off: '供应商本身已关闭或不可用，本插件不会打开整个供应商。',
  duplicate_schedule: '相同计划已存在',
  claimed: '等待执行核实',
  missed: '错过时段，已跳过',
  trend: '多类能力下降',
  misses: '有题目未通过',
  switch_changed: '开关变化或状态未知',
  keep: '已选择保持关闭',
  acknowledge: '已确认记录',
  enabled: '已由用户启用',

  invalid_id: '缺少标识',
  duplicate_pin: '重复标识',
  disabled: '已关闭',
  no_models: '无适配模型',
  ready: '可检测',
  queued: '排队中',
  checking: '检查目录',
  sending: '采样中',
  running: '检测中',
  external: '另一进程执行中或等待恢复',
  partial: '部分完成',
  done: '完成',
  cancelled: '已取消',
  skipped: '已跳过',
  failed: '执行失败',
  interrupted: '运行中断',
  unknown_delivery: '请求可能已发出，结果未知',
  wrong_account: '账号未核实',
  served_changed: '上游返回的模型名与目标不符',
  wrong_model: '模型不符',
  unverified: '归属未核实',
  effort_changed: '档位未核实',
  route_failed: '路由失败',
  verified: '已核实',
  target_changed: '账号或模型有变化，请重新预览',
  correct: '回答正确',
  wrong: '回答错误',
  format: '格式不符',
  sample: '样本已收集',
  empty: '空回答',
  short_sample: '有效数字不足',
  limited: '限流或冷却',
  missing: '目标不可用',
  network: '网关连接失败',
  auth: '访问受限',
  http_error: '请求失败',
  incomplete: '响应不完整',
  timeout: '超时',
  insufficient: '证据不足',
  atypical: '序列异常',
  out_of_bank: '目标未收录',
  ambiguous: '候选接近',
  match: '库内候选一致',
  different: '库内候选不一致',
  expired: '计划已使用或过期，请重新预览',
  busy: '请等待正在执行的批次结束',
  bank_unavailable: '指纹库不可用，请先运行 npm run build',
  unavailable: '服务暂不可用，请检查网关和本地服务',
  pairing: '未配对，请从 Magpie 或启动时的完整地址打开',
  catalog_unavailable: '无法读取账号目录',
  not_magpie: '本机地址并非 Magpie 网关',
};
const positive = new Set(['ready', 'usage', 'consistent', 'done', 'verified', 'correct', 'sample', 'match']);
const neutral = new Set(['queued', 'checking', 'sending', 'running', 'disabled', 'skipped', 'cancelled']);
function el(tag, txt, cl) {
  const e = document.createElement(tag);
  if (txt !== undefined) e.textContent = txt;
  if (cl) e.className = cl;
  return e;
}
const pill = (v) =>
  el('span', status[v] || v, 'tag ' + (positive.has(v) ? '' : neutral.has(v) ? 'neutral' : 'warn'));
const btn = (s, f) => {
  const b = el('button', s);
  b.onclick = () => safely(f);
  return b;
};

const svgPaths = {
  tokenizer: 'M4 5h16M4 12h7M4 19h16M15 9v6M19 9v6',
  reset: 'M19 10a7.5 7.5 0 1 0 .1 5M19 4v6h-6',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0M15 15l6 6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 6v6l4 2',
  arrow: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12M18 6L6 18',
  route: 'M5 15a4 4 0 0 1 4-4h6a3 3 0 0 0 0-6h-3M15 2l-3 3 3 3M5 15a3 3 0 1 1 0 6 3 3 0 0 1 0-6',
  fingerprint:
    'M4 12a8 8 0 1 1 16 0v4M4 16v-1M7 19c1-2 1-4 1-7a4 4 0 0 1 8 0c0 5 1 7 1 7M12 12c0 4-.3 7-1.5 9M14 18l.5 3',
  quick: 'M3 12h4l3-8 4 16 3-8h4',
  standard: 'M4 5h16v14H4zM8 10h8M8 14h5',
  both: 'M3 8l9-5 9 5-9 5-9-5M3 12l9 5 9-5M3 16l9 5 9-5',
  check: 'M4 12l5 5L20 6',
  warn: 'M12 4L2 20h20L12 4M12 10v4M12 17v.2',
  plus: 'M12 4v16M4 12h16',
  folder: 'M3 6h7l2 2h9v12H3zM6 13h12',
  history: 'M4 12a8 8 0 1 0 2-5L3 10m0-6v6h6m3-2v5l3 2',
  book: 'M12 6C9 4 6 4 3 5v13c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1v13',
  send: 'M5 4l15 8-15 8V4Z',
  down: 'M5 9l7 7 7-7',
  download: 'M5 15v5h14v-5M12 4v11M7 10l5 5 5-5',
};
function icon(name, size = 16) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({
    viewBox: '0 0 24 24',
    width: size,
    height: size,
    'aria-hidden': 'true',
    stroke: 'currentColor',
    fill: 'none',
    'stroke-width': '1.7',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  }))
    svg.setAttribute(k, v);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', svgPaths[name]);
  svg.append(path);
  return svg;
}
function group(cl, ...children) {
  const x = el('div', undefined, cl);
  x.append(...children.filter((v) => v != null));
  return x;
}
function action(label, fn, cl = '', symbol) {
  const b = btn(label, fn);
  b.className = cl;
  if (symbol) b.prepend(icon(symbol, 15));
  return b;
}
function labeledButton(label, symbol, fn) {
  const b = action('', fn, 'icon', symbol);
  b.title = label;
  b.setAttribute('aria-label', label);
  return b;
}
function options(items, value, label) {
  const s = el('select');
  s.setAttribute('aria-label', label);
  for (const [key, name] of items) s.add(new Option(name, key));
  s.value = value;
  return s;
}
function checkbox(label, checked = false) {
  const x = el('label', undefined, 'check'),
    c = el('input');
  c.type = 'checkbox';
  c.checked = checked;
  x.append(c, label);
  return [x, c];
}
function field(label, control) {
  const x = el('label', label, 'field');
  x.append(control);
  return x;
}
function note(t) {
  return el('p', t, 'small');
}
function selected(node, yes) {
  node.setAttribute('aria-pressed', String(yes));
}
function notice(msg = '') {
  const bar = $('notice');
  bar.hidden = !msg;
  bar.textContent = msg;
}
let dismiss;
function toast(msg) {
  $('toast').hidden = false;
  $('toast').textContent = msg;
  clearTimeout(dismiss);
  dismiss = setTimeout(() => ($('toast').hidden = true), 4000);
}
function problem(msg) {
  if ($('veil').hidden) notice(msg);
  else {
    $('error').textContent = msg;
    $('error').hidden = false;
  }
}
async function safely(fn) {
  try {
    await fn();
  } catch (e) {
    problem(status[e.message] || '操作没有完成，请刷新后重试。');
  }
}
async function api(path, payload) {
  const response = await fetch('api/' + path, {
    method: payload ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  return data;
}

let tab = 'accounts',
  accounts = [],
  runs = [],
  jobs = [],
  zone = '',
  bank,
  used = 0,
  demo = false,
  filter = 'all',
  bulk = false,
  busy = false;
let planBulk = false;
const picks = new Set(),
  logos = new Map(),
  prefs = new Map();
const find = (ref) => accounts.find((a) => a.ref === ref);
const accountLabel = (ref) => find(ref)?.label || '#' + ref.slice(0, 8);
const short = (id) => id.slice(id.indexOf('/') + 1);
const fmt = (t) =>
  new Date(t).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
const num = (n) => (n == null ? '—' : n.toLocaleString('zh-CN'));
const percent = (n) =>
  n == null ? '无校准分' : n > 0.9999 ? '>99.99%' : n < 0.0001 ? '<0.01%' : (n * 100).toFixed(2) + '%';
const active = (r) => ['running', 'external'].includes(r.state);
const pending = (row) => !!row.flags?.length && !row.decision;
const recent = (ref) => {
  for (const r of runs) {
    const row = r.rows.find((x) => x.ref === ref);
    if (row) return { r, row };
  }
};
const refs = new Map();
function paint(t) {
  if (!t) return;
  if (typeof t.dark === 'boolean') document.documentElement.classList.toggle('dark', t.dark);
  for (const n of [
    'bg',
    'card',
    'fg',
    'fg-2',
    'muted',
    'faint',
    'line',
    'accent',
    'accent-soft',
    'accent-fg',
    'green',
    'red',
    'amber',
  ]) {
    const value = t.tokens?.[n];
    if (typeof value === 'string' && value.length < 90 && CSS.supports('color', value))
      document.documentElement.style.setProperty('--' + n, value);
  }
}
try {
  paint({ tokens: JSON.parse(args.get('palette')) });
} catch {}
window.addEventListener('message', (e) => {
  if (e.source !== parent || parent === window || e.data?.magpie !== 1) return;
  if (e.data.event === 'theme') paint(e.data.data);
  const cb = refs.get(e.data.id);
  if (cb) {
    refs.delete(e.data.id);
    cb(e.data.result);
  }
});
function bridge(method, params, cb) {
  if (parent === window) return;
  const id = 'mm-' + Math.random().toString(36).slice(2);
  if (cb) refs.set(id, cb);
  parent.postMessage({ magpie: 1, id, method, params }, '*');
}
function provider(id) {
  return (
    logos.get(id)?.name ||
    {
      codex: 'Codex',
      claude: 'Claude',
      'workbuddy-ai': 'WorkBuddy',
      'google-vertex': 'Google Vertex AI',
      anthropic: 'Anthropic',
      deepseek: 'DeepSeek',
    }[id] ||
    id
  );
}
function avatar(a) {
  const item = logos.get(a.provider),
    v = item?.icon;
  const src = typeof v === 'string' ? v : v?.src || v?.data || v?.url;
  const box = el('span', undefined, 'logo c' + (a.provider.charCodeAt(0) % 6));
  if (typeof src === 'string' && /^data:image\/(svg\+xml|png|webp|jpeg|gif)[;,]/.test(src)) {
    const img = el('img');
    img.alt = '';
    if (v?.mono) img.className = 'mono';
    img.src = src;
    img.onerror = () => box.replaceChildren(provider(a.provider).slice(0, 1).toUpperCase());
    box.append(img);
  } else box.textContent = provider(a.provider).slice(0, 1).toUpperCase();
  return box;
}
function identity(a) {
  return group(
    'identity',
    avatar(a),
    group(
      'stack',
      el('strong', provider(a.provider)),
      el('small', (a.kind === 'key' ? 'API 密钥' : '登录账号') + ' · ' + a.label),
    ),
  );
}
let sheetId = 0,
  focus,
  lock = false;
function openSheet(name, wide = false) {
  if ($('veil').hidden) focus = document.activeElement;
  $('sheetTitle').textContent = name;
  $('sheet').className = wide ? 'wide' : '';
  $('content').inert = false;
  $('error').hidden = true;
  $('actions').replaceChildren();
  $('content').replaceChildren();
  $('content').scrollTop = 0;
  $('veil').hidden = false;
  $('main').inert = true;
  document.body.classList.add('modalOpen');
  $('close').focus();
  return ++sheetId;
}
function closeSheet() {
  if (lock) return;
  sheetId++;
  $('veil').hidden = true;
  $('main').inert = false;
  document.body.classList.remove('modalOpen');
  $('content').replaceChildren();
  $('actions').replaceChildren();
  if (focus?.isConnected) focus.focus({ preventScroll: true });
}
$('veil').onclick = (e) => {
  if (e.target === $('veil')) closeSheet();
};
$('close').onclick = closeSheet;
$('close').append(icon('close'));
document.addEventListener('keydown', (e) => {
  if ($('veil').hidden) return;
  if (e.key === 'Escape') closeSheet();
  if (e.key === 'Tab') {
    const els = [...$('sheet').querySelectorAll('input,select,button,summary,a')].filter(
      (x) => !x.disabled && x.getClientRects().length,
    );
    if (e.shiftKey && document.activeElement === els[0]) {
      els.at(-1)?.focus();
      e.preventDefault();
    } else if (!e.shiftKey && document.activeElement === els.at(-1)) {
      els[0]?.focus();
      e.preventDefault();
    }
  }
});
function go(key) {
  if (lock) return;
  closeSheet();
  tab = key;
  notice();
  bulk = false;
  planBulk = false;
  picks.clear();
  for (const b of document.querySelectorAll('nav button')) selected(b, b.dataset.tab === tab);
  for (const section of document.querySelectorAll('main .tab')) section.hidden = section.id !== tab;
  draw();
  window.scrollTo(0, 0);
}
$('refresh').append(icon('reset'));
$('refresh').onclick = () => safely(() => reload(true));
for (const b of document.querySelectorAll('nav button')) b.onclick = () => go(b.dataset.tab);
$('sources').onclick = () => {
  libTab = 'quality';
  go('library');
};
for (const s of document.querySelectorAll('label.search')) s.prepend(icon('search', 14));

function problemFor(row) {
  const item = row.items.find((i) => i.evidence && i.evidence.status !== 'verified');
  if (!item) return '';
  if (item.state === 'wrong_account') {
    if (item.evidence.conflict === 'pin') return '账号标识不同，未计分';
    if (item.evidence.conflict === 'kind') return '账号类型未核实';
    return '旧版未核实账号';
  }
  return status[item.state] || '请求未完成';
}
function result(row) {
  const failed = problemFor(row);
  if (failed) return [failed, 'warn'];
  if (row.state === 'running' || row.state === 'queued') return [status[row.state], 'info'];
  if (['interrupted', 'cancelled'].includes(row.state)) return [status[row.state], 'muted'];
  const q = row.items.filter((i) => i.id.startsWith('Q') && i.evidence?.status === 'verified');
  if (row.tokenCheck)
    return [status[row.tokenCheck.status], row.tokenCheck.status === 'consistent' ? 'good' : 'warn'];
  const v = row.consensus || verdict(row.fp);
  if (v === 'different')
    return [
      (row.fpRounds ? '多轮均更像 ' : '指纹更像 ') + candidateName(row.fp, row.fp.top[0]?.model),
      'warn',
    ];
  if (v && v !== 'match') return [status[v] || '待复核', 'warn'];
  if (row.state === 'partial') return ['部分完成，请查看详情', 'warn'];
  if (row.trend?.warning) return ['近期表现下降', 'warn'];

  if (q.length) {
    const pass = q.filter((i) => i.state === 'correct').length;
    return [
      '能力题 ' + pass + '/' + q.length + (row.fp ? ' · 指纹相符' : ''),
      pass === q.length ? 'good' : 'warn',
    ];
  }
  if (row.fp) return [row.fpRounds ? row.fpRounds.length + ' 轮首选一致' : '指纹相符', 'good'];
  return row.items[0]?.evidence?.status === 'verified' ? ['账号已核实', 'good'] : ['未完成', 'muted'];
}
function outcome(row) {
  const [label, tone] = result(row);
  const x = el('span', label, 'signal ' + tone);
  x.title = label;
  return x;
}
function renderAccounts() {
  const list = $('accountRows'),
    q = $('search').value.trim().toLowerCase(),
    state = $('stateFilter').value;
  const visible = accounts.filter((a) => {
    if ($('supplier').value && a.provider !== $('supplier').value) return false;
    if (
      (state === 'on' && !a.on) ||
      (state === 'off' && a.on) ||
      (state === 'pending' && !runs.some((r) => r.rows.some((row) => row.ref === a.ref && pending(row))))
    )
      return false;
    return [a.label, a.provider, provider(a.provider), ...a.models.map((m) => m.id)].some((t) =>
      t.toLowerCase().includes(q),
    );
  });
  const enabled = visible.filter((a) => !a.issue),
    can = enabled.map((a) => a.ref);
  list.replaceChildren();
  $('multi').textContent = bulk ? '退出批量' : '批量检测';
  const head = group(
    'grid tableHead',
    el('span', '供应商 / 账号'),
    el('span', '状态'),
    el('span', '上次检测的模型'),
    el('span', '最近结果'),
    el('span', '操作'),
  );
  if (bulk) {
    const [label, box] = checkbox('全选当前可用账号', can.length > 0 && can.every((id) => picks.has(id)));
    box.indeterminate = !box.checked && can.some((id) => picks.has(id));
    box.disabled = !can.length;
    box.onchange = () => {
      for (const id of can) box.checked ? picks.add(id) : picks.delete(id);
      renderAccounts();
    };
    head.firstChild.replaceChildren(label);
  }
  const box = group('box accounts', head);
  for (const a of visible) {
    const last = recent(a.ref),
      actionBox = group('row actions'),
      name = identity(a);
    if (bulk) {
      const c = el('input');
      c.type = 'checkbox';
      c.checked = picks.has(a.ref);
      c.disabled = !!a.issue;
      c.setAttribute('aria-label', '选择 ' + provider(a.provider) + ' ' + a.label);
      c.onchange = () => {
        c.checked ? picks.add(a.ref) : picks.delete(a.ref);
        renderAccounts();
      };
      name.prepend(c);
    }
    const model = last ? short(last.row.model) : '—';
    const modelBox = group(
      'stack mdl',
      el('span', model),
      el(
        'small',
        last ? (last.row.effort || '默认档位') + ' · ' + fmt(last.r.at) : a.models.length + ' 个可选模型',
      ),
    );
    modelBox.title = model;
    const resultBox = group('resultCell');
    if (last) {
      const history = action('', () => details(last.r, last.row), 'resultlink');
      history.append(outcome(last.row), icon('arrow', 12));
      history.title = '查看上次记录';
      resultBox.append(history);
    } else resultBox.append(el('span', '未检测', 'muted'));
    const ready = (!a.issue || a.issue === 'disabled') && a.models.length;
    if (ready && !bulk) {
      const run = action(a.on ? '检测' : '单独检测', () => begin([a]), 'link');
      run.disabled = busy;
      const clock = action('定时', () => begin([a], true), 'link', 'clock');
      actionBox.append(run, clock);
    } else if (!ready) actionBox.append(note(status[a.issue] || '暂无模型'));
    else actionBox.append(note(a.on ? '' : '仅可单独检测'));
    const line = group(
      'grid accountRow' + (picks.has(a.ref) ? ' picked' : ''),
      name,
      el('span', a.on ? '已启用' : '已关闭', 'state ' + (a.on ? 'on' : '')),
      modelBox,
      resultBox,
      actionBox,
    );
    box.append(line);
  }
  if (!visible.length)
    box.append(
      empty(
        'search',
        accounts.length ? '没有匹配的账号' : '当前网关没有可见账号',
        accounts.length ? '换一个搜索词或清除筛选。' : '请检查 Magpie 网关的连接与供应商配置。',
      ),
    );
  list.append(box);
  $('caption').textContent =
    '显示 ' +
    visible.length +
    ' / ' +
    accounts.length +
    ' 个账号　·　已关闭的账号只接受单独检测，不改变开关。';
  $('batch').hidden = !bulk;
  if (bulk) {
    const groupA = accounts.filter((a) => picks.has(a.ref) && !a.issue);
    const next = action(planBulk ? '设置定时任务' : '设置检测', () => begin(groupA, planBulk), 'primary');
    next.disabled = !groupA.length;
    const hidden = groupA.filter((a) => !can.includes(a.ref)).length;
    $('batch').replaceChildren(
      el(
        'strong',
        '已选 ' + groupA.length + ' 个账号' + (hidden ? '，其中 ' + hidden + ' 个不在筛选结果中' : ''),
      ),
      group(
        'row',
        action('取消', () => {
          $('multi').click();
        }),
        next,
      ),
    );
  }
}
$('multi').onclick = () => {
  bulk = !bulk;
  planBulk = false;
  picks.clear();
  renderAccounts();
};
$('supplier').onchange = $('stateFilter').onchange = $('search').oninput = renderAccounts;
function empty(symbol, h, t, button) {
  return group('empty', icon(symbol, 26), el('strong', h), note(t), button);
}
function selectAccounts() {
  openSheet('新建定时任务');
  $('content').append(note('先选要检测的账号。关闭账号会保持关闭。'));
  const list = group('box chooser');
  for (const a of accounts) {
    const b = action('', () => begin([a], true), 'choose');
    b.disabled = !a.models.length || !['', 'disabled'].includes(a.issue);
    b.append(identity(a), el('span', a.on ? '已启用' : '已关闭', 'muted'), icon('arrow', 14));
    list.append(b);
  }
  $('content').append(
    list,
    action(
      '为多个已启用账号定时检测',
      () => {
        go('accounts');
        bulk = true;
        planBulk = true;
        renderAccounts();
        toast('勾选需要定时检测的账号。');
      },
      'link',
    ),
  );
}
$('newPlan').onclick = selectAccounts;
const dayNames = ['日', '一', '二', '三', '四', '五', '六'];
function timeEditor(timer) {
  const form = group('times');
  const type = options(
    [
      ['once', '指定日期一次'],
      ['daily', '每天'],
      ['weekly', '每周指定日'],
    ],
    timer?.date ? 'once' : timer?.days?.length === 7 ? 'daily' : timer ? 'weekly' : 'daily',
    '频率',
  );
  const date = el('input'),
    at = el('input');
  date.type = 'date';
  at.type = 'time';
  const now = new Date();
  const dateStr = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  date.min = dateStr;
  date.value = timer?.date || dateStr;
  at.value = timer?.time || '09:00';
  const df = field('日期', date),
    days = group('row weekdays');
  for (const i of [1, 2, 3, 4, 5, 6, 0]) {
    const [label, c] = checkbox('周' + dayNames[i], timer?.days?.includes(i) ?? (i !== 0 && i !== 6));
    c.value = String(i);
    days.append(label);
  }
  const update = () => {
    df.hidden = type.value !== 'once';
    days.hidden = type.value !== 'weekly';
  };
  type.onchange = update;
  update();
  form.append(
    group('row fields', field('频率', type), df, field('时间', at)),
    days,
    note(zone + ' · 仅 Magpie 运行时执行，错过不补发。'),
  );
  return {
    form,
    get() {
      const time = at.value;
      if (!time) throw Error('bad_time');
      if (type.value === 'once') {
        if (!date.value || new Date(date.value + 'T' + time).getTime() <= Date.now()) throw Error('bad_time');
        return { date: date.value, time };
      }
      const selected =
        type.value === 'daily'
          ? [0, 1, 2, 3, 4, 5, 6]
          : [...days.querySelectorAll('input:checked')].map((x) => Number(x.value));
      if (!selected.length) throw Error('bad_time');
      return { days: selected, time };
    },
  };
}
function reference(id) {
  const name = short(id).toLowerCase(),
    entries = bank?.entries || [];
  return (
    entries.find((m) => m.id === name || m.shared?.includes(name)) ||
    entries.find((m) => m.id === name.replace(/^(claude-(?:opus|sonnet|haiku|fable)-\d+)-(\d+)$/, '$1.$2'))
  );
}
function begin(people, timed = false, again = null) {
  if (!people.length) throw Error('bad_plan');
  const id = openSheet(
    people.length === 1 ? (timed ? '新建定时任务' : '检测账号') : '批量检测 · ' + people.length + ' 个账号',
  );
  const section = $('content');
  section.inert = false;
  const off = people.length === 1 && !people[0].on;

  let mode = again?.mode || 'quick',
    items = [],
    version = 0,
    plan = null,
    debounce;
  const delay = timeEditor(),
    schedule = delay.form;
  const nowBtn = action('立即检测', () => when(false)),
    laterBtn = action('定时检测', () => when(true));
  const buttons = group('seg', nowBtn, laterBtn);
  const [ack, check] = checkbox('我确认使用这个关闭账号的额度，检测不会启用它。');
  ack.classList.add('attention');
  const hints = note(''),
    total = group('stack totals'),
    dispatch = action('获取计划…', execute, 'primary');
  const cancel = action('取消', closeSheet);
  const configs = group('targets');
  for (const a of people) {
    const row = again?.row || prefs.get(a.ref) || recent(a.ref)?.row;
    let initial = a.models.find((m) => m.id === row?.model) || a.models[0];
    if (!initial || (again && initial.id !== again.row.model)) throw Error('target_changed');
    const model = options(
      a.models.map((m) => [m.id, short(m.id)]),
      initial.id,
      '模型 ' + a.label,
    );
    const effort = el('select'),
      alt = el('select');
    const target = { a, model, effort, alt };
    function setModel(first) {
      const m = a.models.find((v) => v.id === model.value);
      effort.replaceChildren(new Option('默认', ''));
      alt.replaceChildren(new Option('不对照', ''));
      for (const level of m.levels) {
        effort.add(new Option(level, level));
        alt.add(new Option(level, level));
      }
      if (first && row?.effort && m.levels.includes(row.effort)) effort.value = row.effort;
      if (first && again && row?.effort !== effort.value) throw Error('target_changed');
      effort.disabled = !m.levels.length;
      alt.parentNode.hidden = off || !m.levels.length;
      for (const o of alt.options) o.disabled = !!o.value && o.value === effort.value;
    }
    const chip = group(
      'strip',
      identity(a),
      el('small', (a.on ? '已启用' : '已关闭') + ' · 本账号今日请求 ' + num(a.used) + ' 次'),
    );
    const wrap = group(
      'target',
      chip,
      group('row fields', field('模型', model), field('推理档位', effort), field('对照档位', alt)),
    );
    if (a.models.length > 10) {
      const search = el('input');
      search.type = 'search';
      search.placeholder = '搜索 ' + a.models.length + ' 个型号';
      search.setAttribute('aria-label', '搜索模型 ' + a.label);
      const finder = group('row modelFinder', icon('search', 14), search);
      const panel = group('modelList');
      panel.hidden = true;
      const area = group('finder', finder, panel);
      chip.insertAdjacentElement('afterend', area);
      const hide = () => {
        panel.hidden = true;
        search.value = '';
      };
      function filterChoices() {
        panel.replaceChildren();
        panel.hidden = false;
        const q = search.value.trim().toLowerCase();
        const list = a.models.filter((v) => short(v.id).toLowerCase().includes(q));
        if (!list.length) panel.append(note('无匹配型号，当前选择未改变。'));
        for (const m of list) {
          const choice = action(
            '',
            () => {
              model.value = m.id;
              model.onchange();
              hide();
              model.focus();
            },
            'choice',
          );
          choice.append(el('span', short(m.id)), el('small', coverageLabel(reference(m.id))));
          panel.append(choice);
        }
      }
      search.oninput = search.onfocus = filterChoices;
      area.onfocusout = (e) => {
        if (!area.contains(e.relatedTarget)) hide();
      };
      search.onkeydown = (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          hide();
          model.focus();
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          panel.querySelector('button')?.click();
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          panel.querySelector('button')?.focus();
        }
      };
    }
    configs.append(wrap);
    items.push(target);
    setModel(true);
    model.onchange = () => {
      setModel(false);
      estimate();
    };
    effort.onchange = () => {
      if (alt.value === effort.value) alt.value = '';
      for (const o of alt.options) o.disabled = !!o.value && o.value === effort.value;
      estimate();
    };
    alt.onchange = estimate;
  }
  section.append(configs, el('h3', '检测内容'));
  const choices = group('choices');
  for (const key of ['quick', 'fingerprint', 'both', 'standard', 'route', 'tokenizer']) {
    const b = action(
      '',
      () => {
        mode = key;
        estimate();
      },
      'mode',
    );
    b.dataset.mode = key;
    b.append(icon(key, 17), el('span', title[key]), el('small', costs[key] + ' 次'));
    choices.append(b);
  }
  const explanation = note(''),
    selectionSummary = group('selectionSummary');
  const modeBase = () =>
    ['double', 'triple'].includes(mode) ? 'fingerprint' : mode === 'deep' ? 'both' : mode;
  const roundChoices = group('seg'),
    roundRow = group('row roundRow', el('strong', '指纹轮数'), roundChoices);
  function roundControls() {
    const base = modeBase();
    roundRow.hidden = !['both', 'fingerprint'].includes(base);
    if (roundRow.hidden) return;
    roundChoices.replaceChildren();
    for (const [key, n] of base === 'both'
      ? [
          ['both', 1],
          ['deep', 3],
        ]
      : [
          ['fingerprint', 1],
          ['double', 2],
          ['triple', 3],
        ]) {
      const b = action(n + ' 轮 · ' + costs[key] + ' 次', () => {
        mode = key;
        estimate();
      });
      selected(b, key === mode);
      roundChoices.append(b);
    }
  }
  section.append(
    choices,
    roundRow,
    explanation,
    selectionSummary,
    group('strip execution', el('h3', '执行时间'), buttons),
    schedule,
  );
  if (off) section.append(ack);
  section.append(hints);
  $('actions').append(total, group('row', cancel, dispatch));
  function collect() {
    return items.flatMap(({ a, model, effort, alt }) => {
      const x = { ref: a.ref, model: model.value, effort: effort.value };
      return alt.value ? [x, { ...x, effort: alt.value }] : [x];
    });
  }
  function when(enabled) {
    timed = enabled;
    check.checked = false;
    selected(nowBtn, !timed);
    selected(laterBtn, timed);
    schedule.hidden = !timed;
    if (off)
      ack.lastChild.textContent = timed
        ? '仅授权此计划定时使用关闭账号的额度，不打开开关。'
        : '仅授权本次使用关闭账号的额度，不打开开关。';
    update();
  }
  function update() {
    const x = collect(),
      n = costs[mode] * x.length;
    const wantsFP = ['both', 'fingerprint'].includes(modeBase());
    selectionSummary.hidden = !wantsFP;
    if (wantsFP)
      selectionSummary.replaceChildren(
        ...x.map((c) => {
          const e = reference(c.model);
          return group(
            'stack',
            el('span', short(c.model) + ' · ' + coverageLabel(e)),
            note(
              e
                ? effortNote(e, c.effort) +
                    (e.shared?.length ? ' · ' + e.shared.join(' 和 ') + ' 无法区分' : '')
                : '建议改选能力快测。未收录型号只显示近似候选。',
            ),
          );
        }),
      );
    const unavailable = wantsFP && !bank,
      unknown = wantsFP && bank ? x.filter((c) => !reference(c.model)).length : 0;
    const reason = unavailable ? 'bank_unavailable' : !timed && busy ? 'busy' : '';
    hints.textContent = reason
      ? status[reason]
      : unknown
        ? unknown + ' 个目标未收录，只能查看相似候选，无法判断相符。'
        : timed
          ? '到时自动发送请求，将消耗所选账号额度。'
          : '仅在点击开始后发送请求，将消耗所选账号额度。';
    hints.className = 'small costNote' + (reason || unknown ? ' warning' : '');
    total.replaceChildren(
      el('strong', n + ' 次请求' + (timed ? ' / 批' : '')),
      note(x.length + ' 个目标 · 每个 ' + costs[mode] + ' 次'),
    );
    if (plan) {
      total.title = '输出上限合计 ' + num(plan.maxOutput) + ' tokens，费用以供应商为准';
      if (!unknown && !reason) hints.textContent += ' 输出上限合计 ' + num(plan.maxOutput) + ' tokens。';
    }
    dispatch.textContent = timed ? '保存并开启计划' : '开始检测';
    dispatch.disabled = !plan || !!reason || (off && !check.checked) || lock;
  }
  function estimate() {
    check.checked = false;
    plan = null;
    total.removeAttribute('title');
    const count = ++version;
    clearTimeout(debounce);
    $('error').hidden = true;
    roundControls();
    for (const b of choices.children) {
      const on = b.dataset.mode === modeBase();
      selected(b, on);
      b.lastChild.textContent = costs[on ? mode : b.dataset.mode] + ' 次';
      b.children[1].textContent = on ? title[mode] : title[b.dataset.mode];
    }
    explanation.textContent = info[mode];
    update();
    debounce = setTimeout(async () => {
      if (id !== sheetId) return;
      try {
        const draft = await api('plan', {
          mode,
          choices: collect(),
          offRef: off ? people[0].ref : undefined,
        });
        if (id !== sheetId || version !== count) return;
        plan = draft;
        update();
      } catch (e) {
        if (id === sheetId && version === count) problem(status[e.message] || status.unavailable);
      }
    }, 120);
  }
  check.onchange = update;
  async function execute() {
    if (lock || dispatch.disabled || !plan) return;
    const when = timed ? delay.get() : null;
    lock = true;
    section.inert = true;
    dispatch.disabled = true;
    cancel.disabled = true;
    dispatch.textContent = '处理中…';
    try {
      let outcome;
      if (timed) outcome = await api('schedules', { id: plan.id, when, confirmOff: check.checked });
      else outcome = await api('start', { id: plan.id, confirmOff: check.checked });
      for (const { a, model, effort } of items)
        prefs.set(a.ref, { model: model.value, effort: effort.value });
      lock = false;
      closeSheet();
      filter = 'all';
      $('who').value = '';
      go(timed ? 'plans' : 'records');
      await reload();
      if (!timed) {
        const run = runs.find((r) => r.id === outcome.id);
        if (run) details(run);
      } else toast('定时任务已保存，下次执行 ' + fmt(outcome.next));
    } catch (e) {
      lock = false;
      cancel.disabled = false;
      if (id === sheetId) {
        section.inert = false;
        estimate();
      }
      throw e;
    }
  }
  when(timed);
  estimate();
}

function routeIssue(i) {
  const ev = i.evidence;
  if (i.state === 'wrong_account' && !ev?.conflict)
    return '旧版未通过账号核验。旧版可能把单密钥中转站的路由类型判为不同账号。原答未保存，可用新版复测。';
  if (i.state === 'wrong_account')
    return ev.conflict === 'kind'
      ? '网关记录的账号类型不同，本次不计分。'
      : '实际账号标识与所选目标不一致，已停止后续请求。';
  return '';
}
function paired(row) {
  return row.items.filter((i) => i.evidence?.status === 'verified').length;
}
function records() {
  const box = $('history');
  box.replaceChildren();
  for (const b of $('recordFilter').children) selected(b, filter === b.dataset.filter);
  for (const r of runs) {
    const rows = r.rows.filter(
      (row) =>
        (!$('who').value || $('who').value === row.ref) &&
        (filter === 'all' ||
          (filter === 'pending' && pending(row)) ||
          (filter === 'scheduled' && r.schedule)),
    );
    if (!rows.length) continue;
    const head = group(
      'strip sectionTitle',
      group(
        'row',
        el('strong', title[r.mode]),
        note(fmt(r.at) + ' · ' + (r.schedule ? '定时' : '手动') + ' · ' + rows.length + ' 个目标'),
      ),
      action(rows.length > 1 ? '查看整批' : '详情', () => details(r, rows[0]), 'link'),
    );
    const table = group('box history');
    for (const row of rows) {
      const a = find(row.ref);
      const open = action('', () => details(r, row), 'record');
      open.append(
        a ? identity(a) : el('strong', accountLabel(row.ref)),
        group(
          'stack',
          el('strong', short(row.model)),
          note((row.effort || '默认档位') + ' · ' + (row.startedOff ? '关闭状态' : '开启状态')),
        ),
        group('stack', outcome(row), note('账号核实 ' + paired(row) + '/' + row.items.length)),
        el(
          'small',
          row.decision ? status[row.decision] : pending(row) ? '待复核' : status[row.state],
          pending(row) ? 'warning' : '',
        ),
        icon('arrow', 15),
      );
      table.append(open);
    }
    box.append(head, table);
  }
  if (!box.children.length)
    box.append(
      empty(
        'history',
        filter === 'pending' ? '暂无待复核结果' : '没有符合条件的记录',
        '最近 30 天的检测会保存在本机，最多展示 100 批。',
        action('去检测', () => go('accounts'), 'link'),
      ),
    );
}
for (const b of $('recordFilter').children)
  b.onclick = () => {
    filter = b.dataset.filter;
    records();
  };
$('who').onchange = records;
function facts(f) {
  const grid = group('facts');
  for (const [label, value] of f)
    if (value != null && value !== '')
      grid.append(group('stack', el('small', label), el('span', String(value))));
  return grid;
}
function showTrend(row, view) {
  const t = row.trend;
  if (!t) return;
  const panel = el('div', undefined, 'trend');
  const bar = el('div', undefined, 'spark');
  for (const x of t.window) {
    const chunk = el('span', undefined, 'sparkbar');
    chunk.title = x + '/' + t.size;
    for (let i = t.size; i >= 1; i--) chunk.append(el('i', undefined, i <= x ? 'filled' : ''));
    bar.append(chunk);
  }
  const label =
    t.baseline == null
      ? '同条件积累中 · ' + t.n * t.size + '/64 题'
      : '参考期 ' +
        Math.round(t.baseline * 100) +
        '% · 近期 ' +
        Math.round(t.recent * 100) +
        '%' +
        (t.warning ? ' · 建议独立复测' : '');
  panel.append(bar, el('small', label));
  if (t.warning) panel.classList.add('warn');
  view.append(panel);
}

function comparison(rows) {
  const questions = rows[0].items.filter((x) => x.id.startsWith('Q'));
  if (!questions.length || rows.length < 2) return;
  const panel = el('div', undefined, 'comparison');
  const group = new Set(rows.map((x) => JSON.stringify([x.model, x.wire])));
  panel.append(el('strong', group.size === 1 ? '同批逐题对照' : '不同模型或协议 · 仅并排展示'));
  const table = el('table'),
    head = el('tr');
  head.append(el('th', '账号与档位'));
  for (const q of questions) head.append(el('th', q.id));
  table.append(head);
  for (const row of rows) {
    const tr = el('tr');
    tr.append(el('td', accountLabel(row.ref) + ' · ' + (row.effort || '默认')));
    for (const q of questions) {
      const i = row.items.find((x) => x.id === q.id),
        v = i?.state;
      const c = el(
        'td',
        v === 'correct' ? '✓' : ['format', 'empty', 'wrong'].includes(v) ? '×' : '—',
        v === 'correct' ? 'good' : '',
      );
      c.title = status[v] || '未检测';
      tr.append(c);
    }
    table.append(tr);
  }
  panel.append(table, el('small', '✓ 通过　× 未通过　— 未核实或未完成'));
  return panel;
}

function coverageLabel(e) {
  return !e ? '未收录' : e.shared?.length ? '共用指纹 · ' + e.count + ' 条' : '独立参考 · ' + e.count + ' 条';
}
function effortNote(e, effort) {
  if (!e) return '无参考记录';
  const levels = Object.keys(e.efforts || {});
  const desc = levels.map((k) => (k === 'default' ? '默认' : k) + ' ' + e.efforts[k] + ' 条').join('、');
  return (
    (effort && !levels.includes(effort) ? '没有单独的 ' + effort + ' 参考批次 · ' : '') + '参考档位 ' + desc
  );
}
function originalEntry(fp, id) {
  if (!fp || !id) return;
  return (
    [fp.source, fp.candidate].find((e) => e?.id === id) ||
    (bank && fp.digest === bank.digest ? reference(id) : undefined)
  );
}
function verdict(fp) {
  if (!fp) return;
  if (fp.status === 'match' && originalEntry(fp, fp.target?.reference)?.shared?.length) return 'shared';
  return fp.status;
}
const candidateName = (fp, id) => originalEntry(fp, id)?.shared?.join(' / ') || id || '未得出候选';
function tokenView(t) {
  const view = group('subpanel', group('strip', el('strong', '分词器探测'), pill(t.status)));
  if (t.closest)
    view.append(
      note(
        t.kind === 'unknown'
          ? '计数更像库外分词器'
          : (t.kind === 'exact' ? '最接近 ' : '可能接近 ') + t.closest + ' · ' + percent(t.confidence),
      ),
    );
  view.append(
    note(
      t.status === 'drift'
        ? '相同基准文本的输入用量发生变化，本次不判定。'
        : t.status === 'no_usage'
          ? '未收齐 12 份已核实的输入计数，本次不判定。'
          : '分词器可能被多个型号共用。中转站也可能重算输入用量，结果单独展示。',
    ),
    note('Dubias 分词器参考库 · ' + t.build),
  );
  return view;
}
function evidenceView(row, run) {
  const fp = row.fp,
    view = group('subpanel'),
    list = row.fpRounds || (fp ? [fp] : []),
    count = list.length;
  if (!fp) {
    const n = row.items.filter((i) => i.expected);
    view.append(
      el('strong', active(run) ? '采集中' : '指纹未完成'),
      note('已收集 ' + n.filter((i) => i.state === 'sample').length + ' / ' + n.length + ' 份数字回答'),
    );
    return view;
  }
  const state = row.consensus || verdict(fp);
  const complete = list.filter((f) => f.used === 3 && f.top.length).length;
  const heading =
    state === 'match'
      ? count > 1
        ? '多轮首选与请求一致'
        : '首选与请求一致'
      : state === 'different'
        ? count > 1
          ? '多轮均指向其他型号，建议复核'
          : '单轮首选不同，建议复测'
        : status[state] || '待复核';
  view.append(group('strip', el('strong', heading), note('完整采样 ' + complete + ' / ' + count + ' 轮')));
  const target = fp.source || originalEntry(fp, fp.target?.reference);
  const q = row.items.filter((i) => i.id.startsWith('Q'));
  view.append(
    facts([
      ['请求型号', short(row.model)],
      ['目标参考', target ? coverageLabel(target) : fp.target?.reference ? '原库已收录' : '未收录'],
      ['推理档位', row.effort || '默认'],
      [
        '能力题',
        q.length
          ? q.filter((i) => i.state === 'correct' && i.evidence?.status === 'verified').length +
            ' / ' +
            q.length +
            ' 通过'
          : '本次未测',
      ],
    ]),
  );
  if (target)
    view.append(
      note(effortNote(target, row.effort)),
      note(
        '参考来源 ' +
          Object.keys(target.sources).join('、') +
          ' · 公开测试 ' +
          target.hits +
          ' / ' +
          target.groups +
          ' 组首选命中',
      ),
    );
  if (target?.shared?.length)
    view.append(el('p', target.shared.join(' 和 ') + ' 共用参考，无法按数字指纹区分。', 'warning'));
  if (fp.digest !== bank?.digest && !fp.source)
    view.append(note('旧记录未保留完整的参考来源，未使用新库补算。'));
  for (const [i, f] of list.entries()) {
    const panel = el('details', undefined, 'roundDetail');
    panel.open = count === 1 || i === 0;
    const lead = f.top[0],
      entry = originalEntry(f, lead?.model);
    const head = el('summary');
    head.textContent =
      '第 ' +
      (i + 1) +
      ' 轮　' +
      (lead ? candidateName(f, lead.model) + ' · ' + percent(lead.p) : '证据不足') +
      '　' +
      f.used +
      '/3 份有效';
    panel.append(head, note('库内相对置信度 · ' + (status[verdict(f)] || '未完成')));
    for (const [j, t] of f.top.entries()) {
      const bar = el('meter');
      bar.min = 0;
      bar.max = 1;
      bar.value = t.p ?? 0;
      bar.hidden = t.p == null;
      panel.append(
        group('rank', el('span', j + 1 + '. ' + candidateName(f, t.model)), bar, el('strong', percent(t.p))),
      );
    }
    if (entry && target?.id !== entry.id)
      panel.append(
        note(
          '首选参考 ' +
            entry.count +
            ' 条 · ' +
            Object.keys(entry.sources).join('、') +
            ' · ' +
            effortNote(entry, row.effort),
        ),
      );
    view.append(panel);
  }
  view.append(
    note('分数只在库内候选之间比较。各轮单独计分，不能据此确认换模、实际推理预算或能力下降。'),
    group(
      'strip',
      note('Dubias ' + fp.sdk + ' · ' + fp.build.slice(0, 10)),
      action(
        '如何读这个分数',
        () => {
          libTab = 'quality';
          go('library');
        },
        'link',
      ),
    ),
  );
  return view;
}
function samples(row, run) {
  const table = group('box samples');
  for (const i of row.items) {
    const ev = i.evidence,
      prog = i.progress;
    let caption = ev
      ? [
          ev.status === 'verified' ? '账号已核实' : '',
          ev.http ? 'HTTP ' + ev.http : '',
          ev.tries + ' 次尝试',
          ev.providerKeyPin ? '密钥标识一致' : '',
          ev.effort,
          ev.served,
          ev.ms != null ? num(ev.ms) + ' ms' : '',
          ev.ttftMs != null ? '首字 ' + num(ev.ttftMs) + ' ms' : '',
          i.id.startsWith('T') && ev.inputTokens != null ? '输入 ' + num(ev.inputTokens) + ' tokens' : '',
          ev.tokens != null ? num(ev.tokens) + ' tokens' : '总用量未知',
          ev.reasoningTokens != null ? '推理 ' + ev.reasoningTokens : '',
          i.expected && i.numbers != null ? i.numbers + '/' + i.expected + ' 个数字' : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : '';
    if (i.state === 'sending')
      caption =
        ({ waiting: '等待首个内容', stream: '正在接收', route: '核对实际路由' }[prog?.phase] || '采样中') +
        ' · ' +
        Math.max(0, Math.floor((Date.now() - i.sentAt) / 1000)) +
        ' 秒' +
        (i.expected ? ' · ' + (prog?.numbers || 0) + ' / ' + i.expected + ' 个数字' : '');
    const item = group('sample', group('strip', el('span', i.label), pill(i.state)));
    if (caption) item.append(note(caption));
    if (i.state === 'sending' && i.expected) {
      const b = el('progress');
      b.max = i.expected;
      b.value = prog?.numbers || 0;
      item.append(b);
    }
    if (routeIssue(i)) item.append(note(routeIssue(i)));
    if (ev?.timeoutPhase)
      item.append(note({ first: '未等到首个内容', idle: '输出停滞', total: '达到总时限' }[ev.timeoutPhase]));
    table.append(item);
  }
  return table;
}
let detailKey;
function details(r, focusRow) {
  const id = openSheet(title[r.mode] + ' · ' + fmt(r.at), true);
  const index = focusRow ? r.rows.indexOf(focusRow) : 0;
  detailKey = { id, run: r.id, index };
  drawDetail(r, index);
}
function drawDetail(r, index) {
  const box = $('content'),
    top = box.scrollTop,
    actions = $('actions');
  box.replaceChildren();
  actions.replaceChildren();
  const running = active(r),
    matrix = comparison(r.rows);
  if (matrix) box.append(matrix);
  const rows = r.rows.slice();
  if (index > 0) rows.unshift(rows.splice(index, 1)[0]);
  for (const row of rows) {
    const a = find(row.ref),
      header = group('strip', a ? identity(a) : el('strong', accountLabel(row.ref)), outcome(row));
    const part = group(
      'part',
      header,
      note(
        row.model +
          ' · ' +
          (row.effort || '默认档位') +
          ' · ' +
          row.wire +
          ' · ' +
          (row.startedOff ? '关闭时检测' : '开启时检测'),
      ),
    );
    if (row.startedOff)
      part.append(
        note(
          row.finalSwitch === 'off'
            ? '已确认检测前后均为关闭'
            : row.finalSwitch === 'on'
              ? '检测期间开关发生变化'
              : '尚未确认结束状态',
        ),
      );
    if (row.state === 'interrupted') part.append(note('宿主中断，未完成请求不会自动补发。'));
    if (row.fp || row.items.some((i) => i.expected)) part.append(evidenceView(row, r));
    if (row.tokenCheck) part.append(tokenView(row.tokenCheck));
    const verified = paired(row);
    part.append(
      note(
        '实际账号核实 ' +
          verified +
          ' / ' +
          row.items.length +
          ' 次 · ' +
          (r.schedule ? '定时检测' : '手动检测'),
      ),
    );
    showTrend(row, part);
    part.append(samples(row, r));
    const bar = group('row partActions');
    if (!running) {
      const review = group('answers');
      review.hidden = true;
      if (row.items.some((i) => ['Q', 'R'].includes(i.id[0])))
        bar.append(
          action(
            '核对题目与答案',
            async () => {
              if (!review.hidden) {
                review.hidden = true;
                return;
              }
              const questions = await api('review', { id: r.id, index: r.rows.indexOf(row) });
              review.replaceChildren();
              for (const q of questions)
                review.append(
                  group(
                    'unit',
                    el('strong', q.label + ' · ' + (status[q.state] || '未记录')),
                    note(q.prompt),
                    el('p', '参考　' + q.expected),
                    note('作答　' + (q.answer ?? '无可核对结果') + '　' + (q.reason || '')),
                  ),
                );
              review.hidden = false;
            },
            'link',
          ),
        );
      if (row.decision) bar.append(note(status[row.decision]));
      if (row.decision !== 'enabled' && (row.flags?.length || row.startedOff))
        bar.append(action('复核与决定', () => decide(row, r), 'link'));
      const retry = action(
        '按此配置复测',
        () => {
          if (
            !a ||
            a.on === !!row.startedOff ||
            !a.models.some((m) => m.id === row.model && (!row.effort || m.levels.includes(row.effort)))
          )
            throw Error('target_changed');
          begin([a], false, { row, mode: r.mode });
        },
        'retry',
        'reset',
      );
      retry.disabled = busy || !a;
      bar.append(retry);
      if (row.flags?.length || row.fp?.status === 'different') {
        const combined = action(
          '综合复测 · 13 次',
          () => {
            if (
              !a ||
              a.on === !!row.startedOff ||
              !a.models.some((m) => m.id === row.model && (!row.effort || m.levels.includes(row.effort)))
            )
              throw Error('target_changed');
            begin([a], false, { row, mode: 'deep' });
          },
          'link',
          'both',
        );
        combined.disabled = busy || !a;
        bar.append(combined);
      }
      part.append(bar, review);
    } else if (r.state === 'running') part.append(action('取消此账号', () => cancelRun(r, row.ref)));
    box.append(part);
  }
  if (!running) {
    const tools = group('row');
    if (!demo)
      tools.append(
        action(
          '导出 JSON',
          async () => {
            const data = await api('export', { id: r.id });
            const msg = note('保存到 %LOCALAPPDATA%\\MagpieModelMonitor\\reports\\' + data.name);
            box.append(msg);
            msg.scrollIntoView({ block: 'nearest' });
          },
          'link',
          'download',
        ),
      );
    tools.append(
      action(
        '查看脱敏报告',
        async () => {
          const prior = box.querySelector('pre');
          if (prior) {
            prior.remove();
            return;
          }
          const pre = el('pre', JSON.stringify(await api('report/' + r.id), null, 2));
          box.append(pre);
          pre.scrollIntoView({ block: 'start' });
        },
        'link',
      ),
    );
    actions.append(tools);
  } else if (r.state === 'running') actions.append(action('取消整批', () => cancelRun(r), 'dangerBtn'));
  actions.append(action('关闭', closeSheet));
  box.scrollTop = top;
}
async function cancelRun(r, ref) {
  await api('cancel', { id: r.id, ref });
  toast('已请求取消。在途请求可能产生用量。');
  await reload();
}
function closeDecision() {
  closeSheet();
}
function decide(row, run) {
  openSheet('复核与决定');
  const box = $('content');
  const request = { id: run.id, index: run.rows.indexOf(row) };
  box.append(
    el('h2', '人工复核 · ' + accountLabel(row.ref)),
    el('p', row.model + ' · ' + new Date(run.at).toLocaleString()),
  );
  box.append(
    el(
      'p',
      row.flags?.length
        ? '请核对检测记录。' +
            row.flags.map((k) => status[k] || k).join('、') +
            '。单次异常无法证明账号被降级。'
        : '本次已完成。是否启用由你决定。',
    ),
  );
  const actions = el('div', undefined, 'row partActions');
  const finish = async (action) => {
    await api('decision', { ...request, action });
    closeDecision();
    await reload();
    toast('已记录你的决定，未改动账号开关。');
  };
  const a = accounts.find((x) => x.ref === row.ref);
  if (
    row.startedOff &&
    a?.issue === 'disabled' &&
    row.finalSwitch === 'off' &&
    recent(row.ref)?.r.id === run.id
  ) {
    actions.append(btn('保持关闭', () => finish('keep')));
    const enable = btn('考虑启用此账号', async () => {
      const intent = await api('decision', { ...request, action: 'prepare' });
      if (!box.contains(enable)) return;
      enable.disabled = true;
      const confirm = el('div', undefined, 'approve');
      confirm.append(
        el('strong', '启用 ' + intent.provider + ' · ' + intent.label + ' 后，该账号将参与日常路由。'),
      );
      confirm.append(
        el(
          'p',
          demo
            ? '模拟口令为 demo，只切换演示数据。'
            : '如要直接启用，输入拥有本机管理权限的 Magpie 网关密钥，仅用于本次操作，不保存。也可直接在 Magpie 供应商页手动启用。不要输入供应商 API Key。',
        ),
      );
      const password = el('input');
      password.type = 'password';
      password.autocomplete = 'new-password';
      password.placeholder = demo ? '输入 demo' : '本机管理网关密钥';
      password.maxLength = 4096;
      const check = el('input');
      check.type = 'checkbox';
      const label = el('label', undefined, 'check attention');
      label.append(check, '我已复核结果，确认将该关闭账号加入日常路由');
      const note = el('p');
      const submit = btn('确认启用这一账号', async () => {
        submit.disabled = true;
        const key = password.value;
        password.value = '';
        try {
          await api('enable', { nonce: intent.nonce, confirm: check.checked, key });
          closeDecision();
          await reload();
          toast(demo ? '演示账号已模拟启用。' : '已向 Magpie 核实，此账号现在已启用。');
        } catch (e) {
          note.textContent = status[e.message] || status.enable_unconfirmed;
          password.disabled = true;
          check.disabled = true;
          enable.disabled = false;
        }
      });
      check.onchange = password.oninput = () => {
        submit.disabled = !check.checked || !password.value;
      };
      submit.disabled = true;
      confirm.append(password, label, submit, note);
      box.querySelector('.approve')?.remove();
      box.append(confirm);
      setTimeout(() => {
        if (confirm.isConnected) {
          password.value = '';
          password.disabled = true;
          submit.disabled = true;
          check.disabled = true;
          enable.disabled = false;
          note.textContent = '本次确认已超时，请重新复核。';
        }
      }, 90000);
    });
    actions.append(enable);
  } else {
    actions.append(btn('已复核，保持原状', () => finish('acknowledge')));
  }
  actions.append(btn('稍后决定', closeDecision));
  box.append(actions);
}

function tasks() {
  const box = $('tasks');
  box.replaceChildren();
  $('zone').textContent = zone + ' · ' + jobs.filter((x) => x.enabled).length + ' 项已开启';
  if (!jobs.length)
    box.append(
      empty(
        'clock',
        '暂无定时任务',
        '选择账号、检测内容和时间，到点自动检测。',
        action('选择账号', selectAccounts, 'primary'),
      ),
    );
  for (const job of jobs) {
    const human =
      job.date || (job.days?.length === 7 ? '每天' : '每周' + job.days.map((d) => dayNames[d]).join('、'));
    const run = runs.find((x) => x.id === job.lastRun);
    const state = job.enabled ? '已开启' : job.date && job.last ? '已结束' : '已暂停';
    const card = group(
      'box task',
      group(
        'strip',
        group(
          'row',
          el('strong', human + ' ' + job.time),
          el('span', title[job.mode]),
          el('small', costs[job.mode] * job.choices.length + ' 次请求 / 批'),
        ),
        el('span', state, 'state ' + (job.enabled ? 'on' : '')),
      ),
    );
    for (const c of job.choices)
      card.append(
        note(
          accountLabel(c.ref) +
            ' · ' +
            c.model +
            ' · ' +
            (c.effort || '默认档位') +
            ' · ' +
            (job.offRef ? '仅关闭时' : '仅启用时'),
        ),
      );
    if (job.next) card.append(note('下次执行　' + new Date(job.next).toLocaleString('zh-CN')));
    if (job.last)
      card.append(note('上次执行　' + fmt(job.last) + ' · ' + (status[job.lastStatus] || job.lastStatus)));
    if (job.lastStatus === 'running')
      card.append(note('暂停或删除只影响后续计划。当前批次可以在检测记录中取消。'));
    const bar = group('row partActions');
    async function change(kind, when) {
      await api('schedule/change', { id: job.id, revision: job.revision, action: kind, when });
      closeSheet();
      await reload();
      toast('计划已更新');
    }
    if (run) bar.append(action('上次结果', () => details(run), 'link'));
    if (job.enabled) bar.append(action('暂停', () => change('pause')));
    else if (!job.date || new Date(job.date + 'T' + job.time + ':00').getTime() > Date.now())
      bar.append(action('恢复', () => change('resume')));
    bar.append(
      action('修改时间', () => {
        openSheet('修改定时任务');
        const t = timeEditor(job);
        $('content').append(note('保存后将重新开启此计划，按原目标继续消耗额度。'), t.form);
        $('actions').append(
          action('取消', closeSheet),
          action('保存并开启', () => change('edit', t.get()), 'primary'),
        );
      }),
      action(
        '删除',
        () => {
          openSheet('删除定时任务');
          $('content').append(
            el(
              'p',
              '删除 ' +
                human +
                ' ' +
                job.time +
                ' 的「' +
                title[job.mode] +
                '」计划？检测历史和已开始的任务将保留。',
            ),
          );
          $('actions').append(
            action('取消', closeSheet),
            action('确认删除', () => change('delete'), 'dangerBtn'),
          );
        },
        'dangerBtn',
      ),
    );
    card.append(bar);
    box.append(card);
  }
}
$('newPlan').onclick = selectAccounts;

function ext(label, url) {
  const a = el('a', label + ' ↗', 'link');
  a.href = url;
  a.rel = 'noreferrer noopener';
  a.target = '_blank';
  a.onclick = (e) => {
    if (window !== parent) {
      e.preventDefault();
      bridge('url.open', { url });
    }
  };
  return a;
}
let libTab = 'local',
  libProvider = '',
  libSearch = '',
  libFilter = 'all',
  updating = '';
function namesFor(id = '') {
  return [
    ...new Set(
      accounts.filter((a) => !id || a.provider === id).flatMap((a) => a.models.map((m) => short(m.id))),
    ),
  ].sort();
}
function coverage(names) {
  const solo = names.filter((n) => reference(n) && !reference(n).shared?.length).length;
  const shared = names.filter((n) => reference(n)?.shared?.length).length;
  return { solo, shared, missing: names.length - solo - shared };
}
async function updateBank(kind, expect) {
  if (updating) return;
  updating = kind;
  library();
  let seq = 0;
  const sync = async () => {
    const t = ++seq;
    try {
      const data = await api('bank');
      if (t !== seq) return;
      bank = data;
      if (tab === 'library') library();
    } catch {}
  };
  const handle = setInterval(sync, 2400);
  try {
    bank = await api('bank/change', { action: kind, expect });
    toast(
      {
        check: bank.update.available ? '有新参考库可用' : '已核对上游，当前版本可用',
        prepare: '回放通过，请查看变更后切换',
        apply: '已切换参考库',
        rollback: '已恢复上一版',
        auto: '已开启每天检查',
        manual: '已关闭每天检查',
      }[kind],
    );
  } finally {
    clearInterval(handle);
    updating = '';
    await sync();
  }
}
function confirmBank(kind) {
  const u = bank.update,
    prev = kind === 'rollback',
    m = u.ready;
  const name = prev ? '回退参考库' : '启用新版参考库';
  openSheet(name);
  const dest = prev ? u.previous : m.build;
  $('content').append(
    el('strong', bank.version.slice(0, 10) + ' → ' + dest.slice(0, 10)),
    note('只影响后续检测。已保存的记录、账号开关和定时任务都会保留。'),
  );
  if (!prev) {
    const c = m.changes,
      h = m.holdout;
    const future = m.entries.flatMap((e) => [e.id, ...e.shared]);
    const covered = namesFor().filter(
      (n) =>
        future.includes(n) ||
        future.includes(n.replace(/^(claude-(?:opus|sonnet|haiku|fable)-\d+)-(\d+)$/, '$1.$2')),
    ).length;
    $('content').append(
      facts([
        ['新增参考项', c.added.length],
        ['移除参考项', c.removed.length],
        ['参考回答变化', (c.delta > 0 ? '+' : '') + c.delta],
        ['本机可匹配名称（含共用）', covered + ' / ' + namesFor().length],
      ]),
      note(
        '新库完整组首选命中 ' +
          h.top1 +
          ' / ' +
          h.complete +
          '，前三命中 ' +
          h.top3 +
          ' / ' +
          h.complete +
          '。公开样本回放已通过。',
      ),
    );
    for (const [label, items] of [
      ['新增', c.added],
      ['移除', c.removed],
      ['回答数变化', c.changed.map((x) => x.id + ' ' + x.before + ' → ' + x.after)],
    ])
      if (items.length) $('content').append(group('unit', el('strong', label), note(items.join('、'))));
  }
  const expect = prev ? u.previousDigest : m.digest;
  $('actions').append(
    btn('取消', closeSheet),
    action(
      name,
      () => {
        closeSheet();
        return updateBank(kind, expect);
      },
      'primary',
    ),
  );
}
function updatePanel() {
  const u = bank.update,
    panel = group('box reading updateCard');
  const pending = u.phase || updating,
    blocked = !!pending || u.localOnly;
  const toolbar = group('row'),
    add = (label, fn, cl = '', extra = false) => {
      const b = action(label, fn, cl);
      b.disabled = blocked || extra;
      toolbar.append(b);
    };
  const statusText = pending
    ? {
        check: '正在检查版本…',
        replay: '正在回放公开样本…',
        validate: '正在核对数据…',
        verify: '正在核对本地文件…',
        apply: '正在切换…',
        rollback: '正在回退…',
        prepare: '正在下载…',
      }[pending] || '正在处理 ' + pending.split('/').at(-1) + '…'
    : u.localOnly
      ? '演示模式 · 仅本地数据'
      : u.failure
        ? status[u.failure]
        : u.fallback
          ? '已回退到内置参考库'
          : u.damaged
            ? '待更新文件损坏，请重新下载'
            : u.ready
              ? '新版回放通过，等待确认'
              : u.available
                ? '发现新版参考库'
                : u.checked
                  ? '与上游参考库一致'
                  : '未检查更新';
  const [label, c] = checkbox('每天检查一次', u.auto && !u.localOnly);
  c.disabled = blocked;
  c.onchange = () => safely(() => updateBank(c.checked ? 'auto' : 'manual'));
  add('检查更新', () => updateBank('check'));
  if (u.ready) add('查看变更并切换', () => confirmBank('apply'), 'primary', busy);
  else if (u.available) add('下载并验证', () => updateBank('prepare', u.latest.hash), 'primary', busy);
  if (u.previous) add('回退版本', () => confirmBank('rollback'), 'link', busy);
  panel.append(
    group(
      'strip',
      group(
        'stack',
        el('strong', statusText, u.failure || u.fallback ? 'warning' : ''),
        note(
          '本地 ' +
            bank.version.slice(0, 10) +
            (u.latest ? '　上游报告 ' + u.latest.date.slice(0, 10) : '') +
            (u.checked ? '　检查于 ' + fmt(u.checked) : ''),
        ),
      ),
      toolbar,
    ),
    group('strip', label, note('只查询 Dubias 公共版本，不上传本机数据。切换前需确认。')),
  );
  return panel;
}
function referenceLine(id, e) {
  const row = el('details', undefined, 'refRow'),
    head = el('summary');
  head.append(el('span', id), el('small', coverageLabel(e), !e ? 'muted' : e.shared.length ? 'warning' : ''));
  row.append(head);
  if (!e) row.append(note('没有该型号的独立参考。建议使用能力快测或详测。'));
  else {
    if (e.shared.length)
      row.append(el('p', e.shared.join(' 与 ') + ' 共用这组回答，不能单独区分。', 'warning'));
    row.append(
      note(
        '采样渠道 ' +
          Object.entries(e.sources)
            .map(([k, n]) => k + ' ' + n + ' 条')
            .join('、'),
      ),
      note(effortNote(e)),
      note('公开留出完整组首选命中 ' + e.hits + ' / ' + e.groups + '。不能推算单个账号准确率。'),
    );
  }
  return row;
}
function libraryBrowser() {
  const local = libTab === 'local',
    panel = group('libraryBrowser'),
    all = namesFor(),
    summary = coverage(all);
  const q = el('input');
  q.type = 'search';
  q.placeholder = local ? '搜索本机型号' : '查找参考型号';
  q.setAttribute('aria-label', q.placeholder);
  q.value = libSearch;
  const scope = options(
    [['', '全部供应商'], ...[...new Set(accounts.map((a) => a.provider))].map((p) => [p, provider(p)])],
    libProvider,
    '供应商',
  );
  const state = options(
    [
      ['all', '全部类型'],
      ['single', '独立参考'],
      ['shared', '共用指纹'],
      ['miss', '未收录'],
    ],
    libFilter,
    '覆盖类型',
  );
  if (local) {
    const providers = group('providerList');
    for (const id of new Set(accounts.map((a) => a.provider))) {
      const names = namesFor(id),
        d = coverage(names);
      const bar = el('meter');
      bar.max = names.length || 1;
      bar.value = d.solo;
      const b = action(
        '',
        () => {
          libProvider = id === libProvider ? '' : id;
          libSearch = '';
          libFilter = 'all';
          library();
        },
        'providerStat',
      );
      b.append(
        group('strip', el('strong', provider(id)), el('small', d.solo + ' / ' + names.length + ' 独立')),
        bar,
        note(d.shared + ' 共用 · ' + d.missing + ' 未收录'),
      );
      selected(b, id === libProvider);
      providers.append(b);
    }
    panel.append(
      group(
        'strip sectionTitle',
        el('strong', '本机 ' + all.length + ' 个名称'),
        note(summary.solo + ' 独立 · ' + summary.shared + ' 共用 · ' + summary.missing + ' 未收录'),
      ),
      providers,
      note('按供应商去重统计名称。共用指纹无法区分具体型号，别名与非文本模型也可能出现在列表里。'),
    );
  }
  const list = group('box refList'),
    caption = el('small');
  const show = () => {
    libSearch = q.value;
    const query = q.value.trim().toLowerCase();
    const rows = (
      local ? namesFor(libProvider).map((n) => [n, reference(n)]) : bank.entries.map((e) => [e.display, e])
    )
      .filter(
        ([n, e]) =>
          (n + ' ' + (e?.shared || []).join(' ')).toLowerCase().includes(query) &&
          (!local ||
            libFilter === 'all' ||
            libFilter === (!e ? 'miss' : e.shared.length ? 'shared' : 'single')),
      )
      .sort(([a], [b]) => a.localeCompare(b));
    caption.textContent = rows.length + ' 项';
    list.replaceChildren(...rows.map(([n, e]) => referenceLine(n, e)));
    if (!rows.length) list.append(note('没有符合条件的型号。请尝试其他关键词或筛选条件。'));
  };
  q.oninput = show;
  scope.onchange = () => {
    libProvider = scope.value;
    library();
  };
  state.onchange = () => {
    libFilter = state.value;
    show();
  };
  panel.append(
    group('strip sectionTitle', group('row', local ? scope : null, local ? state : null, caption), q),
    list,
  );
  show();
  return panel;
}
function library() {
  const box = $('source');
  box.replaceChildren();
  if (!bank) {
    box.append(empty('warn', '指纹库无法加载', '可继续使用连接检查和能力检测。'));
    return;
  }
  const total = bank.entries.reduce((n, e) => n + e.count, 0);
  const top = group(
    'strip sectionTitle',
    group(
      'row',
      el('h1', 'Dubias 数字指纹库'),
      el('small', bank.models + ' 个参考项 · ' + num(total) + ' 条回答'),
    ),
    ext('项目说明', 'https://lm.ikale.io/docs/principles'),
  );
  const nav = group('seg');
  for (const [id, label] of [
    ['local', '本机覆盖'],
    ['all', '公共参考库'],
    ['quality', '来源与准确率'],
  ]) {
    const b = action(label, () => {
      libTab = id;
      libSearch = '';
      libFilter = 'all';
      library();
    });
    selected(b, libTab === id);
    nav.append(b);
  }
  box.append(top, updatePanel(), group('strip sectionTitle', nav));
  if (libTab !== 'quality') {
    box.append(libraryBrowser());
    return;
  }
  const detail = group(
    'box reading',
    el('strong', '这个结果能回答什么？'),
    el(
      'p',
      '三次采样比较模型选择数字的习惯。候选分数只在已收录的型号之间分配，库外型号也可能得到高分。不能据此证明换模、推理预算变化或能力下降。',
    ),
    facts([
      ['已收录型号', bank.models + ' 个'],
      ['参考回答总数', num(total) + ' 条'],
      ['算法', 'lmfpd-sdk ' + bank.sdk],
      [
        '本地数据包',
        bank.dataVersion.startsWith('git-') ? 'Dubias ' + bank.dataVersion : 'lmfpd-data ' + bank.dataVersion,
      ],
    ]),
  );
  const h = bank.holdout;
  if (h) {
    const rates = group('metrics');
    for (const [label, hit, n] of [
      ['完整组首选命中', h.top1, h.complete],
      ['完整组前三命中', h.top3, h.complete],
      ['首次采样收齐并命中', h.firstHit, h.groups],
    ]) {
      const bar = el('meter');
      bar.max = n;
      bar.value = hit;
      rates.append(
        group(
          'metric',
          el('span', label),
          bar,
          el('strong', ((100 * hit) / n).toFixed(1) + '%'),
          el('small', hit + ' / ' + n),
        ),
      );
    }
    detail.append(
      group(
        'strip ruled',
        el('strong', '公开留出样本回放'),
        ext(
          '查看上游报告',
          'https://github.com/Ikaleio/dubias/blob/' + h.commit + '/holdout/report/latest.md',
        ),
      ),
      rates,
      note(
        h.groups +
          ' 组中，首次采样有 ' +
          h.firstComplete +
          ' 组收齐。补采后有 ' +
          h.complete +
          ' 组可完整评分。首选分数达到 95% 的 ' +
          h.high +
          ' 组里仍有 ' +
          h.highMiss +
          ' 组识别错误。这不是你当前账号的准确率。',
      ),
    );
  }
  detail.append(
    group(
      'strip ruled',
      el('strong', '其他数据来源'),
      ext('参考库与校准方法', 'https://lm.ikale.io/docs/principles/ranking'),
    ),
    note(
      '账号和实际路由来自本机 Magpie。能力题由插件按批次生成并在本地判分，历史趋势来自本机 SQLite。数字指纹在本机评分，模型请求仍通过所选供应商发送。',
    ),
  );
  const hash = el('details');
  hash.append(el('summary', '查看数据文件校验值'), el('code', 'SHA-256 · ' + bank.digest));
  detail.append(hash);
  box.append(detail);
}
let epoch = 0,
  polling = false;
function draw() {
  const badge = runs.reduce((sum, r) => sum + r.rows.filter(pending).length, 0);
  $('alertCount').hidden = !badge;
  $('alertCount').textContent = String(badge);
  $('budget').textContent = (demo ? '模拟 · ' : '') + '今日请求 ' + num(used) + ' 次';
  const current = runs.find(active);
  busy = !!current;
  $('running').hidden = !busy;
  if (current) {
    const all = current.rows.flatMap((r) => r.items);
    const n = all.filter((i) => !['queued', 'checking', 'sending'].includes(i.state)).length;
    $('running').replaceChildren(
      group(
        'strip',
        el('span', title[current.mode] + ' · ' + status[current.state] + '　' + n + ' / ' + all.length),
        action('查看进度', () => details(current), 'link'),
      ),
    );
  }
  if (tab === 'accounts') renderAccounts();
  if (tab === 'records') records();
  if (tab === 'plans') tasks();
  if (tab === 'library') library();
}
function updateLists() {
  for (const s of [$('supplier'), $('who')]) {
    const old = s.value,
      scope = s === $('who');
    s.replaceChildren(new Option(scope ? '全部账号' : '全部供应商', ''));
    if (scope) for (const a of accounts) s.add(new Option(provider(a.provider) + ' ' + a.label, a.ref));
    else for (const v of new Set(accounts.map((a) => a.provider))) s.add(new Option(provider(v), v));
    if ([...s.options].some((o) => o.value === old)) s.value = old;
  }
}
async function reload(manual = false) {
  const n = ++epoch;
  const [a, h, j, b] = await Promise.allSettled([
    api('catalog'),
    api('history'),
    api('schedules'),
    api('bank'),
  ]);
  if (epoch !== n) return;
  const errors = [];
  if (a.status === 'fulfilled') {
    accounts = a.value.accounts;
    used = a.value.used;
    demo = a.value.demo;
    for (const id of picks) if (!find(id) || find(id).issue) picks.delete(id);
  } else {
    accounts = [];
    picks.clear();
    errors.push('读取账号失败，请检查本机网关');
  }
  if (h.status === 'fulfilled') runs = h.value;
  else errors.push('读取记录失败');
  if (j.status === 'fulfilled') {
    jobs = j.value.schedules;
    zone = j.value.zone;
  } else errors.push('读取计划失败');
  if (b.status === 'fulfilled') bank = b.value;
  else errors.push('本地指纹库不可用');
  updateLists();
  draw();
  notice(
    errors.length
      ? a.reason?.message === 'pairing'
        ? status.pairing
        : errors.join('。')
      : demo
        ? '演示模式 · 只使用模拟账号，不发送真实请求。'
        : '',
  );
  if (manual && !errors.length) toast('已刷新');
}
async function poll() {
  if (polling || document.hidden || lock) return;
  polling = true;
  try {
    if (!busy) {
      if (!$('veil').hidden) return;
      if (tab === 'library' && bank?.update.phase && !updating) {
        bank = await api('bank');
        library();
      }
      const j = await api('schedules');
      if (JSON.stringify(j.schedules) !== JSON.stringify(jobs) || (await api('progress'))) await reload();
      return;
    }
    const current = runs.find(active);
    if (!current) return;
    const live = await api('progress');
    if (live?.id === current.id) {
      runs = runs.map((r) => (r.id === live.id ? live : r));
      draw();
    } else await reload();
    if (detailKey?.id === sheetId) {
      const r = runs.find((v) => v.id === detailKey.run);
      if (r) drawDetail(r, detailKey.index);
    }
  } catch {
    notice('连接暂时中断。可刷新记录核实进度，插件不会重新发送请求。');
  } finally {
    polling = false;
  }
}
$('main').setAttribute('aria-label', '模型质量监测 v0.5.2');
go('accounts');
safely(async () => {
  await reload();
  bridge('read', { name: 'providers:list', params: {} }, (rows) => {
    if (!Array.isArray(rows)) return;
    for (const p of rows) logos.set(p.id, p);
    updateLists();
    draw();
  });
});
let beats = 0;
setInterval(() => {
  if (busy || ++beats % 15 === 0) void poll();
}, 1000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void poll();
});
