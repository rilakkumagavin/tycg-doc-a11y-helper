const PANEL_ID = "tycg-accessibility-panel";
const STATUS_ID = "tycg-accessibility-status";
const EXTENSION_VERSION = "0.10.49";
const STALE_PAGE_TEXT = "公文助手已更新，這個頁面仍在使用舊版。請先儲存尚未存檔的便簽，再按 F5 重新整理頁面。";
const LOADED_EXTENSION_ID = typeof chrome === "undefined" ? undefined : chrome.runtime?.id;
const DEFAULT_PROPOSAL_PHRASES = ['校內公告後文存。','公告周知後文存。','轉知所屬教師參酌辦理。','請相關處室依權責辦理。','依來文說明辦理。','擬予備查。','陳核後文存。'];
let selectedDirectoryHandle = null;
let selectedNativeFolder = "";
const attachmentWaiters = new Map();
let attachmentDownloadRunning = false;
let activeArchiveDirectoryHandle = null;
let rootFolderReady = Promise.resolve();

const panelIcons = {
  sign: '<path d="m3 17 3 1 12-12-3-3L3 15zm10-12 3 3M3 21h18"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  website: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M6 6.5h.1m3 0h.1"/>',
  calendar: '<rect x="3" y="6" width="18" height="15" rx="2"/><path d="M8 3v6m8-6v6M3 11h18M8 15h.1m4 0h.1m4 0h.1M8 18h.1m4 0h.1"/>',
  html: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18"/>',
  monica: '<rect x="4" y="7" width="16" height="13" rx="4"/><path d="M12 3v4M2 12v4m20-4v4M8 13h.1m8 0h.1m-7 4h6"/>',
  merge: '<path d="M8 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3m8-18h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3M12 7v10m-3-3 3 3 3-3"/>'
};

