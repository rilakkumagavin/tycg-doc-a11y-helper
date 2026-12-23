const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const SITE = 'https://school.example.org/';
const ENTRY = 'https://school.example.org/modules/school/index.php?op=school_content_create&department_id=1&page_id=1&type=news';

function createElement(tag, id = '') {
  const listeners = new Map();
  const children = [];
  return {
    tagName: tag.toUpperCase(),
    id,
    value: '',
    textContent: '',
    disabled: false,
    checked: false,
    style: {},
    children,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    async click() {
      for (const fn of listeners.get('click') || []) await fn();
    },
    async dispatch(type) {
      for (const fn of listeners.get(type) || []) await fn();
    },
    replaceChildren(...items) {
      children.length = 0;
      children.push(...items);
      if (tag === 'select') this.value = items.length ? String(items[0].value) : '';
    },
    append(...items) {
      children.push(...items);
      for (const item of items) item.parentList = children;
    },
    querySelectorAll(selector) {
      if (selector === 'label') return children.filter(c => c.tagName === 'LABEL');
      if (selector === 'input[type="checkbox"]') {
        const matched = [];
        for (const label of children) {
          for (const child of label.children || []) {
            if (child.tagName === 'INPUT' && child.type === 'checkbox') matched.push(child);
          }
        }
        return matched;
      }
      if (selector === 'input:checked') {
        const matched = [];
        for (const label of children) {
          for (const child of label.children || []) {
            if (child.tagName === 'INPUT' && child.checked) matched.push(child);
          }
        }
        return matched;
      }
      return [];
    },
    querySelector(selector) {
      if (selector === 'input:checked') {
        return children.find(c => c.tagName === 'INPUT' && c.checked) || null;
      }
      return null;
    },
    setAttribute() {},
    remove() {
      this._removed = true;
      const index = this.parentList ? this.parentList.indexOf(this) : -1;
      if (index >= 0) this.parentList.splice(index, 1);
    }
  };
}

function createParsedSchoolDoc(html) {
  if (!html.includes('content_title')) {
    return {
      body: { innerHTML: html, textContent: html.replace(/<[^>]+>/g, ''), querySelectorAll: () => [] },
      querySelector: () => null,
      querySelectorAll: () => [],
      createTreeWalker: () => ({ nextNode: () => false })
    };
  }
  const titleEl = { id: 'content_title', name: 'title', value: '', disabled: false, readOnly: false, tagName: 'INPUT', type: 'text' };
  const bodyEl = { id: 'editor_content', name: 'content', value: '', disabled: false, tagName: 'TEXTAREA', type: 'textarea' };
  const opEl = { name: 'op', value: 'school_content_store', type: 'hidden', tagName: 'INPUT', disabled: false };
  const cidEl = { name: 'content_id', value: '0', type: 'hidden', tagName: 'INPUT', disabled: false };
  const tokenEl = { name: 'XOOPS_TOKEN_REQUEST', value: 'tok123', type: 'hidden', tagName: 'INPUT', disabled: false };
  const tagEl = { name: 'tags[]', value: '94', type: 'checkbox', tagName: 'INPUT', checked: false, disabled: false, labels: [{ textContent: '研習資訊' }] };
  const groupEl = { name: 'groups[]', value: '19', type: 'checkbox', tagName: 'INPUT', checked: true, disabled: false, labels: [{ textContent: '教務處' }] };
  const fileEl = { name: 'upfile[]', value: '', type: 'file', tagName: 'INPUT', disabled: false };
  const allControls = [titleEl, bodyEl, opEl, cidEl, tokenEl, tagEl, groupEl, fileEl];
  const form = {
    getAttribute(attr) { return attr === 'action' ? 'index.php' : null; },
    querySelector(sel) {
      if (sel === '[name="nsn"]') return null;
      if (sel === '[name="content_id"]') return cidEl;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'input[type="checkbox"], select') return [tagEl, groupEl];
      if (sel === 'input, select, textarea') return allControls;
      return [];
    }
  };
  titleEl.form = form;
  bodyEl.form = form;
  return {
    body: { innerHTML: html, textContent: 'ok', querySelectorAll: () => [] },
    querySelector(sel) {
      if (sel.includes('#content_title')) return titleEl;
      if (sel.includes('#editor_content')) return bodyEl;
      return null;
    },
    querySelectorAll: () => [],
    createTreeWalker: () => ({ nextNode: () => false })
  };
}

