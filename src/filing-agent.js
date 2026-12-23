function filingPageAction(action, payload = {}) {
  const visible = element => !!element && element.getClientRects().length > 0 && !element.disabled && getComputedStyle(element).visibility !== 'hidden';
  const inHelper = element => !!element.closest('#tycg-accessibility-panel');
  const normalize = text => String(text || '').replace(/\s+/g, ' ').trim();
  const archiveRoot = () => [...document.querySelectorAll('dialog, [role="dialog"], .modal, .k-window, form, body')]
    .filter(root => visible(root) && /分類號/.test(root.innerText || '') && /案次號/.test(root.innerText || ''))
    .sort((a,b) => (a.innerText || '').length - (b.innerText || '').length)[0] || null;
  const memoOpen = /決行層級/.test(document.body?.innerText || '') && /檔號/.test(document.body?.innerText || '');
  const archiveFrame = /\/Editor_Doc_FilePath(?:\.aspx)?$/i.test(location.pathname);
  const caseField = archiveFrame && document.getElementById('rtbcCASE_NO');
  const root = archiveFrame ? (visible(caseField) && document.body) : archiveRoot();

  if (['save-draft', 'check-draft-save', 'open-transfer', 'check-transfer'].includes(action)) {
    const editor = document.getElementById('editor1');
    const draftArea = editor?.closest('[id$="RadPane_DocArea"]');
    const draftTag = draftArea?.querySelector('.docShortCut_Tag[id^="DETAIL_"]');
    const transferFrame = [...document.querySelectorAll('iframe[src*="Editor_GDOC_SendNext"]')].find(visible);
    if (action === 'check-transfer') return {ok: !!transferFrame};
    if (!memoOpen || !visible(editor) || !draftTag || !normalize(editor.innerText).includes(payload.proposal)) {
      return {ok:false, error:'找不到這次填入擬辦的便簽。'};
    }
    const save = document.querySelector('[id$="RadToolBar_Editor"] .rtbButton[title="儲存"]');
    const transfer = [...document.querySelectorAll('.rmRootLink')].find(item =>
      visible(item) && normalize(item.querySelector('.rmText')?.innerText) === '傳送' &&
      item.querySelector('img[src$="/Menu_SendNext.png"]'));
    const savedId = /^DETAIL_([1-9]\d*)$/.test(draftTag.id) ? draftTag.id : null;
    const saved = !!savedId && !!transfer && !/未存|未儲存/.test(draftTag.querySelector('.Title')?.innerText || '');
    if (action === 'check-draft-save') return {ok:saved, savedId};
    if (action === 'save-draft' && visible(save)) {
      save.click();
      return {ok:true, didAction:true};
    }
    if (action === 'open-transfer' && saved && savedId === payload.savedId) {
      if (!transferFrame) transfer.click();
      return {ok:true, didAction:true};
    }
    return {ok:false, error:action === 'save-draft' ? '找不到便簽工具列的「儲存」。' : '找不到已儲存便簽的「傳送」。'};
  }

  if (action === 'inspect') {
    const normalizedBody = normalize(document.body?.innerText || '');
    // EDMS renders the label through data-bullet, so innerText only contains the file number.
    const fileNumber = [...document.querySelectorAll('ol[id="檔號"] li[data-bullet]')]
      .find(item => visible(item) && /^檔\s*號\s*[：:]$/.test(normalize(item.getAttribute('data-bullet'))));
    const archiveConfirmed = memoOpen && !root && (fileNumber
      ? /^[０-９0-9]/.test(normalize(fileNumber.innerText))
      : /檔\s*號\s*[：:]\s*[０-９0-9]/.test(normalizedBody));
    return { ok: true, archiveFound: !!root, archiveConfirmed, memoOpen };
  }

  if (action === 'click-sign') {
    if (memoOpen || root) return { ok: true, memoOpen, archiveFound: !!root, didAction: false };
    const controls = [...document.querySelectorAll('button, input[type="button"], input[type="submit"], input[type="image"], a, [role="button"], [onclick], [title], [aria-label], img, span, td, div')]
      .filter(element => visible(element) && !inHelper(element));
    const sign = controls
      .map(element => {
        const label = normalize(element.innerText || element.value || element.getAttribute('aria-label') || element.title || element.alt);
        if (!['簽','簽辦','簽稿','簽核'].includes(label)) return null;
        const target = element.closest('button, a, [role="button"], [onclick], input[type="button"], input[type="submit"], input[type="image"]') || element;
        const priority = /^(BUTTON|A|INPUT)$/.test(target.tagName) || target.getAttribute('role') === 'button' || target.hasAttribute('onclick') ? 1 : 0;
        return { target, priority };
      })
      .filter(Boolean)
      .sort((a,b) => b.priority - a.priority)[0]?.target;
    if (!sign) return { ok: false, error: '目前公文頁找不到可按的「簽」按鈕。' };
    sign.click();
    return { ok: true, didAction: true };
  }

  if (action === 'open-file-number') {
    if (root) return { ok: true, archiveFound: true, didAction: false };
    const panel = document.getElementById('tycg-accessibility-panel');
    const fields = [...document.querySelectorAll('button, a, [role="button"], span, div, td, label')]
      .filter(element => visible(element) && !panel?.contains(element));
    const field = fields.find(element => /^檔號\s*[：:]?$/.test(normalize(element.innerText || element.getAttribute('aria-label') || element.title)));
    if (!field) return { ok: false, memoOpen, error: '簽辦表單已開啟，但找不到檔號欄位。' };
    field.click();
    return { ok: true, didAction: true };
  }

  if (action === 'set-case-number') {
    if (!root) return { ok: false, retry: true, error: '找不到檔號視窗或仍在載入。' };
    const inputs = [...root.querySelectorAll('input:not([type="hidden"]), textarea')].filter(visible);
    const control = caseField || inputs.find(item => {
      const labels = [...(item.labels || [])].map(label => label.innerText).join(' ');
      const parent = item.closest('label')?.innerText || item.parentElement?.innerText || '';
      return /案次號/.test(`${labels} ${item.id} ${item.name} ${item.placeholder} ${parent.slice(0,100)}`);
    }) || inputs.find(item => {
      for (let parent = item.parentElement; parent && parent !== root; parent = parent.parentElement) {
        if (inputs.some(other => other !== item && parent.contains(other))) return false;
        if (/^案次號\s*[：:]?$/.test(normalize(parent.innerText))) return true;
      }
      return false;
    });
    if (!control) return { ok: false, error: '找不到「案次號」欄位。' };
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value')?.set;
    const caseNo = String(payload.caseNo || '');
    const telerikInput = caseField && window.$find?.(caseField.id);
    if (typeof telerikInput?.set_value === 'function') {
      telerikInput.set_value(caseNo);
    } else {
      if (setter) setter.call(control, caseNo); else control.value = caseNo;
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (control.value !== caseNo) return {ok:false, retry:true, error:'案次號尚未填入。'};
    return { ok: true, didAction: true };
  }

  if (action === 'set-second-level') {
    const phase = payload.phase || 'open';
    const candidates = [...document.querySelectorAll('button, a, input[type="button"], [role], [onclick], span, li, div, td')]
      .filter(item => visible(item) && !inHelper(item));
    const label = item => normalize(item.innerText || item.value || item.getAttribute('aria-label')).replace(/\s/g, '');
    const pick = (items, pattern) => {
      const matches = items.filter(item => pattern.test(label(item)));
      return matches.find(item => item.matches('button, a, input, [role="button"], [role="option"], [onclick]'))
        || matches.find(item => !matches.some(child => child !== item && item.contains(child)));
    };
    const level = {1:'一', 2:'二', 3:'三', 4:'四'}[payload.level] ? Number(payload.level) : 2;
    const levelName = '一二三四'[level - 1];
    const digits = `[${levelName}${level}${'１２３４'[level - 1]}]`;
    const wanted = new RegExp(`^(?:第)?${digits}層(?:決行)?$`);
    const appliedText = new RegExp(`第\\s*${digits}\\s*層\\s*決行`);
    const anyLevel = /^(?:第)?[一二三四1234１２３４]層(?:決行)?$/;
    let dialog = null;
    let done = null;
    for (const item of candidates.filter(item => label(item) === '完成').reverse()) {
      const container = item.closest('[role="dialog"], dialog, .modal, .k-window');
      for (let parent = item.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (/決行層級/.test(parent.innerText) && !/擬辦方式編輯區/.test(parent.innerText)) {
          dialog = parent;
          done = pick(candidates.filter(button => dialog.contains(button)), /^完成$/);
          break;
        }
        if (parent === container) break;
      }
      if (dialog) break;
    }
    const wait = (error, nextPhase) => ({ok:false, retry:true, error, nextPhase});
    const summary = document.getElementById('decisivenss');
    const applied = () => summary
      ? visible(summary) && appliedText.test(summary.innerText)
      : memoOpen && appliedText.test(document.body.innerText);
    if (phase === 'verify') {
      if (!dialog && applied()) return {ok:true, didAction:true};
      return wait(`便簽尚未顯示第${levelName}層決行。`);
    }
    if (!dialog) {
      if (phase === 'open' && applied()) return {ok:true, didAction:true};
      const entry = phase === 'open' && memoOpen && (document.getElementById('prom_decisivenss') || pick(candidates, /^決行層級$/));
      if (!entry) return wait('找不到決行層級視窗。');
      entry.click();
      return wait('等待決行層級視窗開啟。', 'select');
    }

    const widget = dialog.querySelector('#decisionSelector-button');
    if (widget) {
      const select = dialog.querySelector('select#decisionSelector');
      const option = [...(select?.options || [])].find(item => !item.disabled && wanted.test(label(item)));
      if (!option) return wait(`找不到可設定的第${levelName}層決行選項。`);

      // Use the widget's keyboard navigation so it runs its own change handlers.
      const key = (name, keyCode) => {
        const event = new KeyboardEvent('keydown', {key:name, keyCode, which:keyCode, bubbles:true, cancelable:true});
        widget.dispatchEvent(event);
      };
      if (select.value !== option.value) {
        if (widget.getAttribute('aria-expanded') !== 'true') key(' ', 32);
        if (widget.getAttribute('aria-expanded') !== 'true') return wait('無法展開決行選單。');
        key('Home', 36);
        for (let i = 0; i < option.index; i++) key('ArrowDown', 40);
        key('Enter', 13);
      } else if (widget.getAttribute('aria-expanded') === 'true') {
        key('Escape', 27);
      }
      const displayed = widget.querySelector('.ui-selectmenu-text');
      if (select.value !== option.value || !displayed || !wanted.test(label(displayed))) {
        return wait(`決行選單尚未切換到第${levelName}層。`);
      }
      done.click();
      return wait('等待便簽套用決行層級。', 'verify');
    }

    const select = [...dialog.querySelectorAll('select')].find(item => visible(item) && [...item.options].some(option => wanted.test(option.text.replace(/\s/g, ''))));
    if (select) {
      const option = [...select.options].find(item => wanted.test(item.text.replace(/\s/g, '')));
      select.value = option.value;
      select.dispatchEvent(new Event('input', {bubbles:true}));
      select.dispatchEvent(new Event('change', {bubbles:true}));
      if (select.value !== option.value) return wait(`第${levelName}層決行未被選取。`);
    } else {
      const local = candidates.filter(item => dialog.contains(item));
      const options = candidates.filter(item => item.matches('li, [role="option"]') || item.closest('[role="listbox"], ul, .menu, .dropdown-menu'));
      const choice = phase === 'options' && pick(options, wanted);
      const combo = local.find(item => item.matches('[role="combobox"], [aria-haspopup="listbox"], .k-dropdown, .ui.selection.dropdown, .select2-selection')) || pick(local, anyLevel);
      if (choice) {
        choice.click();
        return wait(`等待下拉選單顯示第${levelName}層決行。`, 'selected');
      }
      if (!combo) return wait('找不到決行層級下拉選單。');
      const displayedLevel = pick([combo, ...local.filter(item => combo.contains(item))], anyLevel);
      if (!displayedLevel || !wanted.test(label(displayedLevel))) {
        if (phase === 'options' || phase === 'selected') return wait(`下拉選單尚未選到第${levelName}層決行。`);
        combo.click();
        return wait(`等候第${levelName}層決行選項出現。`, 'options');
      }
    }
    done.click();
    return wait('等待便簽套用決行層級。', 'verify');
  }

  if (action === 'skip-meeting') {
    const controls = [...document.querySelectorAll('input[type="radio"], input[type="checkbox"], button, [role="radio"]')].filter(visible);
    const control = controls.find(item => /免會辦|不會辦|無需會辦|不需會辦/.test(`${item.innerText || item.value || ''} ${[...(item.labels || [])].map(label => label.innerText).join(' ')}`));
    if (!control) return { ok: true, handled: true, didAction: false };
    if (!control.checked) control.click();
    return { ok: true, didAction: true };
  }

  return { ok: false, error: `未知簽辦動作：${action}` };
}

async function saveAndOpenFilingTransfer(run, delay, proposal) {
  const save = await run('save-draft', {proposal});
  if (!save?.ok) return save;
  await delay(750);
  let state;
  for (let attempt = 0; attempt < 40; attempt++) {
    state = await run('check-draft-save', {proposal});
    if (state?.ok && state.savedId) break;
    await delay(300);
  }
  if (!state?.ok || !state.savedId) return {ok:false, error:'尚未確認便簽已儲存。'};
  const open = await run('open-transfer', {proposal, savedId:state.savedId});
  if (!open?.ok) return open;
  for (let attempt = 0; attempt < 30; attempt++) {
    if ((await run('check-transfer', {}))?.ok) return {ok:true};
    await delay(300);
  }
  return {ok:false, error:'便簽已儲存，但找不到線上簽核傳送視窗。'};
}
