import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
const manifest = JSON.parse(fs.readFileSync(new URL('./manifest.json', import.meta.url), 'utf8'));
const FLOAT_ID = 'tavern-batch-delete-floating-entry';
const SETTINGS_ID = 'tavern-batch-delete-settings-entry';
const BAR_ID = 'tavern-batch-delete-bar-entry';
const MENU_ID = 'tavern-batch-delete-menu-entry';
const LOAD_MESSAGE = '酒馆助手批量删除 v2.2.0 已加载';
const script = (id, enabled, name = id) => ({
  type: 'script', id, enabled, name, content: `code:${id}`, info: '作者注释',
  button: { enabled: true, buttons: [] }, data: { nested: id }, export_with: { data: false },
});
const folder = (id, enabled, scripts) => ({ type: 'folder', id, name: id, enabled, scripts, color: '#123' });
const fixture = () => [
  script('legacy', false, '批量删除脚本'), script('off-top', false), script('on-top', true),
  folder('disabled-folder', false, [script('on-child', true), script('off-child', false)]),
  folder('enabled-folder', true, [script('off-in-enabled', false)]),
  folder('original-empty', false, []),
];

// 与脚本版相同的最小 DOM 接口；无需 jQuery 或浏览器依赖。
class Element {
  constructor(tag, doc) {
    Object.assign(this, { tagName: tag, ownerDocument: doc, children: [], style: makeStyle(), attributes: {},
      className: '', id: '', value: '', _text: '', checked: false, disabled: false, indeterminate: false });
    if (tag === 'a') this.download = '';
  }
  get textContent() { return this._text + this.children.map(node => node.textContent).join(''); }
  set textContent(value) { this._text = String(value); this.replaceChildren(); }
  appendChild(node) {
    if (node.parentNode) node.remove();
    node.parentNode = this; this.children.push(node);
    this.ownerDocument.record(this, [node], []); return node;
  }
  replaceChildren(...nodes) { this.children.forEach(node => { node.parentNode = null; }); this.children = []; nodes.forEach(node => this.appendChild(node)); }
  remove() {
    if (this.parentNode) {
      const parent = this.parentNode;
      parent.children = parent.children.filter(node => node !== this); this.parentNode = null;
      this.ownerDocument.record(parent, [], [this]);
    }
  }
  setAttribute(key, value) { this.attributes[key] = value; if (key === 'id') this.id = value; }
  focus() { this.ownerDocument.activeElement = this; }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  matches(selector) { return selector.startsWith('#') ? this.id === selector.slice(1) : selector.startsWith('.') ? this.className.split(' ').includes(selector.slice(1)) : this.tagName === selector; }
  closest(selectors) { for (let node = this; node; node = node.parentNode) if (selectors.split(',').some(selector => node.matches(selector))) return node; return null; }
  querySelector(selector) { return all(this).slice(1).find(node => node.matches(selector)) || null; }
  cloneNode(deep = false) {
    const node = new Element(this.tagName, this.ownerDocument);
    for (const key of ['id', 'className', 'type', '_text']) node[key] = this[key];
    Object.assign(node.style, this.style); node.attributes = { ...this.attributes };
    if (deep) this.children.forEach(child => node.appendChild(child.cloneNode(true)));
    return node;
  }
  querySelectorAll() { return all(this).filter(node => ['button', 'input', 'select'].includes(node.tagName) && !node.disabled); }
  click() {
    if (this.disabled) return;
    if (this.tagName === 'a') this.ownerDocument.downloads.push({ filename: this.download, href: this.href });
    const event = { target: this, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } };
    this.ownerDocument.lastClick = event;
    for (const { fn, capture } of (this.ownerDocument.events.click || []).slice()) {
      if (capture) fn(event);
    }
    if (event.stopped) return;
    const result = this.onclick?.(event);
    for (let node = this.parentNode; node && !event.stopped; node = node.parentNode) node.onclick?.(event);
    if (!event.stopped) for (const { fn, capture } of (this.ownerDocument.events.click || []).slice()) if (!capture) fn(event);
    return result;
  }
}
const all = node => node ? [node, ...node.children.flatMap(all)] : [];
function makeStyle() {
  return { priorities: {}, setProperty(key, value, priority) { this[key] = value; this.priorities[key] = priority; }, getPropertyValue(key) { return this[key] || ''; }, getPropertyPriority(key) { return this.priorities[key] || ''; } };
}
function makeDocument() {
  const doc = { downloads: [], listeners: {}, events: {}, readyState: 'complete', observers: [],
    record(target, addedNodes, removedNodes) {
      for (const observer of doc.observers) {
        if (observer.target?.contains(target)) observer.records.push({ type: 'childList', target, addedNodes, removedNodes });
      }
    },
    createElement: tag => new Element(tag, doc),
    getElementById: id => all(doc.documentElement).find(node => node.id === id) || null,
    addEventListener: (type, fn, capture = false) => { doc.listeners[type] = fn; (doc.events[type] ||= []).push({ fn, capture: capture === true }); },
    removeEventListener: (type, fn, capture = false) => { doc.events[type] = (doc.events[type] || []).filter(item => item.fn !== fn || item.capture !== (capture === true)); if (doc.listeners[type] === fn) delete doc.listeners[type]; },
  };
  doc.documentElement = new Element('html', doc);
  let body;
  Object.defineProperty(doc, 'body', { get: () => body, set(value) { body?.remove(); body = value; if (value) doc.documentElement.appendChild(value); } });
  doc.body = new Element('body', doc);
  doc.defaultView = { Blob, URL: { createObjectURL: blob => { doc.lastBlob = blob; return 'blob:mock'; }, revokeObjectURL() {} } };
  return doc;
}
function makeStorage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
}
function addContainers(doc, settings = 'extensions_settings', destination = 'rightSendForm') {
  for (const id of [settings, 'extensionsMenu', 'send_form']) {
    const node = doc.createElement('div'); node.id = id; doc.body.appendChild(node);
  }
  if (destination) {
    const node = doc.createElement('div'); node.id = destination; doc.getElementById('send_form').appendChild(node);
  }
}
function environment(options = {}) {
  const doc = makeDocument(), notices = [], writes = [], reads = [], timers = [], listeners = {}, logs = [], warnings = [], appListeners = {};
  let jqueryReady;
  const state = { global: fixture(), character: [], preset: [] };
  let elapsed = 0, core;
  const helper = {
    getScriptTrees({ type }) { assert.equal(this, helper); reads.push(type); return structuredClone(state[type]); },
    replaceScriptTrees(trees, { type }) { assert.equal(this, helper); writes.push(type); state[type] = structuredClone(trees); },
    updateScriptTreesWith(fn, options) {
      assert.equal(this, helper);
      const result = fn(this.getScriptTrees(options));
      this.replaceScriptTrees(result, options);
      return this.getScriptTrees(options);
    },
  };
  for (const name of options.missing || []) delete helper[name];
  if (!options.noContainers) addContainers(doc, options.settings, options.destination);
  if (options.loading) { doc.body = null; doc.readyState = 'loading'; }
  const window = { sessionStorage: options.storage || makeStorage(), performance: { timeOrigin: options.timeOrigin || 1000 },
    alert: message => notices.push(['alert', message]),
    toastr: Object.fromEntries(['info', 'success', 'warning', 'error'].map(kind => [kind, message => notices.push([kind, message])])),
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    removeEventListener: (type, fn) => { listeners[type] = (listeners[type] || []).filter(item => item !== fn); },
  };
  if (options.noToast) delete window.toastr;
  if (options.jquery) window.$ = fn => { jqueryReady = fn; };
  if (options.contextError) window.SillyTavern = { getContext() { throw new Error('context unavailable'); } };
  else if (options.appEvents) window.SillyTavern = { getContext: () => ({ event_types: options.appEvents, eventSource: { on: (type, fn) => { (appListeners[type] ||= []).push(fn); if (options.appAlreadyReady) fn(); } } }) };
  Object.defineProperty(window, 'parent', { get() { throw new Error('扩展不应读取 parent'); } });
  if (!options.delayed) window.TavernHelper = helper;
  const sandbox = { window, document: doc, console: { log: (...args) => logs.push(args), warn: (...args) => warnings.push(args) },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; this.records = []; doc.observers.push(this); }
      observe(target) { this.target = target; }
      disconnect() { this.target = null; this.records = []; }
    },
    setTimeout: (fn, delay) => { timers.push({ fn, delay }); return timers.length; },
    __TAVERN_BATCH_DELETE_TEST__: value => { core = value; return { importSlashCommands: options.importSlashCommands || (async () => { throw new Error('mock: modules unavailable'); }) }; },
  };
  const run = () => vm.runInNewContext(source, sandbox, { filename: 'index.js' });
  run();
  return { doc, window, core, helper, state, notices, writes, reads, timers, logs, warnings, appListeners, reload: run,
    appEvent: type => (appListeners[type] || []).map(fn => fn()),
    jqueryReady: () => jqueryReady(),
    get elapsed() { return elapsed; },
    tick() { const timer = timers.shift(); assert.ok(timer, '存在待执行定时器'); elapsed += timer.delay; timer.fn(); },
    dispatchWindow: type => (listeners[type] || []).slice().forEach(fn => fn()),
    flushMutations() {
      for (const observer of doc.observers) {
        const records = observer.records.splice(0); if (records.length) observer.callback(records);
      }
    },
    open() { doc.getElementById(BAR_ID).click(); },
  };
}
const button = (env, text) => {
  const node = all(env.doc.body).find(node => node.tagName === 'button' && node.textContent === text);
  assert.ok(node, `存在按钮：${text}`); return node;
};
const modal = env => all(env.doc.body).find(node => node.className.split(' ').includes('tbd-root')) || null;
const floating = env => env.doc.getElementById(FLOAT_ID);
const checkbox = node => all(node).find(child => child.tagName === 'input' && child.type === 'checkbox');
const row = (env, name) => all(env.doc.body).find(node => node.className.split(' ').includes('tbd-row') && node.textContent.includes(name));
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log(`通过：${name}`); }