function panelIcon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${panelIcons[name]}</svg>`;
}

init();

function init() {
  if (!isLikelyDocumentFrame()) return;
  if (isNarrowManagerFrame()) return;
  if (document.getElementById(PANEL_ID)) return;

  const panel = document.createElement("section");
  panel.id = PANEL_ID;
  panel.innerHTML = `
    <details class="tycg-a11y-panel-details" open>
    <summary>公文助手 <span class="tycg-a11y-version">v${EXTENSION_VERSION} · 收合／展開</span></summary>
    <p id="tycg-a11y-update" hidden><a target="_blank" rel="noopener noreferrer"></a></p>
    <div class="tycg-a11y-panel-body">
    <details id="tycg-folder-section" open>
      <summary><span class="tycg-folder-label">存檔</span><span id="tycg-folder-summary">尚未選擇資料夾</span></summary>
      <div class="tycg-folder-body">
        <label for="tycg-a11y-path">公文資料夾</label>
        <input id="tycg-a11y-path" type="text" placeholder="尚未選擇資料夾" aria-describedby="tycg-a11y-path-help">
        <div class="tycg-a11y-row tycg-a11y-path-actions">
          <button type="button" id="tycg-a11y-folder">選擇公文存檔資料夾</button>
          <button type="button" id="tycg-a11y-apply-path">套用路徑</button>
        </div>
        <small id="tycg-a11y-path-help" class="tycg-a11y-path-help">選好資料夾會自動儲存。手動貼上路徑後，再按「套用路徑」。</small>
      </div>
    </details>
    <label for="tycg-proposal-choice">擬辦文字</label>
    <div class="tycg-a11y-row tycg-a11y-proposal-actions">
      <select id="tycg-proposal-choice"></select>
      <button type="button" id="tycg-proposal-edit" aria-expanded="false" aria-controls="tycg-proposal-editor">編輯擬辦</button>
    </div>
    <div id="tycg-proposal-editor" hidden>
      <label for="tycg-proposal-text">本次擬辦文字</label>
      <input id="tycg-proposal-text" type="text" maxlength="500" value="校內公告後文存。">
      <button type="button" id="tycg-a11y-proposal">填入便簽</button>
    </div>
    <div class="tycg-a11y-row tycg-a11y-main-actions">
      <button type="button" id="tycg-a11y-file">${panelIcon('sign')}<span>一鍵簽辦</span></button>
      <button type="button" id="tycg-a11y-all">${panelIcon('download')}<span>一鍵下載</span></button>
      <button type="button" id="tycg-a11y-announcement">${panelIcon('website')}<span>公告到學校網站</span></button>
      <button type="button" id="tycg-a11y-calendar">${panelIcon('calendar')}<span>加入 Google 行事曆</span></button>
    </div>
    <details id="tycg-proposal-manager">
      <summary>新增／編輯常用公文用語</summary>
      <label for="tycg-proposal-phrases">常用用語清單（每行一筆）</label>
      <textarea id="tycg-proposal-phrases" rows="7" maxlength="51000"></textarea>
      <small>新增一行可加入用語；修改或刪除該行後按儲存。最多 100 筆，每筆 500 字。</small>
      <button type="button" id="tycg-proposal-add">將本次文字加入清單</button>
      <button type="button" id="tycg-proposal-save">儲存常用用語</button>
    </details>
    <div id="${STATUS_ID}" aria-live="polite"></div>
    <div class="tycg-a11y-row tycg-a11y-extra-actions">
      <button type="button" id="tycg-a11y-leave-pdf">${panelIcon('merge')}<span>合併本文與批核紀錄</span></button>
      <button type="button" id="tycg-a11y-copy">${panelIcon('html')}<span>產生公告 HTML</span></button>
      <button type="button" id="tycg-a11y-monica">${panelIcon('monica')}<span>開 Monica 處理</span></button>
    </div>
    <footer class="tycg-a11y-developer" aria-label="開發者資訊">
      <button type="button" id="tycg-a11y-panel-options">面板顯示設定</button>
      <span class="tycg-a11y-school">青溪國小 <span lang="en">Qingxi Elementary School</span></span>
      <span class="tycg-a11y-credit">設計・開發 <span aria-hidden="true">｜</span> <span class="tycg-a11y-author" lang="en">Gavin Huang</span></span>
    </footer>
    </div>
    </details>
  `;
  document.documentElement.append(panel);
  // Never reload here: the page may hold an unsaved draft.
  panel.addEventListener('click', event => {
    if (!event.target.closest('button') || !isPageStale()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    setStatus(STALE_PAGE_TEXT);
  }, true);
  keepShortcutsOffPanel(panel);
  const optionalButtons = {
    schoolSite: panel.querySelector('#tycg-a11y-announcement'),
    leavePdf: panel.querySelector('#tycg-a11y-leave-pdf'),
    html: panel.querySelector('#tycg-a11y-copy'),
    monica: panel.querySelector('#tycg-a11y-monica')
  };
  const extraActions = panel.querySelector('.tycg-a11y-extra-actions');
  function setPanelVisibility(visible = {}) {
    for (const [key, button] of Object.entries(optionalButtons)) button.hidden = visible?.[key] === false;
    extraActions.hidden = optionalButtons.leavePdf.hidden && optionalButtons.html.hidden && optionalButtons.monica.hidden;
  }
  chrome.storage.sync?.get({ panelVisibility: {} })
    .then(options => setPanelVisibility(options.panelVisibility)).catch(() => {});
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area === 'sync' && changes.panelVisibility) setPanelVisibility(changes.panelVisibility.newValue);
  });
  panel.querySelector('#tycg-a11y-panel-options').addEventListener('click', async () => {
    const result = await sendMessage({ type: 'OPEN_PANEL_OPTIONS' }).catch(() => null);
    if (!result?.ok) setStatus('請從公文助手的擴充功能選單開啟設定。');
  });
  rootFolderReady = restoreRootFolder();
  loadProposalPhrases();

  document
    .getElementById("tycg-a11y-apply-path")
    .addEventListener("click", applyManualSavePath);
  document
    .getElementById("tycg-a11y-folder")
    .addEventListener("click", chooseSaveDirectory);
  document
    .getElementById("tycg-a11y-all")
    .addEventListener("click", downloadDocumentAndAttachments);
  document.getElementById("tycg-a11y-file").addEventListener("click", runOneClickFiling);
  document
    .getElementById("tycg-a11y-copy")
    .addEventListener("click", copyAccessibleFragment);
  document
    .getElementById("tycg-a11y-monica")
    .addEventListener("click", openMonicaChatWithDocument);
  sendMessage({type:'CHECK_QINGXI_VERSION'}).then(result => {
    if (!result?.available) return;
    const notice = document.getElementById('tycg-a11y-update');
    const link = notice?.querySelector('a');
    if (!link) return;
    link.href = result.url;
    link.textContent = `有新版 v${result.latest}，前往下載`;
    notice.hidden = false;
  }).catch(() => {});
  document.getElementById('tycg-a11y-leave-pdf').addEventListener('click', mergeLeaveDocumentPdf);
  document.getElementById('tycg-a11y-announcement').addEventListener('click', async () => {
    try {
      // The window asks for the download itself; only the folder choice needs this click.
      if (!attachmentDownloadRunning) await ensureArchiveFolder().catch(error => setStatus(`存檔資料夾無法使用：${error.message}`));
      const data = collectDocumentData();
      showIntegratedAnnouncement(buildAnnouncementDraft(data, buildAccessibleFragment(data)));
    } catch (error) { setStatus(`公告開啟失敗：${error.message}`); }
  });
  document.getElementById('tycg-a11y-calendar').addEventListener('click', () => {
    showCalendarReminder(collectDocumentData());
  });
  document.getElementById('tycg-proposal-choice').addEventListener('change', event => {
    document.getElementById('tycg-proposal-text').value = event.target.value;
  });
  document.getElementById('tycg-proposal-edit').addEventListener('click', event => {
    const editor = document.getElementById('tycg-proposal-editor');
    editor.hidden = !editor.hidden;
    event.currentTarget.setAttribute('aria-expanded', String(!editor.hidden));
    if (!editor.hidden) document.getElementById('tycg-proposal-text').focus();
  });
  document.getElementById('tycg-proposal-save').addEventListener('click', saveProposalPhrases);
  document.getElementById('tycg-proposal-add').addEventListener('click', () => {
    const text=document.getElementById('tycg-proposal-text').value.trim();
    if(!text) {setStatus('請先輸入本次擬辦文字。');return;}
    const area=document.getElementById('tycg-proposal-phrases');
    const phrases=area.value.split('\n').map(line=>line.trim()).filter(Boolean);
    if(!phrases.includes(text)) area.value=[...phrases,text].join('\n');
    saveProposalPhrases();
  });
  document.getElementById('tycg-a11y-proposal').addEventListener('click', async () => {
    try {
      const text=document.getElementById('tycg-proposal-text').value.trim();
      if(!text) throw new Error('請輸入本次擬辦文字。');
      const result = await sendMessage({type:'FILL_ANNOUNCEMENT_PROPOSAL',text});
      if(result?.ok) setStatus(result.already ? `擬辦已有「${text}」，未重複填入。` : `已填入擬辦「一、${text}」；請確認後儲存便簽。`);
      else { const copied=await copyText(text); setStatus(`${result?.error || '填入失敗'} ${copied?'已複製':'請手動輸入'}「${text}」`); }
    } catch(error) { setStatus(`擬辦填入失敗：${error.message}`); }
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === "MONICA_RESULT") {
      showAnnouncementHtml(message.html);
      setStatus("已取回 Monica HTML，請核對內容後複製。");
      sendResponse({ok:true});
      return false;
    }
    if (message?.type === "WRITE_VIEWER_URL") {
      writeViewerUrlToSelectedDirectory(message.payload).then(sendResponse);
      return true;
    }
    if (message?.type === "WRITE_FILE_BYTES") {
      writeBase64FileToSelectedDirectory(message.payload).then(sendResponse);
      return true;
    }
    if (message?.type === "VIEWER_WRITE_FAILED") {
      setStatus(`無法直接存取附件本體：${message.payload.filename}。請在新開的 PDF 檢視器按下載。`);
      sendResponse({ ok: true });
      return true;
    }
    if (message?.type === "ATTACHMENT_CAPTURE_STARTED") {
      attachmentWaiters.get(message.payload.filename)?.extend(180000);
      sendResponse({ ok: true });
      return true;
    }
    if (message?.type === "ATTACHMENT_CAPTURE_DONE") {
      resolveAttachmentWaiter(message.payload);
      sendResponse({ ok: true });
      return true;
    }
    if (message?.type === "MOVE_FILE_DONE") {
      resolveAttachmentWaiter(message.payload);
      sendResponse({ ok: true });
      return true;
    }
    return false;
  });
}

// EDMS floats its 來文／PDF／附件 shortcuts in the parent page, above this frame,
// so no z-index here can cover them. Hide only the ones the panel overlaps.
function keepShortcutsOffPanel(panel) {
  let frame, host;
  try { frame = window.frameElement; host = frame?.ownerDocument; } catch { return; }
  if (!host) return;
  const areas = () => host.querySelectorAll('[id$="EDocShortCutArea"], [id$="EDocAttShortCutArea"]');
  const update = () => {
    const origin = frame.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    const left = origin.left + box.left, right = origin.left + box.right;
    const top = origin.top + box.top, bottom = origin.top + box.bottom;
    for (const area of areas()) {
      const overlaps = [area, ...area.querySelectorAll('*')].some(node => {
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 &&
          rect.left < right && rect.right > left && rect.top < bottom && rect.bottom > top;
      });
      area.style.visibility = overlaps ? 'hidden' : '';
    }
  };
  // The page moves and redraws these shortcuts without notifying this frame.
  const timer = setInterval(update, 1000);
  new ResizeObserver(update).observe(panel);
  window.addEventListener('pagehide', () => {
    clearInterval(timer);
    for (const area of areas()) area.style.visibility = '';
  }, { once: true });
  update();
}

function renderProposalPhrases(phrases) {
  const select=document.getElementById('tycg-proposal-choice');
  const previous=select.value;
  select.replaceChildren();
  for(const phrase of phrases) {
    const option=document.createElement('option');option.value=phrase;option.textContent=phrase;select.append(option);
  }
  const input=document.getElementById('tycg-proposal-text');
  const text=input.value.trim();
  if(phrases.includes(text)) select.value=text;
  else if(phrases.includes(previous)) select.value=previous;
  // The removed phrase must not stay behind as the text that gets filled in.
  else if(text===previous) input.value=select.value;
  document.getElementById('tycg-proposal-phrases').value=phrases.join('\n');
}

async function runOneClickFiling() {
  const button = document.getElementById('tycg-a11y-file');
  if (button?.disabled) return;
  button.disabled = true;
  try {
    const data = collectDocumentData();
    if (!data.subject) throw new Error('讀不到公文主旨，已停止。');
    let state = await sendFilingAction('inspect', {subject:data.subject});
    if (!state?.ok) throw new Error(state?.error || '公文頁面框架沒有回應。');
    const options = await sendMessage({type:'GET_OPTIONS'}).catch(() => null);
    const level = /^[1-4]$/.test(options?.filingLevel) ? options.filingLevel : '2';
    const caseNo = /^\d{1,6}$/.test(options?.filingCaseNo) ? options.filingCaseNo : '1';
    const levelName = `第${'一二三四'[level - 1]}層決行`;
    if (!state.archiveFound && !state.memoOpen) {
      setStatus('正在跨框架開啟簽辦表單…');
      const opened = await sendFilingAction('click-sign');
      if (!opened?.ok) throw new Error(opened?.error || '找不到「簽」按鈕。');
      state = await waitForFilingState(data.subject, item => item.memoOpen || item.archiveFound, 12000);
      if (!state) throw new Error('簽辦表單未出現，請確認公文系統已開啟簽辦。');
    }

    if (!state.archiveFound) {
      setStatus(`正在設定${levelName}…`);
      const decision = await setDecisionLevelWithRetry(level);
      if (!decision?.ok) throw new Error(decision?.error || `${levelName}未套用。`);
      await sendFilingAction('skip-meeting');
      state = await sendFilingAction('inspect', {subject:data.subject});
      if (!state?.ok) throw new Error(state?.error || '公文頁面框架沒有回應。');
    }

    const alreadyChosen = !state.archiveFound && state.archiveConfirmed;
    if (!state.archiveFound && !alreadyChosen) {
      setStatus('簽辦表單已開啟，正在跨框架讀取檔號分類表…');
      const opened = await sendFilingAction('open-file-number');
      if (!opened?.ok) throw new Error(opened?.error || '找不到檔號欄位。');
      state = await waitForFilingState(data.subject, item => item.archiveFound, 10000);
      if (!state) throw new Error('檔號分類視窗未出現，請檢查簽辦表單。');
    }

    if (alreadyChosen) setStatus('檔號已選好，沿用目前的檔號，正在填入擬辦…');
    else {
      let caseResult;
      for (let attempt = 0; attempt < 30; attempt++) {
        caseResult = await sendFilingAction('set-case-number', {caseNo});
        if (caseResult?.ok || !caseResult?.retry) break;
        await delay(300);
      }
      if (!caseResult?.ok) throw new Error(caseResult?.error || '無法填入案次號。');
      setStatus(`案次號已填入 ${caseNo}。請自行選擇分類號並按「確定」；確認後我會接續填入擬辦及設定${levelName}。`);
      await waitForArchiveChoice(data.subject);
      setStatus(`檔號視窗已關閉。正在填入擬辦並設定${levelName}…`);
      await delay(900);
    }

    const proposal = document.getElementById('tycg-proposal-text')?.value.trim();
    if (!proposal) throw new Error('擬辦文字空白；請手動補填。');
    const proposalResult = await sendMessage({type:'FILL_ANNOUNCEMENT_PROPOSAL', text:proposal});
    if (!proposalResult?.ok) throw new Error(`擬辦未能自動填入（${proposalResult?.error || '找不到便簽編輯區'}）。`);

    const decision = await setDecisionLevelWithRetry(level);
    if (!decision?.ok) throw new Error(`擬辦已填入。${decision?.error || `${levelName}未套用。`}`);
    await sendFilingAction('skip-meeting');
    setStatus('擬辦已填入。正在儲存便簽並開啟傳送畫面…');
    const transfer = await sendMessage({type:'SAVE_AND_OPEN_FILING_TRANSFER', proposal});
    if (!transfer?.ok) throw new Error(transfer?.error || '無法開啟傳送畫面。');
    setStatus('完成簽辦：便簽已儲存，線上簽核傳送畫面已開啟。請確認後自行送出。');
  } catch (error) {
    setStatus(`一鍵簽辦已停止：${error.message}`);
  } finally {
    button.disabled = false;
  }
}

async function sendFilingAction(action, payload={}) {
  return sendMessage({type:'ONE_CLICK_FILING_ACTION',action,payload});
}

async function setDecisionLevelWithRetry(level) {
  let result;
  let phase = 'open';
  for(let attempt=0;attempt<24;attempt++) {
    result=await sendFilingAction('set-second-level', {phase, level});
    if (result?.nextPhase) phase = result.nextPhase;
    if(result?.ok || !result?.retry) return result;
    await delay(250);
  }
  return result;
}

async function waitForFilingState(subject, predicate, timeout) {
  const started=Date.now();
  while(Date.now()-started<timeout) {
    const state=await sendFilingAction('inspect',{subject});
    if(state?.ok && predicate(state)) return state;
    await delay(300);
  }
  return null;
}

// Choosing a category can take a while; closing the window without one ends the wait.
async function waitForArchiveChoice(subject, timeout = 600000, closedGrace = 6000) {
  const started = Date.now();
  let closedSince = 0;
  while (Date.now() - started < timeout) {
    const state = await sendFilingAction('inspect', {subject});
    if (state?.ok && !state.archiveFound && state.archiveConfirmed) return;
    if (!state?.ok || state.archiveFound) closedSince = 0;
    else {
      closedSince ||= Date.now();
      if (Date.now() - closedSince >= closedGrace) {
        throw new Error('檔號視窗已關閉，但尚未選好分類號。請重新按「一鍵簽辦」。');
      }
    }
    await delay(500);
  }
  throw new Error('等候您選擇分類號並按「確定」逾時，請重新按「一鍵簽辦」。');
}

function delay(ms) { return new Promise(resolve=>setTimeout(resolve,ms)); }

async function loadProposalPhrases() {
  renderProposalPhrases(DEFAULT_PROPOSAL_PHRASES);
  try {
    const stored=await chrome.storage.local.get('proposalPhrases');
    if(Array.isArray(stored.proposalPhrases)) {
      renderProposalPhrases(stored.proposalPhrases.filter(p=>typeof p==='string' && p.trim() && p.length<=500));
      document.getElementById('tycg-proposal-text').value=document.getElementById('tycg-proposal-choice').value;
    }
  } catch(error) {setStatus(`常用用語讀取失敗：${error.message}`);}
}
async function saveProposalPhrases() {
  try {
    const phrases=[...new Set(document.getElementById('tycg-proposal-phrases').value.split('\n').map(line=>line.trim()).filter(Boolean))];
    if(phrases.length>100 || phrases.some(p=>p.length>500)) throw new Error('最多 100 筆用語，每筆不得超過 500 字。');
    await chrome.storage.local.set({proposalPhrases:phrases});
    renderProposalPhrases(phrases);
    setStatus(`已儲存 ${phrases.length} 筆常用用語，下次開啟公文會沿用。`);
  } catch(error) {setStatus(`常用用語儲存失敗：${error.message}`);}
}

function syncFolderSummary(path, collapse = false) {
  const summary = document.getElementById("tycg-folder-summary");
  if (summary) {
    summary.textContent = path || "尚未選擇資料夾";
    summary.title = path || "";
  }
  const section = document.getElementById("tycg-folder-section");
  if (section && collapse && path) section.open = false;
}

const IDB_NAME = "qingxi-doc-helper-db";
const IDB_STORE = "handles";
const IDB_ROOT_KEY = "archiveRootHandle";

function openHandleDb() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveDirectoryHandleToIdb(handle) {
  const db = await openHandleDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(handle, IDB_ROOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function loadDirectoryHandleFromIdb() {
  const db = await openHandleDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(IDB_ROOT_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function clearDirectoryHandleFromIdb() {
  const db = await openHandleDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete(IDB_ROOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function ensureDirectoryHandlePermission(handle = selectedDirectoryHandle) {
  if (!handle) return false;
  try {
    if (typeof handle.queryPermission === "function") {
      const current = await handle.queryPermission({ mode: "readwrite" });
      if (current === "granted") return true;
    }
    if (typeof handle.requestPermission === "function") {
      const granted = await handle.requestPermission({ mode: "readwrite" });
      return granted === "granted";
    }
    return true;
  } catch {
    return false;
  }
}

async function restoreRootFolder() {
  try {
    const saved = await chrome.storage.local.get("archiveRootFolder");
    if (!selectedNativeFolder && saved.archiveRootFolder) {
      selectedNativeFolder = saved.archiveRootFolder;
      document.getElementById("tycg-a11y-path").value = selectedNativeFolder;
      syncFolderSummary(selectedNativeFolder, true);
      return;
    }
    if (!selectedNativeFolder && !selectedDirectoryHandle) {
      const handle = await loadDirectoryHandleFromIdb();
      if (handle && handle.name) {
        selectedDirectoryHandle = handle;
        const input = document.getElementById("tycg-a11y-path");
        if (input) input.value = handle.name;
        syncFolderSummary(`${handle.name}（瀏覽器存檔）`, true);
      }
    }
  } catch (error) {
    setStatus(`根資料夾設定讀取失敗：${error.message}`);
  }
}

async function setRootFolder(path) {
  const root = path.trim().replace(/^"|"$/g, "").replace(/\//g, "\\");
  if (!/^(?:[a-z]:\\|\\\\[^\\]+\\[^\\]+)/i.test(root)) {
    throw new Error("請使用完整 Windows 路徑，例如 D:\\公文");
  }
  await chrome.storage.local.set({ archiveRootFolder: root });
  await clearDirectoryHandleFromIdb();
  selectedNativeFolder = root;
  selectedDirectoryHandle = null;
  document.getElementById("tycg-a11y-path").value = root;
  syncFolderSummary(root, true);
  setStatus(`已設定根資料夾：${root}`);
}

async function applyManualSavePath() {
  if (attachmentDownloadRunning) return;
  const input = document.getElementById("tycg-a11y-path");
  const path = input.value.trim();

  if (!path) {
    setStatus("請先貼上存檔資料夾路徑。");
    return;
  }

  try {
    await setRootFolder(path);
  } catch (error) {
    setStatus(`設定失敗：${error.message}`);
  }
}

async function convertAndDownload() {
  return runArchiveAction("document");
}

async function saveDocument(context, { copy = true } = {}) {
  setStatus("正在擷取公文內容...");
  const { options, documentData, nativeFolder } = context;
  const fragment = buildAccessibleFragment(documentData);
  const html = buildAccessibleHtml(documentData, fragment);
  const filename = `${documentData.documentNo || "公文"}${options.htmlSuffix || "_無障礙"}.html`;
  const copied = !copy || await copyText(fragment);

  if (nativeFolder) {
    const result = await sendMessage({
      type: "HELPER_WRITE_TEXT_FILE",
      payload: {
        targetFolder: nativeFolder,
        filename,
        content: html
      }
    });
    if (!result.ok) {
      setStatus(`公文寫入失敗：${result.error}`);
      return result;
    }
    setStatus(copied ? `已存檔並複製：${filename}` : `已存檔：${filename}，但剪貼簿寫入失敗`);
    return result;
  }

  if (selectedDirectoryHandle) {
    const written = await writeTextFileToSelectedDirectory(filename, html);
    if (!written.ok) {
      setStatus(`公文寫入失敗：${written.error}`);
      return written;
    }
    setStatus(copied ? `已存檔並複製：${filename}` : `已存檔：${filename}，但剪貼簿寫入失敗`);
    return written;
  }

  const result = await sendMessage({
    type: "DOWNLOAD_TEXT_FILE",
    payload: {
      filename,
      content: html,
      mimeType: "text/html;charset=utf-8"
    }
  });

  if (!result.ok) {
    setStatus(`下載失敗：${result.error}`);
    return result;
  }

  setStatus(copied ? `已下載並複製：${filename}` : `已下載：${filename}，但剪貼簿寫入失敗`);
  return result;
}

async function chooseSaveDirectory() {
  const button = document.getElementById('tycg-a11y-folder');
  const request = {type:'HELPER_SELECT_FOLDER'};
  if (button.getAttribute('aria-busy') === 'true') {
    await sendMessage(request).catch(() => {});
    return;
  }
  button.setAttribute('aria-busy', 'true');
  try {
    setStatus('正在開啟資料夾選擇視窗。若未看到，請再按一次「選擇公文存檔資料夾」。');
    let result = await sendMessage(request);
    if (result?.ok && result.ticket) {
      request.ticket = result.ticket;
      const deadline = Date.now() + 250000;
      do {
        await delay(750);
        result = await sendMessage(request);
      } while (result?.pending && Date.now() < deadline);
    }
    if (result?.ok && result.path) {
      await setRootFolder(result.path);
    } else if (result?.canceled) {
      setStatus('已取消選取資料夾。');
    } else if (typeof window.showDirectoryPicker === 'function') {
      try {
        const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
        selectedDirectoryHandle = handle;
        selectedNativeFolder = '';
        await saveDirectoryHandleToIdb(handle);
        // A remembered disk path would take precedence over this choice next time.
        await chrome.storage.local.remove('archiveRootFolder');
        document.getElementById('tycg-a11y-path').value = handle.name;
        syncFolderSummary(`${handle.name}（瀏覽器存檔）`, true);
        setStatus(`已記住瀏覽器存檔資料夾：${handle.name}（下次開啟公文會自動沿用；若要使用完整磁碟路徑，請啟動本機助手，或直接貼上完整路徑後按「套用路徑」）。`);
      } catch (pickerError) {
        if (pickerError?.name === 'AbortError') setStatus('已取消選取資料夾。');
        else throw new Error(result?.error || pickerError.message);
      }
    } else {
      throw new Error(result?.error || '選取逾時，請關閉資料夾視窗後重試。');
    }
  } catch (error) {
    setStatus(`選擇存檔位置失敗：${error.message}`);
  } finally {
    button.removeAttribute('aria-busy');
  }
}

async function downloadDocumentAndAttachments() {
  return runArchiveAction("all");
}

function buildArchiveFolderName(data, date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type).value;
  const day = `${Number(get("year")) - 1911}${get("month")}${get("day")}`;
  const subject = String(data.subject || "").replace(/\s+/g, " ").trim() || `公文${data.documentNo || "未命名"}`;
  const safeSubject = subject.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/g, "");
  // Keep room for attachment names within common Windows path limits.
  const suffix = data.documentNo ? `_${data.documentNo}` : "";
  const title = safeSubject.slice(0, 80 - suffix.length).replace(/[. ]+$/g, "") + suffix;
  return `${day}-${title || "公文"}`;
}

// Folders are named <民國日期>-<主旨>_<文號>. 文號 alone can repeat between agencies.
function archiveFolderTail(folderName) {
  return folderName.replace(/^\d{7}-/, "");
}

async function findBrowserArchiveFolder(data) {
  if (!data.documentNo || typeof selectedDirectoryHandle?.entries !== "function") return null;
  const tail = archiveFolderTail(buildArchiveFolderName(data));
  let newest = null, newestName = "";
  for await (const [name, handle] of selectedDirectoryHandle.entries()) {
    if (handle.kind === "directory" && /^\d{7}-/.test(name) && archiveFolderTail(name) === tail && name > newestName) {
      newest = handle;
      newestName = name;
    }
  }
  return newest;
}

async function prepareArchiveContext() {
  const documentData = collectDocumentData();
  const options = await sendMessage({ type: "GET_OPTIONS" });
  let folderName = buildArchiveFolderName(documentData);
  let nativeFolder = "", directoryHandle = null;
  if (selectedNativeFolder) {
    const rootFolder = selectedNativeFolder.replace(/[\\/]+$/g, "");
    const existing = documentData.documentNo ? await sendMessage({
      type: "HELPER_FIND_FOLDER",
      payload: { rootFolder, documentNo: documentData.documentNo, folderTail: archiveFolderTail(folderName) }
    }).catch(() => null) : null;
    nativeFolder = existing?.folder || `${rootFolder}\\${folderName}`;
    folderName = nativeFolder.split("\\").pop();
  }
  if (selectedDirectoryHandle) {
    directoryHandle = await findBrowserArchiveFolder(documentData)
      || await selectedDirectoryHandle.getDirectoryHandle(folderName, { create: true });
    folderName = directoryHandle.name || folderName;
  }
  return { documentData, options, folderName, nativeFolder, directoryHandle };
}

// Returns false when no folder was chosen. May open a picker, so call it right after a click.
async function ensureArchiveFolder() {
  await rootFolderReady;
  if (!selectedNativeFolder && selectedDirectoryHandle) {
    const granted = await ensureDirectoryHandlePermission(selectedDirectoryHandle);
    if (!granted) {
      selectedDirectoryHandle = null;
      await chooseSaveDirectory();
      if (!selectedDirectoryHandle && !selectedNativeFolder) return false;
    }
  }
  if (!selectedDirectoryHandle && !selectedNativeFolder) {
    await chooseSaveDirectory();
    if (!selectedDirectoryHandle && !selectedNativeFolder) return false;
  }
  if (selectedNativeFolder) {
    const helperReady = await sendMessage({ type: "HELPER_PING" });
    if (!helperReady.ok) {
      const savedHandle = await loadDirectoryHandleFromIdb();
      if (savedHandle && await ensureDirectoryHandlePermission(savedHandle)) {
        selectedDirectoryHandle = savedHandle;
        selectedNativeFolder = '';
        document.getElementById('tycg-a11y-path').value = savedHandle.name;
        syncFolderSummary(`${savedHandle.name}（瀏覽器存檔）`, true);
      } else if (typeof window.showDirectoryPicker === 'function') {
        setStatus('未偵測到本機助手，改用瀏覽器原生資料夾存檔模式…');
        const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
        selectedDirectoryHandle = handle;
        selectedNativeFolder = '';
        await saveDirectoryHandleToIdb(handle);
        document.getElementById('tycg-a11y-path').value = handle.name;
        syncFolderSummary(`${handle.name}（瀏覽器存檔）`, true);
      } else {
        throw new Error(helperReady.error);
      }
    }
  }
  return true;
}

async function runArchiveAction(mode, { forAnnouncement = false } = {}) {
  if (attachmentDownloadRunning) return { ok: false, text: '另一項下載或合併正在進行，請稍後再試。' };
  attachmentDownloadRunning = true;
  const controls = [...document.querySelectorAll(`#${PANEL_ID} button, #${PANEL_ID} input`)];
  controls.forEach((control) => { control.disabled = true; });
  try {
    if (!await ensureArchiveFolder()) return { ok: false, text: '尚未選擇存檔資料夾，沒有下載附件。' };
    const context = await prepareArchiveContext();
    activeArchiveDirectoryHandle = context.directoryHandle;
    let documentResult = null;
    if (mode !== "attachments") documentResult = await saveDocument(context, { copy: !forAnnouncement });
    const original = mode === "all" ? await saveOriginalDocument(context) : null;
    const attachments = mode !== "document" ? await runAttachmentDownloads(context) : null;
    const summary = [];
    if (documentResult) summary.push(documentResult.ok ? "公文已存檔" : `公文失敗：${documentResult.error}`);
    if (original) summary.push(formatAttachmentSummary("本文 PDF", original.successCount, original.totalCount, original.failedAttachments));
    if (attachments) summary.push(formatAttachmentSummary("附件", attachments.successCount, attachments.totalCount, attachments.failedAttachments));
    if (attachments && context.nativeFolder && context.documentData.attachmentNames.some(name => /\.(docx?|xlsx?)$/i.test(name))) {
      summary.push('Word／Excel 會在背景轉成 ODT／ODS 與 PDF；請查看資料夾內的「轉檔結果.txt」，確認完成或失敗原因');
    }
    setStatus(`${summary.join("；")}\n存檔位置：${context.nativeFolder || context.folderName}`);
    if (mode === "all" && !forAnnouncement) showAnnouncementHtml(buildAccessibleFragment(context.documentData));
    const failed = [documentResult?.ok === false, original?.failedAttachments.length, attachments?.failedAttachments.length].some(Boolean);
    return { ok: !failed, text: summary.join('；') };
  } catch (error) {
    setStatus(`存檔失敗：${error.message}`);
    return { ok: false, text: `存檔失敗：${error.message}` };
  } finally {
    activeArchiveDirectoryHandle = null;
    attachmentDownloadRunning = false;
    controls.forEach((control) => { control.disabled = false; });
  }
}

