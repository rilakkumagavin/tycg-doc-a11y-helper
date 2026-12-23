// Also injected as a standalone function by chrome.scripting.
function archivePageAction(action, item = {}) {
  const odis = location.origin === 'https://odis.tycg.gov.tw';
  const edms = location.origin === 'https://edms.tycg.gov.tw';
  const path = location.pathname.toLowerCase();
  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const label = node => clean(node?.textContent);
  const visible = node => Boolean(node?.getClientRects().length && getComputedStyle(node).visibility === 'visible' &&
    (!window.frameElement || window.frameElement.getClientRects().length));
  const usable = node => visible(node) && !node.disabled && node.getAttribute('aria-disabled') !== 'true';
  const click = node => {
    if (!usable(node)) return false;
    node.click();
    return true;
  };

  if (odis && path === '/user/user_list_work_commit.aspx') {
    const grid = document.querySelector('#FKI_GRID1');
    if (!grid?.rows) return null;
    const headers = ['公文文號', '主旨', '決行日期', '結案方式', '決行長官'];
    const rows = [...grid.rows];
    const header = rows.find(row => headers.every(name => [...row.cells].some(cell => label(cell) === name)));
    if (!header) return null;
    const columns = headers.map(name => [...header.cells].findIndex(cell => label(cell) === name));
    const records = rows.flatMap(row => {
      const [id, subject, date, status, actor] = columns.map(index => label(row.cells[index]));
      if (!/^[A-Z]?\d{9,12}$/i.test(id)) return [];
      const next = row.querySelector('input[type="image"][id^="FKI_GRID1_ibtnNext_"][title="傳送至下一關"]');
      return [{ next, id, subject, date, status, actor, arrowId: next?.id,
        eligible: status === '存查' && Boolean(actor && date && usable(next)) }];
    });
    if (action === 'rows' || action === 'list-state') {
      const data = records.map(({next, ...record}) => record);
      if (action === 'rows') return data;
      const page = rows.map(label).find(text => /^Page\s+\d+$/i.test(text));
      const pageSize = document.querySelector('#PAGE_HEAD1_ddlPAGE_COUNT')?.value;
      return { records: data, view: `${page || ''}/${pageSize || ''}` };
    }
    if (action === 'open-row') {
      const matches = records.filter(record => record.id === item.id);
      const same = matches.length === 1 && ['subject', 'date', 'status', 'actor'].every(key => matches[0][key] === item[key]);
      return { clicked: same && matches[0].eligible && click(matches[0].next) };
    }
  }

  if (odis && path === '/lib/gdms_message.aspx' &&
      new URLSearchParams(location.search).get('sTYPE') === 'USER_LIST_WORK_Commit_EDMS' &&
      ['find-notice', 'open-notice'].includes(action)) {
    const body = clean(document.body?.innerText).replace(/[（）]/g, symbol => symbol === '（' ? '(' : ')');
    const numbers = [...body.matchAll(/公文\s*\(\s*([A-Z]?\d{9,12})\s*\)/gi)].map(match => match[1]);
    const button = document.querySelector('#btnOK');
    if (numbers.length !== 1 || numbers[0] !== item.id || !body.includes('(存查歸檔)') ||
        button?.value !== '確定' || !usable(button)) return null;
    return { found: true, clicked: action === 'open-notice' && click(button) };
  }

  if (!edms) return null;
  if (['editor-state', 'inspect', 'open-transfer'].includes(action)) {
    if (path !== '/doceditorhome') return null;
    const title = label(document.querySelector('#showDocType'));
    const documentNo = title.match(/^文號\s*[:：]?\s*([A-Z]?\d{9,12})(?!\d)/i)?.[1];
    if (action === 'editor-state') return { documentNo };
    if (documentNo !== item.id) return null;

    const menu = [...document.querySelectorAll('[id$="_RadMenu_Top"] .rmRootGroup > .rmItem > .rmRootLink')]
      .filter(node => label(node) === '傳送歸檔' && usable(node));
    const tree = document.querySelector('div.RadTreeView[id$="RadTreeView_SignMemo"]');
    // A deputy signs as 教務主任甲(代理：校長乙), while the list names 乙, whose authority was used.
    const compact = node => String(node?.textContent ?? '').replace(/\s+/g, '');
    const deputyOf = name => name.match(/^[^()（）]+[(（]代理[:：]([^()（）]+)[)）]$/)?.[1];
    const branches = [...(tree?.querySelectorAll('li') || [])].filter(branch => {
      const signer = compact(branch.querySelector(':scope > div .rtText'));
      const actor = deputyOf(signer) || signer;
      const details = [...branch.querySelectorAll(':scope > ul > li > div .rtText')].map(label);
      return Boolean(item.actor) && actor.endsWith(item.actor.replace(/\s+/g, '')) && details.includes(item.date);
    });
    if (!tree?.querySelector('li')) return { documentNo, ready: false };
    const details = branches.length === 1
      ? [...branches[0].querySelectorAll(':scope > ul > li > div .rtText')].map(label)
      : [];
    const signer = branches.length === 1 ? compact(branches[0].querySelector(':scope > div .rtText')) : '';
    const opinions = details.filter(text => text && !/^\d{2,3}\/\d{1,2}\/\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/.test(text));
    const opinion = opinions.join('／');
    let reason;
    if (menu.length !== 1) reason = '找不到唯一的「傳送歸檔」入口';
    else if (branches.length !== 1) reason = '無法核對決行主管與時間';
    else if (!opinion) reason = '決行紀錄沒有批示意見';
    const qualified = !reason;
    return {
      documentNo, ready: true, qualified, opinion, reason, deputy: deputyOf(signer) ? signer : undefined,
      clicked: action === 'open-transfer' && qualified && click(menu[0])
    };
  }

  if (action === 'transfer-dialog' || action === 'submit-transfer') {
    if (path !== '/fkeditor/editor_gdoc_sendnext' ||
        !window.frameElement?.closest('[id^="RadWindowWrapper_"][id$="_RadWindow_Popup"]')) return null;
    const method = document.querySelector('#rcbcEVN_NAME_Input');
    const recipient = document.querySelector('#rcbcUSER_NAME_Input');
    const button = document.querySelector('#RadButtonOK');
    if (!visible(method) || !visible(recipient) || !usable(button) || label(button) !== '確定') return null;
    const archive = /^(?:存查)?歸檔(?:\s*[（(](?:未帶憑證|已帶憑證)[）)])?$/.test(clean(method.value));
    const recordsOffice = /^(?:檔管人員|檔案室|檔案管理人員|檔案人員)$/.test(clean(recipient.value));
    if (!archive || !recordsOffice) return { found: true, needsUser: true, wrongRoute: true, clicked: false };

    const pin = document.querySelector('#rtbcPIN_CODE[type="password"]');
    const remembered = Boolean(document.querySelector('#rcbiPIN_Save .rbToggleCheckboxChecked'));
    let needsUser = true;
    if (remembered && usable(pin) && pin.willValidate) {
      // Telerik omits required. Ask native validation for presence without accessing the PIN value.
      const wasRequired = pin.required;
      try {
        if (!wasRequired) pin.required = true;
        needsUser = !pin.validity.valid;
      } finally {
        if (!wasRequired) pin.required = false;
      }
    }
    return { found: true, needsUser, clicked: action === 'submit-transfer' && !needsUser && click(button) };
  }
  return null;
}
