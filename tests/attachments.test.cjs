const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function setup(fetchImpl = async () => { throw new Error('Unexpected fetch'); }) {
  const events = {};
  const event = (name) => ({ addListener(fn) { events[name] = fn; } });
  const messages = [];
  const commands = [];
  const chrome = {
    runtime: { onInstalled: event('installed'), onMessage: event('message') },
    downloads: { onDeterminingFilename: event('filename'), onChanged: event('changed') },
    tabs: {
      onCreated: event('created'), onUpdated: event('updated'),
      async sendMessage(...args) { messages.push(args); return { ok: true }; }
    },
    debugger: {
      onEvent: event('debug'),
      async sendCommand(target, method) {
        commands.push(method);
        return { body: Buffer.from('%PDF-1.7\nfixture\n%%EOF').toString('base64'), base64Encoded: true };
      }
    },
    storage: { sync: { async get(defaults) { return defaults; } } }
  };
  const context = vm.createContext({ chrome, fetch: fetchImpl, URL, AbortSignal,
    TextEncoder, TextDecoder, Uint8Array, btoa, atob, setTimeout, clearTimeout });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/background.js'), 'utf8'), context);
  return { context, events, messages, commands };
}

test('HTML and truncated files are rejected before assigning a file name', () => {
  const { context } = setup();
  const valid = (text, name) => context.isExpectedFileBytes(Buffer.from(text), name);
  assert.equal(valid('<!doctype html><html>login</html>', 'attachment.pdf'), false);
  assert.equal(valid('%PDF-1.7\ntruncated', 'attachment.pdf'), false);
  assert.equal(valid('%PDF-1.7\nfixture\n%%EOF', 'attachment.pdf'), true);
  assert.equal(valid('PK\x03\x04truncated spreadsheet', 'attachment.xlsx'), false);
});

test('unknown merged attachment types come from response headers or PDF bytes without changing group identity', async () => {
  const { context, messages } = setup(async () => new Response('%PDF-1.7\nfixture\n%%EOF', {
    headers: { 'content-type': 'application/octet-stream' }
  }));
  const name = '併辦2_1150005928_附件1_附件2.bin';
  assert.equal(context.resolveCapturedFilename(name, Buffer.from('binary fixture'), 'application/msword'), name.replace('.bin', '.doc'));
  assert.equal(context.resolveCapturedFilename(name, Buffer.from('binary fixture'), '', "attachment; filename*=UTF-8''source.xlsx"), name.replace('.bin', '.xlsx'));
  assert.equal(context.resolveCapturedFilename(name, Buffer.from('unknown'), ''), name);
  const result = await context.fetchViewerFileDirect('https://edms.tycg.gov.tw/FKEditor/Editor_LIB_Viewer_File?PathFile=merged', {
    rawFilename: name, writeBackToTabId: 7, sourceFrameId: 3
  });
  assert.equal(result, true);
  assert.equal(messages[0][1].payload.filename, name.replace('.bin', '.pdf'));
  // Completion still uses the queued name so the initiating frame is unblocked.
  assert.equal(messages.at(-1)[1].payload.filename, name);
});

test('unknown merged PDF rejects truncated content after discovering its type', async () => {
  const { context, messages } = setup(async () => new Response('%PDF-1.7\ntruncated', {
    headers: { 'content-type': 'application/pdf' }
  }));
  assert.equal(await context.fetchViewerFileDirect('https://edms.tycg.gov.tw/FKEditor/Editor_LIB_Viewer_File?PathFile=merged', {
    rawFilename: 'merged.bin', writeBackToTabId: 7
  }), false);
  assert.equal(messages.length, 0);
});

test('verified iframe endpoint preserves the token and returns to the originating frame', async () => {
  const urls = [];
  const { context, messages } = setup(async (url) => {
    urls.push(url);
    return new Response('%PDF-1.7\nfixture\n%%EOF', { headers: { 'content-type': 'application/pdf' } });
  });
  const url = 'https://edms.tycg.gov.tw/FKEditor/Editor_LIB_Viewer_File?PathFile=opaque%2Btoken%3D';
  assert.equal(await context.fetchViewerFileDirect(url, {
    rawFilename: 'renamed.pdf', writeBackToTabId: 7, sourceFrameId: 3
  }), true);
  assert.deepEqual(urls, [url.replace('Editor_LIB_Viewer_File', 'Editor_LIB_FileContent.ashx')]);
  assert.equal(messages[0][1].payload.filename, 'renamed.pdf');
  assert.equal(messages[0][2].frameId, 3);
});

