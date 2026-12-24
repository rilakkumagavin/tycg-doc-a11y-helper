const activeArchiveJobs = new Set();
const archiveSessionKey = tabId => `archiveBatch:${tabId}`;

async function runArchivePage(tabId, action, item, frameId, documentId) {
  const target = { tabId };
  if (documentId) target.documentIds = [documentId];
  else if (frameId != null) target.frameIds = [frameId];
  else target.allFrames = true;
  try {
    const frames = await chrome.scripting.executeScript({ target, func: archivePageAction, args: [action, item] });
    return frames.filter(frame => frame.result != null);
  } catch {
    return [];
  }
}

async function waitForArchive(check, timeout = 10000) {
  const deadline = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 250));
  } while (Date.now() < deadline);
  return null;
}

async function prepareArchiveRecord(listTab, listFrame, item) {
  const editorTabs = async () => (await chrome.tabs.query({ url: 'https://edms.tycg.gov.tw/DocEditorHome*' }))
    .filter(tab => tab.openerTabId == null || tab.openerTabId === listTab);
  const previousEditors = new Map(await Promise.all((await editorTabs()).map(async tab => {
    const [state] = await runArchivePage(tab.id, 'editor-state', {}, 0);
    return [tab.id, state];
  })));
  let [opened] = await runArchivePage(listTab, 'open-row', item, listFrame);
  if (!opened) {
    const refreshedList = await waitForArchive(() => findArchiveList(listTab), 5000);
    if (refreshedList) [opened] = await runArchivePage(listTab, 'open-row', item, refreshedList.frameId);
  }
  if (!opened?.result.clicked) return { ...item, reason: '清單已變動，或找不到綠箭頭' };
  const notice = await waitForArchive(async () => {
    const frames = await runArchivePage(listTab, 'find-notice', item);
    return frames.length === 1 && frames[0];
  }, 8000);
  if (!notice) return { ...item, reason: '無法核對系統的存查歸檔提示' };
  const [confirmed] = await runArchivePage(listTab, 'open-notice', item, notice.frameId);
  if (!confirmed?.result.clicked) return { ...item, reason: '無法開啟歸檔編輯頁' };

  let loadingEditor;
  const editor = await waitForArchive(async () => {
    const matching = (await Promise.all((await editorTabs()).map(async tab => {
      if (tab.status === 'loading') return null;
      const [frame] = await runArchivePage(tab.id, 'inspect', item, 0);
      if (!frame) return null;
      const before = previousEditors.get(tab.id);
      const navigated = Boolean(before && frame.documentId && before.documentId !== frame.documentId);
      const changedDocument = Boolean(before?.result.documentNo && before.result.documentNo !== item.id);
      return { tabId: tab.id, ...frame, fresh: !previousEditors.has(tab.id) || navigated || changedDocument };
    }))).filter(Boolean);
    const fresh = matching.filter(editor => editor.fresh);
    if (fresh.length !== 1) return null;
    loadingEditor = fresh[0];
    return loadingEditor.result.ready && loadingEditor;
  }, 15000);
  const preview = editor || loadingEditor;
  if (!preview) return { ...item, reason: '無法開啟對應文號的歸檔視窗' };
  return { ...item, editorTab: preview.tabId, editorFrame: preview.frameId, previewDocument: preview.documentId,
    opinion: preview.result.opinion, deputy: preview.result.deputy,
    reason: editor ? (editor.result.qualified ? undefined : editor.result.reason) : '簽核紀錄未載入' };
}

