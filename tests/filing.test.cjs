const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');

async function createPage(browser, subject, custom = false, options = {}) {
  const page=await browser.newPage();
  await page.setContent(`<!doctype html><html><body>
    <p>主旨：${subject}</p><p>說明：依內容辦理。</p>
    <iframe id="sign-frame"></iframe>
  </body></html>`);
  const frame=page.frameLocator('#sign-frame');
  await page.locator('#sign-frame').evaluate((element,custom)=>{
    const doc=element.contentDocument;
    doc.open();doc.write(`<!doctype html><html><body>
      <div class="toolbar"><a id="sign" href="#"><img alt="簽" title="簽"></a></div><div id="memo" hidden></div>
    </body></html>`);doc.close();
    doc.querySelector('#sign').addEventListener('click',()=>{
      const memo=doc.querySelector('#memo');memo.hidden=false;memo.innerHTML=`
        <div id="test_RadToolBar_Editor"><button title="儲存" class="rtbButton" id="save-draft">儲存</button></div>
        <div id="test_RadPane_DocArea"><div id="DETAIL_0" class="docShortCut_Tag"><span class="Title">未存</span></div><div id="editor1"></div></div>
        <button class="rmRootLink" id="transfer" hidden><img src="Images/Menu_SendNext.png" alt=""><span class="rmText">傳送</span></button>
        <button id="submit-final" hidden>送出</button>
        <span id="archive-field">檔號</span>
        <ol id="檔號"><li data-bullet="檔　　號："></li><li data-bullet="保存年限："></li></ol>
        <section id="archive" role="dialog" hidden>
          <p>分類號　案次號　保存年限</p>
          <table><tbody>
            <tr id="info-category"><td>141</td><td>資訊業務</td><td>5年</td></tr>
            <tr id="teaching-category"><td>112</td><td>課程與教學研究</td><td>20年</td></tr>
          </tbody></table>
          <div><span>案次號：</span><div><input id="case-no" type="text"></div></div>
          <button id="archive-confirm">確定</button>
        </section>
        <button id="decision-tab">決行層級</button>
        <section id="decision-panel" role="dialog" hidden><strong>決行層級：</strong><div>${custom ? '<select id="decisionSelector" hidden><option>第一層決行</option><option>第二層決行</option></select><span id="decisionSelector-button" role="combobox" aria-expanded="false" aria-owns="decisionSelector-menu"><span class="ui-selectmenu-text">第一層決行</span></span>' : '<select id="decision"><option>第一層決行</option><option>第二層決行</option><option>第三層決行</option></select>'}</div><button id="decision-done">完成</button></section>
        <div id="decision-summary">第　層決行</div>
        <label><input id="no-meeting" type="checkbox">免會辦</label>`;
      const dialog=memo.querySelector('#decision-panel');
      const decision=memo.querySelector(custom ? '#decisionSelector' : '#decision');
      memo.querySelector('#save-draft').addEventListener('click',()=>{
        memo.dataset.saveClicked='true';
        setTimeout(()=>{
          const draft=memo.querySelector('#DETAIL_0');
          draft.id='DETAIL_123';
          draft.querySelector('.Title').textContent='簽1';
          memo.querySelector('#transfer').hidden=false;
        },100);
      });
      memo.querySelector('#transfer').addEventListener('click',()=>{
        const frame=doc.createElement('iframe');
        frame.src='/FKEditor/Editor_GDOC_SendNext';
        memo.append(frame);
        memo.querySelector('#submit-final').hidden=false;
      });
      memo.querySelector('#submit-final').addEventListener('click',()=>{memo.dataset.submitted='true';});
      memo.querySelector('#decision-tab').addEventListener('click',()=>{
        dialog.hidden=!dialog.hidden;
        dialog.dataset.opens=Number(dialog.dataset.opens || 0)+1;
      });
      if (custom) {
        const trigger=memo.querySelector('#decisionSelector-button');
        trigger.addEventListener('keydown',event=>{
          if (event.keyCode===32) trigger.setAttribute('aria-expanded','true');
          if (event.keyCode===40) trigger.dataset.focused='2';
          if (event.keyCode!==13 || trigger.dataset.focused!=='2') return;
          trigger.setAttribute('aria-expanded','false');
          decision.value='第二層決行';
          trigger.querySelector('.ui-selectmenu-text').textContent=decision.value;
          dialog.dataset.changed=decision.value;
        });
      }
      memo.querySelector('#decision-done').addEventListener('click',()=>{
        if (custom && (dialog.dataset.changed!==decision.value || memo.querySelector('.ui-selectmenu-text').textContent!==decision.value)) return;
        dialog.dataset.applied=decision.value;
        memo.querySelector('#decision-summary').textContent=dialog.dataset.applied;
        dialog.hidden=true;
      });
      memo.querySelector('#archive-field').addEventListener('click',()=>memo.querySelector('#archive').hidden=false);
      memo.querySelector('#info-category').addEventListener('click',()=>memo.querySelector('#archive').dataset.chosen='141');
      memo.querySelector('#teaching-category').addEventListener('click',()=>memo.querySelector('#archive').dataset.chosen='112');
      memo.querySelector('#archive-confirm').addEventListener('click',()=>{memo.querySelector('#archive').hidden=true;memo.querySelector('ol[id="檔號"] li').textContent='115/141/1';});
    });
  },custom);
  await frame.locator('body').waitFor();
  const filingAgent=fs.readFileSync(path.join(__dirname,'../src/filing-agent.js'),'utf8');
  await page.addScriptTag({content:filingAgent});
  await page.frameLocator('#sign-frame').locator('body').evaluate((_,script)=>{(0,eval)(script);},filingAgent);
  await page.evaluate(options=>{
    window.chrome={
      storage:{local:{get:async()=>({}),set:async()=>{}}},
      runtime:{onMessage:{addListener(){}},sendMessage:async message=>{
        if(message.type==='GET_OPTIONS') return options;
        if(message.type==='FILL_ANNOUNCEMENT_PROPOSAL') {
          document.body.dataset.filledProposal=message.text;
          window.frames[0].document.querySelector('#editor1').textContent=message.text;
          return {ok:true};
        }
        if(message.type==='SAVE_AND_OPEN_FILING_TRANSFER') {
          return saveAndOpenFilingTransfer(
            async (action,payload)=>window.frames[0].filingPageAction(action,payload),
            ms=>new Promise(resolve=>setTimeout(resolve,ms)),message.proposal);
        }
        if(message.type==='ONE_CLICK_FILING_ACTION') {
          const results=[];
          for(const target of [window,...Array.from(window.frames)]) {
            try { results.push(target.filingPageAction(message.action,message.payload||{})); } catch {}
          }
          return message.action==='inspect'
            ? results.find(result=>result.archiveFound)||results.find(result=>result.memoOpen)||results[0]
            : results.find(result=>result.ok&&(result.didAction||result.archiveFound))||results.find(result=>result.nextPhase)||results.find(result=>result.retry)||results.find(result=>!result.ok)||results[0];
        }
        return {ok:true};
      }}
    };
  },options);
  await page.addScriptTag({content:fs.readFileSync(path.join(__dirname,'../src/content.js'),'utf8')});
  await page.getByRole('button',{name:'編輯擬辦',exact:true}).click();
  await page.locator('#tycg-proposal-text').fill('校內公告後文存。');
  return page;
}

