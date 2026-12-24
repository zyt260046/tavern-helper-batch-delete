import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('./batch-delete-scripts.js', import.meta.url), 'utf8');
const FLOAT_ID = 'tavern-batch-delete-floating-entry';
const LOAD_MESSAGE = '批量删除脚本已加载，点右下角悬浮按钮或脚本按钮打开';
const script = (id, enabled, name = id) => ({
  type: 'script', id, enabled, name, content: `code:${id}`, info: '作者注释',
  button: { enabled: true, buttons: [{ name: '按钮', visible: true }] },
  data: { nested: { value: id } }, export_with: { data: false, button: false },
});
const folder = (id, enabled, scripts) => ({ type: 'folder', id, name: id, enabled, icon: 'folder', color: '#123', scripts });
const fixture = () => [
  script('self', false, '批量删除脚本'),
  script('off-top', false), script('on-top', true),
  folder('disabled-folder', false, [script('on-child', true), script('off-child', false)]),
  folder('enabled-folder', true, [script('off-in-enabled', false), script('on-other', true)]),
  folder('will-empty', true, [script('only-off', false)]),
  folder('original-empty', false, []),
];

// 最小 DOM：实现脚本使用的节点、事件、文本及下载接口，不模拟浏览器排版。
class Element {
  constructor(tag, doc) {
    this.tagName = tag; this.ownerDocument = doc; this.children = []; this.style = {};
    this.attributes = {}; this.className = ''; this.id = ''; this.value = ''; this._text = '';
    this.checked = false; this.disabled = false; this.indeterminate = false;
    if (tag === 'a') this.download = '';
  }
  get textContent() { return this._text + this.children.map(node => node.textContent).join(''); }
  set textContent(value) { this._text = String(value); this.children = []; }
  appendChild(node) { node.parentNode = this; this.children.push(node); return node; }
  replaceChildren(...nodes) { this.children.forEach(node => { node.parentNode = null; }); this.children = []; nodes.forEach(node => this.appendChild(node)); }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(node => node !== this); this.parentNode = null; }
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
const all = node => [node, ...node.children.flatMap(all)];
function makeDocument() {
  const doc = { downloads: [], listeners: {}, createElement: tag => new Element(tag, doc),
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
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => { values.set(key, String(value)); },
  };
}
function environment(options = {}) {
  const local = makeDocument(), parent = makeDocument();
  const state = { global: fixture(), character: [], preset: [] };
  const notices = [], registered = [], events = {}, writes = [];
  const windowListeners = {};
  let core;
  const window = { parent: { document: parent }, alert: message => notices.push(['alert', message]),
    addEventListener: (type, fn) => { (windowListeners[type] ||= []).push(fn); },
    removeEventListener: (type, fn) => { windowListeners[type] = (windowListeners[type] || []).filter(item => item !== fn); },
  };
  if (options.crossOrigin) Object.defineProperty(window, 'parent', { get() { throw new Error('跨域'); } });
  if (options.sessionStorage) {
    window.sessionStorage = options.sessionStorage;
    if (!options.crossOrigin) window.parent.sessionStorage = options.sessionStorage;
  }
  const sandbox = {
    window, document: local, console, Blob,
    setTimeout: () => 1,
    __TAVERN_BATCH_DELETE_TEST__: value => { core = value; },
    getScriptId: () => 'self',
    getScriptTrees: ({ type }) => structuredClone(state[type]),
    replaceScriptTrees: (trees, { type }) => { writes.push(type); state[type] = structuredClone(trees); },
    updateScriptTreesWith: (fn, { type }) => {
      const result = fn(structuredClone(state[type]));
      writes.push(type); state[type] = structuredClone(result); return structuredClone(result);
    },
    appendInexistentScriptButtons: buttons => registered.push(...buttons),
    getButtonEvent: name => `button:${name}`,
    eventOn: (event, fn) => { events[event] = fn; },
    toastr: Object.fromEntries(['info', 'error', 'success', 'warning'].map(kind => [kind, message => notices.push([kind, message])])),
  };
  for (const name of options.missing || []) delete sandbox[name];
  const run = () => vm.runInNewContext(source, sandbox, { filename: 'batch-delete-scripts.js' });
  run();
  return { core, state, notices, registered, events, writes, local, parent, sandbox,
    reload: run,
    dispatchWindow: (type, event = {}) => (windowListeners[type] || []).slice().forEach(fn => fn(event)),
    open: () => events['button:批量删除脚本'](), doc: options.crossOrigin ? local : parent };
}
const button = (env, text) => {
  const node = all(env.doc.body).find(node => node.tagName === 'button' && node.textContent === text);
  assert.ok(node, `存在按钮：${text}`); return node;
};
const select = env => all(env.doc.body).find(node => node.tagName === 'select');
const search = env => all(env.doc.body).find(node => node.tagName === 'input' && node.type === 'search');
const row = (env, name) => all(env.doc.body).find(node => node.className.split(' ').includes('tbd-row') && node.textContent.includes(name));
const checkbox = node => all(node).find(child => child.tagName === 'input' && child.type === 'checkbox');
const modal = env => all(env.doc.body).find(node => node.className.split(' ').includes('tbd-root')) || null;
const floating = env => all(env.doc.body).find(node => node.id === FLOAT_ID) || null;
let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log(`通过：${name}`); }

