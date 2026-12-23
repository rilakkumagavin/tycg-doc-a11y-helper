const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright');
test('proposal inserts numbered text, preserves other content and avoids duplication',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 const page=await browser.newPage();
 try {
  await page.setContent('<div id="editor1"><div id="擬辦" contenteditable="true" style="display:none"><br></div><div id="不分段有項次" contenteditable="true">擬：<br></div></div>');
  await page.addScriptTag({content:fs.readFileSync(require('node:path').join(__dirname,'../src/proposal.js'),'utf8')});
  assert.equal((await page.evaluate(()=>fillAnnouncementProposal())).ok,true);
  assert.equal(await page.locator('li').textContent(),'校內公告後文存。');
  assert.equal((await page.evaluate(()=>fillAnnouncementProposal())).already,true);
  assert.equal(await page.locator('li').count(),1);
  await page.locator('#不分段有項次').fill('擬：請核示其他事項。');
  assert.equal((await page.evaluate(()=>fillAnnouncementProposal())).ok,false);
  assert.equal(await page.locator('#不分段有項次').textContent(),'擬：請核示其他事項。');
  await page.locator('#不分段有項次').fill('擬：');
  const custom='請轉知相關人員 <img src=x onerror=alert(1)> & 文存。';
  assert.equal((await page.evaluate(text=>fillAnnouncementProposal(text),custom)).ok,true);
  assert.equal(await page.locator('li').textContent(),custom);
  assert.equal(await page.locator('#editor1 img').count(),0);
  assert.equal((await page.evaluate(()=>fillAnnouncementProposal(''))).ok,false);
  assert.equal((await page.evaluate(()=>fillAnnouncementProposal('第一段\n第二段'))).ok,false);
 }finally{await browser.close();}
});
test('helper manages custom phrases and sends editable text to the proposal action',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 const page=await browser.newPage({viewport:{width:1100,height:900}});
 try {
  await page.setContent('<p>主旨：用語管理測試</p><p>說明：測試</p>');
  await page.evaluate(()=>{
   window.saved={proposalPhrases:['自訂用語。']};window.messages=[];
   window.chrome={storage:{local:{get:async()=>window.saved,set:async value=>Object.assign(window.saved,value)}},runtime:{onMessage:{addListener(){}},sendMessage:async message=>{window.messages.push(message);return {ok:true};}}};
  });
  await page.addScriptTag({content:fs.readFileSync(require('node:path').join(__dirname,'../src/content.js'),'utf8')});
  await page.locator('#tycg-proposal-choice').selectOption('自訂用語。');
  assert.equal(await page.locator('#tycg-proposal-text').inputValue(),'自訂用語。');
  await page.getByRole('button',{name:'編輯擬辦',exact:true}).click();
  await page.locator('#tycg-proposal-text').fill('本次新增用語。');
  await page.locator('#tycg-proposal-manager summary').click();
  await page.locator('#tycg-proposal-add').click();
  await page.locator('#tycg-accessibility-status').filter({hasText:'已儲存 2 筆'}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.saved.proposalPhrases),['自訂用語。','本次新增用語。']);
  await page.locator('#tycg-a11y-proposal').click();
  assert.deepEqual(await page.evaluate(()=>window.messages.find(message=>message.type==='FILL_ANNOUNCEMENT_PROPOSAL')),{type:'FILL_ANNOUNCEMENT_PROPOSAL',text:'本次新增用語。'});
  await page.locator('#tycg-proposal-phrases').fill('修改後用語。\n修改後用語。');
  await page.locator('#tycg-proposal-save').click();
  await page.locator('#tycg-accessibility-status').filter({hasText:'已儲存 1 筆'}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.saved.proposalPhrases),['修改後用語。']);
  await page.locator('#tycg-proposal-phrases').fill('');
  await page.locator('#tycg-proposal-save').click();
  await page.locator('#tycg-accessibility-status').filter({hasText:'已儲存 0 筆'}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.saved.proposalPhrases),[]);
 }finally{await browser.close();}
});
test('removing the selected phrase also replaces the text that would be filled in',async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 const page=await browser.newPage({viewport:{width:1100,height:900}});
 try {
  await page.setContent('<p>主旨：用語管理測試</p><p>說明：測試</p>');
  await page.evaluate(()=>{
   window.saved={proposalPhrases:['甲用語。','乙用語。']};
   window.chrome={storage:{local:{get:async()=>window.saved,set:async value=>Object.assign(window.saved,value)}},runtime:{onMessage:{addListener(){}},sendMessage:async()=>({ok:true})}};
  });
  await page.addScriptTag({content:fs.readFileSync(require('node:path').join(__dirname,'../src/content.js'),'utf8')});
  await page.locator('#tycg-proposal-choice').selectOption('甲用語。');
  await page.locator('#tycg-proposal-manager summary').click();
  await page.locator('#tycg-proposal-phrases').fill('乙用語。');
  await page.locator('#tycg-proposal-save').click();
  await page.locator('#tycg-accessibility-status').filter({hasText:'已儲存 1 筆'}).waitFor();
  assert.equal(await page.locator('#tycg-proposal-choice').inputValue(),'乙用語。');
  assert.equal(await page.locator('#tycg-proposal-text').inputValue(),'乙用語。');
 }finally{await browser.close();}
});