async function copyAccessibleFragment() {
  try {
    showAnnouncementHtml(buildAccessibleFragment(collectDocumentData()));
  } catch (error) {
    setStatus(`轉換失敗：${error.message}`);
  }
}

function showAnnouncementHtml(fragment) {
  document.getElementById("tycg-html-dialog")?.remove();
  const dialog = document.createElement("dialog");
  dialog.id = "tycg-html-dialog";
  dialog.setAttribute("aria-labelledby", "tycg-html-title");
  dialog.innerHTML = `
    <header><h2 id="tycg-html-title">公告 HTML</h2><button type="button" aria-label="關閉" title="關閉" data-close>×</button></header>
    <label for="tycg-html-source">HTML 原始碼</label>
    <textarea id="tycg-html-source" readonly spellcheck="false"></textarea>
    <footer><button type="button" data-copy>複製 HTML</button><button type="button" data-announcement>送到桃園公告版</button><span role="status" aria-live="polite"></span></footer>`;
  dialog.querySelector("textarea").value = fragment;
  dialog.querySelector('[data-announcement]').addEventListener('click', async () => {
    try {
      const draft = buildAnnouncementDraft(collectDocumentData(), fragment);
      dialog.close();
      showIntegratedAnnouncement(draft, true);
    } catch (error) { dialog.querySelector('[role=status]').textContent = translateStaleError(error.message); }
  });
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  dialog.querySelector("[data-copy]").addEventListener("click", async () => {
    const copied = await copyText(fragment);
    dialog.querySelector("[role=status]").textContent = copied
      ? "已複製，可貼入公告編輯器的原始碼模式。" : "複製失敗，請選取原始碼複製。";
    if (!copied) {
      dialog.querySelector("textarea").focus();
      dialog.querySelector("textarea").select();
    }
  });
  dialog.addEventListener("close", () => dialog.remove());
  document.documentElement.append(dialog);
  dialog.showModal();
}

function buildAnnouncementDraft(data, html) {
  const rootFolder = (selectedNativeFolder || document.getElementById('tycg-a11y-path')?.value || '').trim().replace(/[\\\/]+$/, '');
  const archiveFolder = rootFolder ? `${rootFolder}\\${buildArchiveFolderName(data)}` : '';
  return {
    title: data.subject || '',
    html,
    documentNo: data.documentNo || '',
    mergedFilename: buildLeavePdfFilename(data),
    hasAttachments: data.attachmentNames.length > 0,
    rootFolder,
    archiveFolder
  };
}