function createHarness(options = {}) {
  const elements = new Map();
  for (const [id, tag] of [
    ['site', 'input'], ['entry', 'input'], ['tab', 'select'],
    ['title', 'input'], ['body', 'textarea'], ['format', 'select'], ['source', 'textarea'],
    ['tags', 'fieldset'], ['groups', 'fieldset'], ['audience', 'p'],
    ['status', 'output'], ['connection-status', 'output'],
    ['login', 'button'], ['open', 'button'], ['inspect', 'button'], ['prepare', 'button'], ['fill', 'button'], ['publish', 'button'],
    ['remember-choices', 'input'], ['save-preset', 'button'], ['presets-list', 'div'],
    ['reload-attachments', 'button'], ['attachments-hint', 'p'], ['archive-files', 'fieldset'], ['manual-files', 'input'], ['manual-files-list', 'div'],
    ['post-publish-actions', 'div'], ['sync-update', 'button'], ['post-publish-file', 'button'], ['post-publish-link', 'a'], ['preview-box', 'div']
  ]) {
    elements.set(id, createElement(tag, id));
  }
  elements.get('format').value = 'html';
  elements.get('remember-choices').checked = true;
  elements.get('archive-files').hidden = true;
  elements.get('post-publish-actions').hidden = true;

  const stored = { ...(options.storage || {}) };
  const tabs = new Map((options.tabs || []).map(tab => [tab.id, { ...tab }]));
  let nextTabId = 200;
  const createdTabs = [];
  const updatedTabs = [];
  const removedTabs = [];
  const fetchCalls = [];
  const onUpdatedListeners = new Set();
  const onRemovedListeners = new Set();
  let permissionGranted = Boolean(options.permissionGranted);
  let permissionRequests = 0;

  const chrome = {
    storage: {
      local: {
        async get() { return { ...stored }; },
        async set(values) { Object.assign(stored, values); }
      }
    },
    permissions: {
      async contains() { return permissionGranted; },
      async request() {
        permissionRequests++;
        if (options.rejectPermissionRequest) throw new Error('Opening must not request school permission');
        permissionGranted = true;
        return true;
      }
    },
    tabs: {
      async query() { return [...tabs.values()]; },
      async get(id) {
        if (!tabs.has(id)) throw new Error('No tab with id');
        return { ...tabs.get(id) };
      },
      async create(opts) {
        createdTabs.push(opts);
        const id = nextTabId++;
        const tab = {
          id,
          url: opts.url,
          title: '新增公告',
          status: options.asyncLoad ? 'loading' : 'complete'
        };
        tabs.set(id, tab);
        if (options.asyncLoad) {
          setTimeout(() => {
            if (!tabs.has(id)) return;
            const loaded = tabs.get(id);
            loaded.status = 'complete';
            if (options.redirectUrl) loaded.url = options.redirectUrl;
            for (const listener of [...onUpdatedListeners]) listener(id, { status: 'complete' }, { ...loaded });
          }, 20);
        }
        return { ...tab };
      },
      async update(id, props) {
        updatedTabs.push({ id, props });
        return { ...(tabs.get(id) || { id }), ...props };
      },
      async remove(id) {
        removedTabs.push(id);
        tabs.delete(id);
        for (const listener of [...onRemovedListeners]) listener(id);
      },
      onUpdated: {
        addListener(fn) { onUpdatedListeners.add(fn); },
        removeListener(fn) { onUpdatedListeners.delete(fn); }
      },
      onRemoved: {
        addListener(fn) { onRemovedListeners.add(fn); },
        removeListener(fn) { onRemovedListeners.delete(fn); }
      }
    },
    scripting: {
      async executeScript({ target, args }) {
        if (options.executeScript) return options.executeScript({ target, args });
        const [action] = args;
        if (action === 'inspect') {
          return [{
            result: {
              tags: [{ value: '94', label: '研習資訊', checked: false }],
              groups: [{ value: '19', label: '教務處', checked: true }],
              title: ''
            }
          }];
        }
        return [{ result: { ok: true, tags: [], groups: [] } }];
      }
    }
  };

  const parentMessages = [];
  const windowListeners = new Map();
  const win = {
    addEventListener(type, fn) { windowListeners.set(type, fn); }
  };
  win.parent = options.embedded ? { postMessage(msg) { parentMessages.push(msg); } } : win;

  class MockDOMParser {
    parseFromString(html) {
      return createParsedSchoolDoc(html);
    }
  }

  const context = vm.createContext({
    window: win,
    location: { search: '?embedded=1' },
    URL,
    URLSearchParams,
    FormData,
    Blob,
    atob,
    DOMParser: MockDOMParser,
    NodeFilter: { SHOW_TEXT: 4 },
    Option: function Option(text, value) { return { text, value: String(value) }; },
    announcementAdapter: () => {},
    fetch: options.disableFetch ? undefined : async (url, init) => {
      fetchCalls.push({ url, init });
      if (options.fetchHandler) return options.fetchHandler(url, init);
      return {
        ok: true,
        status: 200,
        url: options.redirectUrl || url,
        async text() {
          if (init?.method === 'POST') return '<html><body>已儲存公告</body></html>';
          return '<form><input id="content_title"></form>';
        }
      };
    },
    document: {
      getElementById(id) { return elements.get(id); },
      querySelector() { return { textContent: '', style: {} }; },
      createElement(tag) { return createElement(tag); },
      createTextNode(text) { return { nodeType: 3, textContent: text }; }
    },
    chrome,
    setTimeout: options.fastTimers ? (fn, ms) => setTimeout(fn, ms / 100) : setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Promise
  });

  for (const file of ['title.js', 'announcement.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), context);

  return {
    elements, stored, tabs, createdTabs, updatedTabs, removedTabs, fetchCalls, parentMessages, windowListeners,
    getPermissionRequests: () => permissionRequests,
    context
  };
}

test('auto-connects via direct fetch with ZERO tabs opened when site and entry are authorized', async () => {
  const h = createHarness({
    storage: { announcementSite: SITE, announcementEntry: ENTRY },
    permissionGranted: true
  });
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(h.createdTabs.length, 0);
  assert.equal(h.updatedTabs.length, 0);
  assert.equal(h.fetchCalls.length, 1);
  assert.equal(h.fetchCalls[0].url, ENTRY);
  assert.equal(h.fetchCalls[0].init.credentials, 'include');
  assert.match(h.elements.get('status').textContent, /未開新分頁/);
  assert.equal(h.elements.get('tags').querySelectorAll('label').length, 1);
  assert.equal(h.elements.get('groups').querySelectorAll('label').length, 1);
});

test('direct publish submits form via fetch without opening or switching any tab', async () => {
  const h = createHarness({
    storage: { announcementSite: SITE, announcementEntry: ENTRY },
    permissionGranted: true
  });
  await new Promise(resolve => setTimeout(resolve, 60));
  h.elements.get('title').value = '研習公告';
  h.elements.get('body').value = '<p>歡迎參加研習。</p>';
  // Check tag 94, uncheck group 19 (public)
  h.elements.get('tags').children[0].children[0].checked = true;
  h.elements.get('groups').children[0].children[0].checked = false;

  await h.elements.get('publish').click();

  assert.equal(h.createdTabs.length, 0);
  assert.equal(h.updatedTabs.length, 0);
  const postCall = h.fetchCalls.find(c => c.init?.method === 'POST');
  assert.ok(postCall, 'Expected a POST fetch call');
  assert.equal(postCall.url, 'https://school.example.org/modules/school/index.php');
  assert.equal(postCall.init.credentials, 'include');
  const fd = postCall.init.body;
  assert.equal(fd.get('title'), '研習公告');
  assert.equal(fd.get('content'), '<p>歡迎參加研習。</p>');
  assert.equal(fd.get('op'), 'school_content_store');
  assert.equal(fd.get('XOOPS_TOKEN_REQUEST'), 'tok123');
  assert.deepEqual(fd.getAll('tags[]'), ['94']);
  assert.deepEqual(fd.getAll('groups[]'), []);
  assert.match(h.elements.get('status').textContent, /已直接發佈完成（未切換分頁）/);
});

test('direct fetch reports login hint when redirected to SSO without opening tabs', async () => {
  const h = createHarness({
    permissionGranted: true,
    redirectUrl: 'https://sso.tyc.edu.tw/login'
  });
  h.elements.get('site').value = SITE;
  h.elements.get('entry').value = ENTRY;
  await h.elements.get('inspect').click();
  assert.equal(h.createdTabs.length, 0);
  assert.match(h.elements.get('status').textContent, /尚未登入/);
});

test('clicking open creates a background tab without requesting permission when unauthorized', async () => {
  const h = createHarness({
    permissionGranted: false,
    rejectPermissionRequest: true
  });
  h.elements.get('site').value = SITE;
  h.elements.get('entry').value = ENTRY;
  await h.elements.get('open').click();
  assert.equal(h.createdTabs.length, 1);
  assert.equal(h.createdTabs[0].url, ENTRY);
  assert.equal(h.createdTabs[0].active, false);
  assert.equal(h.getPermissionRequests(), 0);
  assert.match(h.elements.get('status').textContent, /未切換畫面/);
});

test('fallback to background tab when fetch is unavailable still avoids switching tabs', async () => {
  const h = createHarness({
    permissionGranted: false,
    disableFetch: true,
    asyncLoad: true
  });
  h.elements.get('site').value = SITE;
  h.elements.get('entry').value = ENTRY;
  await h.elements.get('inspect').click();
  assert.equal(h.getPermissionRequests(), 1);
  assert.equal(h.createdTabs.length, 1);
  assert.equal(h.createdTabs[0].active, false);
  assert.equal(h.stored.announcementEntry, ENTRY);
  assert.match(h.elements.get('status').textContent, /1 個標籤、1 個群組/);
});

test('fillWithRetry retries while background CKEditor finishes initializing', async () => {
  let fillAttempts = 0;
  const h = createHarness({
    permissionGranted: true,
    disableFetch: true,
    tabs: [{ id: 77, url: ENTRY, title: '新增公告', status: 'complete' }],
    executeScript({ args }) {
      const [action] = args;
      if (action === 'inspect') {
        return [{ result: { tags: [], groups: [{ value: '19', label: '教務處', checked: false }], title: '' } }];
      }
      fillAttempts++;
      if (fillAttempts < 3) throw new Error('編輯器尚未就緒，請稍後重試。');
      return [{ result: { ok: true, tags: [], groups: [] } }];
    }
  });
  h.elements.get('site').value = SITE;
  h.elements.get('entry').value = ENTRY;
  await h.elements.get('inspect').click();
  const res = await h.context.fillWithRetry(77, { title: '測試', html: '<p>內容</p>', tags: [], groups: [] });
  assert.equal(res.ok, true);
  assert.equal(fillAttempts, 3);
});

test('remembers last choices, supports presets, uploads archive attachments, and triggers post-publish filing', async () => {
  const h = createHarness({
    embedded: true,
    storage: {
      announcementSite: SITE,
      announcementEntry: ENTRY,
      announcementRemember: true,
      announcementLastChoices: { 'https://school.example.org': { tags: ['94'], groups: [] } }
    },
    permissionGranted: true,
    async fetchHandler(url, init) {
      if (url.endsWith('/list-folder')) {
        return {
          ok: true, status: 200, url,
          async json() {
            return {
              ok: true,
              folder: 'D:\\範例資料夾\\公文存檔\\1150909-研習_115001',
              files: [
                { name: '115001_實施計畫.pdf', size: 2048, ext: '.pdf' },
                { name: '115001_本文原檔.pdf', size: 1024, ext: '.pdf' },
                { name: '研習公告_批核.pdf', size: 1024, ext: '.pdf' },
                { name: '王小明_範例國小.pdf', size: 1024, ext: '.pdf' }
              ]
            };
          }
        };
      }
      if (url.endsWith('/read-file-base64')) {
        return {
          ok: true, status: 200, url,
          async json() {
            return { ok: true, name: '115001_實施計畫.pdf', base64: Buffer.from('%PDF-1.4 test').toString('base64'), size: 13 };
          }
        };
      }
      return {
        ok: true, status: 200, url: init?.method === 'POST' ? 'https://school.example.org/modules/school/index.php?content_id=888' : url,
        async text() {
          if (init?.method === 'POST') return '<html><body>已儲存公告</body></html>';
          return '<form><input id="content_title"></form>';
        }
      };
    }
  });

  await new Promise(resolve => setTimeout(resolve, 60));
  // Remembered last choice applied automatically (tag 94 checked, group 19 unchecked)
  assert.equal(h.elements.get('tags').children[0].children[0].checked, true);
  assert.equal(h.elements.get('groups').children[0].children[0].checked, false);

  // Save current choice as a preset
  await h.elements.get('save-preset').click();
  assert.equal(h.stored.announcementPresets['https://school.example.org'].length, 1);

  // Simulate receiving draft with archiveFolder from parent document page
  h.windowListeners.get('message')({
    source: h.context.window.parent,
    origin: 'https://odis.tycg.gov.tw',
    data: {
      type: 'ANNOUNCEMENT_DRAFT',
      draft: {
        title: '研習公告',
        html: '<p>歡迎參加。</p>',
        documentNo: '115001',
        mergedFilename: '王小明_範例國小.pdf',
        rootFolder: 'D:\\範例資料夾\\公文存檔',
        archiveFolder: 'D:\\範例資料夾\\公文存檔\\1150909-研習_115001'
      }
    }
  });
  await new Promise(resolve => setTimeout(resolve, 60));
  // The incoming original and merged PDFs with 批核紀錄 must not be pre-checked
  const archiveLabels = h.elements.get('archive-files').querySelectorAll('label');
  assert.equal(archiveLabels.length, 4);
  assert.equal(archiveLabels[0].children[0].checked, true);
  for (const label of archiveLabels.slice(1)) assert.equal(label.children[0].checked, false);

  // Publish directly with attachment
  await h.elements.get('publish').click();
  const postCall = h.fetchCalls.find(c => c.url === 'https://school.example.org/modules/school/index.php' && c.init?.method === 'POST');
  assert.ok(postCall);
  const uploaded = postCall.init.body.getAll('upfile[]');
  assert.equal(uploaded.length, 1);
  assert.equal(uploaded[0].name, '115001_實施計畫.pdf');

  // Pressing publish again must not post a duplicate.
  await h.elements.get('publish').click();
  assert.equal(h.fetchCalls.filter(c => c.init?.method === 'POST' && c.url.startsWith(SITE)).length, 1);
  assert.match(h.elements.get('status').textContent, /已經發佈過/);

  // Post-publish filing action is visible and messages parent
  assert.equal(h.elements.get('post-publish-actions').hidden, false);
  assert.equal(h.elements.get('sync-update').hidden, false);
  await h.elements.get('post-publish-file').click();
  assert.equal(h.parentMessages.length, 1);
  assert.equal(h.parentMessages[0].type, 'ANNOUNCEMENT_POST_FILE');

  // Edit directly in preview-box and sync-update published announcement
  h.elements.get('preview-box').innerHTML = '<p>更新後的公告內容。</p>';
  await h.elements.get('preview-box').dispatch('input');
  assert.equal(h.elements.get('body').value, '<p>更新後的公告內容。</p>');
  await h.elements.get('sync-update').click();
  const editGet = h.fetchCalls.find(c => c.url.includes('op=school_content_edit') && c.url.includes('content_id=888'));
  assert.ok(editGet, 'Expected GET on derived edit URL');
  const postCalls = h.fetchCalls.filter(c => c.url === 'https://school.example.org/modules/school/index.php' && c.init?.method === 'POST');
  assert.equal(postCalls.length, 2);
  assert.equal(postCalls[1].init.body.get('content'), '<p>更新後的公告內容。</p>');
  assert.match(h.elements.get('status').textContent, /一鍵同步更新至學校網站/);
});

function folderHarness(state) {
  return createHarness({
    embedded: true,
    fastTimers: true,
    storage: { announcementSite: SITE, announcementEntry: ENTRY },
    permissionGranted: true,
    async fetchHandler(url, init) {
      const reply = data => ({ ok: true, status: 200, url, async json() { return data; } });
      if (url.endsWith('/list-folder')) return reply({ ok: true, folder: 'D:\\公文\\測試', files: state.files });
      if (url.endsWith('/read-file-base64')) {
        const { filename } = JSON.parse(init.body);
        return reply({ ok: true, name: filename, base64: Buffer.from(state.reports[filename] || 'file').toString('base64') });
      }
      return { ok: true, status: 200, url, async text() { return init?.method === 'POST' ? '<html><body>已儲存公告</body></html>' : '<form><input id="content_title"></form>'; } };
    }
  });
}
const sendToFrame = (h, data) => h.windowListeners.get('message')({ source: h.context.window.parent, origin: 'https://edms.tycg.gov.tw', data });
const testDraft = { title: '測試公告', html: '<p>內容。</p>', documentNo: '115001', mergedFilename: '測試公告_批核.pdf', hasAttachments: true, rootFolder: 'D:\\公文', archiveFolder: 'D:\\公文\\測試' };
const listed = h => Object.fromEntries(h.elements.get('archive-files').querySelectorAll('label').map(l => [l.children[0].value, l.children[0].checked]));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  for (let i = 0; i < 200; i++) { if (check()) return; await pause(10); }
  assert.fail('condition not reached: ' + check);
}

test('opening the announcement downloads missing attachments, then follows conversion and keeps choices', async () => {
  const state = { files: [{ name: '測試公告_批核.pdf', size: 9, ext: '.pdf' }], reports: {} };
  const h = folderHarness(state);
  await pause(30);
  sendToFrame(h, { type: 'ANNOUNCEMENT_DRAFT', draft: testDraft });
  await until(() => h.parentMessages.length);
  // A merged PDF alone does not count as downloaded attachments.
  assert.equal(h.parentMessages[0].type, 'ANNOUNCEMENT_DOWNLOAD_ATTACHMENTS');
  assert.equal(h.parentMessages[0].mode, 'all');
  assert.equal(h.parentMessages[0].documentNo, '115001');

  // Publishing meanwhile explains the wait instead of silently leaving attachments out.
  await h.elements.get('publish').click();
  assert.match(h.elements.get('status').textContent, /正在下載公文附件，還沒有發佈/);
  assert.equal(h.fetchCalls.filter(c => c.init?.method === 'POST' && c.url.startsWith(SITE)).length, 0);
  sendToFrame(h, { type: 'ANNOUNCEMENT_REOPENED', documentNo: '115001', rootFolder: 'D:\\公文', archiveFolder: 'D:\\公文\\測試' });
  assert.equal(h.parentMessages.length, 1);

  state.reports['附件1_轉檔結果.txt'] = '正在背景轉換，請稍候。';
  state.files = [
    { name: '附件1.docx', size: 50, ext: '.docx' }, { name: '附件1.odt', size: 40, ext: '.odt' },
    { name: '附件1_轉檔結果.txt', size: 5, ext: '.txt' }, { name: '附件2.pdf', size: 30, ext: '.pdf' }
  ];
  sendToFrame(h, { type: 'ANNOUNCEMENT_DOWNLOAD_DONE', ok: true, text: '' });
  await until(() => /還在轉成/.test(h.elements.get('attachments-hint').textContent));
  assert.deepEqual(listed(h), { '附件1.docx': false, '附件1.odt': true, '附件2.pdf': true });
  h.elements.get('archive-files').querySelectorAll('label')[1].children[0].checked = false;

  // Conversion finishes and renames the group; the deselected ODT stays deselected.
  state.reports['附件1_報名表_轉檔結果.txt'] = '已完成：附件1_報名表.odt\n已完成：附件1_報名表.pdf\n內容命名完成；請核對轉檔版面。';
  state.files = [
    { name: '附件1_報名表.docx', size: 50, ext: '.docx' }, { name: '附件1_報名表.odt', size: 40, ext: '.odt' },
    { name: '附件1_報名表.pdf', size: 45, ext: '.pdf' }, { name: '附件1_報名表_轉檔結果.txt', size: 9, ext: '.txt' },
    { name: '附件2.pdf', size: 30, ext: '.pdf' }
  ];
  await until(() => /已偵測到本次公文資料夾共 4 個附件/.test(h.elements.get('attachments-hint').textContent));
  assert.deepEqual(listed(h), { '附件1_報名表.docx': false, '附件1_報名表.odt': false, '附件1_報名表.pdf': true, '附件2.pdf': true });
  assert.equal(h.parentMessages.length, 1);
});

test('downloaded documents are not downloaded again and a failed download is reported', async () => {
  const ready = folderHarness({ files: [{ name: '附件1.pdf', size: 9, ext: '.pdf' }], reports: {} });
  await pause(30);
  sendToFrame(ready, { type: 'ANNOUNCEMENT_DRAFT', draft: testDraft });
  await until(() => listed(ready)['附件1.pdf']);
  await pause(30);
  assert.equal(ready.parentMessages.length, 0);

  // Only the original is there: fetch just the attachments.
  const partial = folderHarness({ files: [{ name: '115001_本文原檔.pdf', size: 9, ext: '.pdf' }], reports: {} });
  await pause(30);
  sendToFrame(partial, { type: 'ANNOUNCEMENT_DRAFT', draft: testDraft });
  await until(() => partial.parentMessages.length);
  assert.equal(partial.parentMessages[0].mode, 'attachments');
  sendToFrame(partial, { type: 'ANNOUNCEMENT_DOWNLOAD_DONE', ok: false, text: '附件：0/1。失敗：附件1.pdf' });
  await until(() => /失敗：附件1\.pdf/.test(partial.elements.get('attachments-hint').textContent));
});

test('titles drop the official-letter framing but keep the topic', () => {
  const { tidyTitle } = createHarness().context;
  for (const [subject, title] of [
    ['有關本市辦理「數位工作坊」一案，詳如說明，請查照。', '本市辦理「數位工作坊」'],
    ['有關學習平臺內容授權一案，請轉知所屬師生善加利用，詳如說明，請查照', '學習平臺內容授權'],
    ['檢送本市「資訊教育競賽」實施計畫1份，請鼓勵所屬教師踴躍報名參加，請查照。', '本市「資訊教育競賽」實施計畫'],
    ['檢送「申請實施計畫」暨相關附件各1份，請各校積極申請，請查照。', '「申請實施計畫」'],
    ['轉知某大學辦理線上課程一案，敬請轉知所屬教師踴躍報名，請查照。', '轉知某大學辦理線上課程'],
    ['函轉某部為加強網路安全一案，請查照。', '轉知某部為加強網路安全'],
    ['轉知某大學辦理管理系統（MDM）教育訓練一案，請資訊組長踴躍報名參加，並准予出席人員公（差）假登記，請查照。', '轉知某大學辦理管理系統（MDM）教育訓練'],
    ['115年度教師研習計畫', '115年度教師研習計畫'],
    ['研習一案，請查照。', '研習一案，請查照。']
  ]) assert.equal(tidyTitle(subject), title);
});

test('returning from the school login reads tags without pressing a button', async () => {
  let loggedIn = false;
  const h = createHarness({
    embedded: true,
    storage: { announcementSite: SITE, announcementEntry: ENTRY },
    permissionGranted: true,
    async fetchHandler(url) {
      return { ok: true, status: 200, url: loggedIn ? url : 'https://sso.example.org/login', async text() { return loggedIn ? '<form><input id="content_title"></form>' : '<form></form>'; } };
    }
  });
  await pause(60);
  assert.match(h.elements.get('status').textContent, /回到這裡會自動讀取標籤/);
  assert.equal(h.elements.get('tags').querySelectorAll('label').length, 0);
  loggedIn = true;
  h.windowListeners.get('focus')();
  await until(() => h.elements.get('tags').querySelectorAll('label').length === 1);
  const calls = h.fetchCalls.length;
  // Once read, coming back again must not reset the user's ticks.
  h.windowListeners.get('focus')();
  await pause(30);
  assert.equal(h.fetchCalls.length, calls);
  assert.equal(h.createdTabs.length, 0);
});

test('an announcement that quotes a login notice is not mistaken for a rejected publish', () => {
  const { context } = createHarness({ storage: { announcementSite: SITE, announcementEntry: ENTRY }, permissionGranted: true });
  const own = { title: '報名須知', html: '<p>報名前請先登入系統。</p>' };
  assert.equal(context.isRejectedBySchool('<h1>報名須知</h1><p>報名前請先登入系統。</p>', own), false);
  assert.equal(context.isRejectedBySchool('<p>請先登入</p>', { title: '報名須知', html: '<p>內容</p>' }), true);
  assert.equal(context.isRejectedBySchool('<h1>報名須知</h1><p>權限不足</p>', own), true);
  assert.equal(context.isRejectedBySchool('<h1>報名須知</h1>', own), false);
  assert.throws(() => context.isRejectedBySchool('<p>請先登入</p>', own), /不要直接重複發佈/);
});

test('sync update refuses an edit form that belongs to another announcement', async () => {
  const { context, fetchCalls } = createHarness({ storage: { announcementSite: SITE, announcementEntry: ENTRY }, permissionGranted: true });
  context.fetchAnnouncementForm = async url => ({ finalUrl: url.href, parsed: { snapshot: { title: '別人的公告' } } });
  await assert.rejects(context.updatePublishedDirectly(`${SITE}/modules/school/index.php?op=school_content_edit&content_id=1`, new URL(ENTRY),
    { title: '我的公告', html: '<p>內容</p>', tags: [], groups: [] }, [], '我的公告'), /別人的公告/);
  assert.equal(fetchCalls.filter(call => call.init?.method === 'POST').length, 0);
});
