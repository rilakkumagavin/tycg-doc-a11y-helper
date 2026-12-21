const $ = id => document.getElementById(id);
const HELPER_URL = 'http://127.0.0.1:17630';
let inspected = null;
let prepared = null;
let parentDraftReceived = false;
let connectInFlight = null;
let currentDraftMeta = { archiveFolder: '', rootFolder: '', documentNo: '' };
let resolvedArchiveFolder = '';
let archiveSourceMode = 'helper';
let savedLastChoices = {};
let savedPresets = {};
let rememberChoices = true;
const parentFileWaiters = new Map();
let parentRequestSeq = 1;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function requestParentBrowserFiles(type, payload = {}) {
  if (window.parent === window) return Promise.resolve(null);
  return new Promise(resolve => {
    const requestId = `req-${parentRequestSeq++}`;
    const timer = setTimeout(() => { parentFileWaiters.delete(requestId); resolve(null); }, 4000);
    parentFileWaiters.set(requestId, data => { clearTimeout(timer); resolve(data); });
    window.parent.postMessage({ type, requestId, ...payload }, '*');
  });
}
function applyDraft(draft) {
  $('title').value = String(draft?.title || '');
  $('body').value = String(draft?.html || '');
  $('format').value = 'html';
  currentDraftMeta = {
    archiveFolder: String(draft?.archiveFolder || ''),
    rootFolder: String(draft?.rootFolder || ''),
    documentNo: String(draft?.documentNo || '')
  };
  if (currentDraftMeta.archiveFolder || (currentDraftMeta.rootFolder && currentDraftMeta.documentNo)) {
    loadArchiveAttachments().catch(() => {});
  }
  updatePreviewSafe();
}
window.addEventListener('message', event => {
  if (window.parent === window || event.source !== window.parent ||
      !/^https:\/\/(edms|odis)\.tycg\.gov\.tw$/.test(event.origin)) return;
  if (event.data?.type === 'ANNOUNCEMENT_BROWSER_FILES' || event.data?.type === 'ANNOUNCEMENT_BROWSER_FILE_DATA') {
    const waiter = parentFileWaiters.get(event.data.requestId);
    if (waiter) { parentFileWaiters.delete(event.data.requestId); waiter(event.data); }
    return;
  }
  if (event.data?.type !== 'ANNOUNCEMENT_DRAFT') return;
  parentDraftReceived = true;
  applyDraft(event.data.draft);
  if (!inspected && !connectInFlight) report('已帶入目前公文的主旨與公告 HTML。');
});
if (new URLSearchParams(location.search).has('embedded')) {
  document.querySelector('h1').textContent = '學校公告填寫';
  document.querySelector('main').style.margin = '16px auto';
}
const report = text => {
  $('status').textContent = text;
  if($('connection-status')) $('connection-status').textContent = text;
};
function siteUrl() {
  if(!$('site').value.trim()) throw new Error('請先貼上自己的學校網站網址。');
  const raw = $('site').value.trim();
  const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('請輸入 HTTPS 學校網址。');
  url.search = ''; url.hash = '';
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}
async function hasPermission(url) {
  if (!chrome.permissions?.contains) return false;
  try {
    return Boolean(await chrome.permissions.contains({origins:[`${url.origin}/*`]}));
  } catch {
    return false;
  }
}
async function authorize() {
  const url = siteUrl();
  if (!await chrome.permissions.request({origins:[`${url.origin}/*`]})) throw new Error('尚未授權學校網站。');
  await chrome.storage.local.set({announcementSite:url.href});
  return url;
}
function announcementEntry() {
  const site = siteUrl();
  if(!$('entry').value.trim()) throw new Error('請先登入自己的學校，複製新增公告完整網址並貼上。');
  const entry = new URL($('entry').value.trim());
  if(entry.origin !== site.origin || entry.username || entry.password) throw new Error('公告網址必須與學校網站同一個 HTTPS 網域。');
  const school = /\/modules\/school\/index\.php$/.test(entry.pathname) && entry.searchParams.get('op') === 'school_content_create' && entry.searchParams.get('type') === 'news' && !entry.searchParams.get('content_id');
  const tadnews = /\/modules\/tadnews\/post\.php$/.test(entry.pathname) && !entry.searchParams.get('nsn');
  if(!school && !tadnews) throw new Error('請填寫新增公告網址，不可使用既有公告的編輯網址。');
  return entry;
}
function isMatchingAnnouncementTab(tab, entry) {
  if (!tab?.url) return false;
  if (tab.url === entry.href) return true;
  try {
    const url = new URL(tab.url);
    return url.origin === entry.origin
      && url.pathname === entry.pathname
      && url.searchParams.get('op') === entry.searchParams.get('op')
      && url.searchParams.get('page_id') === entry.searchParams.get('page_id')
      && url.searchParams.get('department_id') === entry.searchParams.get('department_id')
      && !url.searchParams.get('content_id')
      && !url.searchParams.get('nsn');
  } catch {
    return false;
  }
}
async function waitForTabComplete(tabId, timeoutMs = 20000) {
  if (!chrome.tabs?.get) return null;
  const current = await chrome.tabs.get(tabId);
  if (!current?.status || current.status === 'complete') return current;
  return new Promise((resolve, reject) => {
    let settled = false;
    let pollTimer = null;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      clearInterval(pollTimer);
      chrome.tabs?.onUpdated?.removeListener(onUpdated);
      chrome.tabs?.onRemoved?.removeListener(onRemoved);
      fn(value);
    };
    const onUpdated = (updatedId, info, tab) => {
      if (updatedId === tabId && info.status === 'complete') finish(resolve, tab);
    };
    const onRemoved = removedId => {
      if (removedId === tabId) finish(reject, new Error('背景公告分頁已關閉。'));
    };
    const timeoutTimer = setTimeout(() => finish(reject, new Error('學校公告頁載入逾時，請稍後重試。')), timeoutMs);
    chrome.tabs?.onUpdated?.addListener(onUpdated);
    chrome.tabs?.onRemoved?.addListener(onRemoved);
    pollTimer = setInterval(async () => {
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab?.status === 'complete') finish(resolve, tab);
      } catch {
        finish(reject, new Error('背景公告分頁已關閉。'));
      }
    }, 300);
  });
}
async function run(action,payload) {
  const tabId = Number($('tab').value);
  if (!tabId) throw new Error('請選擇公告分頁。');
  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    throw new Error('公告分頁已關閉，請重新按「背景連線並讀取標籤／群組」。');
  }
  if (new URL(tab.url).origin !== siteUrl().origin) throw new Error('分頁已離開指定學校，請重新讀取。');
  const result = await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:announcementAdapter,args:[action,payload || {}]});
  return result[0].result;
}
function renderChoices(kind,items) {
  const box = $(kind);
  box.querySelectorAll('label').forEach(el=>el.remove());
  for (const item of items) {
    const label = document.createElement('label'), input = document.createElement('input');
    input.type = 'checkbox'; input.value = item.value; input.checked = item.checked;
    label.append(input,document.createTextNode(item.label)); box.append(label);
  }
}
const selected = kind => [...$(kind).querySelectorAll('input:checked')].map(el=>el.value);
function prepareHtml() {
  const raw = $('body').value.trim();
  if (!raw) throw new Error('請輸入公告內容。');
  const doc = new DOMParser().parseFromString($('format').value === 'html' ? raw : '', 'text/html');
  if ($('format').value === 'text') {
    for (const block of raw.split(/\n\s*\n/)) {
      const lines = block.split('\n');
      const list = lines.every(line=>/^\s*(?:[一二三四五六七八九十]+[、.]|\d+[、.]|[-•])\s*/.test(line));
      const el = doc.createElement(list ? 'ol' : 'p');
      lines.forEach((line,i) => {
        if (list) { const li = doc.createElement('li'); li.textContent = line.replace(/^\s*(?:[一二三四五六七八九十]+[、.]|\d+[、.]|[-•])\s*/, ''); el.append(li); }
        else { if(i) el.append(doc.createElement('br')); el.append(doc.createTextNode(line)); }
      });
      doc.body.append(el);
    }
  }
  const allowed = new Set('P BR H2 H3 H4 H5 H6 UL OL LI STRONG EM A TABLE CAPTION THEAD TBODY TFOOT TR TH TD IMG BLOCKQUOTE DIV SPAN'.split(' '));
  const warnings = [];
  doc.querySelectorAll('script,style,iframe,object,embed,form,input,button,svg,math,link,meta,base').forEach(el=>el.remove());
  for (const el of [...doc.body.querySelectorAll('*')]) {
    if (!allowed.has(el.tagName)) { el.replaceWith(...el.childNodes); continue; }
    for (const attr of [...el.attributes]) if (!['href','src','alt','scope','colspan','rowspan','lang'].includes(attr.name)) el.removeAttribute(attr.name);
    for (const name of ['href','src']) if(el.hasAttribute(name)) {
      try { const url = new URL(el.getAttribute(name)); if(!['https:','http:',...(name==='href'?['mailto:','tel:']:[])].includes(url.protocol)) throw new Error(); }
      catch { el.removeAttribute(name); warnings.push('連結或圖片網址需使用有效完整網址。'); }
    }
    if(el.tagName==='IMG') { el.style.maxWidth='100%'; el.style.height='auto'; if(!el.hasAttribute('alt') || !el.getAttribute('alt').trim()) warnings.push('圖片需要有意義的替代文字；裝飾圖片請移除或人工處理。'); }
    if(el.tagName==='A' && (!el.hasAttribute('href') || /^(點此|更多|下載|https?:\/\/.*)$/.test(el.textContent.trim()) || !el.textContent.trim())) warnings.push('連結需有效網址與描述目的地的文字。');
  }
  for(const table of doc.querySelectorAll('table')) if(!table.querySelector('th[scope]')) warnings.push('資料表格需表頭 th 與 scope 屬性。');
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  while(walker.nextNode()) if(/https?:\/\//i.test(walker.currentNode.textContent) && !walker.currentNode.parentElement.closest('a')) warnings.push('裸網址請改成描述目的地的 HTML 連結，再選擇 HTML 原始碼格式。');
  if(!doc.body.textContent.trim()) warnings.push('公告需提供可讀文字，不能只有圖片。');
  let previous = 1;
  for(const heading of doc.querySelectorAll('h2,h3,h4,h5,h6')) { const level=Number(heading.tagName[1]); if(level>previous+1) warnings.push('標題層級不可跳級。'); previous=level; }
  $('source').value = doc.body.innerHTML;
  if ($('preview-box')) $('preview-box').innerHTML = doc.body.innerHTML;
  prepared = {raw:$('body').value,format:$('format').value,html:$('source').value,warnings:[...new Set(warnings)]};
  return prepared;
}
function updatePreviewSafe() {
  if (!$('preview-box')) return;
  if (!$('body').value.trim()) { $('preview-box').innerHTML = ''; return; }
  try { prepareHtml(); } catch {}
}
function describeUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase();
    if (host === 'forms.gle' || (host === 'docs.google.com' && url.pathname.includes('/forms'))) return '線上報名／表單連結';
    if (host === 'drive.google.com') return '雲端檔案連結';
    if (host === 'meet.google.com') return '線上會議連結';
    if (host.includes('youtube.com') || host === 'youtu.be') return '影音連結';
    return `相關網頁（${url.hostname}）`;
  } catch {
    return '相關網頁連結';
  }
}
function fixBareUrlsInBody() {
  const raw = $('body').value.trim();
  if (!raw) throw new Error('請先輸入公告內容。');
  const baseHtml = $('format').value === 'text' ? prepareHtml().html : raw;
  const doc = new DOMParser().parseFromString(baseHtml, 'text/html');
  const urlPattern = /https?:\/\/[^\s<>()「」『』【】、，。；：！]+/gi;
  const textNodes = [];
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.parentElement?.closest('a') && /https?:\/\//i.test(node.textContent)) {
      textNodes.push(node);
    }
  }
  let count = 0;
  for (const node of textNodes) {
    const text = node.textContent;
    const frag = doc.createDocumentFragment();
    let lastIndex = 0;
    urlPattern.lastIndex = 0;
    let match;
    while ((match = urlPattern.exec(text)) !== null) {
      let matched = match[0];
      let trailing = '';
      while (/[.,;:!?)\]】」』]+$/.test(matched)) {
        trailing = matched.slice(-1) + trailing;
        matched = matched.slice(0, -1);
      }
      if (match.index > lastIndex) frag.append(doc.createTextNode(text.slice(lastIndex, match.index)));
      try {
        const valid = new URL(matched);
        const a = doc.createElement('a');
        a.setAttribute('href', valid.href);
        a.textContent = describeUrl(valid.href);
        frag.append(a);
        if (trailing) frag.append(doc.createTextNode(trailing));
        count++;
      } catch {
        frag.append(doc.createTextNode(match[0]));
      }
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < text.length) frag.append(doc.createTextNode(text.slice(lastIndex)));
    node.replaceWith(frag);
  }
  for (const p of [...doc.body.querySelectorAll('p')]) {
    if (!p.textContent.replace(/\u00a0/g, '').trim() && !p.querySelector('img, table, a')) p.remove();
  }
  $('format').value = 'html';
  $('body').value = doc.body.innerHTML;
  const result = prepareHtml();
  return { count, warnings: result.warnings };
}
function handle(id, fn) { $(id).addEventListener('click', async()=>{ $(id).disabled=true; try { await fn(); } catch(error) { report(error.message); } finally { $(id).disabled=false; } }); }
async function querySchoolTabs(origin) {
  if (!chrome.tabs?.query) return [];
  return (await chrome.tabs.query({})).filter(tab=>{try{return new URL(tab.url).origin===origin;}catch{return false;}});
}
function renderTabOptions(tabs, selectedTabId) {
  $('tab').replaceChildren(...tabs.map(tab=>new Option(`${tab.title || tab.url}（分頁 ${tab.id}）`,tab.id)));
  if (selectedTabId && tabs.some(tab=>String(tab.id)===String(selectedTabId))) $('tab').value = String(selectedTabId);
}
function parseAnnouncementForm(doc, pageUrlStr) {
  const title = doc.querySelector('#content_title, #news_title_input, input[name="news_title"]');
  const body = doc.querySelector('#editor_content, textarea[name="news_content"], #news_content');
  const form = title?.form || title?.closest?.('form');
  if (!form || !body || (body.form && body.form !== form) || (!body.form && body.closest?.('form') !== form)) {
    throw new Error('找不到公告表單，請先確認已在學校網站登入，並檢查新增公告網址。');
  }
  if (title.disabled || title.readOnly || body.disabled) throw new Error('公告欄位無法修改。');
  if (form.querySelector('[name="nsn"]')?.value && form.querySelector('[name="nsn"]').value !== '0') {
    throw new Error('目前是編輯既有公告，請使用新增公告網址。');
  }
  const contentId = form.querySelector('[name="content_id"]')?.value;
  const pageUrl = new URL(pageUrlStr);
  const schoolCreate = /\/modules\/school\/index\.php$/.test(pageUrl.pathname)
    && pageUrl.searchParams.get('op') === 'school_content_create'
    && pageUrl.searchParams.get('type') === 'news'
    && !pageUrl.searchParams.get('content_id');
  if (title.id === 'content_title' && !schoolCreate && pageUrl.protocol !== 'file:') {
    throw new Error('目前不是學校模組的新增公告頁，請檢查新增公告網址。');
  }
  if (!schoolCreate && contentId && contentId !== '0') {
    throw new Error('目前是編輯既有公告，請使用新增公告網址。');
  }
  const controls = kind => {
    const names = kind === 'tags' ? ['tag_sn', 'tags', 'tag', 'tag_sns', 'news_tag'] : ['enable_group', 'groups'];
    return [...form.querySelectorAll('input[type="checkbox"], select')].filter(el => {
      if (names.includes((el.name || '').replace(/\[\]$/, ''))) return true;
      const legend = el.closest?.('fieldset')?.querySelector('legend')?.textContent || '';
      return el.type === 'checkbox' && (kind === 'tags' ? /套用標籤/.test(legend) : /可讀群組/.test(legend));
    });
  };
  const choices = kind => controls(kind).flatMap(el => el.tagName === 'SELECT'
    ? [...el.options].filter(o => o.value).map(o => ({ value: o.value, label: o.textContent.trim(), checked: o.selected }))
    : [{ value: el.value, label: ([...(el.labels || [])].map(l => l.textContent).join(' ') || el.parentElement?.textContent || '').trim(), checked: el.checked }]);
  return { form, title, body, controls, choices, snapshot: { tags: choices('tags'), groups: choices('groups'), title: title.value } };
}
async function fetchAnnouncementForm(entry) {
  const res = await fetch(entry.href, { credentials: 'include', redirect: 'follow' });
  if (!res.ok) throw new Error(`無法讀取學校公告頁（HTTP ${res.status}）。`);
  const finalUrl = res.url || entry.href;
  if (new URL(finalUrl).origin !== entry.origin) {
    throw new Error('學校網站尚未登入或已導向登入頁，請先按「開啟學校登入」完成登入，再重新讀取。');
  }
  const html = await res.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return { parsed: parseAnnouncementForm(doc, finalUrl), finalUrl };
}
function updateAudienceText() {
  if ($('audience')) $('audience').textContent = selected('groups').length ? '公告僅供勾選群組閱讀，請確認。' : '未勾選群組：全部人可讀，仍受網站分類權限影響。';
}
function applySelectionValues(tags = [], groups = []) {
  for (const [kind, values] of [['tags', tags], ['groups', groups]]) {
    const box = $(kind);
    if (!box) continue;
    for (const input of box.querySelectorAll('input[type="checkbox"]')) {
      input.checked = values.includes(input.value);
    }
  }
  updateAudienceText();
}
function selectedLabels(kind) {
  const box = $(kind);
  if (!box) return [];
  return [...box.querySelectorAll('label')]
    .filter(label => label.querySelector('input:checked'))
    .map(label => label.textContent.trim())
    .filter(Boolean);
}
function currentOriginKey() {
  try { return siteUrl().origin; } catch { return ''; }
}
function renderPresets() {
  const box = $('presets-list');
  if (!box) return;
  const origin = currentOriginKey();
  const list = (origin && Array.isArray(savedPresets[origin])) ? savedPresets[origin] : [];
  if (!list.length) {
    const empty = document.createElement('span');
    empty.className = 'help-text';
    empty.textContent = '尚未儲存常用組合。';
    box.replaceChildren(empty);
    return;
  }
  const nodes = list.map((preset, index) => {
    const wrap = document.createElement('span');
    wrap.className = 'preset-chip';
    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.textContent = preset.name;
    applyBtn.addEventListener('click', () => {
      applySelectionValues(preset.tags || [], preset.groups || []);
      report(`已套用常用組合「${preset.name}」。`);
    });
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'preset-del';
    delBtn.setAttribute('aria-label', `刪除組合 ${preset.name}`);
    delBtn.textContent = '×';
    delBtn.addEventListener('click', async () => {
      const next = list.filter((_, i) => i !== index);
      savedPresets = { ...savedPresets, [origin]: next };
      await chrome.storage.local.set({ announcementPresets: savedPresets });
      renderPresets();
    });
    wrap.append(applyBtn, delBtn);
    return wrap;
  });
  box.replaceChildren(...nodes);
}
async function persistLastChoice() {
  const origin = currentOriginKey();
  if (!origin) return;
  savedLastChoices = { ...savedLastChoices, [origin]: { tags: selected('tags'), groups: selected('groups') } };
  await chrome.storage.local.set({ announcementLastChoices: savedLastChoices });
}
function applyRememberedChoiceIfEnabled() {
  const origin = currentOriginKey();
  if (!origin || !rememberChoices || !savedLastChoices[origin]) {
    updateAudienceText();
    return false;
  }
  const last = savedLastChoices[origin];
  applySelectionValues(last.tags || [], last.groups || []);
  return true;
}
function formatFileSize(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
function isDefaultPublicAttachment(file) {
  const name = String(file?.name || '');
  const ext = String(file?.ext || '').toLowerCase();
  if (/本文原檔|無障礙\.html$|轉檔報告/i.test(name)) return false;
  return ['.pdf', '.odt', '.ods', '.odp'].includes(ext);
}
async function loadArchiveAttachments() {
  const box = $('archive-files');
  const hint = $('attachments-hint');
  if (!box) return;
  let rawFiles = [];
  archiveSourceMode = 'helper';
  if (typeof fetch === 'function' && (currentDraftMeta.archiveFolder || (currentDraftMeta.rootFolder && currentDraftMeta.documentNo))) {
    try {
      const res = await fetch(`${HELPER_URL}/list-folder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          folder: currentDraftMeta.archiveFolder,
          rootFolder: currentDraftMeta.rootFolder,
          documentNo: currentDraftMeta.documentNo
        })
      });
      if (res.ok) {
        const data = await res.json();
        resolvedArchiveFolder = data.folder || '';
        rawFiles = Array.isArray(data.files) ? data.files : [];
      }
    } catch {}
  }
  if (!rawFiles.length && window.parent !== window) {
    const browserData = await requestParentBrowserFiles('ANNOUNCEMENT_LIST_BROWSER_FILES');
    if (browserData?.files?.length) {
      archiveSourceMode = 'browser';
      rawFiles = browserData.files;
    }
  }
  const files = rawFiles.filter(f => !/\.html?$/i.test(f.name) && !/轉檔報告/i.test(f.name));
  box.querySelectorAll('label').forEach(el => el.remove());
  if (!files.length) {
    box.hidden = true;
    if (hint) hint.textContent = '目前尚未偵測到本次公文的已下載附件（可先按「一鍵下載」或直接從下方手動選擇檔案）。';
    return;
  }
  for (const file of files) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = file.name;
    input.checked = isDefaultPublicAttachment(file);
    label.append(input, document.createTextNode(`${file.name}（${formatFileSize(file.size)}）`));
    box.append(label);
  }
  box.hidden = false;
  if (hint) hint.textContent = `已偵測到本次公文資料夾共 ${files.length} 個附件（已自動預選可公開的 PDF／ODF 檔案，可自由調整勾選）。`;
}
function base64ToBlob(base64, filename) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const ext = (filename.split('.').pop() || '').toLowerCase();
  const types = {
    pdf: 'application/pdf',
    odt: 'application/vnd.oasis.opendocument.text',
    ods: 'application/vnd.oasis.opendocument.spreadsheet',
    odp: 'application/vnd.oasis.opendocument.presentation',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg'
  };
  return new Blob([bytes], { type: types[ext] || 'application/octet-stream' });
}
async function collectSelectedAttachments() {
  const files = [];
  const archiveBox = $('archive-files');
  const checkedNames = archiveBox && !archiveBox.hidden
    ? [...archiveBox.querySelectorAll('input:checked')].map(el => el.value)
    : [];
  for (const filename of checkedNames) {
    if (archiveSourceMode === 'browser') {
      const data = await requestParentBrowserFiles('ANNOUNCEMENT_READ_BROWSER_FILE', { filename });
      if (!data?.ok || !data.buffer) throw new Error(`無法讀取附件「${filename}」：${data?.error || '未知錯誤'}`);
      files.push({ name: data.name || filename, blob: new Blob([data.buffer], { type: data.mime || 'application/octet-stream' }) });
      continue;
    }
    if (!resolvedArchiveFolder) break;
    const res = await fetch(`${HELPER_URL}/read-file-base64`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: resolvedArchiveFolder, filename })
    });
    const data = await res.json();
    if (!data?.ok || !data.base64) throw new Error(`無法讀取附件「${filename}」：${data?.error || '未知錯誤'}`);
    files.push({ name: data.name || filename, blob: base64ToBlob(data.base64, data.name || filename) });
  }
  const manualInput = $('manual-files');
  if (manualInput?.files?.length) {
    for (const file of manualInput.files) {
      files.push({ name: file.name, blob: file });
    }
  }
  return files;
}
async function inspectViaFetch(entry) {
  inspected = null;
  const { parsed } = await fetchAnnouncementForm(entry);
  renderChoices('tags', parsed.snapshot.tags);
  renderChoices('groups', parsed.snapshot.groups);
  const appliedLast = applyRememberedChoiceIfEnabled();
  renderPresets();
  if ($('school-settings')) $('school-settings').open = false;
  inspected = { mode: 'fetch', tabId: null, site: siteUrl().href, entry: entry.href };
  report(`已直接讀取新增公告表單（未開新分頁）：${parsed.snapshot.tags.length} 個標籤、${parsed.snapshot.groups.length} 個群組${appliedLast ? '，並已套用上次勾選' : ''}。`);
  return parsed.snapshot;
}
function buildDirectPublishFormData(parsed, payload, attachments = []) {
  const { form, title, body, controls, choices } = parsed;
  if (!parsed.snapshot.groups.length) throw new Error('無法辨識可讀群組，停止發佈，請改用「填入公告並開啟學校頁面確認」。');
  for (const kind of ['tags', 'groups']) {
    const available = choices(kind);
    if (payload[kind].some(value => !available.some(c => c.value === value))) {
      throw new Error('標籤或群組已變動，請重新讀取。');
    }
    if (controls(kind).some(el => el.disabled)) throw new Error('標籤或群組欄位無法修改。');
  }
  const tagSet = new Set(controls('tags'));
  const groupSet = new Set(controls('groups'));
  const fd = new FormData();
  let fileFieldName = '';
  for (const el of form.querySelectorAll('input, select, textarea')) {
    if (el.disabled || !el.name) continue;
    const type = (el.type || '').toLowerCase();
    if (type === 'file') {
      if (!fileFieldName) fileFieldName = el.name;
      continue;
    }
    if (['submit', 'button', 'reset', 'image'].includes(type)) continue;
    if (el === title) { fd.append(el.name, payload.title); continue; }
    if (el === body) { fd.append(el.name, payload.html); continue; }
    if (tagSet.has(el)) {
      if (el.tagName === 'SELECT') {
        for (const opt of el.options) if (payload.tags.includes(opt.value)) fd.append(el.name, opt.value);
      } else if (payload.tags.includes(el.value)) {
        fd.append(el.name, el.value);
      }
      continue;
    }
    if (groupSet.has(el)) {
      if (el.tagName === 'SELECT') {
        for (const opt of el.options) if (payload.groups.includes(opt.value)) fd.append(el.name, opt.value);
      } else if (payload.groups.includes(el.value)) {
        fd.append(el.name, el.value);
      }
      continue;
    }
    if (type === 'checkbox' || type === 'radio') {
      if (el.checked) fd.append(el.name, el.value || 'on');
    } else if (el.tagName === 'SELECT') {
      const selectedOpts = [...el.options].filter(o => o.selected);
      if (selectedOpts.length) {
        for (const opt of selectedOpts) fd.append(el.name, opt.value);
      } else if (!el.multiple && el.options.length) {
        const firstEnabled = [...el.options].find(o => !o.disabled);
        if (firstEnabled) fd.append(el.name, firstEnabled.value);
      }
    } else {
      fd.append(el.name, el.value ?? '');
    }
  }
  if (!fd.has('op')) {
    const submitOp = form.querySelector('button[type="submit"][name="op"], input[type="submit"][name="op"]');
    if (submitOp?.value) fd.append('op', submitOp.value);
  }
  if (attachments.length) {
    if (!fileFieldName) {
      throw new Error('此校表單未提供標準檔案上傳欄位，無法隨表單直接附檔；請取消勾選附件，或改用「填入公告並開啟學校頁面確認」上傳附件。');
    }
    for (const file of attachments) {
      fd.append(fileFieldName, file.blob, file.name);
    }
  }
  return fd;
}
async function publishDirectly(entry, payload, attachments = []) {
  report(attachments.length
    ? `正在背景送出公告與 ${attachments.length} 個附件至學校網站（不切換分頁）…`
    : '正在背景送出公告至學校網站（不切換分頁）…');
  const { parsed, finalUrl } = await fetchAnnouncementForm(entry);
  const fd = buildDirectPublishFormData(parsed, payload, attachments);
  const rawAction = parsed.form.getAttribute?.('action') || '';
  const actionUrl = new URL(rawAction || finalUrl, finalUrl);
  if (actionUrl.origin !== entry.origin) throw new Error('表單送出網址不在指定學校網域內，已停止送出。');
  const postRes = await fetch(actionUrl.href, { method: 'POST', credentials: 'include', body: fd, redirect: 'follow' });
  if (!postRes.ok) throw new Error(`發佈失敗（HTTP ${postRes.status}），請改用「填入公告並開啟學校頁面確認」。`);
  const resultUrl = postRes.url || actionUrl.href;
  if (new URL(resultUrl).origin !== entry.origin) throw new Error('送出時被導向其他網站，請確認學校登入狀態。');
  const resultHtml = await postRes.text();
  if (/token.*expired|驗證碼錯誤|安全驗證失敗|請先登入|無此權限|權限不足/i.test(resultHtml)) {
    throw new Error('學校網站拒絕送出（可能尚未登入或驗證逾時），請先登入或改用「填入公告並開啟學校頁面確認」。');
  }
  const resultDoc = new DOMParser().parseFromString(resultHtml, 'text/html');
  if (resultDoc.querySelector('#content_title, #news_title_input, input[name="news_title"]')) {
    throw new Error('學校網站未完成儲存（可能缺少必填欄位），請改用「填入公告並開啟學校頁面確認」檢查。');
  }
  return { ok: true, url: resultUrl, attachmentCount: attachments.length };
}
async function inspect() {
  inspected=null;
  const data=await run('inspect');
  renderChoices('tags',data.tags); renderChoices('groups',data.groups);
  const appliedLast = applyRememberedChoiceIfEnabled();
  renderPresets();
  if ($('school-settings')) $('school-settings').open = false;
  inspected={mode:'tab',tabId:Number($('tab').value),site:siteUrl().href};
  report(`已於背景讀取新增公告表單：${data.tags.length} 個標籤、${data.groups.length} 個群組${appliedLast ? '，並已套用上次勾選' : ''}（無需切換分頁）。`);
  return data;
}
async function openBackgroundTabAndInspect(entry) {
  report('正在背景開啟學校公告頁並讀取標籤／群組（無需切換分頁）…');
  const tab = await chrome.tabs.create({url:entry.href, active:false});
  try {
    await waitForTabComplete(tab.id);
    const tabs = await querySchoolTabs(entry.origin);
    if (tabs.length) renderTabOptions(tabs, tab.id);
    else $('tab').replaceChildren(new Option('背景公告分頁', tab.id));
    $('tab').value = String(tab.id);
    try {
      return await inspect();
    } catch (firstError) {
      await sleep(400);
      return await inspect();
    }
  } catch (error) {
    if (chrome.tabs?.remove) chrome.tabs.remove(tab.id).catch(()=>{});
    if (/找不到公告表單|分頁已離開指定學校/.test(error.message)) {
      throw new Error('學校網站尚未登入或已導向登入頁，請先按「開啟學校登入」完成登入，再按「讀取標籤／群組（不開分頁）」。');
    }
    throw error;
  }
}
async function connectAndInspect({autoOpen = true, requestPermission = true} = {}) {
  if (connectInFlight) return connectInFlight;
  connectInFlight = (async () => {
    const url = requestPermission ? await authorize() : siteUrl();
    if (!requestPermission && !await hasPermission(url)) return false;
    const entry = announcementEntry();
    await chrome.storage.local.set({announcementSite:url.href, announcementEntry:entry.href});
    const tabs = await querySchoolTabs(url.origin);
    if (tabs.length) renderTabOptions(tabs, $('tab').value);
    if (typeof fetch === 'function') {
      try {
        await inspectViaFetch(entry);
        return true;
      } catch (fetchError) {
        if (/尚未登入|導向登入頁|找不到公告表單|編輯既有公告/.test(fetchError.message)) throw fetchError;
      }
    }
    const current = $('tab').value;
    const currentTab = tabs.find(tab=>String(tab.id)===current);
    const target = (currentTab && isMatchingAnnouncementTab(currentTab, entry))
      ? currentTab
      : tabs.find(tab=>isMatchingAnnouncementTab(tab, entry));
    if (target) {
      renderTabOptions(tabs, target.id);
      try {
        await waitForTabComplete(target.id);
        await inspect();
        return true;
      } catch (error) {
        if (!autoOpen) throw error;
      }
    }
    if (!autoOpen) {
      renderTabOptions(tabs, current);
      await inspect();
      return true;
    }
    await openBackgroundTabAndInspect(entry);
    return true;
  })().finally(() => { connectInFlight = null; });
  return connectInFlight;
}
async function fillWithRetry(tabId, payload) {
  let activated = false;
  for (let attempt = 0; attempt < 14; attempt++) {
    try {
      return await run('fill', payload);
    } catch (error) {
      if (!/編輯器尚未就緒/.test(error.message) || attempt === 13) throw error;
      if (attempt >= 7 && !activated && chrome.tabs?.update) {
        activated = true;
        await chrome.tabs.update(tabId, {active:true});
      }
      await sleep(400);
    }
  }
}
// Opening a tab needs no school host permission. Request it only when reading
// or filling the school form, so sign-in remains available before authorization.
handle('login',async()=>{ const url=siteUrl(); await chrome.storage.local.set({announcementSite:url.href}); await chrome.tabs.create({url:url.href}); report('已開啟學校網站，請從網站登入。登入後開啟新增公告，複製完整網址貼到本頁第二欄。'); });
handle('open',async()=>{
  const entry=announcementEntry();
  await chrome.storage.local.set({announcementSite:siteUrl().href,announcementEntry:entry.href});
  inspected=null;
  if (await hasPermission(siteUrl())) {
    await openBackgroundTabAndInspect(entry);
  } else {
    const tab=await chrome.tabs.create({url:entry.href,active:false});
    $('tab').replaceChildren(new Option('背景公告分頁',tab.id));
    report('已在背景開啟公告分頁（未切換畫面）。請按「讀取標籤／群組（不開分頁）」授權並讀取。');
  }
});
handle('inspect',async()=>{
  await connectAndInspect({autoOpen:true, requestPermission:true});
});
$('tab').addEventListener('change',async()=>{try{await inspect();}catch(error){report(error.message);}});
$('groups').addEventListener('change',updateAudienceText);
if ($('remember-choices')) $('remember-choices').addEventListener('change', async () => {
  rememberChoices = $('remember-choices').checked;
  await chrome.storage.local.set({ announcementRemember: rememberChoices });
});
if ($('save-preset')) handle('save-preset', async () => {
  const origin = currentOriginKey();
  if (!origin) throw new Error('請先填寫學校網站網址。');
  if (!inspected) throw new Error('請先讀取學校標籤與群組後再儲存組合。');
  const tags = selected('tags');
  const groups = selected('groups');
  const tagNames = selectedLabels('tags');
  const groupNames = selectedLabels('groups');
  const name = `${tagNames.length ? tagNames.slice(0, 2).join('+') : '無標籤'}・${groupNames.length ? groupNames.slice(0, 2).join('+') : '全部人'}`;
  const existing = Array.isArray(savedPresets[origin]) ? savedPresets[origin] : [];
  const filtered = existing.filter(p => JSON.stringify(p.tags) !== JSON.stringify(tags) || JSON.stringify(p.groups) !== JSON.stringify(groups));
  const next = [{ name, tags, groups }, ...filtered].slice(0, 6);
  savedPresets = { ...savedPresets, [origin]: next };
  await chrome.storage.local.set({ announcementPresets: savedPresets });
  renderPresets();
  report(`已儲存常用組合「${name}」。`);
});
if ($('reload-attachments')) handle('reload-attachments', async () => {
  await loadArchiveAttachments();
});
if ($('manual-files')) $('manual-files').addEventListener('change', () => {
  const list = $('manual-files-list');
  if (!list) return;
  const files = [...($('manual-files').files || [])];
  list.textContent = files.length ? `已手動選取 ${files.length} 個檔案：${files.map(f => f.name).join('、')}` : '';
});
handle('prepare',()=>{const data=prepareHtml(); report(data.warnings.length ? data.warnings.join('\n') : '原始碼結構檢查完成。請核對內容、連結用途與附件無障礙性。');});
if ($('fix-bare-urls')) handle('fix-bare-urls', () => {
  const { count, warnings } = fixBareUrlsInBody();
  const base = count ? `已自動將 ${count} 個裸網址轉成無障礙連結並更新預覽。` : '未偵測到需要修正的裸網址，已更新預覽。';
  report(warnings.length ? `${base}\n${warnings.join('\n')}` : base);
});
let previewTimer = null;
if ($('body')) $('body').addEventListener('input', () => {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(updatePreviewSafe, 250);
});
if ($('format')) $('format').addEventListener('change', updatePreviewSafe);
if ($('publish')) handle('publish',async()=>{
  const url = await authorize();
  const entry = announcementEntry();
  if (!inspected || inspected.site !== url.href) throw new Error('請先讀取此學校公告的標籤／群組並確認選項。');
  if (!$('title').value.trim()) throw new Error('請輸入公告標題。');
  const data = prepareHtml();
  if (data.warnings.length) throw new Error(data.warnings.join('\n'));
  const attachments = await collectSelectedAttachments();
  const result = await publishDirectly(entry, {title:$('title').value.trim(), html:data.html, tags:selected('tags'), groups:selected('groups')}, attachments);
  await persistLastChoice();
  const postBox = $('post-publish-actions');
  if (postBox) {
    postBox.hidden = false;
    if ($('post-publish-file')) $('post-publish-file').hidden = window.parent === window;
    if ($('post-publish-link')) {
      $('post-publish-link').hidden = !result.url;
      if (result.url) $('post-publish-link').href = result.url;
    }
  }
  report(`公告已直接發佈完成（未切換分頁）${result.attachmentCount ? `，共附檔 ${result.attachmentCount} 個` : ''}！${result.url ? `\n公告網址：${result.url}` : ''}`);
});
if ($('post-publish-file')) $('post-publish-file').addEventListener('click', () => {
  if (window.parent !== window) {
    window.parent.postMessage({ type: 'ANNOUNCEMENT_POST_FILE' }, '*');
  }
});
handle('fill',async()=>{
  const url = siteUrl();
  if(!inspected || inspected.site!==url.href) throw new Error('請先重新讀取此學校公告的標籤／群組。');
  if(!$('title').value.trim()) throw new Error('請輸入公告標題。');
  const data=prepareHtml();
  if(data.warnings.length) throw new Error(data.warnings.join('\n'));
  const payload = {title:$('title').value.trim(),html:data.html,tags:selected('tags'),groups:selected('groups')};
  let tabId = inspected.tabId;
  if (!tabId || tabId !== Number($('tab').value)) {
    const entry = announcementEntry();
    const tabs = await querySchoolTabs(url.origin);
    const existing = tabs.find(tab => isMatchingAnnouncementTab(tab, entry));
    if (existing) {
      renderTabOptions(tabs, existing.id);
      await waitForTabComplete(existing.id);
      tabId = existing.id;
    } else {
      const tab = await chrome.tabs.create({url:entry.href, active:false});
      await waitForTabComplete(tab.id);
      const refreshed = await querySchoolTabs(url.origin);
      if (refreshed.length) renderTabOptions(refreshed, tab.id);
      else $('tab').replaceChildren(new Option('公告分頁', tab.id));
      $('tab').value = String(tab.id);
      tabId = tab.id;
    }
    inspected = {mode:'tab', tabId, site:url.href};
  }
  await fillWithRetry(tabId, payload);
  await persistLastChoice();
  if (chrome.tabs?.update) await chrome.tabs.update(tabId,{active:true});
  report('已填入並回讀標籤與群組。請在學校頁面核對內容後按「儲存」。');
});
chrome.storage.local.get(['announcementSite','announcementEntry','announcementDraft','announcementRemember','announcementLastChoices','announcementPresets']).then(async data=>{
  if(data.announcementSite) $('site').value=data.announcementSite;
  if(data.announcementEntry) $('entry').value=data.announcementEntry;
  if(typeof data.announcementRemember === 'boolean') rememberChoices = data.announcementRemember;
  if($('remember-choices')) $('remember-choices').checked = rememberChoices;
  if(data.announcementLastChoices && typeof data.announcementLastChoices === 'object') savedLastChoices = data.announcementLastChoices;
  if(data.announcementPresets && typeof data.announcementPresets === 'object') savedPresets = data.announcementPresets;
  renderPresets();
  if(data.announcementDraft && !parentDraftReceived && window.parent === window) applyDraft(data.announcementDraft);
  if(data.announcementSite && data.announcementEntry) {
    try {
      await connectAndInspect({autoOpen:true, requestPermission:false});
    } catch (error) {
      if ($('school-settings')) $('school-settings').open = true;
      report(`背景自動連線未完成：${error.message}`);
    }
  }
}).catch(error=>report(`設定讀取失敗：${error.message}`));
