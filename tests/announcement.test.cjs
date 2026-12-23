const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
test('document helper opens embedded announcement with current document and retains unfinished edits', async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1100,height:900}});
  page.on('pageerror',error=>process.stderr.write(error.message+'\n'));
  try {
    await page.addInitScript(()=>{
      window.createdTabs=[];
      if (window === window.top) {
        window.panelOptions = {};
        window.panelOptionListeners = [];
        window.panelOptionMessages = [];
      }
      window.chrome={runtime:{getURL:p=>'https://edms.tycg.gov.tw/'+p,onMessage:{addListener(){}},sendMessage:async message=>{
        window.top.panelOptionMessages.push(message.type);
        return {ok:true};
      }},
        storage:{local:{get:async()=>({announcementDraft:{title:'舊公文',html:'<p>舊内容</p>'},archiveRootFolder:'D:\\公文'}),set:async()=>{}},
          sync: { get: async defaults => ({...defaults, ...window.top.panelOptions}), set: async values => {
            Object.assign(window.top.panelOptions, values);
            window.top.panelOptionListeners.forEach(listener => listener({panelVisibility:{newValue:values.panelVisibility}},'sync'));
          } }, onChanged:{ addListener(listener) { window.top.panelOptionListeners.push(listener); } }},
        permissions:{request:async()=>{throw new Error('Opening must not request school permission');}},tabs:{create:async options=>{window.createdTabs.push(options);return {id:99};}}};
    });
    await page.route('https://edms.tycg.gov.tw/**', async route=>{
      const url=new URL(route.request().url());
      if(url.pathname.startsWith('/src/')) {
        const name=url.pathname.slice('/src/'.length);
        return route.fulfill({body:fs.readFileSync(path.resolve(__dirname,'../src',name)),contentType:(name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html')+'; charset=utf-8'});
      }
      return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html lang="zh-Hant-TW"><meta charset="utf-8"><body><h1>公文處理</h1><p>主旨：研習公告</p><p>說明：</p><p>一、歡迎參加。</p><link rel="stylesheet" href="/src/content.css"><script src="/src/content.js"></script></body></html>'});
    });
    let downloaded=false;
    await page.route('http://127.0.0.1:17630/**',route=>route.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*'},
      body:JSON.stringify({ok:true,folder:'D:\\公文\\測試',files:downloaded?[{name:'附件1.pdf',size:9,ext:'.pdf'}]:[]})}));
    await page.exposeFunction('markDownloaded',()=>{downloaded=true;});
    await page.goto('https://edms.tycg.gov.tw/document');
    await page.evaluate(()=>{
      window.downloadRuns=0;
      saveOriginalDocument=async()=>({successCount:1,totalCount:1,failedAttachments:[]});
      runAttachmentDownloads=async()=>{window.downloadRuns++;await window.markDownloaded();return {successCount:1,totalCount:1,failedAttachments:[]};};
    });
    await page.locator('#tycg-a11y-announcement').click({timeout:5000});
    const embedded=page.frameLocator('#tycg-announcement-dialog iframe');
    await embedded.locator('#status').filter({hasText:'已帶入目前公文'}).waitFor();
    assert.equal(await embedded.locator('#title').inputValue(),'研習公告');
    assert.match(await embedded.locator('#body').inputValue(),/歡迎參加/);
    assert.equal(await embedded.locator('#title-choice').isVisible(),false);
    // One press downloads the attachments and lists them, without the HTML dialog in between.
    await embedded.locator('#archive-files label',{hasText:'附件1.pdf'}).waitFor();
    assert.ok(await embedded.locator('#archive-files input').isChecked());
    assert.equal(await page.evaluate(()=>window.downloadRuns),1);
    assert.equal(await page.locator('#tycg-html-dialog').count(),0);
    // The publish bar is on screen without scrolling and lists what would be sent.
    const inView=await embedded.locator('#publish').evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&document.elementFromPoint(r.left+5,r.top+5)===el;});
    assert.ok(inView);
    // Filing must not be offered before anything was published.
    assert.equal(await embedded.locator('#post-publish-file').isVisible(),false);
    await embedded.locator('#summary-attachments',{hasText:'1 個：附件1.pdf'}).waitFor();
    assert.equal(await embedded.locator('#summary-title').textContent(),'研習公告');
    assert.equal((await page.evaluate(()=>window.createdTabs)).length,0);
    assert.equal(await embedded.locator('#site').inputValue(),'');
    assert.equal(await embedded.locator('#entry').inputValue(),'');
    await embedded.locator('#open').click();
    await embedded.locator('#status').filter({hasText:'請先貼上自己的學校網站網址'}).waitFor();
    await embedded.locator('#connection-status').filter({hasText:'請先貼上自己的學校網站網址'}).waitFor();
    await embedded.locator('#site').fill('school.example.org');
    await embedded.locator('#login').click();
    assert.equal((await page.frames().find(f=>f.url().includes('announcement.html')).evaluate(()=>window.createdTabs))[0].url,'https://school.example.org/');
    await page.frames().find(f=>f.url().includes('announcement.html')).evaluate(()=>{window.createdTabs=[];});
    await embedded.locator('#entry').fill('https://school.example.org/modules/school/index.php?op=school_content_create&department_id=1&page_id=1&type=news');
    await embedded.locator('#open').click();
    assert.equal(await embedded.locator('#entry').inputValue(),'https://school.example.org/modules/school/index.php?op=school_content_create&department_id=1&page_id=1&type=news');
    const created=await page.frames().find(f=>f.url().includes('announcement.html')).evaluate(()=>window.createdTabs);
    assert.equal(created[0].url,'https://school.example.org/modules/school/index.php?op=school_content_create&department_id=1&page_id=1&type=news');
    assert.equal(created[0].active,false);
    await embedded.locator('#title').fill('編輯中的標題');
    await page.locator('#tycg-announcement-dialog header button').click();
    await page.locator('#tycg-a11y-announcement').click();
    assert.equal(await embedded.locator('#title').inputValue(),'編輯中的標題');
    const output=path.resolve(__dirname,'../test-output/announcement');fs.mkdirSync(output,{recursive:true});
    await page.screenshot({path:path.join(output,'integrated.png')});
    await page.locator('#tycg-announcement-dialog header button').click();
    await page.locator('#tycg-a11y-copy').click();
    await page.locator('#tycg-html-dialog [data-announcement]').click();
    assert.ok(await page.locator('#tycg-announcement-dialog').isVisible());
    // The same HTML keeps unfinished edits; different HTML replaces them once confirmed.
    assert.equal(await embedded.locator('#title').inputValue(),'編輯中的標題');
    await page.locator('#tycg-announcement-dialog header button').click();
    await page.evaluate(()=>showAnnouncementHtml('<h2>Monica 新版</h2>'));
    page.once('dialog',dialog=>dialog.accept());
    await page.locator('#tycg-html-dialog [data-announcement]').click();
    await embedded.locator('#title').and(embedded.locator(':not(:focus)')).waitFor();
    await page.frames().find(f=>f.url().includes('announcement.html')).waitForFunction(()=>document.getElementById('body').value.includes('Monica 新版'));
    assert.equal((await page.evaluate(()=>window.createdTabs)).length,0);
    await page.locator('#tycg-announcement-dialog header button').click();
    await page.getByRole('button',{name:'面板顯示設定'}).click();
    assert.ok((await page.evaluate(()=>window.panelOptionMessages)).includes('OPEN_PANEL_OPTIONS'));
    await page.evaluate(()=>{
      const frame=document.createElement('iframe');
      frame.id='panel-settings';
      frame.src='/src/options.html';
      frame.width='700';
      frame.height='750';
      document.body.append(frame);
    });
    const settings=page.frameLocator('#panel-settings');
    for (const name of ['schoolSite','html','monica']) {
      const checkbox=settings.locator(`input[name="${name}"]`);
      assert.equal(await checkbox.isChecked(),true);
      await checkbox.uncheck();
    }
    await settings.getByRole('button',{name:'儲存設定'}).click();
    await settings.getByText('設定已儲存').waitFor();
    for (const id of ['announcement','copy','monica']) await page.locator(`#tycg-a11y-${id}`).waitFor({state:'hidden'});
    assert.ok(await page.locator('#tycg-a11y-all').isVisible());
    await settings.locator('input[name="monica"]').check();
    await settings.getByRole('button',{name:'儲存設定'}).click();
    await page.locator('#tycg-a11y-monica').waitFor({state:'visible'});
    assert.equal(await page.locator('#tycg-a11y-copy').isVisible(),false);
  } finally {await browser.close();}
});
test('announcement HTML checks and real DOM adapter preserve school choices and public access', async()=>{
  const browser = await chromium.launch({channel:'chrome',headless:true});
  const page = await browser.newPage();
  try {
    await page.addInitScript(()=>{
      window.chrome={storage:{local:{get:async()=>({}),set:async()=>{}}}};
    });
    await page.goto('file:///' + path.resolve(__dirname,'../src/announcement.html').replaceAll('\\','/'));
    await page.evaluate(()=>{for(const node of document.querySelectorAll('details')) node.open=true;});
    await page.locator('#body').fill('公告內容\n\n一、第一點\n二、第二點');
    await page.locator('#prepare').click();
    assert.match(await page.locator('#source').inputValue(), /<ol><li>第一點<\/li><li>第二點<\/li><\/ol>/);
    await page.locator('#format').selectOption('html');
    await page.locator('#body').fill('<p onclick="bad()">正文<script>bad()</script></p><img src="https://example.org/a.png"><a href="javascript:bad()">點此</a><table><tr><td>資料</td></tr></table>');
    await page.locator('#prepare').click();
    const html=await page.locator('#source').inputValue(), status=await page.locator('#status').textContent();
    assert.ok(!/onclick|script|javascript:/.test(html));
    assert.match(status,/替代文字/); assert.match(status,/描述目的地/); assert.match(status,/表頭/);
    await page.locator('#body').fill('<h2>活動說明</h2><p>正文 <a href="https://example.org">活動報名表</a></p><table><tr><th scope="col">項目</th></tr><tr><td>內容</td></tr></table>');
    await page.locator('#prepare').click();
    assert.match(await page.locator('#status').textContent(),/結構檢查完成/);
    const fixed=await page.evaluate(()=>{
      applyDraft({title:'有關測試研習一案，請查照。',html:'<p>報名：https://forms.gle/abc 。<a href="https://example.org/x">https://example.org/x</a></p>'});
      return {warnings:prepareHtml().warnings,html:document.getElementById('body').value,again:autoFixBareUrls()};
    });
    assert.deepEqual(fixed.warnings,[]);assert.equal(fixed.again,0);
    assert.equal((fixed.html.match(/<a /g)||[]).length,2);assert.ok(!/>https?:/.test(fixed.html));
    await page.evaluate(()=>applyDraft({title:'有關本市教師測試研習一案，請查照。',html:'<p>內容</p>'}));
    assert.equal(await page.locator('#title').inputValue(),'本市教師測試研習');
    await page.locator('#title-toggle').click();
    assert.equal(await page.locator('#title').inputValue(),'有關本市教師測試研習一案，請查照。');
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
    await page.setViewportSize({width:1100,height:1000});
    const preview=path.resolve(__dirname,'../test-output/announcement');
    fs.mkdirSync(preview,{recursive:true});
    await page.screenshot({path:path.join(preview,'preview.png'),fullPage:true});
    const adapter=fs.readFileSync(path.resolve(__dirname,'../src/announcement-adapter.js'),'utf8');
    await page.setContent('<form><input name="nsn" value="0"><input name="news_title" id="news_title_input"><textarea name="news_content" id="news_content"></textarea><fieldset><legend>套用標籤</legend><label><input type="checkbox" name="school_tags[]" value="17">研習資訊</label><label><input type="checkbox" name="school_tags[]" value="29">轉知訊息</label></fieldset><label><input type="checkbox" name="enable_group[]" value="4" checked>教務處</label><label><input type="checkbox" name="enable_group[]" value="9">本校教職員</label></form>');
    await page.addScriptTag({content:adapter});
    const snapshot=await page.evaluate(()=>announcementAdapter('inspect'));
    assert.deepEqual(snapshot.tags.map(c=>c.label),['研習資訊','轉知訊息']);
    assert.deepEqual(snapshot.groups.map(c=>c.value),['4','9']);
    await page.evaluate(()=>{window.CKEDITOR={instances:{news_content:{status:'ready',setData(html,options){this.html=html;options.callback();},updateElement(){document.querySelector('textarea').value=this.html;}}}};});
    const filled=await page.evaluate(()=>announcementAdapter('fill',{title:'研習公告',html:'<p>活動內容</p>',tags:['29'],groups:[]}));
    assert.deepEqual(filled.groups,[]); assert.deepEqual(filled.tags,['29']);
    assert.equal(await page.locator('textarea').inputValue(),'<p>活動內容</p>');
    assert.equal(await page.locator('[name=news_title]').inputValue(),'研習公告');
    await assert.rejects(page.evaluate(()=>announcementAdapter('fill',{title:'不應寫入',html:'<p>內容</p>',tags:['missing'],groups:[]})),/重新讀取/);
    assert.equal(await page.locator('[name=news_title]').inputValue(),'研習公告');
    await page.locator('[name=nsn]').fill('91');
    await assert.rejects(page.evaluate(()=>announcementAdapter('inspect')),/既有公告/);
    await page.locator('[name=nsn]').fill('0');
    await page.evaluate(()=>{document.querySelectorAll('[name="enable_group[]"]').forEach(el=>el.remove());});
    await assert.rejects(page.evaluate(()=>announcementAdapter('fill',{title:'新公告',html:'<p>內容</p>',tags:[],groups:[]})),/可讀群組/);
    await page.setContent('<form id="myForm"><input id="content_title" name="title"><textarea id="editor_content" name="content"></textarea><input name="content_id" value="0"><input name="op" value="school_content_store"><label><input type="checkbox" name="tags[]" value="94">研習資訊</label><label><input type="checkbox" name="groups[]" value="19" checked>教務處</label></form>');
    await page.evaluate(()=>{window.CKEDITOR={instances:{editor_content:{status:'ready',setData(html,options){this.html=html;options.callback();},updateElement(){document.querySelector('textarea').value=this.html;}}}};});
    const school=await page.evaluate(()=>announcementAdapter('inspect'));
    assert.equal(school.tags[0].label,'研習資訊');assert.equal(school.groups[0].label,'教務處');
    const schoolFilled=await page.evaluate(()=>announcementAdapter('fill',{title:'學校模組公告',html:'<p>公告正文</p>',tags:['94'],groups:[]}));
    assert.deepEqual(schoolFilled.groups,[]);assert.equal(await page.locator('#editor_content').inputValue(),'<p>公告正文</p>');
    await page.locator('[name=content_id]').fill('123');
    await assert.rejects(page.evaluate(()=>announcementAdapter('inspect')),/既有公告/);
  } finally { await browser.close(); }
});
