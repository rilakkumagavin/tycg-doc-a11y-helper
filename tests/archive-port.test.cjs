const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('playwright');

for (const channel of ['msedge', 'chromium']) {
  test(channel + ' 模擬決行清單核對，停在人工勾選', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qx-review-'));
    t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
    const ext = path.join(dir, 'extension');
    const source = process.env.QX_EXTENSION || path.resolve(__dirname, '..');
    const launch = () => chromium.launchPersistentContext(path.join(dir,'profile'), {
      channel, headless:true, args:['--disable-extensions-except='+ext,'--load-extension='+ext]
    });
    fs.mkdirSync(path.join(ext,'src'), { recursive:true });
    const manifest = JSON.parse(fs.readFileSync(path.join(source,'manifest.json'),'utf8'));
    // Seed a pre-archive worker in the same profile and extension directory.
    const old = { manifest_version:3, name:manifest.name, version:'0.10.23', background:{service_worker:'src/background.js'} };

    fs.writeFileSync(path.join(ext,'manifest.json'),JSON.stringify(old));
    fs.writeFileSync(path.join(ext,'src/background.js'),'chrome.runtime.onMessage.addListener(() => false);');
    const previous = await launch();
    try {
      const worker = previous.serviceWorkers()[0] || await previous.waitForEvent('serviceworker',{timeout:8000});
      assert.equal(await worker.evaluate(() => chrome.runtime.getManifest().version),'0.10.23');
    } finally { await previous.close(); }
    assert.equal(manifest.background.service_worker, 'src/worker-' + manifest.version + '.js');
    // Copied by hand: fs.cpSync ended Node without any output here.
    for (const name of fs.readdirSync(path.join(source,'src'),{recursive:true})) {
      const from = path.join(source,'src',name), to = path.join(ext,'src',name);
      if (fs.statSync(from).isDirectory()) fs.mkdirSync(to,{recursive:true});
      else fs.copyFileSync(from,to);
    }
    // Chrome refuses the whole extension when an icon named in the manifest is missing.
    fs.mkdirSync(path.join(ext,'icons'));
    for (const icon of Object.values(manifest.icons || {})) fs.copyFileSync(path.join(source,icon),path.join(ext,icon));
    fs.copyFileSync(path.join(source,'manifest.json'),path.join(ext,'manifest.json'));
    // Force the Port path without the old listener on Edge.
    if (channel === 'msedge' && !process.env.QX_EXTENSION) {
      const file = path.join(ext,'src/archive-batch.js');
      fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace('chrome.runtime.onMessage.addListener(dispatchArchive);',''));
    }
    const ctx = await launch();
    try {
      let opens = 0;
      const list = '/USER/USER_LIST_WORK_Commit.aspx';
      const notice = '/LIB/GDMS_Message.aspx?sTYPE=USER_LIST_WORK_Commit_EDMS';
      await ctx.route('**/*', route => {
        const u = new URL(route.request().url());
        let body;
        if (u.pathname === '/home') body = '<iframe src="'+list+'"></iframe>';
        else if (u.pathname === list) body = `<table id="FKI_GRID1"><tr><th></th><th>公文文號</th><th>主旨</th><th>決行日期</th><th>結案方式</th><th>決行長官</th></tr>
          <tr><td><input type="image" id="FKI_GRID1_ibtnNext_0" title="傳送至下一關" onclick="document.querySelector('iframe').src='${notice}'"></td><td>1150000001</td><td>測試</td><td>115/12/07 11:26</td><td>存查</td><td>測試主任</td></tr></table><iframe></iframe>`;
        else if (u.pathname === '/LIB/GDMS_Message.aspx') body = `公文(1150000001)送下一關(存查歸檔)<input id="btnOK" type="button" value="確定" onclick="window.open('https://edms.tycg.gov.tw/DocEditorHome')">`;
        else if (u.pathname === '/DocEditorHome') {
          opens++;
          body = `<div id="showDocType">文號1150000001便簽</div><div id="test_RadMenu_Top"><ul class="rmRootGroup"><li class="rmItem"><span class="rmRootLink">傳送歸檔</span></li></ul></div>
          <div class="RadTreeView" id="test_RadTreeView_SignMemo"><ul><li><div><span class="rtText">測試主任</span></div><ul>
          <li><div><span class="rtText">115/12/07 11:26</span></div></li><li><div><span class="rtText">閱</span></div></li></ul></li></ul></div>`;
        } else return route.abort();
        return route.fulfill({contentType:'text/html; charset=utf-8',body});
      });
      const page = ctx.pages()[0];
      page.setDefaultTimeout(12000);
      await page.goto('https://odis.tycg.gov.tw/home');
      const frame = page.frameLocator('iframe').first();
      await frame.locator('.qx-archive-check').check();
      await frame.getByText('一鍵歸檔').click();
      await frame.getByText('確認送歸檔 0 件').waitFor();
      assert.match(await frame.locator('.qx-archive-review').innerText(), /「閱」/);
      assert.equal(opens,1);
      assert.equal(ctx.pages().length,1);
    } finally { await ctx.close(); }
  });
}