test('body capture waits for loadingFinished instead of response headers', async () => {
  const { context, events, commands } = setup();
  vm.runInContext(`viewerCaptures.set(9, {
    queuedDownload: {rawFilename: 'attachment.pdf'}, responses: new Map(),
    resolve(file) { globalThis.captured = file; }
  })`, context);
  events.debug({ tabId: 9 }, 'Network.responseReceived', {
    requestId: 'request-1', response: { status: 200, mimeType: 'application/pdf', url: 'https://edms.tycg.gov.tw/file' }
  });
  assert.equal(commands.length, 0);
  events.debug({ tabId: 9 }, 'Network.loadingFinished', { requestId: 'request-1' });
  await new Promise(setImmediate);
  assert.deepEqual(commands, ['Network.getResponseBody']);
  assert.ok(context.captured.base64);
});

test('direct attachment uses selected native folder and renamed filename', async () => {
  let saved;
  const { context } = setup(async (url, init) => {
    if (url.endsWith('/write-base64')) {
      saved = JSON.parse(init.body);
      return Response.json({ ok: true, path: 'selected/renamed.pdf' });
    }
    return new Response('%PDF-1.7\nfixture\n%%EOF');
  });
  const result = await context.downloadUrl({
    url: 'https://edms.tycg.gov.tw/file', filename: 'renamed.pdf', targetFolder: 'D:\\selected'
  });
  assert.equal(result.ok, true);
  assert.equal(saved.targetFolder, 'D:\\selected');
  assert.equal(saved.filename, 'renamed.pdf');
});

test('unrelated viewer does not consume pending attachment', async () => {
  const { context } = setup();
  vm.runInContext(`pendingViewerDownloads = [{sourceTabId: 3, expiresAt: Date.now() + 30000}]`, context);
  await context.handlePotentialViewerTab({
    id: 10, openerTabId: 4, url: 'https://edms.tycg.gov.tw/FKEditor/Editor_LIB_Viewer_File?PathFile=other'
  });
  assert.equal(vm.runInContext('pendingViewerDownloads.length', context), 1);
});

test('duplicate cleanup only matches this operation and the exact attachment token', () => {
  const {context} = setup();
  const job = {startedAt:Date.now(),savedPath:'D:/archive/file.pdf',viewerUrl:'https://edms.tycg.gov.tw/FKEditor/Editor_LIB_Viewer_File?PathFile=abc'};
  const item = {state:'complete',startTime:new Date(job.startedAt+1).toISOString(),url:'https://edms.tycg.gov.tw/FKEditor/Editor_LIB_FileContent.ashx?PathFile=abc'};
  assert.equal(context.matchesArchivedDownload(item,job),true);
  assert.equal(context.matchesArchivedDownload({...item,url:item.url+'other'},job),false);
  assert.equal(context.matchesArchivedDownload({...item,startTime:new Date(job.startedAt-1000).toISOString()},job),false);
  assert.equal(context.matchesArchivedDownload(item,{...job,savedPath:''}),false);
});

test('valid DOCX is accepted despite nonstandard server content type', async () => {
  const bytes = Buffer.alloc(32);
  bytes.write('PK', 0);
  bytes.set([0x50, 0x4b, 5, 6], 10);
  const { context, messages } = setup(async () => new Response(bytes, {
    headers: {'content-type':'application/msword'}
  }));
  assert.equal(await context.fetchViewerFileDirect(
    'https://edms.tycg.gov.tw/FKEditor/Editor_LIB_Viewer_File?PathFile=test',
    {rawFilename:'renamed.docx', writeBackToTabId:7, sourceFrameId:3}
  ), true);
  assert.equal(messages[0][1].payload.filename, 'renamed.docx');
});

