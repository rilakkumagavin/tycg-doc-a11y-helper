const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// Reloads the real extension while a document page stays open.
test('every panel button asks for a refresh after the extension is reloaded', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qx-stale-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(__dirname, '..'), ext = path.join(dir, 'extension');
  const copy = name => {
    const from = path.join(source, name), to = path.join(ext, name);
    if (fs.statSync(from).isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      for (const child of fs.readdirSync(from)) copy(path.join(name, child));
    } else fs.copyFileSync(from, to);
  };
  fs.mkdirSync(path.join(ext, 'icons'), { recursive: true });
  copy('manifest.json');
  copy('src');
  for (const icon of Object.values(JSON.parse(fs.readFileSync(path.join(source, 'manifest.json'), 'utf8')).icons || {})) copy(icon);
  const ctx = await chromium.launchPersistentContext(path.join(dir, 'profile'), {
    channel: 'msedge', headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`]
  });
  try {
    await ctx.route('**/*', route => new URL(route.request().url()).pathname === '/doc'
      ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<p>發文字號：測字第1150000001號</p><p>主旨：測試公文</p><p>說明：測試</p>' })
      : route.abort());
    const page = ctx.pages()[0];
    page.setDefaultTimeout(12000);
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 12000 });
    await page.goto('https://edms.tycg.gov.tw/doc');
    await page.locator('#tycg-a11y-announcement').waitFor();
    await worker.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 50); });
    await page.waitForTimeout(2500);
    const status = page.locator('#tycg-accessibility-status');
    const ids = await page.locator('#tycg-accessibility-panel button').evaluateAll(nodes => nodes.map(node => node.id));
    assert.ok(ids.length >= 10);
    for (const id of ids) {
      await status.evaluate(node => { node.textContent = ''; });
      await page.locator(`#${id}`).evaluate(node => node.click());
      const text = await status.textContent();
      assert.match(text, /請先儲存尚未存檔的便簽，再按 F5/, id);
      assert.doesNotMatch(text, /context/i, id);
    }
    assert.equal(await page.locator('dialog').count(), 0);
    assert.equal(ctx.pages().length, 1);
  } finally { await ctx.close(); }
});