test('one-click filing fills case number 1, waits for the user to choose category and confirm, sets second-level decision before filing without meeting',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await createPage(browser,'資訊業務系統更新公告');
    await page.locator('#tycg-a11y-file').click();
    await page.locator('#tycg-accessibility-status').filter({hasText:'案次號已填入 1'}).waitFor();
    const signer=page.frameLocator('#sign-frame');
    assert.equal(await signer.locator('#case-no').inputValue(),'1');
    assert.equal(await signer.locator('#decision').inputValue(),'第二層決行');
    assert.equal(await signer.locator('#decision-panel').getAttribute('data-applied'),'第二層決行');
    assert.equal(await signer.locator('#no-meeting').isChecked(),true);
    assert.equal(await signer.locator('#archive').getAttribute('data-chosen'),null);
    assert.equal(await page.locator('body').getAttribute('data-filled-proposal'),null);
    await signer.locator('#info-category').click();
    await signer.locator('#archive-confirm').click();
    await page.locator('#tycg-accessibility-status').filter({hasText:'完成簽辦'}).waitFor();
    assert.equal(await signer.locator('#archive').getAttribute('data-chosen'),'141');
    assert.equal(await page.locator('body').getAttribute('data-filled-proposal'),'校內公告後文存。');
    assert.equal(await signer.locator('#memo').getAttribute('data-save-clicked'),'true');
    assert.equal(await signer.locator('#submit-final').isVisible(),true);
    assert.equal(await signer.locator('#memo').getAttribute('data-submitted'),null);
    assert.equal(await signer.locator('#decision').inputValue(),'第二層決行');
    assert.equal(await signer.locator('#decision-panel').getAttribute('data-applied'),'第二層決行');
    assert.equal(await signer.locator('#no-meeting').isChecked(),true);
    await page.close();
  } finally { await browser.close(); }
});