let announcementBridgeBound = false;
let announcementDownload = Promise.resolve();
let announcementSourceHtml = '';
function showIntegratedAnnouncement(draft, replaceExisting = false) {
  const existing = document.getElementById('tycg-announcement-dialog');
  if (existing) {
    if (replaceExisting && draft.html !== announcementSourceHtml &&
        window.confirm('公告視窗已有先前的內容。要換成這份 HTML 嗎？\n先前在視窗內的修改會被取代。')) {
      announcementSourceHtml = draft.html;
      existing.querySelector('iframe').contentWindow.postMessage(
        {type:'ANNOUNCEMENT_DRAFT',draft}, chrome.runtime.getURL(''));
    }
    existing.querySelector('iframe').contentWindow.postMessage(
      {type:'ANNOUNCEMENT_REOPENED', documentNo:draft.documentNo, rootFolder:draft.rootFolder, archiveFolder:draft.archiveFolder}, chrome.runtime.getURL(''));
    existing.showModal();
    return;
  }
  announcementSourceHtml = draft.html;
  const dialog = document.createElement('dialog');
  dialog.id = 'tycg-announcement-dialog';
  dialog.setAttribute('aria-labelledby', 'tycg-announcement-heading');
  const header = document.createElement('header');
  const heading = document.createElement('h2');
  heading.id = 'tycg-announcement-heading';
  heading.textContent = '公文小助手 · 桃園公告';
  const close = document.createElement('button');
  close.type = 'button'; close.textContent = '關閉';
  close.addEventListener('click', () => dialog.close());
  header.append(heading,close);
  const frame = document.createElement('iframe');
  frame.title = '學校公告填寫';
  frame.src = chrome.runtime.getURL('src/announcement.html?embedded=1');
  frame.addEventListener('load', () => frame.contentWindow.postMessage(
    {type:'ANNOUNCEMENT_DRAFT',draft}, chrome.runtime.getURL('')
  ), {once:true});
  if (!announcementBridgeBound) {
    announcementBridgeBound = true;
    window.addEventListener('message', event => {
      const currentDialog = document.getElementById('tycg-announcement-dialog');
      const currentFrame = currentDialog?.querySelector('iframe');
      if (!currentDialog || !currentFrame || event.source !== currentFrame.contentWindow) return;
      if (event.data?.type === 'ANNOUNCEMENT_POST_FILE') {
        currentDialog.close();
        setStatus('校網公告已發佈，正在接續一鍵簽辦…');
        // Filing drives the same editor page as the attachment download.
        announcementDownload.then(() => runOneClickFiling());
      } else if (event.data?.type === 'ANNOUNCEMENT_DOWNLOAD_ATTACHMENTS') {
        announcementDownload = (async () => {
          let result;
          try {
            if (collectDocumentData().documentNo !== event.data.documentNo) {
              result = { ok: false, text: '目前頁面的公文與這則公告不同，沒有下載附件。請重新整理頁面後再開啟公告。' };
            } else {
              result = await runArchiveAction(event.data.mode === 'attachments' ? 'attachments' : 'all', { forAnnouncement: true });
            }
          } catch (error) { result = { ok: false, text: `附件下載失敗：${error.message}` }; }
          currentFrame.contentWindow.postMessage({ type: 'ANNOUNCEMENT_DOWNLOAD_DONE', ...result }, chrome.runtime.getURL(''));
        })();
      } else if (event.data?.type === 'ANNOUNCEMENT_LIST_BROWSER_FILES') {
        (async () => {
          const files = [];
          try {
            if (selectedDirectoryHandle) {
              const data = collectDocumentData();
              let sub = await findBrowserArchiveFolder(data);
              if (!sub) try { sub = await selectedDirectoryHandle.getDirectoryHandle(buildArchiveFolderName(data)); } catch {}
              if (sub) {
                for await (const [name, handle] of sub.entries()) {
                  if (handle.kind !== 'file') continue;
                  const f = await handle.getFile();
                  const extMatch = name.match(/(\.[A-Za-z0-9]+)$/);
                  files.push({ name, size: f.size, ext: extMatch ? extMatch[1].toLowerCase() : '' });
                }
              }
            }
          } catch {}
          currentFrame.contentWindow.postMessage({ type: 'ANNOUNCEMENT_BROWSER_FILES', requestId: event.data.requestId, files }, chrome.runtime.getURL(''));
        })();
      } else if (event.data?.type === 'ANNOUNCEMENT_READ_BROWSER_FILE') {
        (async () => {
          let payload = { ok: false, error: '找不到檔案' };
          try {
            if (selectedDirectoryHandle && event.data.filename) {
              const data = collectDocumentData();
              let sub = await findBrowserArchiveFolder(data);
              if (!sub) try { sub = await selectedDirectoryHandle.getDirectoryHandle(buildArchiveFolderName(data)); } catch {}
              if (sub) {
                const fh = await sub.getFileHandle(event.data.filename);
                const file = await fh.getFile();
                payload = { ok: true, name: file.name, buffer: await file.arrayBuffer(), mime: file.type || '' };
              }
            }
          } catch (err) { payload = { ok: false, error: err.message }; }
          currentFrame.contentWindow.postMessage({ type: 'ANNOUNCEMENT_BROWSER_FILE_DATA', requestId: event.data.requestId, ...payload }, chrome.runtime.getURL(''));
        })();
      }
    });
  }
  dialog.append(header,frame);
  // Retain unfinished fields when closing and reopening from the helper.
  document.documentElement.append(dialog);
  dialog.showModal();
}

async function openMonicaChatWithDocument() {
  setStatus("正在整理公文內容並開啟 Monica...");
  let copied, result;
  try {
    const documentData = collectDocumentData();
    const prompt = buildMonicaPrompt(documentData);
    copied = await copyText(prompt);
    result = await sendMessage({ type: "OPEN_MONICA_CHAT", payload:{prompt,subject:documentData.subject} });
  } catch (error) {
    setStatus(`Monica 開啟失敗：${error.message}`);
    return;
  }

  if (!result.ok) {
    setStatus(`Monica 開啟失敗：${result.error}`);
    return;
  }

  setStatus(copied
    ? "已開啟 Monica，公文內容已複製；請貼上後送出處理。"
    : "已開啟 Monica，但剪貼簿寫入失敗；請改用複製HTML片段。");
}

function buildMonicaPrompt(data) {
  return getPublicationText(data);
}

function findVisibleElementsByExactText(pattern) {
  return getSearchDocuments().flatMap(doc => {
    const nodes = [...doc.querySelectorAll('a, button, span, td, div, li')];
    return nodes.filter(el => {
      if (el.closest(`#${PANEL_ID}`)) return false;
      const text = normalizeText(el.innerText || el.textContent || '');
      if (!pattern.test(text)) return false;
      if ([...el.children].some(ch => pattern.test(normalizeText(ch.innerText || ch.textContent || '')))) return false;
      const rect = el.getBoundingClientRect?.();
      return !rect || (rect.width > 0 && rect.height > 0);
    });
  });
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function fetchPdfBase64FromUrl(rawUrl, baseHref, depth = 0) {
  if (!rawUrl || depth > 2 || rawUrl === 'about:blank' || rawUrl.startsWith('chrome-extension://') || rawUrl.startsWith('javascript:')) return '';
  let absUrl;
  try { absUrl = new URL(rawUrl, baseHref).href; } catch { return ''; }
  // If URL is a PDF.js viewer like viewer.html?file=..., unwrap the file parameter first
  try {
    const parsed = new URL(absUrl);
    const fileParam = parsed.searchParams.get('file') || parsed.searchParams.get('url') || parsed.searchParams.get('pdf');
    if (fileParam && fileParam !== rawUrl) {
      const inner = await fetchPdfBase64FromUrl(fileParam, absUrl, depth + 1);
      if (inner) return inner;
    }
  } catch {}
  try {
    const res = await fetch(absUrl, { credentials: 'include' });
    if (!res.ok) return '';
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const head = String.fromCharCode(...bytes.slice(0, 8));
    if (head.trimStart().startsWith('%PDF-')) return bytesToBase64(bytes);
    // Wrapper HTML page pointing to an embedded PDF
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (depth < 2 && (ctype.includes('html') || head.trimStart().startsWith('<'))) {
      const html = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 200000)));
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const nested = [...doc.querySelectorAll('iframe[src], embed[src], object[data]')];
      for (const el of nested) {
        const subSrc = el.getAttribute('src') || el.getAttribute('data') || '';
        const found = await fetchPdfBase64FromUrl(subSrc, absUrl, depth + 1);
        if (found) return found;
      }
      const matchUrl = html.match(/['"]([^'"]+\.(?:pdf|ashx)[^'"]*)['"]/i);
      if (matchUrl) {
        const found = await fetchPdfBase64FromUrl(matchUrl[1], absUrl, depth + 1);
        if (found) return found;
      }
    }
  } catch {}
  return '';
}

function collectPrintPreviewMediaUrls() {
  const urls = [];
  const seen = new Set();
  const add = (src, base) => {
    if (!src || src === 'about:blank' || src.startsWith('chrome-extension://')) return;
    try {
      const abs = new URL(src, base).href;
      if (!seen.has(abs)) { seen.add(abs); urls.push({ src: abs, base }); }
    } catch {}
  };
  for (const doc of getSearchDocuments()) {
    // Prioritize elements inside any container that has a '列印預覽' or '簽稿列印' header
    const headers = [...doc.querySelectorAll('*')].filter(el => /^(?:列印預覽|簽稿列印)$/.test(normalizeText(el.textContent || '')));
    for (const h of headers) {
      let container = h.closest('.dhxwin_active, [class*="dhxwin_brd"], [class*="dhx_wins"], .ui-dialog, .panel') || h.parentElement;
      for (let up = 0; up < 8 && container; up++) {
        const media = [...container.querySelectorAll('iframe, embed[src], object[data]')];
        if (media.length) {
          for (const el of media) {
            add(el.getAttribute('src') || el.getAttribute('data'), doc.baseURI);
            try {
              const frameHref = el.contentWindow?.location?.href || '';
              if (frameHref && frameHref !== 'about:blank') add(frameHref, doc.baseURI);
              const subDoc = el.contentDocument;
              if (subDoc) {
                for (const subEl of subDoc.querySelectorAll('iframe, embed[src], object[data]')) {
                  add(subEl.getAttribute('src') || subEl.getAttribute('data'), subDoc.baseURI);
                  try {
                    const nestedHref = subEl.contentWindow?.location?.href || '';
                    if (nestedHref && nestedHref !== 'about:blank') add(nestedHref, subDoc.baseURI);
                  } catch {}
                }
              }
            } catch {}
          }
          break;
        }
        container = container.parentElement;
      }
    }
    // Also check if this frame document itself is a PDF URL or contains nested frames pointing to a PDF
    try {
      const loc = doc.location?.href || '';
      if (/\.pdf(?:$|\?)|print|preview|report/i.test(loc)) add(loc, doc.baseURI);
    } catch {}
    for (const el of doc.querySelectorAll('embed[type*="pdf"], embed[src], object[type*="pdf"], iframe[src], iframe')) {
      const src = el.getAttribute('src') || el.getAttribute('data') || '';
      let frameHref = '';
      try { frameHref = el.contentWindow?.location?.href || ''; } catch {}
      if (frameHref && frameHref !== 'about:blank' && /\.pdf(?:$|\?)|print|preview|report|ashx|file|blob:/i.test(frameHref)) {
        add(frameHref, doc.baseURI);
      }
      if (el.tagName === 'EMBED' || el.tagName === 'OBJECT' || /pdf|print|preview|report|ashx|file|blob:/i.test(src)) {
        add(src, doc.baseURI);
      }
    }
  }
  return urls;
}

async function tryFetchOpenPreviewPdf() {
  // The page can also hold the incoming PDF or another report; only take 批核紀錄.
  const candidates = collectPrintPreviewMediaUrls().filter(item => /Editor_Doc_RPT302/i.test(item.src));
  for (const item of candidates) {
    const b64 = await fetchPdfBase64FromUrl(item.src, item.base, 0);
    if (b64) return b64;
  }
  return '';
}