async function showArchiveWindow(tabId) {
  const target = await chrome.tabs.get(tabId);
  const window = await chrome.windows.get(target.windowId);
  if (window.state === 'minimized') await chrome.windows.update(target.windowId, { state: 'normal' });
  const tab = await chrome.tabs.update(tabId, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
}

async function closeArchivePreview(listTab, preview) {
  if (preview.editorTab == null || preview.editorTab === listTab) return;
  const [current] = await runArchivePage(preview.editorTab, 'editor-state', {}, preview.editorFrame);
  if (current?.result.documentNo === preview.id && current.documentId === preview.previewDocument) {
    await chrome.tabs.remove(preview.editorTab).catch(() => {});
  }
}

async function findArchiveList(listTab) {
  const frames = await runArchivePage(listTab, 'list-state', {});
  return frames.length === 1 ? frames[0] : null;
}

async function sendArchiveRecord(listTab, item, saveProgress) {
  const source = await waitForArchive(() => findArchiveList(listTab), 10000);
  const records = source?.result.records || [];
  const matching = records.filter(row => row.id === item.id && row.eligible &&
    ['subject', 'date', 'status', 'actor'].every(key => row[key] === item[key]));
  if (matching.length !== 1) return { id: item.id, state: 'skipped', reason: '無法重新核對決行清單' };
  item.listView = source.result.view;
  item.neighborIds = records.filter(row => row.id !== item.id).map(row => row.id);
  const reopened = await prepareArchiveRecord(listTab, source.frameId, item);
  if (reopened.reason || reopened.editorTab == null || reopened.opinion !== item.opinion) {
    await closeArchivePreview(listTab, reopened);
    return { id: item.id, state: 'skipped', reason: reopened.reason || '無法再次核對先前確認的公文' };
  }
  item.editorTab = reopened.editorTab;
  item.editorFrame = reopened.editorFrame;
  const [current] = await runArchivePage(item.editorTab, 'inspect', item, item.editorFrame);
  if (!current?.result.qualified || current.result.opinion !== item.opinion) {
    await closeArchivePreview(listTab, reopened);
    return { id: item.id, state: 'skipped', reason: '公文或簽核意見已變動，請重新核對' };
  }
  await saveProgress();
  const [opened] = await runArchivePage(item.editorTab, 'open-transfer', item, item.editorFrame);
  if (!opened?.result.clicked) {
    await closeArchivePreview(listTab, reopened);
    return { id: item.id, state: 'skipped', reason: '找不到上方「傳送歸檔」' };
  }
  const dialog = await waitForArchive(async () => {
    const frames = await runArchivePage(item.editorTab, 'transfer-dialog', item);
    return frames.length === 1 && frames[0];
  }, 5000);
  if (!dialog || dialog.result.needsUser) {
    await showArchiveWindow(item.editorTab).catch(() => {});
    const reason = !dialog || dialog.result.wrongRoute ? '請在公文系統核對傳送方式與對象。' : '請在公文系統完成憑證驗證與確定。';
    return { id: item.id, state: 'pending', reason };
  }
  const [stillCurrent] = await runArchivePage(item.editorTab, 'editor-state', {}, item.editorFrame, current.documentId);
  if (stillCurrent?.result.documentNo !== item.id || !dialog.documentId) {
    await showArchiveWindow(item.editorTab).catch(() => {});
    return { id: item.id, state: 'pending', reason: '請在正式公文視窗確認傳送結果。' };
  }
  // The official click can destroy both the dialog and the list before Chrome returns its result.
  item.transferRequested = true;
  await saveProgress();
  const [sent] = await runArchivePage(item.editorTab, 'submit-transfer', item, dialog.frameId, dialog.documentId);
  if (sent?.result.clicked === false) {
    item.transferRequested = false;
    await showArchiveWindow(item.editorTab).catch(() => {});
    return { id: item.id, state: 'pending', reason: '請在正式公文視窗核對傳送方式與憑證。' };
  }
  const verified = await waitForArchive(() => archiveRecordRemoved(listTab, item), 15000);
  return verified ? { id: item.id, state: 'sent' } : {
    id: item.id, state: 'pending', reason: '已按下歸檔確定，請先確認公文系統的結果。'
  };
}

async function archiveRecordRemoved(listTab, item) {
  const [list, editor] = await Promise.all([
    findArchiveList(listTab),
    chrome.tabs.get(item.editorTab).catch(() => null)
  ]);
  if (!list) return false;
  if (editor) {
    if (editor.status === 'loading') return false;
    const [state] = await runArchivePage(item.editorTab, 'editor-state', {}, item.editorFrame);
    const openDoc = state?.result?.documentNo;
    if (openDoc === item.id) return false;
    if (!openDoc && (!editor.url || /\/DocEditorHome/i.test(editor.url))) return false;
  }
  const records = list.result.records || [];
  if (!item.neighborIds.length && records.length === 0) return true;
  if (list.result.view !== item.listView) return false;
  const documents = new Set(records.map(row => row.id));
  return !documents.has(item.id) && (!item.neighborIds.length || item.neighborIds.some(id => documents.has(id)));
}

async function processArchiveBatch(message, sender, onProgress = () => {}) {
  const listTab = sender.tab.id;
  const listFrame = sender.frameId;
  const key = archiveSessionKey(listTab);
  const storage = chrome.storage.session;
  if (message.type === 'ARCHIVE_BATCH_STATUS') {
    const batch = (await storage.get(key))[key];
    if (!batch || Date.now() >= batch.expires) return {};
    if (batch.reviewing) {
      return activeArchiveJobs.has(listTab) ? { busy: true, progress: batch.progress } : {};
    }
    return { token: batch.token, reviewed: batch.reviewed, results: batch.results, confirmedIds: batch.confirmedIds,
      complete: batch.complete, busy: activeArchiveJobs.has(listTab), progress: batch.progress,
      canContinue: batch.confirmed && !batch.complete && (!batch.pending || batch.pending.transferRequested),
      pending: batch.pending && { id: batch.pending.id, reason: batch.pendingReason || '請先確認公文系統的結果。' } };
  }
  if (activeArchiveJobs.size) return { error: '已有批次歸檔正在處理。' };
  activeArchiveJobs.add(listTab);
  try {
    if (message.type === 'ARCHIVE_BATCH_REVIEW') {
      const [source] = await runArchivePage(listTab, 'rows', {}, listFrame);
      if (!source) return { error: '無法讀取決行公文清單。請重新整理頁面後再核對。' };
      const selected = new Set(Array.isArray(message.ids) ? message.ids : []);
      const rows = source.result.filter(item => selected.has(item.id) && item.eligible);
      if (!rows.length) return { error: '清單已變動，請重新整理後勾選要核對的存查公文。' };
      await storage.set({ [key]: { reviewing: true, progress: `正在核對決行意見（0/${rows.length}）…`, expires: Date.now() + 15 * 60 * 1000 } });
      const reviewed = [];
      const eligible = [];
      let currentFrame = listFrame;
      for (let i = 0; i < rows.length; i++) {
        const item = rows[i];
        const progress = `正在核對決行意見（${i + 1}/${rows.length}）：${item.id}…`;
        onProgress(progress);
        await storage.set({ [key]: { reviewing: true, progress, expires: Date.now() + 15 * 60 * 1000 } });
        const preview = await prepareArchiveRecord(listTab, currentFrame, item);
        await closeArchivePreview(listTab, preview);
        const { editorTab, editorFrame, previewDocument, ...result } = preview;
        reviewed.push(result);
        if (editorTab != null && !result.reason) eligible.push(result);
        if (i + 1 < rows.length) {
          await new Promise(resolve => setTimeout(resolve, 200));
          const latestList = await findArchiveList(listTab);
          if (latestList) currentFrame = latestList.frameId;
        }
      }
      const token = crypto.randomUUID();
      await storage.set({ [key]: { token, expires: Date.now() + 15 * 60 * 1000, eligible,
        reviewed, results: [], next: 0, pending: null } });
      await showArchiveWindow(listTab).catch(() => {});
      return { token, reviewed };
    }

    const batch = (await storage.get(key))[key];
    if (!batch || batch.token !== message.token || Date.now() >= batch.expires) {
      return { error: '這批名單已失效，請重新核對。' };
    }
    if (message.type === 'ARCHIVE_BATCH_CANCEL') {
      await storage.remove(key);
      return { complete: true };
    }
    const results = batch.results;
    if (message.type === 'ARCHIVE_BATCH_RESUME') {
      if (!batch.confirmed || batch.complete) return { error: '目前沒有待續送的批次。' };
      if (batch.pending) {
        if (!batch.pending.editorTab || !await archiveRecordRemoved(listTab, batch.pending)) {
          return { results, pending: { id: batch.pending.id, reason: '公文視窗尚未關閉或清單尚未確認這件公文已歸檔。' } };
        }
        results.push({ id: batch.pending.id, state: 'sent' });
        batch.pending = null;
        await storage.set({ [key]: batch });
      }
    } else {
      if (batch.confirmed) return { error: '這批公文已開始處理。' };
      const selected = new Set(Array.isArray(message.ids) ? message.ids : []);
      const chosen = batch.eligible.filter(item => selected.has(item.id));
      if (!chosen.length || chosen.length !== selected.size) return { error: '請勾選已核對且要送歸檔的公文。' };
      batch.eligible = chosen;
      batch.confirmedIds = chosen.map(item => item.id);
      batch.confirmed = true;
      await storage.set({ [key]: batch });
    }
    while (batch.next < batch.eligible.length) {
      const item = batch.eligible[batch.next++];
      batch.pending = item;
      batch.progress = `正在送歸檔（${batch.next}/${batch.eligible.length}）：${item.id}…`;
      onProgress(batch.progress);
      // Record the attempt before touching the official transfer controls.
      await storage.set({ [key]: batch });
      const result = await sendArchiveRecord(listTab, item, () => storage.set({ [key]: batch }));
      if (result.state === 'pending') {
        batch.pendingReason = result.reason;
        await storage.set({ [key]: batch });
        return { results, pending: result, confirmedIds: batch.confirmedIds };
      }
      results.push(result);
      batch.pending = null;
      await storage.set({ [key]: batch });
    }
    batch.complete = true;
    batch.progress = undefined;
    await storage.set({ [key]: batch });
    return { results, complete: true, confirmedIds: batch.confirmedIds };
  } finally {
    activeArchiveJobs.delete(listTab);
  }
}

function dispatchArchive(message, sender, respond, onProgress) {
  if (!['ARCHIVE_BATCH_REVIEW', 'ARCHIVE_BATCH_SEND', 'ARCHIVE_BATCH_CANCEL', 'ARCHIVE_BATCH_RESUME', 'ARCHIVE_BATCH_STATUS'].includes(message?.type)) return false;
  if (sender?.tab?.id == null || !/^https:\/\/odis\.tycg\.gov\.tw\/USER\/USER_LIST_WORK_Commit\.aspx(?:[?#]|$)/i.test(sender.url || '')) {
    respond({ error: 'A04 無法驗證來源，請從「決行公文」清單重新操作。' });
    return false;
  }
  if (!chrome.storage?.session) {
    respond({ error: 'A05 瀏覽器未提供批次暫存功能，請檢查瀏覽器版本與擴充功能權限。' });
    return false;
  }
  processArchiveBatch(message, sender, onProgress).then(respond, () => respond({ error: '批次處理中斷。請先在公文系統核對目前狀態。' }));
  return true;
}

chrome.runtime.onMessage.addListener(dispatchArchive);
chrome.runtime.onConnect?.addListener(port => {
  if (port.name !== 'qx-archive-v1') return;
  const receive = message => {
    port.onMessage.removeListener(receive);
    dispatchArchive(message, port.sender, result => {
      try { port.postMessage(result); } catch { /* list reloaded */ }
    }, progress => {
      try { port.postMessage({ progress }); } catch { /* list reloaded */ }
    });
  };
  port.onMessage.addListener(receive);
  try { port.postMessage({ ready: true }); } catch { /* list reloaded */ }
});

chrome.tabs.onRemoved.addListener(tabId => {
  chrome.storage.session.remove(archiveSessionKey(tabId)).catch(() => {});
});