test('one-click filing leaves classification selection to the user and defaults to no meeting for other subjects',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await createPage(browser,'校務重要事項通知',true);
    await page.locator('#tycg-a11y-file').click();
    await page.locator('#tycg-accessibility-status').filter({hasText:'案次號已填入 1'}).waitFor();
    const signer=page.frameLocator('#sign-frame');
    assert.equal(await signer.locator('#archive').isVisible(),true);
    assert.equal(await signer.locator('#case-no').inputValue(),'1');
    assert.equal(await signer.locator('#decision-summary').textContent(),'第二層決行');
    assert.equal(await signer.locator('#no-meeting').isChecked(),true);
    assert.equal(await signer.locator('#archive').getAttribute('data-chosen'),null);
    await signer.locator('#teaching-category').click();
    await signer.locator('#archive-confirm').click();
    await page.locator('#tycg-accessibility-status').filter({hasText:'完成簽辦'}).waitFor();
    assert.equal(await signer.locator('#archive').getAttribute('data-chosen'),'112');
    assert.equal(await signer.locator('#decision-summary').textContent(),'第二層決行');
    assert.equal(await signer.locator('#no-meeting').isChecked(),true);
    assert.equal(await signer.locator('#decision-panel').getAttribute('data-opens'),'1');
    assert.equal(await signer.locator('#decision-panel').isVisible(),false);
  } finally { await browser.close(); }
});

test('one-click filing stops promptly when the category window is closed without a choice',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await createPage(browser,'校務重要事項通知');
    await page.locator('#tycg-a11y-file').click();
    await page.locator('#tycg-accessibility-status').filter({hasText:'案次號已填入 1'}).waitFor();
    await page.frameLocator('#sign-frame').locator('#archive').evaluate(node=>{node.hidden=true;});
    await page.locator('#tycg-accessibility-status').filter({hasText:'尚未選好分類號'}).waitFor({timeout:15000});
    assert.equal(await page.locator('#tycg-a11y-file').isDisabled(),false);
    assert.equal(await page.locator('body').getAttribute('data-filled-proposal'),null);
  } finally { await browser.close(); }
});

test('one-click filing continues directly when a file number is already chosen',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await createPage(browser,'校務重要事項通知');
    const signer=page.frameLocator('#sign-frame');
    await signer.locator('#sign').click();
    await signer.locator('ol[id="檔號"] li').first().evaluate(node=>{node.textContent='115/112/3';});
    await page.locator('#tycg-a11y-file').click();
    await page.locator('#tycg-accessibility-status').filter({hasText:'完成簽辦'}).waitFor({timeout:15000});
    assert.equal(await signer.locator('#archive').isVisible(),false);
    assert.equal(await signer.locator('#case-no').inputValue(),'');
    assert.equal(await signer.locator('ol[id="檔號"] li').first().textContent(),'115/112/3');
    assert.equal(await signer.locator('#decision-summary').textContent(),'第二層決行');
    assert.equal(await signer.locator('#memo').getAttribute('data-submitted'),null);
  } finally { await browser.close(); }
});

test('one-click filing uses the decision level and case number from settings',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await createPage(browser,'校務重要事項通知',false,{filingLevel:'3',filingCaseNo:'12'});
    await page.locator('#tycg-a11y-file').click();
    await page.locator('#tycg-accessibility-status').filter({hasText:'案次號已填入 12'}).waitFor();
    const signer=page.frameLocator('#sign-frame');
    assert.equal(await signer.locator('#case-no').inputValue(),'12');
    assert.equal(await signer.locator('#decision-summary').textContent(),'第三層決行');
  } finally { await browser.close(); }
});