function triggerFullClick(el) {
  if (!el) return;
  for (const type of ['mousedown', 'mouseup']) {
    try { el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: el.ownerDocument?.defaultView || window })); } catch {}
  }
  if (typeof el.click === 'function') {
    try { el.click(); return; } catch {}
  }
  try { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: el.ownerDocument?.defaultView || window })); } catch {}
}

function hasOpenPrintDialog() {
  return getSearchDocuments().some(doc =>
    [...doc.querySelectorAll('*')].some(el => {
      if (el.closest(`#${PANEL_ID}`)) return false;
      const t = normalizeText(el.textContent || '');
      if (!/^(?:列印預覽|簽稿列印)$/.test(t)) return false;
      const r = el.getBoundingClientRect?.();
      return !r || (r.width > 0 && r.height > 0);
    })
  );
}

function closePrintPreviewDialog() {
  let closed = false;
  for (const doc of getSearchDocuments()) {
    // Also support clicking the explicit '離開' button inside 簽稿列印 dialog
    if (hasOpenPrintDialog()) {
      const leaveBtns = [...doc.querySelectorAll('a, button, span, div, td, li')].filter(el => {
        if (el.closest(`#${PANEL_ID}`)) return false;
        const t = normalizeText(el.innerText || el.textContent || '');
        if (t !== '離開') return false;
        if ([...el.children].some(ch => normalizeText(ch.innerText || ch.textContent || '') === '離開')) return false;
        const r = el.getBoundingClientRect?.();
        return r && r.width > 0 && r.height > 0 && r.width < 120 && r.height < 60;
      });
      if (leaveBtns.length) {
        triggerFullClick(leaveBtns[0]);
        closed = true;
      }
    }
    const titles = [...doc.querySelectorAll('*')].filter(el => {
      if (el.closest(`#${PANEL_ID}`)) return false;
      const t = normalizeText(el.textContent || '');
      return /^(?:列印預覽|簽稿列印)$/.test(t) && ![...el.children].some(ch => /^(?:列印預覽|簽稿列印)$/.test(normalizeText(ch.textContent || '')));
    });
    for (const titleEl of titles) {
      const titleRect = titleEl.getBoundingClientRect?.();
      let bar = titleEl.parentElement;
      for (let up = 0; up < 6 && bar; up++) {
        const directClose = bar.querySelector('.dhxwin_button_close, .panel-tool-close, .rwCloseButton, .k-i-close, .ui-dialog-titlebar-close, [aria-label="Close"], [title*="關閉"], [title*="Close" i], [class*="close" i]');
        if (directClose) {
          triggerFullClick(directClose);
          closed = true;
          break;
        }
        if (titleRect && titleRect.height > 0) {
          const candidates = [...bar.querySelectorAll('div, a, button, span, img')]
            .filter(el => el !== titleEl && !el.contains(titleEl))
            .filter(el => {
              const r = el.getBoundingClientRect?.();
              return r && r.width >= 8 && r.width <= 44 && r.height >= 8 && r.height <= 44
                && r.left > titleRect.right && Math.abs(r.top - titleRect.top) < 36;
            })
            .sort((a, b) => {
              const diff = b.getBoundingClientRect().right - a.getBoundingClientRect().right;
              return Math.abs(diff) > 2 ? diff : (a.children.length - b.children.length);
            });
          if (candidates.length) {
            triggerFullClick(candidates[0]);
            closed = true;
            break;
          }
        }
        bar = bar.parentElement;
      }
    }
  }
  return closed;
}

async function closePrintDialogsAllFrames() {
  closePrintPreviewDialog();
  await sendMessage({ type: 'CLOSE_PRINT_PREVIEW_DIALOG' }).catch(() => {});
}

const APPROVAL_RECORD_URL = 'https://edms.tycg.gov.tw/FKEditor/Editor_Doc_RPT302.aspx';

function currentCaseNumbers() {
  const numbers = new Set();
  for (const doc of getSearchDocuments()) {
    for (const node of doc.querySelectorAll('#showDocType, .rtText')) {
      const match = normalizeText(node.textContent).match(/^(?:公文)?文號\s*[:：]?\s*([A-Z]?\d{9,12})(?!\d)/i);
      if (match) numbers.add(match[1]);
    }
  }
  return [...numbers];
}

