// 酒馆助手全局脚本：批量删除脚本 v2。无需导入库或构建。
(() => {
  'use strict';
  const NAME = '批量删除脚本';
  const SCOPES = { global: '全局脚本', character: '角色脚本', preset: '预设脚本' };
  const LOAD_MESSAGE = '批量删除脚本已加载，点右下角悬浮按钮或脚本按钮打开';
  const FLOAT_ID = 'tavern-batch-delete-floating-entry';
  const LOAD_NOTICE_KEY = 'tavern-batch-delete-load-notice-v2';
  const FLOAT_HIDDEN_KEY = 'tavern-batch-delete-floating-hidden-v2';

  // 纯函数：只读取输入，保留未删除对象及其全部字段。
  function flattenScripts(trees) {
    return trees.flatMap(tree => tree.type === 'folder' ? tree.scripts : [tree]);
  }
  function isProtected(script, selfId) {
    return selfId ? script.id === selfId : script.name === NAME;
  }
  function selectableScripts(trees, selfId) {
    return flattenScripts(trees).filter(script => !isProtected(script, selfId));
  }
  function disabledIds(trees, selfId) {
    // 文件夹的 enabled 不参与判断，避免误删自身 enabled=true 的子脚本。
    return new Set(selectableScripts(trees, selfId).filter(script => script.enabled === false).map(script => script.id));
  }
  function filterTrees(trees, ids, selfId) {
    const removed = [];
    const keep = script => {
      if (ids.has(script.id) && !isProtected(script, selfId)) {
        removed.push(script);
        return false;
      }
      return true;
    };
    const result = [];
    for (const tree of trees) {
      if (tree.type !== 'folder') {
        if (keep(tree)) result.push(tree);
        continue;
      }
      const scripts = tree.scripts.filter(keep);
      if (scripts.length === tree.scripts.length) result.push(tree); // 含原本空的文件夹
      else if (scripts.length) result.push({ ...tree, scripts });
      // 因本次删除才变空的文件夹移除；文件夹勾选只代表选择其子脚本。
    }
    return { trees: result, removed };
  }
  function backupFolder(scripts, scope, stamp) {
    return {
      type: 'folder', enabled: false, name: `${NAME}备份-${SCOPES[scope]}-${stamp}`,
      id: `batch-delete-backup-${stamp}`, icon: 'fa-solid fa-folder', color: '#b8a2dc', scripts,
    };
  }

  // 仅显式测试环境取得纯函数；正常运行不向全局注入测试接口。
  if (typeof globalThis.__TAVERN_BATCH_DELETE_TEST__ === 'function') {
    globalThis.__TAVERN_BATCH_DELETE_TEST__({ flattenScripts, isProtected, selectableScripts, disabledIds, filterTrees, backupFolder });
  }

  let active = null;
  function notify(message, kind = 'info', options = {}) {
    // toastr 的消息会作为 HTML 处理，故即使提示含异常文本也要转义。
    const escaped = String(message).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
    try {
      const toast = typeof toastr !== 'undefined' ? toastr : (window.toastr || window.parent.toastr);
      if (toast && typeof toast[kind] === 'function') { toast[kind](escaped); return true; }
    } catch (_) { /* 跨域时回退 */ }
    if (!options.silent) {
      try { window.alert(String(message)); return true; }
      catch (_) { try { console.log(`[${NAME}] ${message}`); } catch (_) { /* 忽略日志失败 */ } }
    }
    return false;
  }
  function getSessionStorage() {
    try { if (window.parent.sessionStorage) return window.parent.sessionStorage; } catch (_) { /* 跨域回退 */ }
    try { if (window.sessionStorage) return window.sessionStorage; } catch (_) { /* 当前窗口不可用 */ }
    try { return typeof sessionStorage !== 'undefined' && sessionStorage ? sessionStorage : null; } catch (_) { return null; }
  }
  function hasFlag(key) {
    const storage = getSessionStorage();
    try { return !!storage && storage.getItem(key) === '1'; } catch (_) { return false; }
  }
  function setFlag(key) {
    const store = getSessionStorage();
    try { if (store) store.setItem(key, '1'); } catch (_) { /* 无存储时仅当前实例生效 */ }
  }
  let selfId = '';
  try {
    if (typeof getScriptId === 'function') selfId = String(getScriptId() || '');
  } catch (error) {
    notify(`读取脚本 ID 失败，已按名称保护自身：${error.message || error}`, 'warning');
  }
  function apiError() {
    const missing = [];
    if (typeof getScriptTrees !== 'function') missing.push('getScriptTrees');
    if (typeof updateScriptTreesWith !== 'function' && typeof replaceScriptTrees !== 'function') missing.push('updateScriptTreesWith / replaceScriptTrees');
    return missing.length ? `当前酒馆助手缺少脚本列表 API：${missing.join('、')}。请升级后使用。` : '';
  }
  function hostDocument() {
    try { if (window.parent.document.body) return window.parent.document; } catch (_) { /* 跨域 */ }
    return document;
  }
  function downloadBackup(doc, scripts, scope) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const win = doc.defaultView || window;
    const urlApi = win.URL;
    const blob = new win.Blob([JSON.stringify(backupFolder(scripts, scope, stamp), null, 2)], { type: 'application/json;charset=utf-8' });
    let url;
    let link;
    try {
      url = urlApi.createObjectURL(blob);
      link = doc.createElement('a');
      if (!('download' in link)) throw new Error('浏览器不支持 download');
      link.href = url;
      link.download = `${NAME}备份-${SCOPES[scope]}-${stamp}.json`;
      link.style.display = 'none';
      doc.body.appendChild(link);
      link.click();
    } finally {
      if (link) link.remove();
      if (url) setTimeout(() => urlApi.revokeObjectURL(url), 60000);
    }
  }

  function openDialogSafely() {
    try { openDialog(); } catch (error) { notify(`打开批量删除窗口失败：${error.message || error}`, 'error'); }
  }

  function installFloatingButton() {
    const doc = hostDocument();
    if (!doc || !doc.body) throw new Error('找不到可挂载悬浮按钮的页面 body');
    if (typeof doc.getElementById === 'function') {
      let old = doc.getElementById(FLOAT_ID);
      while (old) { old.remove(); old = doc.getElementById(FLOAT_ID); }
    }
    if (hasFlag(FLOAT_HIDDEN_KEY)) return null;

    const root = doc.createElement('div');
    root.id = FLOAT_ID;
    root.setAttribute('aria-label', '批量删除悬浮入口');
    const style = doc.createElement('style');
    style.textContent = `
      #${FLOAT_ID}{position:fixed;right:12px;bottom:90px;z-index:2147482000;display:flex;align-items:flex-start;gap:4px;font:12px/1.2 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color-scheme:dark;pointer-events:none}
      #${FLOAT_ID}>*{pointer-events:auto}
      #${FLOAT_ID} .tbd-floating-open{min-height:36px;padding:8px 11px;border:1px solid rgba(197,167,239,.65);border-radius:19px;background:rgba(52,42,64,.8);color:#f2eaf7;font:inherit;font-weight:600;white-space:nowrap;box-shadow:0 3px 12px rgba(0,0,0,.35);cursor:pointer;touch-action:manipulation;-webkit-backdrop-filter:blur(5px);backdrop-filter:blur(5px)}
      #${FLOAT_ID} .tbd-floating-close{width:24px;height:24px;min-height:24px;padding:0;margin-top:-6px;border:1px solid rgba(197,167,239,.55);border-radius:50%;background:rgba(32,27,39,.9);color:#f2eaf7;font:inherit;font-size:15px;line-height:20px;box-shadow:0 2px 8px rgba(0,0,0,.35);cursor:pointer;touch-action:manipulation}
      #${FLOAT_ID} button:focus-visible{outline:2px solid #c5a7ef;outline-offset:2px}
      @media(max-width:480px){#${FLOAT_ID}{right:10px;bottom:90px}}
    `;
    root.appendChild(style);
    const open = doc.createElement('button');
    open.type = 'button';
    open.className = 'tbd-floating-open';
    open.textContent = '批量删除';
    open.setAttribute('aria-label', '打开批量删除弹窗');
    open.onclick = event => {
      if (event && event.preventDefault) event.preventDefault();
      openDialogSafely();
    };
    const close = doc.createElement('button');
    close.type = 'button';
    close.className = 'tbd-floating-close';
    close.textContent = '×';
    close.setAttribute('aria-label', '隐藏悬浮按钮');
    let cleaned = false;
    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      try { root.remove(); } catch (_) { /* 页面可能已卸载 */ }
      try { window.removeEventListener('pagehide', cleanup); } catch (_) { /* 忽略 */ }
    }
    close.onclick = event => {
      if (event && event.preventDefault) event.preventDefault();
      setFlag(FLOAT_HIDDEN_KEY);
      cleanup();
    };
    root.appendChild(open);
    root.appendChild(close);
    doc.body.appendChild(root);
    try { window.addEventListener('pagehide', cleanup, { once: true }); }
    catch (_) { try { window.addEventListener('pagehide', cleanup); } catch (_) { /* 无法注册清理 */ } }
    return root;
  }

  function showLoadNoticeOnce() {
    if (hasFlag(LOAD_NOTICE_KEY)) return;
    if (notify(LOAD_MESSAGE, 'info', { silent: true })) setFlag(LOAD_NOTICE_KEY);
  }

  function openDialog() {
    if (active) { active.focus(); return; }
    const missing = apiError();
    if (missing) { notify(missing, 'error'); return; }
    const doc = hostDocument();
    if (!doc.body) { notify('页面尚未准备好，请稍后再点按钮。', 'warning'); return; }
    const el = (tag, className, text) => {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = String(text); // 名称一律作为文本，禁止 HTML 注入
      return node;
    };
    const root = el('div', 'tbd-root');
    const style = el('style');
    style.textContent = `
      .tbd-root{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.76);display:flex;align-items:center;justify-content:center;padding:12px;box-sizing:border-box;color:#eee;font:15px/1.5 system-ui,sans-serif;color-scheme:dark;overscroll-behavior:contain}
      .tbd-root *{box-sizing:border-box}.tbd-root .tbd-panel{width:min(720px,100%);height:92vh;height:92dvh;max-height:950px;background:#242327;border:1px solid #5b5462;border-radius:14px;display:flex;flex-direction:column;overflow:hidden;position:relative;box-shadow:0 10px 45px #0009}
      .tbd-root .tbd-head,.tbd-root .tbd-footer{padding:12px 14px;flex-shrink:0;background:#2d2a30}.tbd-root .tbd-title{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:18px;font-weight:600}.tbd-root .tbd-tools{padding:10px 14px;flex-shrink:0;max-height:42%;overflow:auto}
      .tbd-root button,.tbd-root input,.tbd-root select{font:inherit;color:inherit}.tbd-root button,.tbd-root select{min-height:44px;border:1px solid #67606e;background:#3b3542;border-radius:8px;padding:8px 12px;cursor:pointer}.tbd-root button:disabled{opacity:.45;cursor:default}.tbd-root button:focus-visible,.tbd-root input:focus-visible{outline:2px solid #c5a7ef;outline-offset:2px}
      .tbd-root .tbd-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.tbd-root .tbd-primary{background:#634d7d}.tbd-root .tbd-danger{background:#873c48;border-color:#b36b75}.tbd-root .tbd-search{width:100%;min-height:44px;background:#19181c;border:1px solid #67606e;border-radius:8px;padding:9px;margin-top:10px}.tbd-root select{width:100%;margin-top:10px}
      .tbd-root .tbd-list{overflow:auto;min-height:0;flex:1;padding:0 14px 10px;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}.tbd-root .tbd-row{display:flex;gap:10px;align-items:center;min-height:48px;padding:8px 4px;border-bottom:1px solid #49424f}.tbd-root .tbd-label{display:flex;align-items:center;gap:10px;flex:1;min-width:0;cursor:pointer;min-height:44px}.tbd-root input[type=checkbox]{width:22px;height:22px;flex-shrink:0;accent-color:#b795dc;margin:0}.tbd-root .tbd-name{overflow-wrap:anywhere;min-width:0;flex:1}.tbd-root .tbd-child{margin-left:24px}.tbd-root .tbd-badge{font-size:12px;border-radius:6px;padding:3px 7px;background:#51494e;color:#ddd;flex-shrink:0}.tbd-root .tbd-off{background:#514334;color:#f1cc97}.tbd-root .tbd-on{background:#344c41;color:#abe0bd}
      .tbd-root .tbd-hint{font-size:13px;color:#c4bacd;margin:8px 0;overflow-wrap:anywhere}.tbd-root .tbd-empty{padding:24px 6px;color:#ccc}.tbd-root .tbd-folder{background:#302c36}.tbd-root .tbd-footer .tbd-actions{justify-content:space-between;align-items:center}.tbd-root .tbd-confirm{position:absolute;inset:0;background:#242327;z-index:2;display:flex;flex-direction:column;padding:16px}.tbd-root .tbd-confirm-list{flex:1;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;margin:12px 0;padding:10px;background:#19181c;border-radius:8px}
      @media(max-width:480px){.tbd-root{padding:4px;padding-top:max(4px,env(safe-area-inset-top));padding-bottom:max(4px,env(safe-area-inset-bottom))}.tbd-root .tbd-panel{height:100%;max-height:none;border-radius:10px}.tbd-root .tbd-head,.tbd-root .tbd-footer,.tbd-root .tbd-tools{padding:10px}.tbd-root .tbd-list{padding:0 10px 8px}}
    `;
    root.appendChild(style);
    const panel = el('div', 'tbd-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', NAME);
    panel.tabIndex = -1;
    root.appendChild(panel);
    const head = el('div', 'tbd-head');
    const title = el('div', 'tbd-title');
    title.appendChild(el('span', '', NAME));
    const closeButton = el('button', '', '关闭');
    title.appendChild(closeButton);
    head.appendChild(title);
    panel.appendChild(head);
    const tools = el('div', 'tbd-tools');
    const scopeSelect = el('select');
    scopeSelect.setAttribute('aria-label', '脚本范围');
    Object.entries(SCOPES).forEach(([value, label]) => {
      const option = el('option', '', label); option.value = value; scopeSelect.appendChild(option);
    });
    scopeSelect.value = 'global';
    tools.appendChild(scopeSelect);
    const search = el('input', 'tbd-search');
    search.type = 'search'; search.placeholder = '按脚本或文件夹名称搜索';
    search.setAttribute('aria-label', '按名称搜索');
    tools.appendChild(search);
    const actions = el('div', 'tbd-actions');
    tools.appendChild(actions);
    const hint = el('p', 'tbd-hint');
    tools.appendChild(hint);
    panel.appendChild(tools);
    const list = el('div', 'tbd-list');
    panel.appendChild(list);
    const footer = el('div', 'tbd-footer');
    const backupLabel = el('label', 'tbd-label');
    const backupCheck = el('input'); backupCheck.type = 'checkbox'; backupCheck.checked = true;
    backupLabel.appendChild(backupCheck);
    backupLabel.appendChild(el('span', '', '删除前下载备份'));
    footer.appendChild(backupLabel);
    const bottom = el('div', 'tbd-actions');
    const count = el('span'); count.setAttribute('aria-live', 'polite');
    const deleteButton = el('button', 'tbd-danger', '删除所选');
    bottom.appendChild(count); bottom.appendChild(deleteButton); footer.appendChild(bottom); panel.appendChild(footer);

    let scope = 'global';
    let trees = [];
    let selected = new Set();
    let expanded = new Set();
    let loaded = false;
    let busy = false;
    let confirmation = null;
    const previousFocus = doc.activeElement;
    const previousOverflow = doc.body.style.overflow;
    doc.body.style.overflow = 'hidden';
    function close() {
      if (busy) return;
      root.remove();
      doc.body.style.overflow = previousOverflow;
      doc.removeEventListener('keydown', onKey);
      window.removeEventListener('pagehide', onHide);
      active = null;
      try { if (previousFocus) previousFocus.focus(); } catch (_) { /* 已被卸载 */ }
    }
    function onHide() { busy = false; close(); }
    function onKey(event) {
      if (event.key === 'Escape') { event.preventDefault(); if (confirmation) cancelConfirm(); else close(); }
      if (event.key === 'Tab') {
        const area = confirmation || panel;
        const focusable = Array.from(area.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)'));
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (!first) { event.preventDefault(); panel.focus(); }
        else if (event.shiftKey && (doc.activeElement === first || !area.contains(doc.activeElement))) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (doc.activeElement === last || !area.contains(doc.activeElement))) { event.preventDefault(); first.focus(); }
      }
    }
    closeButton.onclick = close;
    root.onclick = event => { if (event.target === root && !confirmation) close(); };
    doc.addEventListener('keydown', onKey);
    window.addEventListener('pagehide', onHide);
    active = { focus: () => (confirmation || panel).focus() };
    doc.body.appendChild(root);

    function updateCount() {
      count.textContent = `已选 ${selected.size} 个脚本`;
      deleteButton.disabled = busy || !loaded || selected.size === 0;
    }
    function checkRow(script, child) {
      const row = el('div', `tbd-row${child ? ' tbd-child' : ''}`);
      const label = el('label', 'tbd-label');
      const check = el('input'); check.type = 'checkbox';
      const protectedScript = isProtected(script, selfId);
      check.disabled = protectedScript; check.checked = selected.has(script.id) && !protectedScript;
      check.onchange = () => { if (check.checked) selected.add(script.id); else selected.delete(script.id); render(); };
      label.appendChild(check); label.appendChild(el('span', 'tbd-name', script.name || '（未命名脚本）'));
      row.appendChild(label);
      row.appendChild(el('span', `tbd-badge ${script.enabled ? 'tbd-on' : 'tbd-off'}`, script.enabled ? '启用' : '未启用'));
      if (protectedScript) row.appendChild(el('span', 'tbd-badge', '自我保护'));
      return row;
    }
    function render() {
      list.replaceChildren();
      updateCount();
      if (!loaded) { list.appendChild(el('p', 'tbd-empty', '列表无法读取，请查看上方提示。')); return; }
      if (!trees.length) { list.appendChild(el('p', 'tbd-empty', '此范围没有脚本或文件夹。')); return; }
      const query = search.value.trim().toLocaleLowerCase();
      const matches = item => String(item.name || '').toLocaleLowerCase().includes(query);
      let visible = 0;
      for (const tree of trees) {
        if (tree.type !== 'folder') {
          if (matches(tree)) { list.appendChild(checkRow(tree, false)); visible++; }
          continue;
        }
        const folderMatch = matches(tree);
        const children = folderMatch ? tree.scripts : tree.scripts.filter(matches);
        if (!folderMatch && !children.length) continue;
        visible++;
        const row = el('div', 'tbd-row tbd-folder');
        const label = el('label', 'tbd-label');
        const check = el('input'); check.type = 'checkbox';
        const eligible = tree.scripts.filter(script => !isProtected(script, selfId));
        const n = eligible.filter(script => selected.has(script.id)).length;
        check.disabled = !eligible.length;
        check.checked = eligible.length > 0 && n === eligible.length;
        check.indeterminate = n > 0 && n < eligible.length;
        check.onchange = () => { eligible.forEach(script => check.checked ? selected.add(script.id) : selected.delete(script.id)); render(); };
        label.appendChild(check); label.appendChild(el('span', 'tbd-name', `${tree.name || '（未命名文件夹）'} (${tree.scripts.length})`));
        row.appendChild(label);
        const open = !!query || expanded.has(tree.id);
        const toggle = el('button', '', open ? '收起' : '展开');
        toggle.setAttribute('aria-expanded', String(open));
        toggle.disabled = !!query; // 搜索自动展开，取消搜索后回到原展开状态
        toggle.onclick = () => { if (expanded.has(tree.id)) expanded.delete(tree.id); else expanded.add(tree.id); render(); };
        row.appendChild(toggle); list.appendChild(row);
        if (open) children.forEach(script => list.appendChild(checkRow(script, true)));
      }
      if (!visible) list.appendChild(el('p', 'tbd-empty', '没有匹配名称；已选状态仍然保留。'));
    }
    function load(clear = true) {
      if (clear) selected.clear();
      try {
        trees = getScriptTrees({ type: scope });
        if (!Array.isArray(trees)) throw new Error('脚本列表 API 返回值不是数组');
        loaded = true;
        const eligible = new Set(selectableScripts(trees, selfId).map(script => script.id));
        selected = new Set([...selected].filter(id => eligible.has(id)));
        const offCount = disabledIds(trees, selfId).size;
        hint.textContent = `可选 ${eligible.size} 个，未启用 ${offCount} 个。快捷选择和文件夹勾选作用于本范围全部脚本，含搜索隐藏项。${selfId ? '自身按 ID 保护。' : '自身按名称「批量删除脚本」保护，请勿改名。'}`;
      } catch (error) {
        loaded = false; trees = []; selected.clear();
        hint.textContent = `读取${SCOPES[scope]}失败：${error.message || error}。请确认已打开角色卡 / 已选预设，或升级酒馆助手。`;
      }
      render();
    }
    const quickButtons = [];
    for (const [text, action] of [
      ['全选未启用', () => { selected = disabledIds(trees, selfId); if (!selected.size) notify('此范围没有可选择的未启用脚本（自身已排除）。'); }],
      ['全选', () => { selected = new Set(selectableScripts(trees, selfId).map(script => script.id)); }],
      ['反选', () => { selected = new Set(selectableScripts(trees, selfId).filter(script => !selected.has(script.id)).map(script => script.id)); }],
      ['清空', () => selected.clear()],
    ]) {
      const button = el('button', text === '全选未启用' ? 'tbd-primary' : '', text);
      button.onclick = () => { if (loaded && !busy) { action(); render(); } };
      quickButtons.push(button); actions.appendChild(button);
    }
    const refresh = el('button', '', '刷新列表');
    refresh.onclick = () => load(); quickButtons.push(refresh); actions.appendChild(refresh);
    scopeSelect.onchange = () => { scope = scopeSelect.value; search.value = ''; expanded.clear(); load(); };
    search.oninput = render;
    function cancelConfirm() {
      if (busy) return;
      if (confirmation) confirmation.remove();
      confirmation = null;
      tools.inert = false; footer.inert = false; head.inert = false; list.inert = false;
      deleteButton.focus();
    }
    function setBusy(value) {
      busy = value;
      [scopeSelect, search, backupCheck, closeButton, ...quickButtons].forEach(node => { node.disabled = value; });
      updateCount();
    }
    deleteButton.onclick = () => {
      if (busy || !loaded || !selected.size || confirmation) return;
      const requestedIds = new Set(selected);
      const planned = filterTrees(trees, requestedIds, selfId).removed;
      if (!planned.length) { load(); return; }
      const baseline = JSON.stringify(trees);
      const requestedScope = scope;
      const wantBackup = backupCheck.checked;
      confirmation = el('div', 'tbd-confirm'); confirmation.tabIndex = -1;
      confirmation.setAttribute('role', 'alertdialog'); confirmation.setAttribute('aria-label', '确认删除脚本');
      confirmation.appendChild(el('strong', '', `确认删除 ${planned.length} 个${SCOPES[scope]}？`));
      confirmation.appendChild(el('p', 'tbd-hint', `删除无法撤销。${wantBackup ? '确认时会先请求下载备份，请检查手机是否实际保存文件。' : '你已关闭自动备份，请确认已有备份。'}因删除变空的文件夹也会移除。`));
      const names = planned.slice(0, 40).map((script, index) => `${index + 1}. ${String(script.name || '（未命名脚本）').slice(0, 160)}`);
      if (planned.length > 40) names.push(`……另有 ${planned.length - 40} 个，共 ${planned.length} 个。`);
      confirmation.appendChild(el('div', 'tbd-confirm-list', names.join('\n')));
      const buttons = el('div', 'tbd-actions');
      const cancel = el('button', '', '取消'); cancel.onclick = cancelConfirm;
      const confirm = el('button', 'tbd-danger', `确认删除 ${planned.length} 个`);
      buttons.appendChild(cancel); buttons.appendChild(confirm); confirmation.appendChild(buttons); panel.appendChild(confirmation);
      tools.inert = true; footer.inert = true; head.inert = true; list.inert = true;
      cancel.focus();
      confirm.onclick = async () => {
        if (busy) return;
        setBusy(true); confirm.disabled = true; cancel.disabled = true;
        let deleted = 0;
        let backupFailed = false;
        try {
          const missingNow = apiError();
          if (missingNow) throw new Error(missingNow);
          // 同步 updater：在确认后读取最新树，并检查期间是否切换角色/预设或修改了列表。
          const updater = current => {
            if (JSON.stringify(current) !== baseline) throw new Error('脚本列表或当前角色 / 预设已变化，本次未删除。请刷新列表后重新选择。');
            const result = filterTrees(current, requestedIds, selfId);
            if (wantBackup && result.removed.length) {
              try { downloadBackup(doc, result.removed, requestedScope); }
              catch (error) { backupFailed = true; console.warn(`[${NAME}] 下载备份失败`, error); }
            }
            deleted = result.removed.length;
            return result.trees;
          };
          if (typeof updateScriptTreesWith === 'function') await updateScriptTreesWith(updater, { type: requestedScope });
          else await replaceScriptTrees(updater(getScriptTrees({ type: requestedScope })), { type: requestedScope });
          notify(`已删除 ${deleted} 个脚本。`, 'success');
        } catch (error) {
          notify(`删除未完成：${error.message || error}`, 'error');
        } finally {
          setBusy(false); cancelConfirm(); load();
          if (backupFailed) notify('备份下载失败；已按你的确认继续尝试删除。请查看删除结果提示并检查已有备份。', 'warning');
        }
      };
    };
    load(); panel.focus();
  }

  try {
    let entryReady = false;
    const buttonApis = ['appendInexistentScriptButtons', 'eventOn', 'getButtonEvent']
      .filter(name => typeof globalThis[name] !== 'function');
    if (buttonApis.length) {
      notify(`当前酒馆助手缺少脚本按钮 API（${buttonApis.join('、')}），已降级为右下角悬浮按钮。`, 'warning');
    } else {
      try {
        appendInexistentScriptButtons([{ name: NAME, visible: true }]);
        eventOn(getButtonEvent(NAME), openDialogSafely);
        entryReady = true;
      } catch (error) {
        notify(`脚本按钮注册失败：${error.message || error}，已尝试使用右下角悬浮按钮。`, 'error');
      }
    }
    try {
      if (installFloatingButton()) entryReady = true;
    } catch (error) {
      notify(`悬浮按钮创建失败：${error.message || error}`, 'error');
    }
    const missing = apiError();
    if (missing) notify(missing, 'warning');
    if (entryReady) showLoadNoticeOnce();
  } catch (error) {
    notify(`批量删除脚本初始化失败：${error.message || error}`, 'error');
  }
})();
