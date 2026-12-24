import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
const manifest = JSON.parse(fs.readFileSync(new URL('./manifest.json', import.meta.url), 'utf8'));
const FLOAT_ID = 'tavern-batch-delete-floating-entry';
const SETTINGS_ID = 'tavern-batch-delete-settings-entry';
const BAR_ID = 'tavern-batch-delete-bar-entry';
const MENU_ID = 'tavern-batch-delete-menu-entry';
const LOAD_MESSAGE = '酒馆助手批量删除已加载：点底栏「批量删除」，或扩展设置「酒馆助手批量删除」打开；魔法棒菜单也有入口。';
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
    Object.assign(this, { tagName: tag, ownerDocument: doc, children: [], style: {}, attributes: {},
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
  querySelectorAll() { return all(this).filter(node => ['button', 'input', 'select'].includes(node.tagName) && !node.disabled); }
  click() {
    if (this.disabled) return;
    if (this.tagName === 'a') this.ownerDocument.downloads.push({ filename: this.download, href: this.href });
    return this.onclick?.({ target: this });
  }
}
const all = node => node ? [node, ...node.children.flatMap(all)] : [];
function makeDocument() {
  const doc = { downloads: [], listeners: {}, readyState: 'complete', observers: [],
    record(target, addedNodes, removedNodes) {
      for (const observer of doc.observers) {
        if (observer.target?.contains(target)) observer.records.push({ type: 'childList', target, addedNodes, removedNodes });
      }
    },
    createElement: tag => new Element(tag, doc),
    getElementById: id => all(doc.body).find(node => node.id === id) || null,
    addEventListener: (type, fn) => { doc.listeners[type] = fn; },
    removeEventListener: type => { delete doc.listeners[type]; },
  };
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
  const doc = makeDocument(), notices = [], writes = [], reads = [], timers = [], listeners = {};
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
  Object.defineProperty(window, 'parent', { get() { throw new Error('扩展不应读取 parent'); } });
  if (!options.delayed) window.TavernHelper = helper;
  const sandbox = { window, document: doc, console: { log() {}, warn() {} },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; this.records = []; doc.observers.push(this); }
      observe(target) { this.target = target; }
      disconnect() { this.target = null; this.records = []; }
    },
    setTimeout: (fn, delay) => { timers.push({ fn, delay }); return timers.length; },
    __TAVERN_BATCH_DELETE_TEST__: value => { core = value; },
  };
  const run = () => vm.runInNewContext(source, sandbox, { filename: 'index.js' });
  run();
  return { doc, window, core, helper, state, notices, writes, reads, timers, reload: run,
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

await test('manifest 是可安装的 v2.1.0 扩展，加载顺序在酒馆助手之后', () => {
  assert.deepEqual(manifest, {
    display_name: '酒馆助手批量删除', loading_order: 101, js: 'index.js', author: 'zyt260046',
    version: '2.1.0', homePage: 'https://github.com/zyt260046/tavern-helper-batch-delete',
    auto_update: true, minimum_client_version: '1.13.0',
  });
});
await test('异步等待 TavernHelper，主页面创建按钮并点击打开弹窗', () => {
  const env = environment({ delayed: true });
  for (const id of [SETTINGS_ID, BAR_ID, MENU_ID, FLOAT_ID]) assert.ok(env.doc.getElementById(id));
  for (const id of [BAR_ID, 'tavern-batch-delete-settings-open', 'tavern-batch-delete-menu-open']) {
    env.doc.getElementById(id).click(); assert.equal(modal(env), null);
  }
  assert.ok(env.notices.some(([, text]) => text.includes('未检测到酒馆助手')));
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
  assert.equal(env.notices.length, 0); env.tick();
  assert.equal(env.elapsed, 30000); assert.equal(env.timers.length, 0); assert.ok(floating(env));
  assert.deepEqual(env.notices, [['error', '未检测到酒馆助手，请先安装并启用酒馆助手后刷新；批量删除入口已保留，可在底栏或扩展设置中找到。']]);
});
await test('每个必需 API 缺失都提示版本问题，不误报加载成功', () => {
  for (const name of ['getScriptTrees', 'replaceScriptTrees', 'updateScriptTreesWith']) {
    const env = environment({ missing: [name] });
    assert.ok(floating(env)); assert.equal(env.timers.length, 0);
    env.open(); assert.equal(modal(env), null);
    assert.ok(env.notices.some(([kind, text]) => kind === 'error' && text.includes(name) && text.includes('升级酒馆助手后刷新')));
    assert.equal(env.notices.some(([, text]) => text === LOAD_MESSAGE), false);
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
  env.open(); assert.equal(modal(env), null);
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
await test('旧隐藏与提示标记不影响 v2.1，每次刷新提示一次', () => {
  const storage = makeStorage();
  storage.setItem('tavern-batch-delete-extension-floating-hidden-v2', '1');
  storage.setItem('tavern-batch-delete-extension-load-notice-v2', '1');
  const env = environment({ storage }); assert.ok(floating(env));
  env.reload(); assert.equal(env.notices.filter(([, text]) => text === LOAD_MESSAGE).length, 1);
  const refreshed = environment({ storage, timeOrigin: 2000 });
  assert.equal(refreshed.notices.filter(([, text]) => text === LOAD_MESSAGE).length, 1);
});
console.log(`\n扩展版全部 ${passed} 组测试通过。DOM 为最小 mock，未验证真实移动端排版与文件落盘。`);