await test('纯逻辑：未启用集合按子脚本 enabled 判断，排除自身', () => {
  const { core } = environment();
  assert.deepEqual([...core.disabledIds(fixture(), 'self')], ['off-top', 'off-child', 'off-in-enabled', 'only-off']);
});
await test('纯逻辑：过滤保留顺序、字段、引用，移除新空文件夹，保留原空文件夹', () => {
  const { core } = environment(); const trees = fixture(); const before = JSON.stringify(trees);
  const result = core.filterTrees(trees, new Set(['self', 'off-top', 'off-child', 'only-off']), 'self');
  assert.deepEqual(Array.from(result.trees, tree => tree.id), ['self', 'on-top', 'disabled-folder', 'enabled-folder', 'original-empty']);
  assert.deepEqual(Array.from(result.removed, item => item.id), ['off-top', 'off-child', 'only-off']);
  assert.equal(result.trees[0], trees[0]); assert.equal(result.trees[1], trees[2]);
  assert.equal(result.trees[2].scripts[0], trees[3].scripts[0]);
  assert.equal(result.trees[3], trees[4]); assert.equal(result.trees[4], trees[6]);
  assert.equal(JSON.stringify(trees), before);
  assert.deepEqual(structuredClone(result.trees[2]), { ...trees[3], scripts: [trees[3].scripts[0]] });
});
await test('纯逻辑：getScriptId 缺失时保护所有同名脚本，包括文件夹内自身', () => {
  const { core } = environment({ missing: ['getScriptId'] });
  const trees = [folder('f', false, [script('renamed-id', false, '批量删除脚本'), script('other', false)])];
  assert.deepEqual([...core.disabledIds(trees, '')], ['other']);
  const result = core.filterTrees(trees, new Set(['renamed-id', 'other']), '');
  assert.equal(result.trees[0].scripts[0].id, 'renamed-id'); assert.equal(result.removed.length, 1);
  assert.equal(core.isProtected(script('self', true, '已改名'), 'self'), true);
  assert.equal(core.isProtected(script('another', false, '批量删除脚本'), 'self'), false);
});
await test('注册按钮；优先 parent；自我保护；确认前不写入；备份 JSON 和实际删除一致', async () => {
  const env = environment();
  assert.equal(env.registered[0].name, '批量删除脚本'); assert.equal(env.registered[0].visible, true);
  env.open(); assert.equal(env.local.body.children.length, 0);
  assert.equal(checkbox(row(env, '批量删除脚本')).disabled, true);
  button(env, '全选未启用').click();
  assert.ok(env.doc.body.textContent.includes('已选 4 个脚本'));
  button(env, '删除所选').click(); assert.equal(env.writes.length, 0);
  assert.ok(env.doc.body.textContent.includes('off-in-enabled'));
  await button(env, '确认删除 4 个').click();
  assert.equal(env.writes.length, 1); assert.equal(env.writes[0], 'global');
  assert.deepEqual(env.state.global.map(tree => tree.id), ['self', 'on-top', 'disabled-folder', 'enabled-folder', 'original-empty']);
  assert.deepEqual(env.state.global[3].scripts.map(item => item.id), ['on-other']);
  assert.equal(env.doc.downloads.length, 1);
  const backup = JSON.parse(await env.doc.lastBlob.text());
  assert.equal(backup.type, 'folder'); assert.equal(backup.enabled, false);
  assert.deepEqual(backup.scripts.map(item => item.id), ['off-top', 'off-child', 'off-in-enabled', 'only-off']);
  assert.deepEqual(backup.scripts[0], fixture()[1]);
  assert.ok(env.notices.some(([kind, text]) => kind === 'success' && text.includes('4')));
  assert.ok(env.doc.body.textContent.includes('已选 0 个脚本'));
});
await test('文件夹部分选择为 indeterminate；搜索不丢选择；全选/反选/清空', () => {
  const env = environment(); env.open(); button(env, '全选未启用').click();
  assert.equal(checkbox(row(env, 'disabled-folder')).indeterminate, true);
  const input = search(env); input.value = '不存在'; input.oninput();
  assert.ok(env.doc.body.textContent.includes('已选 4 个脚本'));
  button(env, '全选').click(); assert.ok(env.doc.body.textContent.includes('已选 7 个脚本'));
  button(env, '反选').click(); assert.ok(env.doc.body.textContent.includes('已选 0 个脚本'));
  button(env, '反选').click(); button(env, '清空').click();
  input.value = ''; input.oninput();
  const check = checkbox(row(env, 'disabled-folder')); check.checked = true; check.onchange();
  assert.equal(checkbox(row(env, 'disabled-folder')).checked, true);
  assert.ok(env.doc.body.textContent.includes('已选 2 个脚本'));
});
await test('切换范围重新读取并清空选择；角色与预设删除只写对应范围', async () => {
  const env = environment(); env.state.character = [script('char-off', false)]; env.state.preset = [script('preset-off', false)]; env.open();
  button(env, '全选未启用').click();
  for (const scope of ['character', 'preset']) {
    const control = select(env); control.value = scope; control.onchange();
    assert.ok(env.doc.body.textContent.includes('已选 0 个脚本'));
    button(env, '全选未启用').click(); button(env, '删除所选').click(); await button(env, '确认删除 1 个').click();
    assert.equal(env.state[scope].length, 0);
  }
  assert.deepEqual(env.writes, ['character', 'preset']); assert.equal(env.state.global.length, fixture().length);
});
await test('取消确认不删除；确认期间列表变化时阻止写入和下载', async () => {
  const env = environment(); env.open(); button(env, '全选未启用').click(); button(env, '删除所选').click(); button(env, '取消').click();
  assert.equal(env.writes.length, 0); button(env, '删除所选').click(); env.state.global.push(script('new', true));
  await button(env, '确认删除 4 个').click();
  assert.equal(env.writes.length, 0); assert.equal(env.doc.downloads.length, 0);
  assert.ok(env.notices.some(([, text]) => text.includes('已变化')));
});
await test('备份下载失败仍执行已确认删除并提示；关闭备份不下载；get+replace 回退', async () => {
  const env = environment({ missing: ['updateScriptTreesWith'] }); env.open();
  env.doc.defaultView.URL.createObjectURL = () => { throw new Error('download blocked'); };
  button(env, '全选未启用').click(); button(env, '删除所选').click(); await button(env, '确认删除 4 个').click();
  assert.equal(env.writes.length, 1); assert.ok(env.notices.some(([kind, text]) => kind === 'warning' && text.includes('备份下载失败')));
  const second = environment(); second.open();
  const backupCheck = all(second.doc.body).find(node => node.tagName === 'label' && node.textContent === '删除前下载备份');
  checkbox(backupCheck).checked = false;
  button(second, '全选未启用').click(); button(second, '删除所选').click(); await button(second, '确认删除 4 个').click();
  assert.equal(second.doc.downloads.length, 0); assert.equal(second.writes.length, 1);
});
await test('空列表、无未启用脚本、旧版 API、读取失败都有提示', () => {
  const empty = environment(); empty.state.global = []; empty.open();
  assert.ok(empty.doc.body.textContent.includes('此范围没有脚本')); button(empty, '全选未启用').click();
  assert.ok(empty.notices.some(([, text]) => text.includes('没有可选择的未启用')));
  const old = environment({ missing: ['getScriptTrees'] }); old.open();
  assert.ok(old.notices.some(([, text]) => text.includes('缺少脚本列表 API'))); assert.equal(modal(old), null);
  const noButton = environment({ missing: ['eventOn', 'toastr'] });
  assert.ok(noButton.notices.some(([, text]) => text.includes('缺少脚本按钮 API')));
  assert.ok(floating(noButton));
  const failed = environment(); failed.sandbox.getScriptTrees = () => { throw new Error('无角色'); }; failed.open();
  assert.ok(failed.doc.body.textContent.includes('读取全局脚本失败')); assert.equal(button(failed, '删除所选').disabled, true);
});
await test('加载完成提示一次；sessionStorage 节流，拿不到存储时直接提示，toastr 缺失静默', () => {
  const count = env => env.notices.filter(([kind, text]) => kind === 'info' && text === LOAD_MESSAGE).length;
  const storage = makeStorage();
  const env = environment({ sessionStorage: storage });
  assert.equal(count(env), 1);
  env.reload(); assert.equal(count(env), 1);
  const noStorage = environment();
  assert.equal(count(noStorage), 1); noStorage.reload(); assert.equal(count(noStorage), 2);
  const silent = environment({ missing: ['toastr'] });
  assert.equal(silent.notices.some(([kind, text]) => kind === 'alert' && text === LOAD_MESSAGE), false);
});
await test('悬浮按钮创建/查重/点击打开/×会话隐藏/pagehide 清理', () => {
  const storage = makeStorage();
  const env = environment({ sessionStorage: storage });
  const entry = floating(env); assert.ok(entry);
  const open = all(entry).find(node => node.tagName === 'button' && node.textContent === '批量删除'); assert.ok(open);
  open.click(); assert.ok(modal(env)); button(env, '关闭').click(); assert.equal(modal(env), null);
  env.reload();
  assert.equal(all(env.parent.body).filter(node => node.id === FLOAT_ID).length, 1);
  const close = all(floating(env)).find(node => node.tagName === 'button' && node.textContent === '×'); assert.ok(close);
  close.click(); assert.equal(floating(env), null);
  env.reload(); assert.equal(floating(env), null);
  assert.equal(storage.getItem('tavern-batch-delete-floating-hidden-v2'), '1');
  const cleanupEnv = environment();
  assert.ok(floating(cleanupEnv)); cleanupEnv.dispatchWindow('pagehide'); assert.equal(floating(cleanupEnv), null);
  const broken = environment();
  broken.parent.createElement = () => { throw new Error('DOM 创建失败'); };
  all(floating(broken)).find(node => node.tagName === 'button' && node.textContent === '批量删除').click();
  assert.ok(broken.notices.some(([kind, text]) => kind === 'error' && text.includes('打开批量删除窗口失败') && text.includes('DOM 创建失败')));
});
await test('按钮 API 缺失时降级为悬浮按钮并可打开弹窗', () => {
  const env = environment({ missing: ['appendInexistentScriptButtons', 'eventOn', 'getButtonEvent'] });
  assert.equal(env.registered.length, 0);
  assert.ok(env.notices.some(([kind, text]) => kind === 'warning' && text.includes('缺少脚本按钮 API') && text.includes('悬浮按钮')));
  const entry = floating(env); assert.ok(entry);
  all(entry).find(node => node.tagName === 'button' && node.textContent === '批量删除').click();
  assert.ok(modal(env));
});
await test('跨域 parent 回退；名称按纯文本渲染；重复打开单窗口；关闭移除窗口', () => {
  const env = environment({ crossOrigin: true }); env.state.global = [script('evil', false, '<img src=x onerror=alert(1)>')]; env.open();
  assert.equal(env.parent.body.children.length, 0); assert.ok(env.local.body.textContent.includes('<img src=x onerror=alert(1)>'));
  assert.equal(all(env.doc.body).filter(node => node.tagName === 'img').length, 0);
  assert.ok(floating(env));
  env.open(); assert.equal(all(env.doc.body).filter(node => node.className.split(' ').includes('tbd-root')).length, 1);
  button(env, '关闭').click(); assert.equal(modal(env), null); assert.ok(floating(env));
});
await test('大量选择确认截断名单且保留总数；文件夹内自身防止新空文件夹删除', () => {
  const env = environment(); env.state.global = Array.from({ length: 45 }, (_, i) => script(`script-${i}`, false)); env.open();
  button(env, '全选未启用').click(); button(env, '删除所选').click();
  assert.ok(env.doc.body.textContent.includes('另有 5 个，共 45 个')); assert.equal(env.writes.length, 0);
  const trees = [folder('protected-folder', false, [script('self', true), script('other', false)])];
  const result = env.core.filterTrees(trees, new Set(['self', 'other']), 'self');
  assert.equal(result.trees[0].scripts[0].id, 'self'); assert.equal(result.removed.length, 1);
});
console.log(`\n全部 ${passed} 组测试通过。DOM 为最小 mock，未验证真实移动端排版、触摸或文件落盘。`);