test('multiple attachments use explicit filename associations and preserve ambiguous names', () => {
  const context = vm.createContext({ document: { body: { innerText: '' } }, window: { top: 1, self: 2 } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/content.js'), 'utf8'), context);
  const data = {text:'附件：時數管理(補登方法)（A_ATTACH2.pdf）；培訓說明（A_ATTACH1.pdf）\n主旨：公告', attachmentNames:['A_ATTACH1.pdf','A_ATTACH2.pdf','A_ATTACH3.pdf']};
  assert.equal(context.buildAttachmentFilename(data, '附件1', 0, {}), '附件1_培訓說明.pdf');
  assert.equal(context.buildAttachmentFilename(data, '附件2', 1, {}), '附件2_時數管理(補登方法).pdf');
  assert.equal(context.buildAttachmentFilename(data, '附件3', 2, {}), 'A_ATTACH3.pdf');
});

test('single attachment uses an unambiguous body description before 如附件', () => {
  const context = vm.createContext({ document: { body: { innerText: '' } }, window: { top: 1, self: 2 } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/content.js'), 'utf8'), context);
  const data = {text:'附件：如說明三（A_ATTACH1.pdf）\n主旨：徵稿\n說明：\n三、詳細徵稿主題及投稿資訊如附件。\n四、承辦人資訊', attachmentNames:['A_ATTACH1.pdf']};
  assert.equal(context.buildAttachmentFilename(data, '附件1', 0, {}), '詳細徵稿主題及投稿資訊.pdf');
  data.text = data.text.replace('主題及投稿', '主題及\n投稿');
  assert.equal(context.buildAttachmentFilename(data, '附件1', 0, {}), '詳細徵稿主題及投稿資訊.pdf');
  data.attachmentNames.push('A_ATTACH2.pdf');
  assert.equal(context.buildAttachmentFilename(data, '附件1', 0, {}), 'A_ATTACH1.pdf');
  data.attachmentNames.pop();
  const originalText = data.text;
  for (const sentence of ['(八)其餘資訊詳如附件。', '八、相關資訊如附件。', '（八）其他內容詳如附件。', '三、詳細資訊如附件。']) {
    data.text = '附件：如說明（A_ATTACH1.pdf）\n主旨：通知\n' + sentence;
    assert.equal(context.buildAttachmentFilename(data, '附件1', 0, {}), 'A_ATTACH1.pdf');
  }
  data.text = originalText;
  data.text += '\n五、其他報名資訊如附件。';
  assert.equal(context.buildAttachmentFilename(data, '附件1', 0, {}), 'A_ATTACH1.pdf');
});

test('single named attachment uses its Chinese description and preserves docx extension', () => {
  const context = vm.createContext({ document: { body: { innerText: '' } }, window: { top: 1, self: 2 } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/content.js'), 'utf8'), context);
  const data = {
    text: '附件：\n桃園市龍潭自造教育及科技中心115年9月份教師增能研習計畫 （376439627X_1150006662_ATTACH1.docx）\n主旨：研習',
    attachmentNames: ['376439627X_1150006662_ATTACH1.docx']
  };
  assert.equal(context.buildAttachmentFilename(data, '附件1', 0, {}),
    '桃園市龍潭自造教育及科技中心115年9月份教師增能研習計畫.docx');
  data.text = '附件：如說明四（376439627X_1150006662_ATTACH1.docx）';
  assert.equal(context.buildAttachmentFilename(data, '附件1', 0, {}), data.attachmentNames[0]);
  data.text = '附件：如主旨（376439627X_1150006662_ATTACH1.docx）\n主旨：競賽';
  assert.equal(context.buildAttachmentFilename(data, '附件1', 0, {}), data.attachmentNames[0]);
});

function contentContext(extra = {}) {
  const context = vm.createContext({ document: { body: { innerText: '' } }, window: { top: 1, self: 2 }, setTimeout, clearTimeout, ...extra });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/content.js'), 'utf8'), context);
  return context;
}

test('long file names keep their extension', () => {
  const { context } = setup();
  for (const target of [context, contentContext()]) {
    const name = target.sanitizeFilename(`${'長'.repeat(200)}.docx`);
    assert.equal(name.length, 180);
    assert.ok(name.endsWith('.docx'));
    assert.equal(target.sanitizeFilename(' a:b.pdf '), 'a_b.pdf');
  }
});

test('an opened viewer extends the attachment wait', async () => {
  const { context, messages } = setup(async () => new Response('%PDF-1.7\nfixture\n%%EOF', { headers: { 'content-type': 'application/pdf' } }));
  vm.runInContext(`chrome.tabs.remove = async () => {}; pendingViewerDownloads = [{sourceTabId: 3, writeBackToTabId: 3, sourceFrameId: 2, rawFilename: 'a.pdf', expiresAt: Date.now() + 30000}]`, context);
  await context.handlePotentialViewerTab({ id: 10, openerTabId: 3, url: 'https://edms.tycg.gov.tw/FKEditor/Editor_LIB_Viewer_File?PathFile=x' });
  assert.equal(messages[0][1].type, 'ATTACHMENT_CAPTURE_STARTED');
  assert.equal(messages.at(-1)[1].type, 'ATTACHMENT_CAPTURE_DONE');

  const page = contentContext();
  const waiting = page.waitForAttachmentCapture('a.pdf', 20);
  vm.runInContext(`attachmentWaiters.get('a.pdf').extend(5000)`, page);
  await new Promise(resolve => setTimeout(resolve, 60));
  page.resolveAttachmentWaiter({ ok: true, filename: 'a.pdf' });
  assert.equal((await waiting).ok, true);
  assert.equal((await page.waitForAttachmentCapture('b.pdf', 10)).ok, false);
});

test('an unreadable helper reply still answers the page', async () => {
  const { context } = setup(async () => new Response('not json'));
  assert.equal((await context.helperPing()).ok, false);
  assert.equal((await context.helperWriteTextFile({})).ok, false);
  assert.equal((await context.helperWriteBase64File({})).ok, false);
});

test('a page left open across an extension update asks for a refresh', async () => {
  const page = contentContext({ chrome: { runtime: { sendMessage: async () => { throw new Error('Extension context invalidated.'); } } } });
  await assert.rejects(page.sendMessage({}), /重新整理頁面/);
});
