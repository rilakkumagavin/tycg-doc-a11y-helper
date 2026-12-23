const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const source = fs.readFileSync(path.join(__dirname, '../src/content.js'), 'utf8');
const PDF = '%PDF-1.5\napproval\n%%EOF';

// Mirrors the live EDMS layout: the panel runs in the viewer frame, while the
// Telerik print split button and floating shortcuts live in the parent page.
async function open(browser, { reportNumber = '1150000031', reportFails = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.addInitScript(() => {
    window.chrome = { storage: { local: { async get() { return {}; }, async set() {}, async remove() {} }, sync: { async get(d) { return d; } } },
      runtime: { async sendMessage() { return { ok: false }; }, onMessage: { addListener() {} }, getURL: p => p } };
  });
  await page.route('https://edms.tycg.gov.tw/**', route => {
    const url = new URL(route.request().url());
    const html = body => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><body style="margin:0">${body}</body>` });
    if (url.pathname.endsWith('Editor_Doc_RPT302.aspx')) {
      return html('請重新登入');
    }
    if (url.pathname === '/viewer') return html('<p>桃園市政府教育局 函</p><p>主旨：測試公文，請查照。</p>');
    return html(`<span id="showDocType">文號1150000031便簽</span>
      <ul><li class="rtbLI rtbItem"><span class="rtbButton rtbSplitButton" title="列印本文，以上次選項列印本文">
        <span class="rtbSplBtnActivator" onclick="window.iconClicks=(window.iconClicks||0)+1">印</span>
        <span class="rtbArrow" onclick="document.getElementById('menu').hidden=false">▼</span></span></li></ul>
      <ul id="menu" hidden><li><span class="rtbText" onclick="window.recordClicks=(window.recordClicks||0)+1">批核紀錄</span></li></ul>
      <iframe src="/viewer" style="position:fixed;left:0;top:100px;width:1000px;height:600px;border:0"></iframe>
      <div id="MainContent_EDocAttShortCutArea" style="position:fixed;left:800px;top:130px;width:20px;height:40px;z-index:500">PDF</div>`);
  });
  await page.goto('https://edms.tycg.gov.tw/DocEditorHome');
  const frame = page.frames().find(item => item.url().endsWith('/viewer'));
  await frame.addStyleTag({ path: path.join(__dirname, '../src/content.css') });
  // EDMS redirects the report to <公文文號>_<序號>.pdf; routed redirects cannot be faked, so stub fetch.
  if (!reportFails) await frame.evaluate(({ reportNumber, PDF }) => {
    window.fetch = async () => ({ ok: true, url: `https://edms.tycg.gov.tw/Temp/DOC_RPT/1_${reportNumber}/${reportNumber}_20000001.pdf`,
      arrayBuffer: async () => new TextEncoder().encode(PDF).buffer });
  }, { reportNumber, PDF });
  await frame.addScriptTag({ content: source });
  return { page, frame };
}

test('approval record capture and panel overlap on the EDMS layout', async t => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    await Promise.all([
      t.test('reads 批核紀錄 directly without touching the print controls', async () => {
        const { page, frame } = await open(browser);
        assert.equal(Buffer.from(await frame.evaluate(() => captureApprovalRecordPdf()), 'base64').toString(), PDF);
        assert.deepEqual(await page.evaluate(() => [window.iconClicks, window.recordClicks]), [undefined, undefined]);
      }),
      t.test('refuses the record of a different document', async () => {
        const { frame } = await open(browser, { reportNumber: '1150019999' });
        await assert.rejects(frame.evaluate(() => captureApprovalRecordPdf()), /1150019999/);
      }),
      t.test('fallback opens the menu with the arrow, never the print icon', async () => {
        const { page, frame } = await open(browser, { reportFails: true });
        await assert.rejects(frame.evaluate(() => captureApprovalRecordPdf()), /無法自動擷取批核紀錄/);
        assert.deepEqual(await page.evaluate(() => [window.iconClicks, window.recordClicks]), [undefined, 1]);
      }),
      t.test('shortcuts under the open panel are hidden and return when it collapses', async () => {
        const { page, frame } = await open(browser);
        const visibility = value => page.waitForFunction(expected =>
          getComputedStyle(document.getElementById('MainContent_EDocAttShortCutArea')).visibility === expected, value, { timeout: 5000 });
        await visibility('hidden');
        await frame.evaluate(() => { document.querySelector('.tycg-a11y-panel-details').open = false;
          document.getElementById('tycg-accessibility-panel').style.top = '200px'; });
        await visibility('visible');
      })
    ]);
  } finally { await browser.close(); }
});
