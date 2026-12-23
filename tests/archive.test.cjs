const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function setup(text = '') {
  const status = { textContent: '' };
  const input = { value: '' };
  const controls = [{ disabled: false }];
  const stored = {};
  const messages = [];
  const context = vm.createContext({
    window: { top: 1, self: 2 },
    document: {
      body: { innerText: '' }, title: 'Document',
      getElementById(id) { return id === 'tycg-a11y-path' ? input : status; },
      querySelectorAll() { return controls; }
    },
    location: { href: 'https://edms.tycg.gov.tw/document' },
    navigator: { clipboard: { async writeText() {} } },
    chrome: { storage: { local: {
      async get() { return stored; }, async set(value) { Object.assign(stored, value); }
    } }, runtime: { async sendMessage(message) {
      messages.push(message);
      if (message.type === 'GET_OPTIONS') return {};
      return { ok: true };
    } } }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/content.js'), 'utf8'), context);
  context.document.body.innerText = text;
  return { context, status, input, stored, messages, controls };
}

test('split draft editor ignores the shortcut tooltip when locating original PDF', () => {
  const { context } = setup();
  const node = (tooltip = false) => ({
    innerText: '本文pdf', children: [],
    closest(selector) { return tooltip && selector.includes('.tooltiptext') ? this : null; }
  });
  const tooltip = node(true), original = node();
  context.document.querySelectorAll = () => [tooltip, original];
  const target = context.findOriginalDocumentTarget({ documentNo: '1150000106' });
  assert.equal(target.element, original);
  assert.equal(target.filename, '1150000106_本文原檔.pdf');
  // A genuine second original remains ambiguous; do not silently choose one.
  context.document.querySelectorAll = () => [tooltip, original, node()];
  assert.equal(context.findOriginalDocumentTarget({}), null);
  context.document.querySelectorAll = () => [tooltip];
  assert.equal(context.findOriginalDocumentTarget({}), null);
  context.document.querySelectorAll = () => [original];
  assert.equal(context.findOriginalDocumentTarget({}).element, original);
});

test('folder uses Taipei date, safe subject and document identity', () => {
  const { context } = setup();
  assert.equal(context.buildArchiveFolderName({ subject: '研習/計畫:*?', documentNo: '12345' }, new Date('2026-09-08T16:01:00Z')),
    '1150909-研習_計畫____12345');
  const longName = context.buildArchiveFolderName({subject: '長'.repeat(180), documentNo:'12345'}, new Date('2026-09-09T00:00:00Z'));
  assert.ok(longName.length <= 88);
  assert.ok(longName.endsWith('_12345'));
});

function mergedTree(context, specs) {
  const labels = specs.map(([title, names]) => {
    const files = names.map(innerText => ({ innerText }));
    const branch = { querySelectorAll() { return files; } };
    return { innerText: title, closest() { return branch; } };
  });
  context.document.querySelectorAll = selector => selector === '.rtText' ? labels : [];
}

test('merged cases retain both originals and globally numbered attachments even with identical document numbers', async () => {
  const { context } = setup();
  mergedTree(context, [
    ['來文：1150000105', ['本文pdf', '附件1']],
    ['併辦：1150000105', ['本文pdf', '附件2']]
  ]);
  const data = { documentNo: '1150000105', attachmentNames: ['only-main.docx'], text: '' };
  const files = context.findManagedDocumentFiles(data, {});
  assert.equal(files.originals.length, 2);
  assert.equal(files.attachments.length, 2);
  assert.equal(new Set([...files.originals, ...files.attachments].map(f => f.filename)).size, 4);
  assert.match(files.originals[0].filename, /^來文1_1150000105_本文原檔\.pdf$/);
  assert.match(files.originals[1].filename, /^併辦2_1150000105_本文原檔\.pdf$/);
  assert.ok(files.attachments.every(f => !f.filename.includes('only-main')));
  assert.equal(context.findAttachmentTargets(data, {}).length, 2);
  context.runAttachmentDownloads = async (archive, targets) => ({ totalCount: targets.length });
  assert.equal((await context.saveOriginalDocument({ documentData: data, options: {} })).totalCount, 2);
});

test('merged attachment numbering may restart and names stay local to the matching document', () => {
  const { context } = setup();
  mergedTree(context, [
    ['來文：1150000105', ['本文pdf', '附件1']],
    ['併案：1150009999', ['本文pdf', '附件1', '附件2']]
  ]);
  const files = context.findAttachmentTargets({ documentNo: '1150000105', attachmentNames: ['main.docx'], text: '' }, {});
  assert.equal(files.length, 3);
  assert.match(files[0].filename, /main\.docx$/);
  assert.ok(files.slice(1).every(f => f.filename.endsWith('.bin') && !f.filename.includes('main')));
  assert.equal(new Set(files.map(f => f.filename)).size, 3);
});

test('single source keeps existing names while an incomplete merged tree reports missing originals', () => {
  const { context } = setup();
  const data = { documentNo: '1150000105', attachmentNames: ['main.docx'], text: '' };
  mergedTree(context, [['來文：1150000105', ['本文pdf', '附件1']]]);
  assert.equal(context.findAttachmentTargets(data, {})[0].filename, 'main.docx');
  mergedTree(context, [['來文：1150000105', ['本文pdf']], ['併辦：1150009999', []]]);
  assert.throws(() => context.findManagedDocumentFiles(data, {}), /部分來文或併案找不到本文/);
});

test('root is persisted and child folder is not nested again on repeated downloads', async () => {
  const { context, stored } = setup('發文字號：測字第1150006662號\n主旨：研習計畫\n說明：内容');
  await context.setRootFolder('D:\\公文\\');
  const first = await context.prepareArchiveContext();
  const second = await context.prepareArchiveContext();
  assert.equal(first.nativeFolder, second.nativeFolder);
  assert.equal(stored.archiveRootFolder, 'D:\\公文\\');
  assert.ok(first.nativeFolder.startsWith('D:\\公文\\'));
  assert.ok(first.nativeFolder.endsWith('-研習計畫_1150006662'));
});

test('multiline subject excludes explanation and next document gets its own folder', async () => {
  const { context } = setup('發文字號：測字第1150006662號\n主旨：第一行\n第二行\n說明：不屬於主旨');
  await context.setRootFolder('D:\\公文');
  const first = await context.prepareArchiveContext();
  assert.equal(first.documentData.subject, '第一行 第二行');
  context.document.body.innerText = '發文字號：測字第1150007777號\n主旨：另一則公文\n說明：事項';
  const second = await context.prepareArchiveContext();
  assert.notEqual(first.nativeFolder, second.nativeFolder);
});

test('combined action passes one destination to HTML and attachments and reports partial failure', async () => {
  const { context, messages, status, controls } = setup('發文字號：測字第1150006662號\n主旨：研習計畫\n說明：内容');
  await context.setRootFolder('D:\\公文');
  vm.runInContext(`runAttachmentDownloads = async (context) => {
    globalThis.attachmentDestination = context.nativeFolder;
    return {successCount: 0, totalCount: 1, failedAttachments: [{filename: 'test.docx', error: 'failed'}]};
  }`, context);
  vm.runInContext(`saveOriginalDocument = async () => ({successCount:1,totalCount:1,failedAttachments:[]})`, context);
  vm.runInContext(`showAnnouncementHtml = html => { globalThis.shownHtml = html; }`, context);
  await context.runArchiveAction('all');
  const html = messages.find(m => m.type === 'HELPER_WRITE_TEXT_FILE');
  assert.equal(html.payload.targetFolder, context.attachmentDestination);
  assert.ok(context.shownHtml.includes('研習計畫'));
  assert.match(status.textContent, /公文已存檔/);
  assert.match(status.textContent, /0\/1/);
  assert.match(status.textContent, /test.docx/);
  assert.equal(controls[0].disabled, false);
});

test('reload restores root and relative paths are rejected', async () => {
  const { context, input } = setup();
  await assert.rejects(context.setRootFolder('..\\outside'));
  await context.setRootFolder('D:\\公文');
  vm.runInContext('selectedNativeFolder = ""', context);
  await context.restoreRootFolder();
  assert.equal(input.value, 'D:\\公文');
});

test('publication and Monica begin at subject without metadata or duplicate subject', () => {
  const { context } = setup();
  const data = {text:'文號：123\n地址：秘密地址\n附件：old.docx\n主旨：研習公告\n說明：\n一、歡迎參加',
    subject:'研習公告', documentNo:'123', sender:'機關', attachmentNames:['old.docx']};
  const html = context.buildAccessibleFragment(data);
  const prompt = context.buildMonicaPrompt(data);
  for (const output of [html, prompt]) {
    assert.ok(!output.includes('秘密地址'));
    assert.ok(!output.includes('old.docx'));
    assert.equal(output.split('研習公告').length - 1, 1);
    assert.ok(output.includes('歡迎參加'));
  }
  assert.throws(() => context.getPublicationText({text:'地址：no subject'}), /找不到主旨/);
});

test('publication content survives native list numbering and descriptive links', () => {
  const { context } = setup();
  const text = '主旨：研習公告\n說明：\n一、依據公文辦理。\n二、研習內容：\n【資科非專】共備2-4\n1.活動編號：J00034\n2.報名網址：https://reurl.cc/dOQW4g\n三、錄取限制\n四、課務自理\n五、自備餐具\n六、洽詢電話4792075#250\n正本：各校';
  const html = context.buildAccessibleFragment({text});
  const expected = text.split('\n正本：')[0].replace(/^([一二三四五六七八九十]+|\d+)[、.]/gm, '').replace('https://reurl.cc/dOQW4g','報名網址').replace(/\s/g,'');
  assert.equal(html.replace(/<[^>]*>/g, '').replace(/\s/g, ''), expected);
  assert.match(html, /研習內容：[\s\S]*<ol>[\s\S]*<\/li><\/ol>\s*<\/li>\s*<li>錄取限制/);
  assert.match(html, /href="https:\/\/reurl.cc\/dOQW4g">報名網址<\/a>/);
  assert.ok(!/list-style|role="list"|<li><p>|另開新視窗/.test(html));
  assert.ok(html.startsWith('<h2>主旨：研習公告</h2>'));
  assert.ok(html.includes('<h3>說明：</h3>'));
  assert.ok(!/<div|<strong/.test(html));
});

test('speaker continuation stays in its list item without paragraph gaps before time', () => {
  const {context} = setup();
  const html=context.buildAccessibleFragment({text:'主旨：研習\n說明：\n一、研習內容\n(一)課程一\n講師：王老師\n1.時間：上午十時\n2.線上辦理\n(二)課程二\n講師：李老師\n1.時間：下午二時'});
  assert.match(html, /課程一\s*<br>講師：王老師\s*<ol>\s*<li>時間：上午十時/);
  assert.match(html, /課程二\s*<br>講師：李老師\s*<ol>\s*<li>時間：下午二時/);
  assert.ok(!html.includes('<p>講師'));
});

test('Monica copies only body and publication omits recipients and approval footer', () => {
  const { context } = setup();
  const body = '主旨：研習\n說明：\n一、請提供正本資料。';
  for (const footer of ['\n正本：各校\n副本：本局\n授權主任決行', '\n 副本 : 本局']) {
    const data = {text:'文號：123\n' + body + footer};
    assert.equal(context.buildMonicaPrompt(data), body);
    const html = context.buildAccessibleFragment(data);
    assert.ok(!/各校|本局|決行|要求：|公文內文：/.test(html));
    assert.ok(html.includes('請提供正本資料。'));
  }
  assert.equal(context.buildMonicaPrompt({text:body}), body);
});

test('network meeting keeps contact text and links a schemeless Google Meet address', () => {
  const { context } = setup();
  const data = {text:'主旨：校園網路\n說明：相關資訊\n一、線上會議連結：meet.google.com/nvg-mnhp-vqq\n二、電子郵件：contact@example.edu .tw 或 support@example.com。'};
  const html = context.buildAccessibleFragment(data);
  assert.ok(html.includes('<a href="https://meet.google.com/nvg-mnhp-vqq">Google Meet 線上會議室</a>'));
  assert.ok(html.includes('contact@example.edu.tw 或 support@example.com。'));
  assert.ok(html.includes('<h3>說明：</h3>\n<p>相關資訊</p>'));
  assert.ok(context.buildMonicaPrompt(data).includes('contact@example.edu.tw'));
  assert.equal(context.renderPublicationText('信箱：a@www.example.org'), '信箱：a@www.example.org');
  assert.equal(context.renderPublicationText('資訊：www.example.org。'), '資訊：<a href="https://www.example.org">資訊</a>。');
  assert.equal(
    context.renderPublicationText('115年12月23日（星期三），課程主題：Mac，報名網址：apple.co/apl。'),
    '115年12月23日（星期三），課程主題：Mac，報名網址：<a href="https://apple.co/apl">報名網址</a>。'
  );
});

test('publication separates adjacent URLs from prose and names each destination', () => {
  const { context } = setup();
  const html = context.renderPublicationText('選課(https://moocs.moe.edu.tw/)；講師(https://pads.moe.edu.tw/teacher_list.php)請參閱。網站：https://asset.tyc.edu.tw/或https://pads.moe.edu.tw/。填寫(https://forms.gle/PTjJuazanQQipAxP7)，填報：https://forms.gle/g21uRX3XvTWBAdmu8。');
  const links = [...html.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)];
  assert.deepEqual(links.map(m => m[1]), ['https://moocs.moe.edu.tw/', 'https://pads.moe.edu.tw/teacher_list.php', 'https://asset.tyc.edu.tw/', 'https://pads.moe.edu.tw/', 'https://forms.gle/PTjJuazanQQipAxP7', 'https://forms.gle/g21uRX3XvTWBAdmu8']);
  assert.equal(new Set(links.map(m => m[2])).size, 6);
  assert.ok(!/查看相關資訊|\(\)|（ ）/.test(html));
  assert.ok(html.includes('請參閱。'));
  assert.ok(html.includes('</a>或<a'));
  const query = context.renderPublicationText('查詢：https://example.org/?a=1&b=2');
  assert.ok(query.includes('href="https://example.org/?a=1&amp;b=2"'));
});

test('parenthesized sections own their numbered children and close before next section', () => {
  const { context } = setup();
  const html = context.buildAccessibleFragment({text:'主旨：培訓\n說明：\n一、依據\n二、工作項目\n(一)增能培訓\n1. A1工作坊\n２． A2工作坊\n補充內容\n（二）公開觀議課\n1. 一週內填報\n2. 填報網址\n三、相關資訊\n正本：各校'});
  assert.ok(!html.includes('<p>補充內容'));
  assert.match(html, /<li>增能培訓\s*<ol>\s*<li>A1工作坊/);
  assert.match(html, /<br>補充內容\s*<\/li><\/ol>\s*<\/li>\s*<li>公開觀議課/);
  assert.match(html, /填報網址\s*<\/li><\/ol>\s*<\/li><\/ol>\s*<\/li>\s*<li>相關資訊/);
  assert.equal((html.match(/<ol>/g) || []).length, (html.match(/<\/ol>/g) || []).length);
});

test('buildLeavePdfFilename names lecturer documents by lecturer and school, others by subject', () => {
  const { context } = setup();
  const sample = {
    documentNo: '1150000101',
    subject: '有關本校辦理「數位學習」培力工作坊研習，惠允教師出席，請查照。',
    text: '桃園市立範例高級中等學校 函\n發文日期：中華民國115年11月30日\n說明：\n一、桃園市立範例高中於116年1月18日（一）\n二、辦理一場實體工作坊：\n講師：王小明老師。\n三、敬邀王小明老師擔任研習講師。\n四、惠請貴校本權責單位核予參加研習人員公差假。'
  };
  assert.equal(context.buildLeavePdfFilename(sample), '王小明_範例高中.pdf');
  const teacherSample = {
    documentNo: '1150000103',
    subject: '辦理115學年度「正向管教」教師專業成長研習計畫，敬邀貴校林大華教師擔任講座，並請惠予公假登記，請查照。',
    text: '桃園市龍潭區範例國民小學 函\n說明：\n一、敬邀貴校林大華教師蒞校分享。\n二、本校 林大華老師116/1/6(三)擔任桃園市範例國小正向管教研習講師。'
  };
  assert.equal(context.buildLeavePdfFilename(teacherSample), '林大華_範例國小.pdf');
  assert.equal(context.buildLeavePdfFilename({ documentNo: '1150000102', subject: '有關再生電腦數位培育計畫捐贈報廢電腦一案，請查照。', text: '' }), '有關再生電腦數位培育計畫捐贈報廢電腦一案，請查照_批核.pdf');
  // Attendees are named, but nobody is invited to lecture.
  assert.equal(context.buildLeavePdfFilename({ documentNo: '1150000104', subject: '轉知教育訓練一案，請查照。', text: '桃園市立範例高級中等學校 函\n出席人員：王小明\n時間：116年1月18日' }), '轉知教育訓練一案，請查照_批核.pdf');
  assert.equal(context.buildLeavePdfFilename({ ...teacherSample, text: teacherSample.text.replaceAll('林大華', '陳和明'), subject: '講師：陳和明' }), '陳和明_範例國小.pdf');
  assert.equal(context.buildLeavePdfFilename({ documentNo: '1150000102', subject: '', text: '' }), '1150000102_批核.pdf');
});

test('pure-JS pdf-lib merger merges two PDFs without local helper', async () => {
  const pdfLibCode = fs.readFileSync(path.join(__dirname, '../src/vendor/pdf-lib.min.js'), 'utf8');
  const bgCode = fs.readFileSync(path.join(__dirname, '../src/background.js'), 'utf8');
  const ctx = vm.createContext({
    self: {}, window: {}, Uint8Array, ArrayBuffer, DataView, TextEncoder, TextDecoder, atob, btoa, console, Promise,
    Map, Set, WeakMap, Symbol, Error, TypeError, RangeError, Object, Array, Number, String, Boolean, Math, Date, RegExp, JSON,
    URL, AbortSignal, chrome: {
      runtime: { onInstalled: { addListener() {} }, onMessage: { addListener() {} } },
      downloads: { onDeterminingFilename: { addListener() {} }, onChanged: { addListener() {} } },
      tabs: { onCreated: { addListener() {} }, onUpdated: { addListener() {} } },
      debugger: { onEvent: { addListener() {} } },
      storage: { sync: { async get(d) { return d; } } }
    }
  });
  ctx.globalThis = ctx;
  vm.runInContext(pdfLibCode, ctx);
  vm.runInContext(bgCode, ctx);

  const doc1 = await ctx.PDFLib.PDFDocument.create();
  doc1.addPage([200, 200]);
  const doc2 = await ctx.PDFLib.PDFDocument.create();
  doc2.addPage([200, 200]);
  doc2.addPage([200, 200]);
  const b1 = ctx.bytesToBase64(await doc1.save());
  const b2 = ctx.bytesToBase64(await doc2.save());

  const merged = await ctx.mergeLeavePdfs({
    originalBase64List: [b1],
    approvalBase64: b2,
    outputFilename: 'test_公假.pdf',
    writeToHelper: false
  }, { tab: { id: 1 } });
  assert.equal(merged.ok, true);
  assert.equal(merged.pages, 3);
  assert.ok(merged.base64 && merged.base64.length > 50);
});

test('a later download reuses the folder found by the helper and falls back to a new one', async () => {
  const { context } = setup('發文字號：測字第1150006662號\n主旨：研習計畫\n說明：内容');
  await context.setRootFolder('D:\\公文');
  const asked = [];
  const original = context.chrome.runtime.sendMessage;
  let folder = 'D:\\公文\\1150901-研習計畫_1150006662';
  context.chrome.runtime.sendMessage = async message => {
    if (message.type !== 'HELPER_FIND_FOLDER') return original(message);
    asked.push(message.payload);
    return { ok: true, folder };
  };
  const reused = await context.prepareArchiveContext();
  assert.equal(reused.nativeFolder, folder);
  assert.equal(reused.folderName, '1150901-研習計畫_1150006662');
  assert.equal(asked[0].folderTail, '研習計畫_1150006662');
  folder = '';
  assert.match((await context.prepareArchiveContext()).nativeFolder, /^D:\\公文\\\d{7}-研習計畫_1150006662$/);
});

test('browser saving reuses the newest matching folder, skips same content and keeps edited files', async () => {
  const { context } = setup('發文字號：測字第1150006662號\n主旨：研習計畫\n說明：内容');
  context.Uint8Array = Uint8Array;
  const files = new Map([['a.txt', new Blob(['edited'])]]);
  const folder = name => ({ kind: 'directory', name });
  const match = { ...folder('1150902-研習計畫_1150006662'), async getFileHandle(name, options) {
    if (!files.has(name) && !options?.create) throw new Error('missing');
    return { async getFile() { return files.get(name); }, async createWritable() { return { async write(blob) { files.set(name, blob); }, async close() {} }; } };
  } };
  context.root = { name: 'root', async getDirectoryHandle() { throw new Error('should not create'); }, async *entries() {
    for (const item of [folder('1150901-研習計畫_1150006662'), match, folder('1150903-別的主旨_1150006662')]) yield [item.name, item];
  } };
  vm.runInContext('selectedNativeFolder = ""; selectedDirectoryHandle = root', context);
  const result = await context.prepareArchiveContext();
  assert.equal(result.directoryHandle, match);
  assert.equal(await context.keepPreviousVersion(match, 'a.txt', new Blob(['edited'])), true);
  assert.equal(files.size, 1);
  assert.equal(await context.keepPreviousVersion(match, 'a.txt', new Blob(['newer!'])), false);
  const kept = [...files.keys()].find(name => /^a_舊版\d{4}-\d{6}\.txt$/.test(name));
  assert.equal(await files.get(kept).text(), 'edited');
});