// 列印 → 批核紀錄 shows this report for the document open in the EDMS session.
// Reading it directly needs no menu, and does not save the draft as the menu does.
async function fetchApprovalRecordPdf() {
  let response, bytes;
  try {
    response = await fetch(APPROVAL_RECORD_URL, {
      credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(35000)
    });
    if (!response.ok) return '';
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch { return ''; }
  if (!String.fromCharCode(...bytes.slice(0, 8)).startsWith('%PDF-')) return '';
  // The report is saved as <公文文號>_<序號>.pdf. Another tab may have switched the session's document.
  const reported = new URL(response.url).pathname.match(/\/([A-Z]?\d{9,12})_[^/]*\.pdf$/i)?.[1];
  const expected = currentCaseNumbers();
  if (reported && expected.length && !expected.includes(reported)) {
    throw new Error(`公文系統目前開啟的是文號 ${reported}，與此頁的 ${expected.join('、')} 不同。請關閉其他公文分頁並重新整理此頁後再試。`);
  }
  return bytesToBase64(bytes);
}

async function captureApprovalRecordPdf() {
  const direct = await fetchApprovalRecordPdf();
  if (direct) return direct;
  const alreadyOpen = await tryFetchOpenPreviewPdf();
  if (alreadyOpen) {
    await closePrintDialogsAllFrames();
    return alreadyOpen;
  }

  const armed = await sendMessage({ type: 'ARM_TAB_PDF_CAPTURE' });
  try {
    let recordItems = findVisibleElementsByExactText(/^(?:列印)?批核(?:意見)?紀錄$/);
    if (!recordItems.length) {
      let printTriggers = findVisibleElementsByExactText(/^列印$/);
      if (!printTriggers.length) {
        const rawTriggers = getSearchDocuments().flatMap(doc =>
          [...doc.querySelectorAll('[title*="列印"], [aria-label*="列印"], [alt*="列印"], [id*="print" i], [class*="print" i], img[src*="print" i]')].filter(el => {
            if (el.closest(`#${PANEL_ID}`)) return false;
            if (/^HTML|BODY|FORM|TABLE|TBODY|TR|DIV$/i.test(el.tagName) && el.children.length > 4) return false;
            const rect = el.getBoundingClientRect?.();
            return !rect || (rect.width > 0 && rect.height > 0 && rect.width <= 160 && rect.height <= 64);
          })
        );
        // Keep only outermost unique toolbar buttons (avoid clicking both <img> and its parent <a>/<span>)
        const deduped = rawTriggers.filter(el => !rawTriggers.some(other => other !== el && other.contains(el)));
        const scoreTrigger = el => {
          let s = 0;
          if (el.closest('.dhx_toolbar_btn, [class*="dhx_toolbar_btn"]')) s += 4;
          if (/列印/.test(el.getAttribute('title') || el.getAttribute('aria-label') || el.getAttribute('alt') || '')) s += 3;
          if (el.closest('[class*="toolbar" i]')) s += 2;
          return s;
        };
        printTriggers = deduped.sort((a, b) => scoreTrigger(b) - scoreTrigger(a)).slice(0, 2);
      }
      if (!printTriggers.length) {
        throw new Error('找不到「列印」選單，請先開啟含便簽與批核紀錄的公文頁，或先手動開啟「列印 → 批核紀錄」後再按一次。');
      }
      const clickSplitArrow = (btn) => {
        // DHTMLX Toolbar split button: <div class="dhx_toolbar_btn"> followed by <div class="dhx_toolbar_arw">
        const dhxBtn = btn.closest('.dhx_toolbar_btn, [class*="dhx_toolbar_btn"]');
        if (dhxBtn) {
          const dhxArw = dhxBtn.nextElementSibling;
          if (dhxArw && /arw|arrow|drop/i.test(dhxArw.className || '')) {
            triggerFullClick(dhxArw);
            return true;
          }
        }
        const host = btn.closest('.rtbSplBtn, .rtbDropDown, .rtbItem, li, td') || btn.parentElement;
        // .rtbSplBtnActivator is the icon half: it repeats the last print instead of opening the menu.
        const arrow = host?.querySelector('.rtbArrow, .rtbChoiceArrow')
          || host?.querySelector('.dhx_toolbar_arw, [class*="arw" i], [class*="arrow" i], [class*="drop" i], [class*="caret" i]');
        if (arrow && arrow !== btn) {
          triggerFullClick(arrow);
          return true;
        }
        const sibling = (dhxBtn || btn).nextElementSibling || btn.parentElement?.nextElementSibling;
        if (sibling && /button|td|div|span|a/i.test(sibling.tagName)) {
          const r = sibling.getBoundingClientRect?.();
          if (!r || r.width <= 32) {
            triggerFullClick(sibling);
            return true;
          }
        }
        return false;
      };
      // Click ONLY the dropdown arrow of the primary print trigger first (never fire duplicate Save/Print clicks).
      const primary = printTriggers[0];
      const clickedArrow = clickSplitArrow(primary);
      if (!clickedArrow) triggerFullClick(primary);
      for (let i = 0; i < 8; i++) {
        await wait(150);
        recordItems = findVisibleElementsByExactText(/^(?:列印)?批核(?:意見)?紀錄$/);
        if (recordItems.length) break;
      }
      if (!recordItems.length && !clickedArrow && printTriggers.length > 1) {
        if (!clickSplitArrow(printTriggers[1])) triggerFullClick(printTriggers[1]);
        for (let i = 0; i < 6; i++) {
          await wait(150);
          recordItems = findVisibleElementsByExactText(/^(?:列印)?批核(?:意見)?紀錄$/);
          if (recordItems.length) break;
        }
      }
      if (!recordItems.length) {
        throw new Error('已點擊列印但找不到「批核紀錄」選項，請先手動點開「列印 → 批核紀錄」後再按一次。');
      }
      triggerFullClick(recordItems[0]);
    } else {
      triggerFullClick(recordItems[0]);
    }

    // Race debugger network capture AND DOM/iframe URL fetch in parallel so we never stall 12s!
    let finished = false;
    const domPoll = (async () => {
      for (let i = 0; i < 20 && !finished; i++) {
        await wait(350);
        if (finished) return '';
        const fetched = await tryFetchOpenPreviewPdf();
        if (fetched) return fetched;
      }
      return '';
    })();
    const dbgWait = armed?.ok
      ? sendMessage({ type: 'WAIT_TAB_PDF_CAPTURE', timeoutMs: 12000 }).then(r => (r?.ok && r.base64 ? r.base64 : ''))
      : Promise.resolve('');

    const winner = await new Promise(resolve => {
      let pending = 2;
      const done = val => {
        if (finished) return;
        if (val) { finished = true; resolve(val); return; }
        if (--pending === 0) resolve('');
      };
      domPoll.then(done, () => done(''));
      dbgWait.then(done, () => done(''));
    });

    if (winner) {
      await closePrintDialogsAllFrames();
      return winner;
    }
    const foundUrls = collectPrintPreviewMediaUrls().map(u => u.src).slice(0, 3).join(', ');
    throw new Error(`無法自動擷取批核紀錄 PDF${foundUrls ? `（偵測到預覽來源：${foundUrls}）` : '（未偵測到預覽 PDF 來源）'}。`);
  } finally {
    await sendMessage({ type: 'DISARM_TAB_PDF_CAPTURE' }).catch(() => {});
  }
}

const NON_PERSON_WORDS = /^(?:參加人員|相關人員|所屬人員|出席人員|承辦人員|研習人員|工作人員|貴校教師|本校教師|與會人員|各校教師|教師|人員|學生|同仁|代表|校長|主任|組長|老師|本案|貴校|本校)$/;

function cleanUnitName(raw) {
  let u = String(raw || '').replace(/\s+/g, '').replace(/(?:函|書函|開會通知單|會勘通知單)$/, '');
  u = u.replace(/高級中等學校$/, '高中').replace(/國民小學$/, '國小').replace(/國民中學$/, '國中');
  u = u.replace(/^桃園市[\u4e00-\u9fff]{1,3}[區鄉鎮市](?=.{2,}(?:高中|高職|國中|國小|中心))/, '');
  u = u.replace(/^(?:桃園市立|桃園市(?=.{2,}(?:高中|高職|國中|國小|中心)))/, '');
  return u.slice(0, 16);
}

function extractLeavePdfMetadata(data) {
  const fullText = [data?.subject || '', data?.text || ''].join('\n');
  const names = [];
  const addName = raw => {
    const cleaned = String(raw || '').replace(/\s+/g, '')
      .replace(/(?:教師|老師|主任|組長|校長|先生|小姐|教授|醫師|幹事|護理師|營養師|等人|等)$/g, '')
      .replace(/^(?:貴校|本校)/, '');
    if (/^[\u4e00-\u9fff]{2,4}$/.test(cleaned) && !NON_PERSON_WORDS.test(cleaned) && !names.includes(cleaned)) {
      names.push(cleaned);
    }
  };
  for (const m of fullText.matchAll(/(?:講師|主講人|講座|評審|委員|出席人員|參加人員|受邀人員)\s*[：:]\s*([^\n。；]+)/g)) {
    for (const part of m[1].split(/[、，,／/\s]+/)) {
      // 和、與、及 may be part of a name, so split on them only when joining several names.
      for (const name of part.length > 4 ? part.split(/[與及和]/) : [part]) addName(name);
    }
  }
  for (const m of fullText.matchAll(/(?:敬邀|聘請|邀請|敦聘|核予|准予|指派)\s*(?:貴校|本校)?\s*([\u4e00-\u9fff]{2,4})(?:教師|老師|主任|組長|校長|先生|小姐|教授|擔任|出席|參加|公假|公差假)/g)) {
    addName(m[1]);
  }
  for (const m of fullText.matchAll(/(?:貴校|本校)\s*([\u4e00-\u9fff]{2,4})(?:教師|老師|主任|組長|校長)/g)) {
    addName(m[1]);
  }
  const namePart = names.length === 0 ? ''
    : names.length === 1 ? names[0]
    : names.length === 2 ? `${names[0]}_${names[1]}`
    : `${names[0]}等${names.length}人`;

  // Extract event date (skip 發文日期 lines)
  const bodyWithoutIssueDate = fullText.replace(/發文日期\s*[：:][^\n]*/g, '');
  let datePart = '';
  const dateMatch = bodyWithoutIssueDate.match(/(1\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/)
    || bodyWithoutIssueDate.match(/(1\d{2})\s*[\/\-]\s*(\d{1,2})\s*[\/\-]\s*(\d{1,2})/);
  if (dateMatch) {
    datePart = `${dateMatch[1]}${dateMatch[2].padStart(2, '0')}${dateMatch[3].padStart(2, '0')}`;
  }

  // Extract host/issuing unit
  let unitPart = '';
  const unitFromHeader = fullText.match(/(?:^|\n)\s*([^\n：:，。；]{3,28}?)\s+(?:函|書函|開會通知單)(?:\s|$)/);
  if (unitFromHeader) unitPart = cleanUnitName(unitFromHeader[1]);
  if (!unitPart) {
    const unitFromAction = fullText.match(/([^\n：:，。；、\s]{2,16}(?:高級中等學校|高中|高職|國中|國小|大學|教育局|市政府|基金會|中心|協會))於\s*1\d{2}\s*年/);
    if (unitFromAction) unitPart = cleanUnitName(unitFromAction[1]);
  }
  if (!unitPart) {
    const unitFromMemo = fullText.match(/(?:擔任|前往|赴|於)\s*([^\n：:，。；、\s]{2,16}(?:高級中等學校|高中|高職|國中|國小|大學|教育局|中心))/);
    if (unitFromMemo) unitPart = cleanUnitName(unitFromMemo[1]);
  }
  if (!unitPart) {
    const unitFromContact = fullText.match(/洽\s*([^\n：:，。；、\s]{2,16}(?:高級中等學校|高中|高職|國中|國小|大學|教育局|中心))/);
    if (unitFromContact) unitPart = cleanUnitName(unitFromContact[1]);
  }
  const isLecturer = /(?:擔任|敬邀|聘請|敦聘|邀請)[^。\n]{0,60}(?:講師|主講|講座|授課)/.test(fullText);
  return { names, namePart, datePart, unitPart, isLecturer };
}

function buildLeavePdfFilename(data) {
  const meta = extractLeavePdfMetadata(data);
  if (meta.isLecturer && meta.namePart && meta.unitPart) {
    return `${sanitizeFilename(`${meta.namePart}_${meta.unitPart}`)}.pdf`;
  }
  const cleanSubject = String(data?.subject || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[。．.]+$/, '')
    .trim();
  if (cleanSubject) {
    return `${sanitizeFilename(cleanSubject).slice(0, 80).replace(/[. ]+$/, '')}_批核.pdf`;
  }
  return `${sanitizeFilename(data?.documentNo || '公文')}_批核.pdf`;
}

async function mergeLeaveDocumentPdf() {
  if (attachmentDownloadRunning) return;
  attachmentDownloadRunning = true;
  const controls = [...document.querySelectorAll(`#${PANEL_ID} button, #${PANEL_ID} input`)];
  controls.forEach(c => { c.disabled = true; });
  try {
    await rootFolderReady;
    if (!selectedNativeFolder && selectedDirectoryHandle) {
      const ok = await ensureDirectoryHandlePermission(selectedDirectoryHandle);
      if (!ok) {
        selectedDirectoryHandle = null;
        await chooseSaveDirectory();
      }
    }
    if (!selectedNativeFolder && !selectedDirectoryHandle) {
      await chooseSaveDirectory();
      if (!selectedNativeFolder && !selectedDirectoryHandle) {
        throw new Error('請先選擇公文存檔資料夾後再合併本文與批核紀錄。');
      }
    }
    const helperReady = selectedNativeFolder ? await sendMessage({ type: 'HELPER_PING' }) : { ok: false };
    const useHelper = Boolean(selectedNativeFolder && helperReady?.ok);
    if (selectedNativeFolder && !useHelper && !selectedDirectoryHandle) {
      throw new Error('本機助手未連線，請啟動本機助手，或改按「選擇公文存檔資料夾」使用瀏覽器直接存檔。');
    }
    const context = await prepareArchiveContext();
    activeArchiveDirectoryHandle = context.directoryHandle;
    await sendMessage({ type: 'CLEAR_CAPTURED_ORIGINAL_PDFS' }).catch(() => {});
    setStatus('步驟 1/3：正在下載來文本文 PDF…');
    const original = await saveOriginalDocument(context);
    if (!original || original.successCount < 1) {
      throw new Error('找不到或無法下載來文「本文 PDF」，請確認文稿總管已有本文.pdf。');
    }
    setStatus('步驟 2/3：正在開啟並擷取「批核紀錄」PDF…');
    const approvalBase64 = await captureApprovalRecordPdf();
    setStatus('步驟 3/3：正在合併本文與批核紀錄為單一 PDF…');
    const outName = buildLeavePdfFilename(context.documentData);
    const merged = await sendMessage({
      type: 'MERGE_LEAVE_PDFS',
      payload: {
        targetFolder: context.nativeFolder,
        outputFilename: outName,
        approvalBase64,
        writeToHelper: useHelper
      }
    });
    if (!merged?.ok) throw new Error(merged?.error || 'PDF 合併失敗');
    let savedLocation = merged.path || outName;
    if (!useHelper && merged.base64) {
      const saved = await writeBlobToSelectedDirectory(outName, base64ToBlob(merged.base64, 'application/pdf'), { skipRename: true });
      if (!saved?.ok) throw new Error(saved?.error || '寫入合併 PDF 失敗');
      savedLocation = `${selectedDirectoryHandle?.name || '已選資料夾'}/${context.folderName}/${outName}`;
    }
    for (let pass = 0; pass < 3; pass++) {
      await closePrintDialogsAllFrames();
      if (!hasOpenPrintDialog()) break;
      await wait(180);
    }
    setStatus(`本文與批核紀錄合併完成（共 ${merged.pages} 頁）！\n檔名：${outName}\n位置：${savedLocation}`);
  } catch (error) {
    await closePrintDialogsAllFrames();
    setStatus(`合併本文與批核紀錄失敗：${error.message}`);
  } finally {
    activeArchiveDirectoryHandle = null;
    attachmentDownloadRunning = false;
    controls.forEach(c => { c.disabled = false; });
  }
}

async function downloadAttachments() {
  return runArchiveAction("attachments");
}

function findOriginalDocumentTarget(data) {
  const matches = getSearchDocuments().flatMap(doc => [...doc.querySelectorAll("a, span, button")])
    // The split editor repeats 本文pdf in a shortcut tooltip. It is not a
    // second document and must not make the actual tree node ambiguous.
    .filter(element => !element.closest(".tooltiptext, .docShortCutAttContentFormat"))
    .filter(element => /^本文\s*pdf$/i.test(normalizeText(element.innerText || element.textContent || "")))
    .filter(element => ![...element.children].some(child => /^本文\s*pdf$/i.test(normalizeText(child.innerText || child.textContent || ""))));
  if (matches.length !== 1) return null;
  return {element: matches[0], filename: `${data.documentNo || "公文"}_本文原檔.pdf`};
}

async function saveOriginalDocument(context) {
  const managed = findManagedDocumentFiles(context.documentData, context.options);
  if (managed) return runAttachmentDownloads(context, managed.originals);
  const target = findOriginalDocumentTarget(context.documentData);
  if (!target) return {successCount:0,totalCount:1,failedAttachments:[{
    filename:"本文原檔.pdf",error:"找不到唯一的本文 PDF 節點，請確認文稿總管已展開"
  }]};
  return runAttachmentDownloads(context, [target]);
}

async function runAttachmentDownloads(context, targets = null) {
  setStatus("正在尋找附件...");
  const { options, documentData, nativeFolder } = context;
  const attachments = targets || findAttachmentTargets(documentData, options);

  if (!attachments.length) {
    setStatus("此公文沒有附件。");
    return { successCount: 0, totalCount: 0, failedAttachments: [] };
  }

  let successCount = 0;
  const failedAttachments = [];
  const directDownloads = attachments.filter((attachment) => attachment.url);
  const clickDownloads = attachments.filter((attachment) => attachment.element);

  for (const attachment of directDownloads) {
    if (selectedDirectoryHandle) {
      const result = await writeUrlToSelectedDirectory(attachment.url, attachment.filename);
      if (result.ok) successCount += 1;
      else failedAttachments.push({ filename: attachment.filename, error: result.error });
      continue;
    }

    const result = await sendMessage({
      type: "DOWNLOAD_URL",
      payload: {
        url: attachment.url,
        filename: attachment.filename,
        targetFolder: nativeFolder
      }
    });
    if (result.ok) successCount += 1;
    else failedAttachments.push({ filename: attachment.filename, error: result.error });
  }

  if (clickDownloads.length) {
    for (const attachment of clickDownloads) {
      const queueResult = await sendMessage({
        type: "QUEUE_DOWNLOAD_FILENAMES",
        payload: {
          filenames: [attachment.filename],
          writeBackToTab: Boolean(selectedDirectoryHandle),
          targetFolder: nativeFolder
        }
      });

      if (!queueResult.ok) {
        failedAttachments.push({ filename: attachment.filename, error: queueResult.error || "附件改名佇列建立失敗" });
        continue;
      }

      const captureResultPromise = selectedDirectoryHandle || selectedNativeFolder
        ? waitForAttachmentCapture(attachment.filename, 75000)
        : null;

      attachment.element.dispatchEvent(new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        view: window
      }));

      if (captureResultPromise) {
        const captureResult = await captureResultPromise;
        if (captureResult.ok) successCount += 1;
        if (!captureResult.ok) {
          failedAttachments.push({
            filename: attachment.filename,
            error: captureResult.error || "未知錯誤"
          });
          setStatus(`附件處理失敗：${attachment.filename}，${captureResult.error || "未知錯誤"}`);
        }
        await wait(500);
      } else {
        await wait(1000);
        successCount += 1;
      }
    }
  }

  return { successCount, totalCount: attachments.length, failedAttachments };
}

function formatAttachmentSummary(prefix, successCount, totalCount, failedAttachments) {
  if (!failedAttachments.length) return `${prefix}：${successCount}/${totalCount}。`;

  const details = failedAttachments
    .slice(0, 3)
    .map((attachment) => `${attachment.filename}（${attachment.error}）`)
    .join("；");
  const more = failedAttachments.length > 3 ? `；另 ${failedAttachments.length - 3} 個失敗` : "";
  return `${prefix}：${successCount}/${totalCount}。失敗：${details}${more}。不會下載 .htm 假附件。`;
}

