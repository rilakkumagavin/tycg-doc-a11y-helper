const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');

test('folder picker joins the existing ticket and stores only the completed folder choice',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await browser.newPage();
    await page.setContent('<p>主旨：選擇公文存檔資料夾</p><p>說明：測試</p>');
    await page.evaluate(()=>{
      window.saved={};window.requests=[];window.pickerResult={ok:true,pending:true};
      window.chrome={
        storage:{local:{get:async()=>window.saved,set:async value=>Object.assign(window.saved,value)}},
        runtime:{onMessage:{addListener(){}},sendMessage:async request=>{
          if(request.type!=='HELPER_SELECT_FOLDER') return {};
          window.requests.push({...request});
          return request.ticket ? window.pickerResult : {ok:true,ticket:'picker-ticket'};
        }}
      };
    });
    await page.addScriptTag({path:path.join(__dirname,'../src/content.js')});
    const button=page.getByRole('button',{name:'選擇公文存檔資料夾'});
    const status=page.locator('#tycg-accessibility-status');
    await button.click();
    await button.click();
    assert.equal(await page.evaluate(()=>window.requests.filter(r=>!r.ticket).length),2);
    assert.equal(await page.evaluate(()=>window.saved.archiveRootFolder),undefined);
    await page.evaluate(()=>{window.pickerResult={ok:false,canceled:true};});
    await status.filter({hasText:'已取消選取資料夾'}).waitFor();
    await page.evaluate(()=>{window.pickerResult={ok:true,path:'D:\\公文'};});
    await button.click();
    await status.filter({hasText:'已設定根資料夾'}).waitFor();
    assert.equal(await page.locator('#tycg-a11y-path').inputValue(),'D:\\公文');
    assert.equal(await page.evaluate(()=>window.saved.archiveRootFolder),'D:\\公文');
  } finally {await browser.close();}
});
