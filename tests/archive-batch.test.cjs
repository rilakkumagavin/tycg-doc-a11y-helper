const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { chromium } = require('playwright');

const src = name => join(__dirname, '../src', name);
const item = { id: '1150000001', subject: '測試公文', date: '115/12/07 11:26', status: '存查', actor: '測試主任', eligible: true };

test('歸檔只認清單綠箭頭、正確文號與決行意見，以及專用歸檔按鈕', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    const fixture = async (url, html) => {
      await page.route(url, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }), { times: 1 });
      await page.goto(url);
      await page.addScriptTag({ path: src('archive-page.js') });
    };
    const action = (command, row = item) => page.evaluate(([command, row]) => archivePageAction(command, row), [command, row]);
    await fixture('https://odis.tycg.gov.tw/USER/USER_LIST_WORK_Commit.aspx', `
      <table id="FKI_GRID1"><tr><th></th><th>公文文號</th><th>主旨</th><th>決行日期</th><th>結案方式</th><th>決行長官</th></tr>
      <tr><td><input type="image" title="編輯公文" onclick="window.pencil=true"><input type="image" id="FKI_GRID1_ibtnNext_0" title="傳送至下一關" onclick="window.arrow=true"></td>
      <td>${item.id}</td><td>${item.subject}</td><td>${item.date}</td><td>${item.status}</td><td>${item.actor}</td></tr></table>`);
    assert.equal((await action('rows'))[0].eligible, true);
    assert.equal((await action('open-row', { ...item, date: '115/12/08 11:26' })).clicked, false);
    assert.equal((await action('open-row')).clicked, true);
    assert.deepEqual(await page.evaluate(() => [Boolean(window.pencil), window.arrow]), [false, true]);
    await page.evaluate(row => {
      window.archiveReviewReply = false;
      window.archiveSendCount = 0;
      let saved;
      window.chrome.runtime = {
        getManifest: () => ({ version: 'test' }),
        sendMessage: async ({ type, ids }) => {
          if (type === 'ARCHIVE_BATCH_STATUS') return saved || {};
          if (type === 'ARCHIVE_BATCH_REVIEW' && window.archiveReviewReply) {
            saved = { token: 'review-token', reviewed: [
              { ...row, opinion: '如擬' },
              { ...row, id: '1150000002', opinion: '悉' },
              { ...row, id: '1150000003', opinion: '閱' }
            ] };
            return saved;
          }
          if (type === 'ARCHIVE_BATCH_SEND') {
            window.archiveSendCount++;
            saved = { ...saved, confirmedIds: ids, complete: true };
            throw new Error('Message channel closed');
          }
        }
      };
    }, item);
    await page.addScriptTag({ path: src('archive-list.js') });
    await page.getByRole('checkbox', { name: /1150000001/ }).check();
    await page.getByRole('button', { name: '一鍵歸檔' }).click();
    await page.getByRole('status').filter({ hasText: '請重新整理「決行公文」頁後再核對' }).waitFor();
    await page.evaluate(() => {
      const runtime = chrome.runtime;
      const original = runtime.sendMessage;
      runtime.sendMessage = async message => {
        if (message.type === 'ARCHIVE_BATCH_REVIEW') throw new Error('Extension context invalidated.');
        return original(message);
      };
      window.restoreRuntime = () => { runtime.sendMessage = original; };
    });
    await page.getByRole('button', { name: '一鍵歸檔' }).click();
    await page.getByRole('status').filter({ hasText: 'A01' }).waitFor();
    await page.evaluate(() => window.restoreRuntime());
    await page.evaluate(() => { window.archiveReviewReply = true; });
    await page.getByRole('button', { name: '一鍵歸檔' }).click();
    assert.equal(await page.getByRole('button', { name: '確認送歸檔 0 件' }).isEnabled(), false);
    assert.deepEqual(await page.locator('.qx-archive-opinion-match').allTextContents(), ['如擬']);
    assert.match(await page.getByRole('listitem').last().innerText(), /「閱」/);
    await page.getByRole('checkbox', { name: '確認送歸檔公文 1150000002' }).check();
    await page.evaluate(() => {
      chrome.runtime.connect = () => {
        delete chrome.runtime.connect;
        let disconnected;
        return {
          onDisconnect: { addListener(fn) { disconnected = fn; } },
          onMessage: { addListener(fn) { queueMicrotask(() => fn({ ready: true })); } },
          disconnect() {},
          postMessage(message) {
            chrome.runtime.sendMessage(message).then(() => disconnected(), () => disconnected());
          }
        };
      };
    });
    await page.getByRole('button', { name: '確認送歸檔 1 件' }).click();
    assert.match(await page.getByRole('listitem').first().innerText(), /未選取/);
    assert.doesNotMatch(await page.getByRole('listitem').nth(1).innerText(), /未選取/);
    assert.equal(await page.evaluate(() => window.archiveSendCount), 1);

    await fixture('https://odis.tycg.gov.tw/LIB/GDMS_Message.aspx?sTYPE=USER_LIST_WORK_Commit_EDMS', `
      <p>請設定公文(${item.id})複/傳閱後，將公文送下一關(存查歸檔)並清稿處理!!</p><input id="btnOK" type="button" value="確定">`);
    assert.equal(await action('open-notice', { ...item, id: '1150000002' }), null);
    assert.deepEqual(await action('find-notice'), { found: true, clicked: false });
    assert.deepEqual(await action('open-notice'), { found: true, clicked: true });

    await fixture('https://edms.tycg.gov.tw/DocEditorHome', `
      <div id="showDocType">文號${item.id}便簽</div>
      <div id="ctl00_HeaderContent_RadMenu_Top"><ul class="rmRootGroup">
      <li class="rmItem"><span class="rmRootLink" onclick="window.normal=true"><span class="rmText">傳送</span></span></li>
      <li class="rmItem"><span id="archive" class="rmRootLink" onclick="window.archiveClicked=true"><img alt=""><span class="rmText">傳送歸檔</span></span></li>
      </ul></div><button onclick="window.wrongLocation=true">傳送歸檔</button>
      <div class="RadTreeView" id="MainContent_RadTreeView_SignMemo"><ul><li>
      <div class="rtOut"><span class="rtText">教務${item.actor}</span></div><ul>
      <li><div><span class="rtText">${item.date}</span></div></li>
      <li><div><span id="opinion" class="rtText">如擬，請修正</span></div></li></ul></li></ul></div>`);
    const firstOpinion = await action('inspect');
    assert.equal(firstOpinion.qualified, true);
    assert.equal(firstOpinion.opinion, '如擬，請修正');
    await page.locator('#opinion').evaluate(node => { node.textContent = ''; });
    assert.equal((await action('open-transfer')).reason, '決行紀錄沒有批示意見');
    assert.equal((await action('open-transfer', { ...item, actor: '不同主任' })).clicked, false);
    await page.locator('#opinion').evaluate(node => { node.textContent = '請轉知相關教師。'; });
    await page.locator('#archive').evaluate(node => { node.hidden = true; });
    assert.equal((await action('open-transfer')).clicked, false);
    await page.locator('#archive').evaluate(node => { node.hidden = false; });
    assert.equal((await action('inspect')).opinion, '請轉知相關教師。');
    assert.equal((await action('inspect')).qualified, true);
    assert.equal(await page.evaluate(() => Boolean(window.archiveClicked)), false);
    await page.locator('#opinion').evaluate(node => { node.textContent = '閱'; });
    assert.equal((await action('open-transfer')).clicked, true);
    assert.deepEqual(await page.evaluate(() => [Boolean(window.normal), window.archiveClicked, Boolean(window.wrongLocation)]), [false, true, false]);

    const frameUrl = 'https://edms.tycg.gov.tw/FKEditor/Editor_GDOC_SendNext';
    await page.route(frameUrl, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
      <label>傳送方式 <input id="rcbcEVN_NAME_Input" value="存查歸檔" readonly></label>
      <label>傳送對象 <input id="rcbcUSER_NAME_Input" value="檔管人員" readonly></label>
      <label>憑證 PIN 碼 <input id="rtbcPIN_CODE" type="password"></label>
      <button id="rcbiPIN_Save"><span class="rbToggleCheckboxChecked"></span>記住pin碼</button>
      <button id="RadButtonOK" onclick="window.finalSend=true"><span>確定</span></button>` }));
    await page.setContent(`<section id="RadWindowWrapper_ctl00_MainContent_RadWindow_Popup"><iframe src="${frameUrl}"></iframe></section>`);
    const transfer = page.frame({ url: frameUrl });
    await transfer.addScriptTag({ path: src('archive-page.js') });
    const submit = () => transfer.evaluate(() => archivePageAction('submit-transfer'));
    assert.deepEqual(await submit(), { found: true, needsUser: true, clicked: false });
    await transfer.locator('#rtbcPIN_CODE').fill('test-only');
    await transfer.locator('#rtbcPIN_CODE').evaluate(node => {
      Object.defineProperty(node, 'value', { get() { throw new Error('PIN must not be read'); } });
    });
    await transfer.locator('#rcbcEVN_NAME_Input').evaluate(node => { node.value = '陳核'; });
    assert.equal((await submit()).wrongRoute, true);
    await transfer.locator('#rcbcEVN_NAME_Input').evaluate(node => { node.value = '存查歸檔'; });
    await transfer.locator('#rcbcUSER_NAME_Input').evaluate(node => { node.value = '其他收件人'; });
    assert.equal((await submit()).wrongRoute, true);
    await transfer.locator('#rcbcUSER_NAME_Input').evaluate(node => { node.value = '檔管人員'; });
    await transfer.locator('#rcbiPIN_Save span').evaluate(node => { node.className = ''; });
    assert.equal((await submit()).clicked, false);
    assert.equal(await transfer.evaluate(() => Boolean(window.finalSend)), false);
    await transfer.locator('#rcbiPIN_Save span').evaluate(node => { node.className = 'rbToggleCheckboxChecked'; });
    assert.equal((await submit()).clicked, true);
    assert.equal(await transfer.evaluate(() => window.finalSend), true);
    assert.equal(await transfer.locator('#rtbcPIN_CODE').getAttribute('required'), null);
  } finally {
    await browser.close();
  }
});

test('每件核對後先關閉預覽，批次確認後重開原名單並在憑證處暫停', async () => {
  const calls = [];
  const store = {};
  const records = [item, { ...item, id: '1150000002' }];
  const opinions = new Map([[records[0].id, '如擬'], [records[1].id, '悉']]);
  let editorOpen = false;
  let remaining = [...records];
  let currentDocument;
  let frameId = 4;
  let currentView = 'Page 1/10';
  let needsUser = true;
  let savedBeforeRefresh;
  const closed = [];
  const context = vm.createContext({ crypto, Date, setTimeout, chrome: {
    runtime: { onMessage: { addListener() {} } },
    tabs: { onRemoved: { addListener() {} }, query: async () => editorOpen ? [{ id: 2, openerTabId: 1 }] : [],
      remove: async () => { closed.push(currentDocument); editorOpen = false; },
      update: async () => ({ windowId: 1 }), get: async id => id === 1 || editorOpen ? { id, windowId: id } : null },
    windows: { get: async id => ({type: id === 2 ? 'popup' : 'normal'}), update: async () => {} },
    storage: { session: {
      get: async key => structuredClone({ [key]: store[key] }),
      set: async data => Object.assign(store, structuredClone(data)),
      remove: async key => { delete store[key]; }
    } },
    scripting: { executeScript: async ({ target, args: [action, record] }) => {
      calls.push([action, record.id]);
      if (target.tabId === 1 && ['rows', 'open-row'].includes(action) && target.frameIds?.[0] !== frameId) return [];
      const actions = {
        rows: remaining, 'list-state': { records: remaining, view: currentView }, 'open-row': { clicked: true },
        'find-notice': { found: true }, 'open-notice': { clicked: true },
        'editor-state': { documentNo: currentDocument },
        inspect: record.id === currentDocument ? {
          ready: true, qualified: true, opinion: opinions.get(record.id)
        } : null,
        'open-transfer': { clicked: true }, 'transfer-dialog': { found: true, needsUser },
        'submit-transfer': { clicked: !needsUser }
      };
      if (action === 'open-notice' && !editorOpen) {
        editorOpen = true;
        currentDocument = record.id;
      }
      const response = [{ frameId: target.tabId === 1 ? frameId : 0, documentId: currentDocument, result: actions[action] }];
      if (action === 'submit-transfer' && !needsUser) {
        editorOpen = false;
        frameId++;
        remaining = remaining.filter(row => row.id !== record.id);
        if (record.id === item.id) {
          savedBeforeRefresh = structuredClone(store['archiveBatch:1']);
          // The native refresh destroys the dialog before executeScript returns.
          throw new Error('Frame was removed');
        }
      }
      return response;
    } }
  }});
  vm.runInContext(readFileSync(src('archive-batch.js'), 'utf8') + '\nfunction archivePageAction() {}', context);
  const request = (type, data = {}) => context.processArchiveBatch({ type: `ARCHIVE_BATCH_${type}`, ...data }, { tab: { id: 1 }, frameId });
  const reused = await request('REVIEW', { ids: [item.id, '1150000002'] });
  assert.equal(reused.reviewed.length, 2);
  assert.ok(reused.reviewed.every(row => row.opinion === opinions.get(row.id) && !row.reason));
  assert.deepEqual(closed, [item.id, '1150000002']);
  assert.equal(editorOpen, false);
  assert.equal(currentDocument, '1150000002');
  const { token } = reused;
  assert.equal(calls.some(([action]) => action === 'open-transfer'), false);
  assert.ok((await request('SEND', { token: 'wrong' })).error);
  assert.ok((await request('SEND', { token, ids: [] })).error);
  assert.ok((await request('SEND', { token, ids: [item.id, '1150000003'] })).error);
  assert.equal((await request('SEND', { token, ids: [item.id] })).pending.id, item.id);
  assert.deepEqual(calls.filter(([action]) => action === 'open-transfer'), [['open-transfer', item.id]]);
  assert.equal(calls.some(([action]) => action === 'submit-transfer'), false);
  assert.equal((await request('RESUME', { token })).pending.id, item.id);
  editorOpen = false;
  remaining = records.slice(1);
  frameId++;
  assert.equal((await request('STATUS')).pending.id, item.id);
  currentView = 'Page 2/10';
  assert.equal((await request('RESUME', { token })).pending.id, item.id);
  currentView = 'Page 1/10';
  const finished = await request('RESUME', { token });
  assert.equal(finished.complete, true);
  assert.equal(finished.results[0].state, 'sent');
  assert.ok((await request('SEND', { token })).error);

  remaining = [...records];
  needsUser = false;
  const refreshed = await request('REVIEW', { ids: records.map(row => row.id) });
  const sequential = await request('SEND', { token: refreshed.token, ids: records.map(row => row.id) });
  assert.equal(sequential.complete, true);
  assert.equal(savedBeforeRefresh.pending.transferRequested, true);
  assert.equal(savedBeforeRefresh.pending.id, item.id);
  assert.equal(savedBeforeRefresh.confirmed, true);
  assert.deepEqual(Array.from(sequential.results, row => [row.id, row.state]), records.map(row => [row.id, 'sent']));
  assert.deepEqual(calls.filter(([action]) => action === 'submit-transfer').map(([, id]) => id), records.map(row => row.id));
  assert.equal((await request('STATUS')).complete, true);

  remaining = records.slice(1);
  const changed = await request('REVIEW', { ids: [records[1].id] });
  opinions.set(records[1].id, '請再補充說明。');
  const skipped = await request('SEND', { token: changed.token, ids: [records[1].id] });
  assert.equal(skipped.results[0].state, 'skipped');
  assert.equal(calls.filter(([action]) => action === 'submit-transfer').length, 2);
});

test('代理決行以被代理人與決行時間核對，不略過檢查', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    const inspect = async (signers, row = {}) => {
      await page.route('https://edms.tycg.gov.tw/DocEditorHome', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
        <div id="showDocType">文號${item.id}便簽</div>
        <div id="x_RadMenu_Top"><ul class="rmRootGroup"><li class="rmItem"><span class="rmRootLink">傳送歸檔</span></li></ul></div>
        <div class="RadTreeView" id="x_RadTreeView_SignMemo"><ul>${signers.map(([name, date, opinion]) => `<li><div><span class="rtText">${name}</span></div><ul>
          <li><div><span class="rtText">${date}</span></div></li><li><div><span class="rtText">${opinion}</span></div></li></ul></li>`).join('')}</ul></div>` }), { times: 1 });
      await page.goto('https://edms.tycg.gov.tw/DocEditorHome');
      await page.addScriptTag({ path: src('archive-page.js') });
      return page.evaluate(row => archivePageAction('inspect', row), { ...item, actor: '王大同', ...row });
    };
    const deputy = '教務主任李小明(代理：校長王大同)';
    for (const name of [deputy, '教務主任李小明（代理：校長王大同）', '教務主任李小明(代理:<br>\n 校長王大同)']) {
      const result = await inspect([['組長張三', '115/12/07 10:00', '擬辦'], [name, item.date, '如擬']]);
      assert.equal(result.qualified, true, name);
      assert.equal(result.opinion, '如擬');
      assert.match(result.deputy, /李小明/);
    }
    const plain = await inspect([['校長王大同', item.date, '如擬']]);
    assert.equal(plain.qualified, true);
    assert.equal(plain.deputy, undefined);
    const reason = '無法核對決行主管與時間';
    assert.equal((await inspect([[deputy, '115/12/07 11:27', '如擬']])).reason, reason);
    assert.equal((await inspect([['教務主任李小明(代理：學務主任陳四)', item.date, '如擬']])).reason, reason);
    // The deputy's own name is not the authority shown in the list.
    assert.equal((await inspect([[deputy, item.date, '如擬']], { actor: '李小明' })).reason, reason);
    assert.equal((await inspect([[deputy, item.date, '如擬'], ['校長王大同', item.date, '閱']])).reason, reason);
    assert.equal((await inspect([['教務主任李小明(會辦：校長王大同)', item.date, '如擬']])).reason, reason);
    assert.equal((await inspect([[deputy, item.date, '']])).reason, '決行紀錄沒有批示意見');
  } finally { await browser.close(); }
});