function collectDocumentData() {
  const visibleText = normalizeText(document.body.innerText);
  const documentNo = firstMatch(visibleText, [
    /文號\s*([0-9]{8,})/,
    /公文文號\s*([0-9]{8,})/,
    /發文字號\s*[^\d]*(\d{8,})/,
    /來文\s*[：:]\s*(\d{8,})/
  ]);
  const sender = firstMatch(visibleText, [/來文機關\s*([^\n]+)/, /桃園市政府教育局/]);
  const subject = firstMatch(visibleText, [/主旨\s*[：:]\s*([\s\S]*?)(?=\n\s*(?:說明|辦法|正本|副本)\s*[：:]|$)/]).replace(/\s+/g, " ").trim();
  const attachmentNames = parseAttachmentNames(visibleText);

  return {
    title: document.title || "公文",
    url: location.href,
    documentNo,
    sender,
    subject,
    attachmentNames,
    text: visibleText
  };
}

function getPublicationText(data) {
  const text = String(data.text || "");
  const start = /主旨\s*[：:]/.exec(text);
  if (!start) throw new Error("找不到主旨，無法產生發布內容");
  const body = text.slice(start.index);
  const footer = /(?:^|\n)\s*(?:正本|副本)\s*[：:]/.exec(body);
  return (footer ? body.slice(0, footer.index) : body).trim()
    .replace(/([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\s*\.\s*[A-Za-z0-9-]+)+)/g,
      email => email.replace(/\s+/g, ''));
}

function renderPublicationText(text) {
  const pattern = /https?:\/\/[^\s<>"'「」『』（）()，。；、\u3400-\u9fff]+|(?<![\w@./-])(?:meet\.google\.com\/|www\.|(?:apple\.co|reurl\.cc|bit\.ly|forms\.gle|pse\.is|tinyurl\.com|ppt\.cc|lihi\.cc|lihi1\.com|lihi2\.com|shorturl\.at|goo\.gl|t\.ly|gg\.gg|youtu\.be|docs\.google\.com|drive\.google\.com)\/)[^\s<>"'「」『』（）()，。；、\u3400-\u9fff]+/gi;
  const knownLinks = {
    'https://moocs.moe.edu.tw/': '教育部磨課師平臺',
    'https://pads.moe.edu.tw/teacher_list.php': '教育部AI人才方舟計畫講師清單',
    'https://asset.tyc.edu.tw/': '桃園市數位學習推動辦公室',
    'https://pads.moe.edu.tw/': '教育部AI人才方舟計畫網站',
    'https://forms.gle/PTjJuazanQQipAxP7': '研習需求申請表單',
    'https://forms.gle/g21uRX3XvTWBAdmu8': '公開觀議課結果填報系統'
  };
  let result = "", offset = 0;
  for (const match of text.matchAll(pattern)) {
    const rawUrl = match[0].replace(/[.,;!?]+$/, "");
    const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    const context = text.slice(offset, match.index).replace(/https?:\/\/\S+/g, '').replace(/[（(]\s*$/, '').trim();
    const rawLabel = context.replace(/[：:]\s*$/, '');
    const shortClause = rawLabel.length > 20 ? rawLabel.split(/[，；。]/).pop().trim() : rawLabel;
    const label = /^https?:\/\/meet\.google\.com\//i.test(url) ? 'Google Meet 線上會議室' :
      knownLinks[url] || (shortClause.length >= 2 ? shortClause : rawLabel) || '相關連結（請補上用途說明）';
    const before = text.slice(offset, match.index);
    const after = text.slice(match.index + rawUrl.length);
    const wrapped = (before.endsWith('(') && after.startsWith(')')) ||
      (before.endsWith('（') && after.startsWith('）'));
    result += escapeHtml(wrapped ? before.slice(0, -1) : before);
    result += `<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>`;
    offset = match.index + rawUrl.length + (wrapped ? 1 : 0);
  }
  return result + escapeHtml(text.slice(offset));
}

function buildAccessibleFragment(data) {
  const lines = getPublicationText(data)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const body = [];
  const lists = [];
  const closeList = () => { body.push("</li></ol>"); lists.pop(); };
  const closeAll = () => { while (lists.length) closeList(); };


  for (const line of lines) {
    if (/^(主旨|說明|辦法|附件|正本|副本)\s*[：:]/.test(line)) {
      closeAll();
      const [label, content] = splitLabelLine(line);
      const heading = label === '主旨' ? 'h2' : 'h3';
      body.push(`<${heading}>${escapeHtml(label)}：${label === '主旨' ? renderPublicationText(content) : ''}</${heading}>`);
      if (label !== '主旨' && content) body.push(`<p>${renderPublicationText(content)}</p>`);
      continue;
    }

    if (/^(正本|副本)\s*[：:]/.test(line)) closeAll();
    const ordered = line.match(/^([一二三四五六七八九十百]+|[0-9０-９]+)[、.．]\s*(.*)$/);
    const parenthesized = line.match(/^[（(]([一二三四五六七八九十百]+|[0-9０-９]+)[）)]\s*(.*)$/);
    if (ordered || parenthesized) {
      const item = ordered || parenthesized;
      const numeric = /^[0-9０-９]+$/.test(item[1]);
      const kind = parenthesized ? (numeric ? 4 : 2) : (numeric ? 3 : 1);
      while (lists.length && lists.at(-1) > kind) closeList();
      if (lists.at(-1) === kind) body.push("</li>");
      else {
        body.push('<ol>');
        lists.push(kind);
      }
      // Native list markers represent numbering; retain all item content.
      body.push(`<li>${renderPublicationText(item[2])}`);
      continue;
    }

    // Continuation text belongs to the current list item. A paragraph here
    // adds the editor/theme's paragraph margins before the nested time list.
    body.push(lists.length ? `<br>${renderPublicationText(line)}` : `<p>${renderPublicationText(line)}</p>`);
  }

  closeAll();


  return body.join("\n");
}

function buildAccessibleHtml(data, fragment) {
  return `<!doctype html>
<html lang="zh-Hant-TW">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(data.documentNo || data.title || "公文無障礙版")}</title>
  <style>
    body { max-width: 72ch; margin: 2rem auto; padding: 0 1rem; font-family: system-ui, "Noto Sans TC", sans-serif; line-height: 1.8; color: #111; }
    h1, h2 { line-height: 1.35; }
    h1 { font-size: 1.8rem; }
    h2 { margin-top: 1.8rem; font-size: 1.35rem; border-bottom: 2px solid #555; padding-bottom: .25rem; }
    p, li { font-size: 1.05rem; }
    small { color: #555; }
  </style>
</head>
<body>
${fragment}
</body>
</html>`;
}

// Telerik's document tree owns the association between a source and its files.
// Attachment numbers may restart per source or continue across merged cases.
function findManagedDocumentFiles(data, options) {
  const groups = getSearchDocuments().flatMap(doc => [...doc.querySelectorAll(".rtText")])
    .map(label => {
      const match = normalizeText(label.innerText || label.textContent).match(/^(來文|併辦|併案)\s*[：:]\s*(\d+)/);
      if (!match) return null;
      const branch = label.closest("li");
      if (!branch) return null;
      const files = [...branch.querySelectorAll(":scope > ul > li > .rtOut > .rtIn > .rtText")]
        .filter(element => /^本文\s*pdf$/i.test(normalizeText(element.innerText || element.textContent)) ||
          isAttachmentNodeText(element.innerText || element.textContent));
      return { branch, role: match[1], documentNo: match[2], files };
    }).filter(Boolean);
  if (!groups.length) return null;
  if (groups.some(group => !group.files.some(element =>
    /^本文\s*pdf$/i.test(normalizeText(element.innerText || element.textContent))))) {
    throw new Error("部分來文或併案找不到本文 PDF，請展開文稿總管的每組來文與併案後重試");
  }
  const originals = [], attachments = [];
  groups.forEach((group, groupIndex) => {
    const prefix = groups.length > 1 ? `${group.role}${groupIndex + 1}_${group.documentNo}_` : `${group.documentNo}_`;
    // Only the uniquely identified incoming source may use this viewer's names.
    const useNames = group.documentNo === data.documentNo &&
      groups.filter(other => other.documentNo === data.documentNo).length === 1;
    let attachmentIndex = 0, originalIndex = 0;
    for (const element of group.files) {
      const label = normalizeText(element.innerText || element.textContent);
      if (/^本文\s*pdf$/i.test(label)) {
        originalIndex++;
        originals.push({ element, filename: `${prefix}本文原檔${originalIndex > 1 ? `_${originalIndex}` : ""}.pdf` });
      } else {
        // Unknown merged-source file types are determined from the response,
        // never borrowed from the active incoming document or assumed PDF.
        const name = useNames && data.attachmentNames[attachmentIndex]
          ? buildAttachmentFilename(data, label, attachmentIndex, options)
          : `${label}${getFileExtension(label) ? "" : ".bin"}`;
        attachments.push({ element, filename: sanitizeFilename(
          groups.length > 1 ? `${prefix}附件${attachmentIndex + 1}_${name}` : name
        ) });
        attachmentIndex++;
      }
    }
  });
  return { originals, attachments };
}

function findAttachmentTargets(data, options) {
  const managed = findManagedDocumentFiles(data, options);
  if (managed) return managed.attachments;
  const documents = getSearchDocuments();
  const maxCount = data.attachmentNames.length || Number.POSITIVE_INFINITY;
  const direct = documents.flatMap((currentDocument) => [...currentDocument.querySelectorAll("a[href]")])
    .map((anchor) => {
      const text = normalizeText(anchor.innerText || anchor.title || anchor.getAttribute("aria-label") || "");
      const href = anchor.href;
      if (!href || href.startsWith("javascript:")) return null;
      if (!isAttachmentDownloadText(text + " " + href)) return null;
      return {
        url: href,
        label: text,
        index: getAttachmentIndex(text)
      };
    })
    .filter(Boolean);

  const clickable = documents.flatMap((currentDocument) => [...currentDocument.querySelectorAll("a, button, span, div, td")])
    .map((element) => {
      const text = normalizeText(element.innerText || element.title || element.getAttribute("aria-label") || "");
      if (!isAttachmentNodeText(text)) return null;
      if (element.closest(`#${PANEL_ID}`)) return null;
      if (direct.some((item) => item.url && element.href === item.url)) return null;
      const index = getAttachmentIndex(text);
      if (index && index > maxCount) return null;
      return {
        element,
        label: text,
        index
      };
    })
    .filter(Boolean)
    .filter(isBestAttachmentElement);

  return dedupeAttachmentTargets([...direct, ...clickable]).map((item, index) => ({
    url: item.url,
    element: item.element,
    filename: buildAttachmentFilename(data, item.label, item.index ? item.index - 1 : index, options)
  }));
}

function isAttachmentDownloadText(text) {
  return /附件\s*\d+|ATT(?:A)?CH\d*\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|zip|rar|jpe?g|png|gif|webp)/i.test(text || "");
}

function isAttachmentNodeText(text) {
  const normalized = normalizeText(text);
  return /^附件\s*\d+$/i.test(normalized) ||
    /^ATT(?:A)?CH\d*$/i.test(normalized) ||
    /^.+ATT(?:A)?CH\d*\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|zip|rar|jpe?g|png|gif|webp)$/i.test(normalized);
}

function getAttachmentIndex(text) {
  const match = normalizeText(text).match(/^附件\s*(\d+)$/i);
  return match ? Number(match[1]) : 0;
}

function isBestAttachmentElement(item) {
  const element = item.element;
  const text = normalizeText(element.innerText || "");
  if (text !== item.label) return false;
  return ![...element.children].some((child) => normalizeText(child.innerText || "") === item.label);
}