await test('manifest 是可安装的 v2.2.0 扩展，加载顺序在酒馆助手之后', () => {
  assert.deepEqual(manifest, {
    display_name: '酒馆助手批量删除', loading_order: 101, js: 'index.js', author: 'zyt260046',
    version: '2.2.0', homePage: 'https://github.com/zyt260046/tavern-helper-batch-delete',
    auto_update: true, minimum_client_version: '1.13.0',
  });
});
await test('异步等待 TavernHelper，主页面创建按钮并点击打开弹窗', () => {
  const env = environment({ delayed: true });
  for (const id of [SETTINGS_ID, BAR_ID, MENU_ID, FLOAT_ID]) assert.ok(env.doc.getElementById(id));
  for (const id of [BAR_ID, 'tavern-batch-delete-settings-open', 'tavern-batch-delete-menu-open']) {
    env.doc.getElementById(id).click(); assert.ok(modal(env)); assert.ok(modal(env).textContent.includes('未检测到酒馆助手')); button(env, '关闭').click();
  }
  assert.ok(env.notices.some(([, text]) => text.includes('正在打开批量删除')));
  env.tick(); env.tick(); assert.ok(floating(env));
  env.window.TavernHelper = env.helper; env.tick();
  assert.equal(env.elapsed, 1500); assert.ok(floating(env));
  assert.equal(env.timers.length, 0);
  env.open(); assert.ok(modal(env)); assert.deepEqual(env.reads, ['global']);
  assert.equal(checkbox(row(env, '批量删除脚本')).disabled, false);
});
await test('全选未启用含同名旧脚本，确认名单与备份一致，删除写回 global', async () => {
  const env = environment(); env.open(); button(env, '全选未启用').click();
  assert.ok(env.doc.body.textContent.includes('已选 4 个脚本'));
  assert.equal(checkbox(row(env, 'disabled-folder')).indeterminate, true);
  button(env, '删除所选').click(); assert.deepEqual(env.writes, []);
  const names = all(env.doc.body).find(node => node.className === 'tbd-confirm-list').textContent;
  assert.equal(names, '1. 批量删除脚本\n2. off-top\n3. off-child\n4. off-in-enabled');
  await button(env, '确认删除 4 个').click();
  assert.deepEqual(env.writes, ['global']);
  assert.deepEqual(env.state.global.map(tree => tree.id), ['on-top', 'disabled-folder', 'original-empty']);
  assert.deepEqual(env.state.global[1].scripts.map(item => item.id), ['on-child']);
  const backup = JSON.parse(await env.doc.lastBlob.text());
  assert.equal(backup.enabled, false);
  assert.deepEqual(backup.scripts, [fixture()[0], fixture()[1], fixture()[3].scripts[1], fixture()[4].scripts[0]]);
  assert.equal(env.doc.downloads.length, 1);
  assert.ok(env.notices.some(([kind, text]) => kind === 'success' && text.includes('已删除 4')));
});
await test('角色与预设删除只写对应 scope，切换清空选择', async () => {
  const env = environment(); env.state.character = [script('char', false)]; env.state.preset = [script('preset', false)];
  env.open(); button(env, '全选未启用').click();
  for (const scope of ['character', 'preset']) {
    const select = all(env.doc.body).find(node => node.tagName === 'select');
    select.value = scope; select.onchange();
    assert.ok(env.doc.body.textContent.includes('已选 0 个脚本'));
    button(env, '全选未启用').click(); button(env, '删除所选').click();
    await button(env, '确认删除 1 个').click(); assert.equal(env.state[scope].length, 0);
  }
  assert.deepEqual(env.writes, ['character', 'preset']); assert.deepEqual(env.state.global, fixture());
});
await test('TavernHelper 缺失等满 30 秒后明确提示并停止轮询', () => {
  const env = environment({ delayed: true });
  for (let i = 0; i < 59; i++) env.tick();
  assert.deepEqual(env.notices, [['info', LOAD_MESSAGE]]); env.tick();
  assert.equal(env.elapsed, 30000); assert.equal(env.timers.length, 0); assert.ok(floating(env));
  assert.deepEqual(env.notices, [['info', LOAD_MESSAGE], ['error', '未检测到酒馆助手，请先安装并启用酒馆助手后刷新；批量删除入口已保留，可在底栏或扩展设置中找到。']]);
});
await test('每个必需 API 缺失仍打开弹窗并显示版本问题，执行 toast 不依赖 API', () => {
  for (const name of ['getScriptTrees', 'replaceScriptTrees', 'updateScriptTreesWith']) {
    const env = environment({ missing: [name] });
    assert.ok(floating(env)); assert.equal(env.timers.length, 0);
    env.open(); assert.ok(modal(env));
    assert.ok(env.notices.some(([kind, text]) => kind === 'error' && text.includes(name) && text.includes('升级酒馆助手后刷新')));
    assert.ok(modal(env).querySelector('.tbd-list').textContent.includes(name));
    assert.equal(env.notices.filter(([, text]) => text === LOAD_MESSAGE).length, 1);
  }
});
await test('入口初始化失败与打开失败提示具体错误', () => {
  const env = environment();
  floating(env).remove(); env.doc.getElementById(BAR_ID).remove();
  env.doc.createElement = () => { throw new Error('DOM 创建失败'); };
  env.core.installEntries();
  assert.ok(env.notices.some(([kind, text]) => kind === 'error' && text.includes('初始化失败：DOM 创建失败')));
  const opened = environment(); opened.doc.createElement = env.doc.createElement; opened.open();
  assert.ok(opened.notices.some(([kind, text]) => kind === 'error' && text.includes('打开批量删除窗口失败：DOM 创建失败')));
});
await test('DOM 尚未就绪时 DOMContentLoaded 补装，不依赖 API', () => {
  const env = environment({ delayed: true, loading: true });
  assert.equal(floating(env), null);
  env.doc.body = new Element('body', env.doc); addContainers(env.doc);
  env.doc.listeners.DOMContentLoaded();
  for (const id of [SETTINGS_ID, BAR_ID, MENU_ID, FLOAT_ID]) assert.ok(env.doc.getElementById(id));
  env.open(); assert.ok(modal(env));
});
await test('按钮去重、加载 toast 会话节流、×隐藏与 pagehide 清理', () => {
  const env = environment(); env.open(); env.open();
  assert.equal(all(env.doc.body).filter(node => node.className === 'tbd-root').length, 1);
  button(env, '关闭').click(); env.reload();
  assert.equal(all(env.doc.body).filter(node => node.id === FLOAT_ID).length, 1);
  assert.equal(env.notices.filter(([, text]) => text === LOAD_MESSAGE).length, 1);
  button(env, '×').click(); assert.equal(floating(env), null); env.reload(); assert.equal(floating(env), null);
  assert.equal(env.window.sessionStorage.getItem('tavern-batch-delete-extension-floating-hidden-v2.1'), '1');
  const cleanup = environment(); cleanup.open(); cleanup.dispatchWindow('pagehide');
  assert.equal(floating(cleanup), null); assert.equal(modal(cleanup), null);
});
await test('同名脚本与旧 self ID 均无保护，文件夹变空移除，原空文件夹保留', () => {
  const { core } = environment();
  const legacy = script('self', false, '批量删除脚本');
  const trees = [legacy, folder('legacy-folder', false, [script('nested', true, '批量删除脚本')]), folder('empty', false, [])];
  assert.equal(core.isProtected(legacy, 'self'), false);
  assert.deepEqual([...core.disabledIds(trees, 'self')], ['self']);
  const result = core.filterTrees(trees, new Set(['self', 'nested']), 'self');
  assert.deepEqual(Array.from(result.removed, item => item.id), ['self', 'nested']);
  assert.equal(result.trees.length, 1); assert.equal(result.trees[0], trees[2]);
});
await test('取消与列表变化不写回或下载，备份关闭仍可删除', async () => {
  const env = environment(); env.open(); button(env, '全选未启用').click();
  button(env, '删除所选').click(); button(env, '取消').click(); assert.equal(env.writes.length, 0);
  button(env, '删除所选').click(); env.state.global.push(script('new', true));
  await button(env, '确认删除 4 个').click();
  assert.equal(env.writes.length, 0); assert.equal(env.doc.downloads.length, 0);
  assert.ok(env.notices.some(([, text]) => text.includes('已变化')));
  checkbox(all(env.doc.body).find(node => node.tagName === 'label' && node.textContent === '删除前下载备份')).checked = false;
  button(env, '全选未启用').click(); button(env, '删除所选').click(); await button(env, '确认删除 4 个').click();
  assert.deepEqual(env.writes, ['global']); assert.equal(env.doc.downloads.length, 0);
});
await test('名称纯文本渲染，备份下载失败提示，API 消失时阻止删除', async () => {
  const env = environment(); env.state.global = [script('evil', false, '<img src=x>')]; env.open();
  assert.ok(env.doc.body.textContent.includes('<img src=x>'));
  assert.equal(all(env.doc.body).filter(node => node.tagName === 'img').length, 0);
  env.doc.defaultView.URL.createObjectURL = () => { throw new Error('下载被阻止'); };
  button(env, '全选未启用').click(); button(env, '删除所选').click(); await button(env, '确认删除 1 个').click();
  assert.deepEqual(env.writes, ['global']);
  assert.ok(env.notices.some(([kind, text]) => kind === 'warning' && text.includes('备份下载失败')));
  const gone = environment(); gone.open(); button(gone, '全选未启用').click(); button(gone, '删除所选').click();
  delete gone.window.TavernHelper;
  await button(gone, '确认删除 4 个').click(); assert.equal(gone.writes.length, 0); assert.equal(gone.doc.downloads.length, 0);
  assert.ok(gone.notices.some(([kind, text]) => kind === 'error' && text.includes('未检测到酒馆助手')));
});
await test('三个主入口都打开弹窗，设置抽屉可展开', () => {
  const env = environment();
  const settings = env.doc.getElementById(SETTINGS_ID);
  assert.equal(settings.parentNode.id, 'extensions_settings');
  assert.ok(settings.textContent.includes('酒馆助手批量删除'));
  const header = settings.children[0].children[0], content = settings.children[0].children[1];
  header.click(); assert.equal(content.style.display, 'block');
  assert.equal(header.attributes['aria-expanded'], 'true');
  header.click(); assert.equal(content.style.display, 'none');
  assert.equal(env.doc.getElementById(BAR_ID).parentNode.id, 'rightSendForm');
  for (const id of [BAR_ID, 'tavern-batch-delete-settings-open', 'tavern-batch-delete-menu-open']) {
    env.doc.getElementById(id).click(); assert.ok(modal(env)); button(env, '关闭').click();
  }
  for (let i = 0; i < 5; i++) env.core.installEntries();
  for (const id of [SETTINGS_ID, BAR_ID, MENU_ID, FLOAT_ID]) {
    assert.equal(all(env.doc.body).filter(node => node.id === id).length, 1);
  }
});
await test('容器后出现靠重试补装，重建靠 Observer 补装，自身 mutation 不循环', () => {
  const env = environment({ noContainers: true });
  assert.ok(floating(env)); assert.equal(env.doc.getElementById(BAR_ID), null);
  addContainers(env.doc); env.tick();
  for (const id of [SETTINGS_ID, BAR_ID, MENU_ID]) assert.ok(env.doc.getElementById(id));
  env.flushMutations(); if (env.timers.length) env.tick();
  env.flushMutations(); assert.equal(env.timers.length, 0);
  for (const id of ['extensions_settings', 'extensionsMenu', 'send_form']) env.doc.getElementById(id).remove();
  addContainers(env.doc); env.flushMutations();
  assert.equal(env.timers.length, 1); env.tick();
  for (const id of [SETTINGS_ID, BAR_ID, MENU_ID]) assert.ok(env.doc.getElementById(id));
  env.flushMutations(); assert.equal(env.timers.length, 0);
  env.doc.getElementById(BAR_ID).remove(); env.flushMutations(); env.tick();
  assert.ok(env.doc.getElementById(BAR_ID));
  env.flushMutations(); assert.equal(env.timers.length, 0);
  const late = environment({ noContainers: true });
  for (let i = 0; i < 60; i++) late.tick();
  assert.equal(late.timers.length, 0);
  addContainers(late.doc); late.flushMutations(); late.tick();
  for (const id of [SETTINGS_ID, BAR_ID, MENU_ID]) assert.ok(late.doc.getElementById(id));
  late.flushMutations(); assert.equal(late.timers.length, 0);
});
await test('备用容器优先级正确，晚出现的首选底栏会接管按钮', () => {
  for (const destination of ['leftSendForm', 'qr--bar', null]) {
    const env = environment({ settings: 'extensions_settings2', destination });
    assert.equal(env.doc.getElementById(SETTINGS_ID).parentNode.id, 'extensions_settings2');
    assert.equal(env.doc.getElementById(BAR_ID).parentNode.id, destination || 'send_form');
    const preferred = env.doc.createElement('div'); preferred.id = 'rightSendForm';
    env.doc.getElementById('send_form').appendChild(preferred); env.flushMutations(); env.tick();
    assert.equal(env.doc.getElementById(BAR_ID).parentNode, preferred);
    env.flushMutations(); assert.equal(env.timers.length, 0);
  }
});
await test('旧隐藏与提示标记不影响 v2.2，每次刷新提示一次', () => {
  const storage = makeStorage();
  storage.setItem('tavern-batch-delete-extension-floating-hidden-v2', '1');
  storage.setItem('tavern-batch-delete-extension-load-notice-v2', '1');
  const env = environment({ storage }); assert.ok(floating(env));
  env.reload(); assert.equal(env.notices.filter(([, text]) => text === LOAD_MESSAGE).length, 1);
  const refreshed = environment({ storage, timeOrigin: 2000 });
  assert.equal(refreshed.notices.filter(([, text]) => text === LOAD_MESSAGE).length, 1);
});
await test('APP_READY 与 APP_INITIALIZED 延后补装，晚监听自动触发也可安装', () => {
  for (const appEvents of [{ APP_READY: 'ready', APP_INITIALIZED: 'initialized' }, { APP_READY: 'ready' }, { APP_INITIALIZED: 'initialized' }]) {
    const env = environment({ noContainers: true, appEvents });
    addContainers(env.doc);
    for (const type of Object.values(appEvents)) {
      assert.equal(env.appListeners[type].length, 1);
      assert.deepEqual(env.appEvent(type), [undefined], 'handler 同步返回，不阻塞 ST');
    }
    assert.equal(env.doc.getElementById(BAR_ID), null);
    const pending = env.timers.filter(timer => timer.delay === 0);
    assert.equal(pending.length, Object.keys(appEvents).length);
    pending.forEach(timer => timer.fn());
    assert.ok(env.doc.getElementById(BAR_ID));
    assert.equal(all(env.doc.body).filter(node => node.id === SETTINGS_ID).length, 1);
    assert.equal(env.notices.filter(([, text]) => text === LOAD_MESSAGE).length, 1);
  }
  const late = environment({ appEvents: { APP_READY: 'ready' }, appAlreadyReady: true });
  late.timers.find(timer => timer.delay === 0).fn();
  assert.ok(late.doc.getElementById(BAR_ID));
});
await test('getContext 抛错静默回退，jQuery ready 与立即安装并存', () => {
  const fallback = environment({ contextError: true });
  fallback.open(); assert.ok(modal(fallback));
  const env = environment({ noContainers: true, jquery: true });
  addContainers(env.doc); env.jqueryReady(); env.jqueryReady();
  for (const id of [SETTINGS_ID, BAR_ID, MENU_ID, FLOAT_ID]) {
    assert.equal(all(env.doc.body).filter(node => node.id === id).length, 1);
  }
});
await test('settings2 优先，旧宿主条目迁移后全文档仍只有一份', () => {
  const env = environment(); const existing = env.doc.getElementById(SETTINGS_ID);
  const preferred = env.doc.createElement('div'); preferred.id = 'extensions_settings2'; env.doc.body.appendChild(preferred);
  env.core.installEntries(); env.core.installEntries();
  assert.equal(existing.parentNode, preferred);
  assert.equal(all(env.doc.documentElement).filter(node => node.id === SETTINGS_ID).length, 1);
  const fresh = environment({ settings: 'extensions_settings2' });
  const old = fresh.doc.createElement('div'); old.id = 'extensions_settings'; fresh.doc.body.appendChild(old);
  fresh.core.installEntries(); assert.equal(fresh.doc.getElementById(SETTINGS_ID).parentNode.id, 'extensions_settings2');
});
await test('斜杠命令成功注册一次，英文命令与别名打开弹窗且返回空串', async () => {
  let imports = 0, registrations = 0, command;
  const env = environment({ importSlashCommands: async () => {
    imports++;
    return [{ SlashCommandParser: { addCommandObject(value) { registrations++; command = value; } } },
      { SlashCommand: { fromProps: value => value } }];
  } });
  const first = env.core.registerSlashCommand();
  assert.equal(first, env.core.registerSlashCommand());
  assert.equal(await first, true);
  assert.equal(imports, 1); assert.equal(registrations, 1);
  assert.equal(command.name, 'batch-delete-scripts'); assert.deepEqual(Array.from(command.aliases), ['bds']);
  assert.equal(command.helpString, '打开酒馆助手批量删除弹窗，底栏输入 /batch-delete-scripts 或 /bds');
  assert.equal(command.callback(), ''); assert.ok(modal(env));
  assert.equal(env.warnings.length, 0);
});
await test('斜杠 import 失败、类缺失、注册抛错均静默降级且不重复副作用', async () => {
  for (const importSlashCommands of [
    async () => { throw new Error('import failed'); },
    async () => [{}, {}],
    async () => [{ SlashCommandParser: { addCommandObject() { throw new Error('registration failed'); } } }, { SlashCommand: { fromProps: value => value } }],
  ]) {
    const env = environment({ importSlashCommands });
    assert.equal(await env.core.registerSlashCommand(), false);
    assert.equal(await env.core.registerSlashCommand(), false);
    assert.equal(env.warnings.length, 1);
    for (const id of [BAR_ID, 'tavern-batch-delete-settings-open', 'tavern-batch-delete-menu-open']) {
      env.doc.getElementById(id).click(); assert.ok(modal(env)); button(env, '关闭').click();
    }
    assert.equal(env.notices.some(([kind]) => kind === 'alert'), false);
  }
});
await test('执行诊断日志与 toast 不等待酒馆助手，toastr 不可用不 alert', () => {
  const env = environment({ delayed: true });
  assert.deepEqual(env.logs[0], ['[酒馆助手批量删除] v2.2.0 script executed']);
  assert.deepEqual(env.notices, [['info', LOAD_MESSAGE]]);
  env.window.sessionStorage = null;
  env.doc.listeners.DOMContentLoaded();
  assert.equal(env.notices.filter(([, text]) => text === LOAD_MESSAGE).length, 1);
  const silent = environment({ delayed: true, noToast: true });
  assert.equal(silent.notices.length, 0); assert.ok(silent.doc.getElementById(BAR_ID));
});
await test('stale active 自愈，关闭后可以再次打开，root 关键样式 inline important', () => {
  const env = environment(); env.open(); const previous = modal(env);
  previous.remove(); env.open(); assert.ok(modal(env)); assert.notEqual(modal(env), previous);
  assert.equal((env.doc.events.keydown || []).length, 1);
  for (const [key, value] of Object.entries({ position: 'fixed', inset: '0', 'z-index': '2147483647', display: 'flex' })) {
    assert.equal(modal(env).style.getPropertyValue(key), value);
    assert.equal(modal(env).style.getPropertyPriority(key), 'important');
  }
  button(env, '关闭').click(); assert.equal(modal(env), null); assert.equal(env.doc.body.style.overflow, undefined);
  env.open(); assert.ok(modal(env));
});
await test('root append 失败或不可见时回退 documentElement', () => {
  for (const invisible of [false, true]) {
    const env = environment();
    if (invisible) env.window.getComputedStyle = () => ({ display: 'none' });
    else {
      const append = env.doc.body.appendChild.bind(env.doc.body);
      env.doc.body.appendChild = node => { if (node.className === 'tbd-root') throw new Error('body blocked'); return append(node); };
    }
    env.open(); const root = env.doc.documentElement.querySelector('.tbd-root');
    assert.ok(root); assert.equal(root.parentNode, env.doc.documentElement);
    root.querySelector('button').click(); assert.equal(env.doc.documentElement.querySelector('.tbd-root'), null);
  }
});
await test('克隆及移动后的所有入口与 header 由 document 捕获处理，菜单拦截不会阻止打开', () => {
  const env = environment();
  const ids = [BAR_ID, 'tavern-batch-delete-settings-open', 'tavern-batch-delete-menu-open'];
  const menu = env.doc.getElementById(MENU_ID); let parentClicks = 0;
  menu.onclick = () => { parentClicks++; menu.remove(); };
  for (const id of ids) {
    const original = env.doc.getElementById(id), parent = original.parentNode, clone = original.cloneNode(true);
    original.remove(); parent.appendChild(clone);
    assert.equal(clone.onclick, undefined);
    (clone.children[0] || clone).click(); assert.ok(modal(env));
    assert.equal(env.doc.lastClick.defaultPrevented, true); assert.equal(env.doc.lastClick.stopped, true);
    button(env, '关闭').click();
  }
  assert.equal(parentClicks, 0);
  const originalDrawer = env.doc.getElementById(SETTINGS_ID).children[0];
  const clonedDrawer = originalDrawer.cloneNode(true); originalDrawer.remove(); env.doc.getElementById(SETTINGS_ID).appendChild(clonedDrawer);
  clonedDrawer.children[0].children[0].click(); assert.equal(clonedDrawer.children[1].style.display, 'block');
  clonedDrawer.children[0].click(); assert.equal(clonedDrawer.children[1].style.display, 'none');
  const float = floating(env).querySelector('.tbd-floating-open');
  const moved = float.cloneNode(true); float.remove(); env.doc.body.appendChild(moved); moved.click(); assert.ok(modal(env));
});
await test('父容器 pointer-events none 时入口自身 auto important，重复委托安装只触发一次', () => {
  const env = environment(); env.doc.getElementById('rightSendForm').style.pointerEvents = 'none';
  for (const entry of [env.doc.getElementById(BAR_ID), env.doc.getElementById('tavern-batch-delete-settings-open'), env.doc.getElementById('tavern-batch-delete-menu-open'), floating(env).querySelector('.tbd-floating-open')]) {
    assert.equal(entry.style.getPropertyValue('pointer-events'), 'auto');
    assert.equal(entry.style.getPropertyPriority('pointer-events'), 'important');
    assert.equal(entry.style.getPropertyPriority('z-index'), 'important');
    if (entry.tagName === 'button') assert.equal(entry.type, 'button');
  }
  for (let i = 0; i < 5; i++) { env.core.installClickDelegate(); env.core.installEntries(); }
  assert.equal(env.doc.events.click.filter(item => item.capture).length, 1);
  env.open(); assert.ok(modal(env));
  assert.equal(env.notices.filter(([, text]) => text === '正在打开批量删除…').length, 1);
  assert.ok(env.logs.some(([text]) => text.includes(BAR_ID)));
  button(env, '关闭').click(); env.reload(); env.open();
  assert.equal(env.doc.events.click.filter(item => item.capture).length, 1);
  assert.equal(all(env.doc.body).filter(node => node.className === 'tbd-root').length, 1);
});
console.log(`\n扩展版全部 ${passed} 组测试通过。DOM 为最小 mock，未验证真实移动端排版与文件落盘。`);