function dedupeAttachmentTargets(targets) {
  const seen = new Set();
  const deduped = [];

  for (const target of targets) {
    const key = target.index ? `index:${target.index}` : `label:${normalizeText(target.label)}:${target.url || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(target);
  }

  return deduped;
}

function buildAttachmentFilename(data, label, index, options) {
  const parsedName = data.attachmentNames[index];
  // Match descriptions to their explicit source filename, never to DOM order.
  if (parsedName) {
    const block = firstMatch(data.text || '', [/附件\s*[：:]\s*([\s\S]*?)(?=\n\s*(?:主旨|說明)\s*[：:]|$)/]);
    const pairs = [...block.matchAll(/([^\n；;]+?)\s*[（(]\s*([A-Za-z0-9_\-\s]+\.(?:pdf|docx?|xlsx?|pptx?|odt|ods|odp|zip|rar|jpe?g|png|gif|webp))\s*[）)]/gi)];
    const pair = pairs.find(match => match[2].replace(/\s/g, '').toLowerCase() === parsedName.toLowerCase());
    const description = pair?.[1].replace(/^[、，\s]+/, '').trim();
    if (description && description.length < 140 && !/如主旨|詳主旨|同主旨|如說明|詳說明|如附件|主旨[：:]|說明[：:]/.test(description)) {
      const identity = data.attachmentNames.length > 1 ? `附件${index + 1}_` : '';
      return sanitizeFilename(`${identity}${description}.${getFileExtension(parsedName)}`);
    }
  }
  if (parsedName && data.attachmentNames.length === 1) {
    const description = firstMatch(data.text || "", [
      /附件\s*[：:]\s*([^（(]+?)[（(]/
    ]).replace(/\s+/g, " ").trim();
    if (description && description.length < 140 && !/如主旨|詳主旨|同主旨|如說明|詳說明|如附件|主旨[：:]|說明[：:]/.test(description)) {
      return sanitizeFilename(`${description}.${getFileExtension(parsedName)}`);
    }
  }
  if (parsedName && data.attachmentNames.length === 1) {
    const body = String(data.text || '').split(/(?:正本|副本)\s*[：:]/)[0];
    const descriptions = [...body.matchAll(/(?:^|[\n。；])\s*(?:[一二三四五六七八九十百0-9０-９]+[、.．]\s*)?([^。；：:]{4,100}?)\s*如附件(?=[。；\s]|$)/g)]
      .map(match => match[1].replace(/\s+/g, '').trim())
      .filter(value => !/如主旨|詳主旨|同主旨|如說明|詳說明|^附件|^請|https?:|@/.test(value))
      // A pointer such as "其餘資訊詳如附件" is not a document title.
      .filter(value => !/(?:其餘|其余|其他|其它|相關|有關|上述|以上|詳細)?(?:資訊|信息|內容|事項|事宜|資料|細節|說明|詳情)(?:詳|請詳|請參閱|請參見)?$/.test(
        value.replace(/^[（(]?[一二三四五六七八九十百0-9０-９]+[）)、.．]\s*/, '')
      ) || /徵稿|投稿|報名|研習|課程|計畫|辦法|簡章|表單/.test(value));
    const unique = [...new Set(descriptions)];
    if (unique.length === 1) return sanitizeFilename(`${unique[0]}.${getFileExtension(parsedName)}`);
  }
  if (parsedName) return parsedName;

  const extensionMatch = label.match(/\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|zip|rar|jpe?g|png|gif|webp)$/i);
  const extension = extensionMatch ? extensionMatch[0] : ".pdf";
  const prefix = options?.attachmentPrefix || "附件";
  const base = data.documentNo ? `${data.documentNo}_${prefix}${index + 1}` : `${prefix}${index + 1}`;
  return `${base}${extension}`;
}

function parseAttachmentNames(text) {
  const names = new Set();
  const attachmentBlock = firstMatch(text, [/附件\s*[：:]\s*([\s\S]*?)(?=\n\s*(主旨|說明)\s*[：:]|$)/]);
  const source = (attachmentBlock || text).replace(/\s+/g, "");
  const fileMatches = source.matchAll(/[A-Za-z0-9_-]+(?:ATTACH|附件)?[A-Za-z0-9_-]*\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|zip|rar|jpe?g|png|gif|webp)/gi);

  for (const match of fileMatches) {
    names.add(match[0]);
  }

  return [...names];
}

function splitLabelLine(line) {
  const match = line.match(/^([^：:]+)[：:]\s*(.*)$/);
  return match ? [match[1].trim(), match[2].trim()] : [line, ""];
}

function firstMatch(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return (match[1] || match[0]).trim();
  }
  return "";
}

function normalizeText(value) {
  return String(value || "")
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isLikelyDocumentFrame() {
  const text = document.body?.innerText || "";
  if (window.top === window.self && document.querySelector("frame, iframe") && /文稿總管/.test(text)) return false;
  if (/文稿總管/.test(text) && !/主旨\s*[：:]/.test(text)) return false;
  return /主旨\s*[：:]|受文者\s*[：:]|發文字號\s*[：:]|發文日期\s*[：:]/.test(text);
}

function isNarrowManagerFrame() {
  const text = document.body?.innerText || "";
  return window.innerWidth < 520 || (/文稿總管/.test(text) && /本文\s*pdf/.test(text));
}

function setStatus(message) {
  const status = document.getElementById(STATUS_ID);
  if (status) status.textContent = translateStaleError(message);
}

// The browser drops the id from pages that were open when the extension was reloaded.
function isPageStale() {
  return Boolean(LOADED_EXTENSION_ID) && !chrome.runtime?.id;
}

// chrome.runtime.getURL and chrome.storage raise this in English as well as sendMessage.
function translateStaleError(message) {
  return String(message ?? "").replace(
    /(?:Error: )?Extension context invalidated\.?|Cannot read properties of undefined \(reading '(?:sendMessage|getURL|connect|local|sync)'\)/gi,
    STALE_PAGE_TEXT);
}

async function sendMessage(message) {
  try {
    return await chrome.runtime.sendMessage(message);
  } catch (error) {
    if (!chrome.runtime?.sendMessage || /context invalidated/i.test(error?.message || "")) {
      throw new Error(STALE_PAGE_TEXT);
    }
    throw error;
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    return fallbackCopyText(text);
  }
}

async function writeTextFileToSelectedDirectory(filename, content) {
  const blob = new Blob([content], { type: "text/html;charset=utf-8" });
  return writeBlobToSelectedDirectory(filename, blob);
}

async function writeUrlToSelectedDirectory(url, filename) {
  try {
    const blob = await fetchValidFileBlob(url, filename);
    return writeBlobToSelectedDirectory(filename, blob);
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

async function writeViewerUrlToSelectedDirectory(payload) {
  if (!selectedDirectoryHandle) {
    return { ok: false, error: "尚未選擇存檔位置" };
  }

  const result = await writeViewerFileToSelectedDirectory(payload.url, payload.filename);
  if (result.ok) setStatus(`已存附件：${payload.filename}`);
  return result;
}

async function writeBase64FileToSelectedDirectory(payload) {
  if (!selectedDirectoryHandle) {
    return { ok: false, error: "尚未選擇存檔位置" };
  }

  try {
    const blob = base64ToBlob(payload.base64, payload.mimeType || "application/octet-stream");
    if (!(await isExpectedFileBlob(blob, payload.filename))) {
      return { ok: false, error: "擷取內容不是附件檔案" };
    }
    const result = await writeBlobToSelectedDirectory(payload.filename, blob);
    if (result.ok) setStatus(`已存附件：${payload.filename}`);
    return result;
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function base64ToBlob(base64, mimeType) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return new Blob([bytes], { type: mimeType });
}

async function writeViewerFileToSelectedDirectory(url, filename) {
  const candidates = buildViewerDownloadCandidates(url);

  for (const candidate of candidates) {
    const result = await writeUrlToSelectedDirectory(candidate, filename);
    if (result.ok) return result;
  }

  return { ok: false, error: "找不到可下載的附件檔案內容" };
}

function buildViewerDownloadCandidates(url) {
  const file = new URL(url);
  if (file.origin !== "https://edms.tycg.gov.tw" || !/\/FKEditor\/Editor_LIB_Viewer_File/i.test(file.pathname)) return [url];
  file.pathname = "/FKEditor/Editor_LIB_FileContent.ashx";
  return [file.href, url];
}

async function fetchValidFileBlob(url, filename) {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response.blob();
  if (!(await isExpectedFileBlob(blob, filename))) {
    throw new Error("下載內容不是附件檔案");
  }
  return blob;
}

async function isExpectedFileBlob(blob, filename) {
  const extension = getFileExtension(filename);
  const header = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  const headerText = new TextDecoder("latin1").decode(header);
  const mime = (blob.type || "").toLowerCase();

  if (mime.includes("text/html")) return false;
  if (extension === "pdf") return headerText.startsWith("%PDF") && await hasPdfEndMarker(blob);
  if (["xlsx", "docx", "pptx", "zip"].includes(extension)) return blob.size > 1024 && header[0] === 0x50 && header[1] === 0x4b;
  return blob.size > 0 && !headerText.trimStart().startsWith("<");
}

async function hasPdfEndMarker(blob) {
  const tail = await blob.slice(Math.max(0, blob.size - 2048), blob.size).text();
  return tail.includes("%%EOF");
}

function getFileExtension(filename) {
  const match = String(filename || "").match(/\.([A-Za-z0-9]+)$/);
  return match ? match[1].toLowerCase() : "";
}

function previousVersionName(filename, date = new Date()) {
  const pad = value => String(value).padStart(2, "0");
  const stamp = `${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return filename.replace(/(\.[A-Za-z0-9]+)?$/, `_舊版${stamp}$1`);
}

// Returns true when the same content is already saved. A different file is copied aside first.
async function keepPreviousVersion(directory, filename, blob) {
  let existing;
  try { existing = await (await directory.getFileHandle(filename)).getFile(); } catch { return false; }
  if (existing.size === blob.size) {
    const [before, after] = await Promise.all([existing.arrayBuffer(), blob.arrayBuffer()]);
    const next = new Uint8Array(after);
    if (new Uint8Array(before).every((byte, index) => byte === next[index])) return true;
  }
  const backup = await (await directory.getFileHandle(previousVersionName(filename), { create: true })).createWritable();
  await backup.write(existing);
  await backup.close();
  return false;
}

async function writeBlobToSelectedDirectory(filename, blob, options = {}) {
  if (!selectedDirectoryHandle) {
    return { ok: false, error: "尚未選擇存檔位置" };
  }

  try {
    let targetName = filename;
    if (!options?.skipRename && typeof QingxiAttachmentTitle !== 'undefined' && !/本文原檔|公假\.pdf$|無障礙\.html$/i.test(filename)) {
      try {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const extracted = await QingxiAttachmentTitle.extractAttachmentTitleFromBytes(bytes, filename);
        if (extracted) targetName = QingxiAttachmentTitle.buildRenamedAttachmentFilename(filename, extracted);
      } catch {}
    }
    const directory = activeArchiveDirectoryHandle || selectedDirectoryHandle;
    if (!options?.skipRename && await keepPreviousVersion(directory, sanitizeFilename(targetName), blob)) {
      return { ok: true, filename: targetName };
    }
    const fileHandle = await directory.getFileHandle(sanitizeFilename(targetName), {
      create: true
    });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    return { ok: true, filename: targetName };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function fallbackCopyText(text) {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";
  document.body.append(textarea);
  textarea.select();

  try {
    return document.execCommand("copy");
  } catch (error) {
    return false;
  } finally {
    textarea.remove();
  }
}

function getSearchDocuments() {
  const documents = new Set([document]);

  try {
    collectFrameDocuments(window.top, documents);
  } catch (error) {
    // Cross-origin frames are expected in some browser layouts; skip them.
  }

  return [...documents];
}

function collectFrameDocuments(frameWindow, documents) {
  try {
    if (frameWindow.document) documents.add(frameWindow.document);
    for (const childFrame of frameWindow.frames) {
      collectFrameDocuments(childFrame, documents);
    }
  } catch (error) {
    return;
  }
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function waitForAttachmentCapture(filename, timeoutMs) {
  return new Promise((resolve) => {
    const expire = () => {
      attachmentWaiters.delete(filename);
      resolve({ ok: false, filename, error: "等待附件下載逾時" });
    };
    let timeout = setTimeout(expire, timeoutMs);
    const finish = (result) => {
      clearTimeout(timeout);
      resolve(result);
    };
    finish.extend = (extraMs) => {
      clearTimeout(timeout);
      timeout = setTimeout(expire, extraMs);
    };
    attachmentWaiters.set(filename, finish);
  });
}

function resolveAttachmentWaiter(result) {
  const resolve = attachmentWaiters.get(result.filename);
  if (!resolve) return;
  attachmentWaiters.delete(result.filename);
  resolve(result);
}

function sanitizeFilename(value) {
  const name = String(value || "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  if (name.length <= 180) return name;
  const extension = name.match(/\.[A-Za-z0-9]{1,5}$/)?.[0] || "";
  return name.slice(0, 180 - extension.length).trimEnd() + extension;
}
