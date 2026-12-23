if (typeof importScripts === 'function') importScripts('vendor/pdf-lib.min.js', 'proposal.js', 'version-check.js', 'filing-agent.js', 'archive-page.js', 'archive-batch.js');
const DEFAULT_OPTIONS = {
  downloadFolder: "公文無障礙",
  htmlSuffix: "_無障礙",
  attachmentPrefix: "附件",
  overwriteExisting: false,
  askWhereToSave: false,
  filingLevel: "2",
  filingCaseNo: "1",
  helperUrl: "http://127.0.0.1:17630"
};
const MONICA_CHAT_URL = "https://monica.im/home/chat/XOOPS%E6%96%87%E7%AB%A0%E7%84%A1%E9%9A%9C%E7%A4%99%E8%99%95%E7%90%86/U2NdApEd";
let pendingDownloadNames = [];
let pendingViewerDownloads = [];
const viewerCaptures = new Map();
const pdfArmCaptures = new Map();
const capturedOriginalPdfsByTab = new Map();
const moveAfterDownloads = new Map();
const archivedDownloadJobs = new Set();
const cleanupInProgress = new Set();

chrome.runtime.onInstalled.addListener(async (details) => {
  const existing = await chrome.storage.sync.get(DEFAULT_OPTIONS);
  const options = { ...DEFAULT_OPTIONS, ...existing };
  if (details.reason === "update") {
    options.askWhereToSave = false;
  }
  await chrome.storage.sync.set(options);
});

// Without a reply the page would wait forever and keep its buttons disabled.
function replyFailed(sendResponse) {
  return error => sendResponse({ ok: false, error: error?.message || "背景處理失敗，請再試一次。" });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'CHECK_QINGXI_VERSION') {
    checkQingxiVersion().then(sendResponse, replyFailed(sendResponse));
    return true;
  }
  if(message?.type==='FILL_ANNOUNCEMENT_PROPOSAL') {
    if(!sender.tab || !/^https:\/\/(edms|odis)\.tycg\.gov\.tw\//.test(sender.url || '')) { sendResponse({ok:false,error:'請在公文編輯系統操作。'});return false; }
    chrome.scripting.executeScript({target:{tabId:sender.tab.id,allFrames:true},world:'MAIN',func:fillAnnouncementProposal,args:[message.text]})
      .then(results=>sendResponse(results.find(r=>r.result?.ok)?.result || results.find(r=>r.result?.error && !r.result.error.startsWith('找不到'))?.result || {ok:false,error:'請先開啟便簽擬辦編輯區。'}))
      .catch(error=>sendResponse({ok:false,error:error.message}));
    return true;
  }
  if (message?.type === 'SAVE_AND_OPEN_FILING_TRANSFER') {
    if (!sender.tab || !/^https:\/\/(edms|odis)\.tycg\.gov\.tw\//.test(sender.url || '')) {
      sendResponse({ok:false, error:'請在公文編輯系統操作。'});
      return false;
    }
    const proposal = typeof message.proposal === 'string' && message.proposal.trim();
    if (!proposal) {
      sendResponse({ok:false, error:'缺少已填入的擬辦文字。'});
      return false;
    }
    const run = async (action, payload) => {
      const results = await chrome.scripting.executeScript({
        target:{tabId:sender.tab.id, allFrames:true}, world:'MAIN',
        func:filingPageAction, args:[action, payload]
      });
      const rows = results.map(item => item.result).filter(Boolean);
      return rows.find(item => item.ok) || rows.find(item => item.error) || {ok:false};
    };
    saveAndOpenFilingTransfer(run, ms => new Promise(resolve => setTimeout(resolve, ms)), proposal)
      .then(sendResponse, error => sendResponse({ok:false, error:error.message}));
    return true;
  }
  if(message?.type==='ONE_CLICK_FILING_ACTION') {
    if(!sender.tab || !/^https:\/\/(edms|odis)\.tycg\.gov\.tw\//.test(sender.url || '')) { sendResponse({ok:false,error:'請在公文編輯系統操作。'});return false; }
    chrome.scripting.executeScript({target:{tabId:sender.tab.id,allFrames:true},world:'MAIN',func:filingPageAction,args:[message.action,message.payload||{}]})
      .then(results=>{
        const rows=results.map(item=>item.result).filter(Boolean);
        const best=message.action==='inspect'
          ? rows.find(item=>item.archiveFound) || rows.find(item=>item.memoOpen) || rows.find(item=>item.ok) 
            : rows.find(item=>item.ok && (item.didAction || item.archiveFound || item.handled)) || rows.find(item=>item.nextPhase) || rows.find(item=>item.retry) || rows.find(item=>!item.ok) || rows.find(item=>item.ok);
        sendResponse(best || {ok:false,error:'公文頁面框架沒有回應簽辦操作。'});
      })
      .catch(error=>sendResponse({ok:false,error:error.message}));
    return true;
  }
  if (message?.type === 'OPEN_ANNOUNCEMENT') {
    chrome.tabs.create({url:chrome.runtime.getURL('src/announcement.html')})
      .then(tab => sendResponse({ok:true,tabId:tab.id}))
      .catch(error => sendResponse({ok:false,error:error.message}));
    return true;
  }
  if (message?.type === "GET_OPTIONS") {
    chrome.storage.sync.get(DEFAULT_OPTIONS).then(sendResponse, replyFailed(sendResponse));
    return true;
  }

  if (message?.type === 'OPEN_PANEL_OPTIONS') {
    chrome.runtime.openOptionsPage().then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }

  if (message?.type === "DOWNLOAD_TEXT_FILE") {
    downloadTextFile(message.payload).then(sendResponse, replyFailed(sendResponse));
    return true;
  }

  if (message?.type === "DOWNLOAD_URL") {
    downloadUrl(message.payload).then(sendResponse, replyFailed(sendResponse));
    return true;
  }

  if (message?.type === "QUEUE_DOWNLOAD_FILENAMES") {
    queueDownloadFilenames(message.payload, sender).then(sendResponse, replyFailed(sendResponse));
    return true;
  }

  if (message?.type === "HELPER_SELECT_FOLDER") {
    helperSelectFolder(message.ticket).then(sendResponse, replyFailed(sendResponse));
    return true;
  }

  if (message?.type === "HELPER_WRITE_TEXT_FILE") {
    helperWriteTextFile(message.payload).then(sendResponse, replyFailed(sendResponse));
    return true;
  }

  if (message?.type === "HELPER_FIND_FOLDER") {
    helperFindFolder(message.payload).then(sendResponse, replyFailed(sendResponse));
    return true;
  }

  if (message?.type === "HELPER_PING") {
    helperPing().then(sendResponse, replyFailed(sendResponse));
    return true;
  }

  if (message?.type === "HELPER_MERGE_PDFS") {
    helperMergePdfs(message.payload).then(sendResponse, replyFailed(sendResponse));
    return true;
  }

  if (message?.type === "CLEAR_CAPTURED_ORIGINAL_PDFS") {
    if (sender?.tab?.id) capturedOriginalPdfsByTab.delete(sender.tab.id);
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === "MERGE_LEAVE_PDFS") {
    mergeLeavePdfs(message.payload, sender).then(sendResponse, replyFailed(sendResponse));
    return true;
  }

  if (message?.type === "ARM_TAB_PDF_CAPTURE") {
    armTabPdfCapture(sender?.tab?.id).then(sendResponse, replyFailed(sendResponse));
    return true;
  }

  if (message?.type === "WAIT_TAB_PDF_CAPTURE") {
    waitTabPdfCapture(sender?.tab?.id, message.timeoutMs).then(sendResponse, replyFailed(sendResponse));
    return true;
  }

  if (message?.type === "DISARM_TAB_PDF_CAPTURE") {
    disarmTabPdfCapture(sender?.tab?.id).then(sendResponse, replyFailed(sendResponse));
    return true;
  }

  if (message?.type === "CLOSE_PRINT_PREVIEW_DIALOG") {
    closePrintPreviewInTab(sender?.tab?.id).then(sendResponse, replyFailed(sendResponse));
    return true;
  }

  if (message?.type === "OPEN_MONICA_CHAT") {
    openMonicaChat(message.payload, sender).then(sendResponse, replyFailed(sendResponse));
    return true;
  }
  if (message?.type === "MONICA_JOB" || message?.type === "MONICA_RETURN") {
    handleMonicaMessage(message, sender).then(sendResponse).catch(error => sendResponse({ok:false,error:error.message}));
    return true;
  }

  return false;
});

async function openMonicaChat(payload, sender) {
  try {
    if (!sender?.tab || !/^https:\/\/(edms|odis)\.tycg\.gov\.tw\//.test(sender.url || "")) throw new Error("公文來源不正確");
    const tab = await chrome.tabs.create({
      url: MONICA_CHAT_URL,
      active: true
    });
    await chrome.storage.session.set({[`monicaJob:${tab.id}`]: {
      sourceTabId:sender.tab.id, frameId:sender.frameId || 0,
      prompt:String(payload?.prompt || ""), subject:String(payload?.subject || ""),
      createdAt:Date.now()
    }});
    return { ok: true, tabId: tab.id };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

async function handleMonicaMessage(message, sender) {
  if (!sender?.tab || new URL(sender.url).origin !== "https://monica.im") return {ok:false,error:"來源不正確"};
  const key = `monicaJob:${sender.tab.id}`;
  const job = (await chrome.storage.session.get(key))[key];
  if (!job || Date.now() - job.createdAt > 7200000) return {ok:false,error:"請從公文外掛開啟 Monica"};
  if (message.type === "MONICA_JOB") return {ok:true,prompt:job.prompt,subject:job.subject};
  const html = String(message.html || "");
  if (!html || html.length > 500000) return {ok:false,error:"HTML 內容為空或過大"};
  const result = await chrome.tabs.sendMessage(job.sourceTabId, {type:"MONICA_RESULT",html}, {frameId:job.frameId});
  if (!result?.ok) return {ok:false,error:"原公文頁面無法接收，請確認頁面仍開啟"};
  await chrome.tabs.update(job.sourceTabId,{active:true});
  return {ok:true};
}

chrome.downloads.onDeterminingFilename.addListener((downloadItem, suggest) => {
  if (!pendingDownloadNames.length) return;

  const next = pendingDownloadNames.shift();
  if (next.targetFolder) {
    moveAfterDownloads.set(downloadItem.id, next);
  }
  suggest({
    filename: next.filename,
    conflictAction: next.conflictAction
  });
});

chrome.downloads.onChanged.addListener((delta) => {
  if (delta.state?.current === "complete") {
    moveCompletedDownload(delta.id);
    cleanupArchivedDownloads();
  }
});

chrome.tabs.onCreated.addListener((tab) => {
  handlePotentialViewerTab(tab);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url || changeInfo.status === "complete") {
    handlePotentialViewerTab(tab);
  }
});

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (method === "Network.responseReceived") {
    const capture = viewerCaptures.get(source.tabId);
    if (capture && params.response.status === 200 &&
        isLikelyFileResponse(params.response, capture.queuedDownload)) {
      capture.responses.set(params.requestId, params.response);
    }
    const armed = pdfArmCaptures.get(source.tabId);
    if (armed && !armed.result && params.response.status === 200) {
      const mime = String(params.response.mimeType || "").toLowerCase();
      const url = String(params.response.url || "");
      const lowerUrl = url.toLowerCase();
      if (mime.includes("pdf") || mime.includes("octet-stream") || /\.pdf(?:$|\?)|print|ashx|report/i.test(lowerUrl)) {
        armed.responses.set(params.requestId, { ...params.response, sessionId: source.sessionId });
        if ((mime.includes("pdf") || /\.pdf(?:$|\?)/i.test(lowerUrl)) && /^https?:\/\//i.test(url)) {
          tryFetchArmedPdfUrl(source.tabId, url);
        }
      }
    }
  }
  if (method === "Network.loadingFinished") {
    handleDebugResponse(source.tabId, params);
    handleArmedPdfResponse(source.tabId, params, source.sessionId);
  }
});

async function downloadTextFile(payload) {
  const options = await chrome.storage.sync.get(DEFAULT_OPTIONS);
  const safeFolder = sanitizePathSegment(options.downloadFolder);
  const safeFilename = sanitizeFilename(payload.filename || "公文無障礙.html");
  const mimeType = payload.mimeType || "text/html;charset=utf-8";
  const url = `data:${mimeType},${encodeURIComponent(payload.content || "")}`;

  try {
    const downloadId = await chrome.downloads.download({
      url,
      filename: joinDownloadPath(safeFolder, safeFilename),
      conflictAction: options.overwriteExisting ? "overwrite" : "uniquify",
      saveAs: Boolean(options.askWhereToSave)
    });
    return { ok: true, downloadId };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

async function downloadUrl(payload) {
  const options = await chrome.storage.sync.get(DEFAULT_OPTIONS);
  const safeFolder = sanitizePathSegment(options.downloadFolder);
  const safeFilename = sanitizeFilename(payload.filename || "附件");

  try {
    // Fetch and validate the body before naming it as a PDF or Office file.
    const response = await fetch(payload.url, {
      credentials: "include", signal: AbortSignal.timeout(35000)
    });
    if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!isExpectedFileBytes(bytes, safeFilename)) {
      throw new Error("回傳的是檢視頁或不完整檔案，尚未取得附件本體");
    }
    const base64 = bytesToBase64(bytes);
    if (payload.targetFolder) {
      return helperWriteBase64File({
        targetFolder: payload.targetFolder, filename: safeFilename, base64
      });
    }
    const downloadId = await chrome.downloads.download({
      url: `data:application/octet-stream;base64,${base64}`,
      filename: joinDownloadPath(safeFolder, safeFilename),
      conflictAction: options.overwriteExisting ? "overwrite" : "uniquify",
      saveAs: Boolean(options.askWhereToSave)
    });
    return { ok: true, downloadId };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

async function queueDownloadFilenames(payload, sender) {
  const options = await chrome.storage.sync.get(DEFAULT_OPTIONS);
  const safeFolder = sanitizePathSegment(options.downloadFolder);
  const conflictAction = options.overwriteExisting ? "overwrite" : "uniquify";
  const filenames = Array.isArray(payload?.filenames) ? payload.filenames : [];
  const targetFolder = payload?.targetFolder || "";
  const writeBackToTabId = (payload?.writeBackToTab || targetFolder) ? sender?.tab?.id : null;
  const sourceTabId = sender?.tab?.id || null;
  const shouldCaptureFile = Boolean(writeBackToTabId || targetFolder);

  const queuedItems = filenames
    .map((filename) => sanitizeFilename(filename))
    .filter(Boolean)
    .map((filename) => ({
      filename: joinDownloadPath(safeFolder, filename),
      rawFilename: filename,
      writeBackToTabId,
      targetFolder,
      sourceTabId,
      startedAt: Date.now(),
      sourceFrameId: sender?.frameId ?? 0,
      expiresAt: Date.now() + 75000,
      captureToHelper: Boolean(targetFolder),
      conflictAction
    }));

  pendingViewerDownloads = [...queuedItems];
  pendingDownloadNames = shouldCaptureFile ? [] : [...queuedItems];

  return { ok: true, count: queuedItems.length };
}

async function helperPing() {
  const options = await chrome.storage.sync.get(DEFAULT_OPTIONS);

  try {
    const response = await fetch(`${options.helperUrl}/ping`, {
      method: "POST",
      signal: AbortSignal.timeout(3000)
    });
    return await response.json();
  } catch (error) {
    return { ok: false, error: "本機助手未連線。請從 Windows 開始功能表開啟「公文助手 → 啟動助手」；仍無法連線時，執行安裝包的「修復.cmd」。首次使用請先執行「安裝.cmd」" };
  }
}

// An older helper would overwrite edited files in a reused folder, so its answer is ignored.
async function helperFindFolder(payload) {
  const options = await chrome.storage.sync.get(DEFAULT_OPTIONS);
  try {
    const response = await fetch(`${options.helperUrl}/list-folder`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000)
    });
    const result = await response.json();
    return { ok: true, folder: result?.reuse === true ? result.folder || "" : "" };
  } catch (error) {
    return { ok: false, folder: "" };
  }
}

async function helperSelectFolder(ticket) {
  const options = await chrome.storage.sync.get(DEFAULT_OPTIONS);

  try {
    const route = ticket ? 'status' : 'start';
    const response = await fetch(`${options.helperUrl}/folder-picker/${route}`, {
      method: 'POST',
      ...(ticket ? {headers:{'Content-Type':'application/json'}, body:JSON.stringify({ticket})} : {}),
      signal: AbortSignal.timeout(5000)
    });
    const result = await response.json();
    if (result.error === 'Unknown route') {
      return {ok:false, error:'本機助手尚未載入新版。請重新啟動本機助手，再選取資料夾。'};
    }
    return result;
  } catch (error) {
    return { ok: false, error: "本機搬檔助手未啟動。請先執行『啟動.cmd』；若曾在解壓縮完成前安裝，請等待全部解壓完成，再從完整套件執行『修復.cmd』。" };
  }
}

async function helperWriteTextFile(payload) {
  const options = await chrome.storage.sync.get(DEFAULT_OPTIONS);

  try {
    const response = await fetch(`${options.helperUrl}/write-text`, {
      method: "POST",
      signal: AbortSignal.timeout(15000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    return await response.json();
  } catch (error) {
    return { ok: false, error: "本機搬檔助手未啟動。請先執行『啟動.cmd』；若曾在解壓縮完成前安裝，請等待全部解壓完成，再從完整套件執行『修復.cmd』。" };
  }
}

async function moveCompletedDownload(downloadId) {
  const moveInfo = moveAfterDownloads.get(downloadId);
  if (!moveInfo) return;
  moveAfterDownloads.delete(downloadId);

  const options = await chrome.storage.sync.get(DEFAULT_OPTIONS);
  const [downloadItem] = await chrome.downloads.search({ id: downloadId });
  if (!downloadItem?.filename) return;

  try {
    const response = await fetch(`${options.helperUrl}/move-file`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source: downloadItem.filename,
        targetFolder: moveInfo.targetFolder,
        filename: moveInfo.rawFilename || moveInfo.filename
      })
    });
    const result = await response.json();
    await notifyMoveDone(moveInfo, result);
  } catch (error) {
    await notifyMoveDone(moveInfo, { ok: false, error: "本機搬檔助手未啟動或搬檔失敗" });
  }
}

async function notifyMoveDone(moveInfo, result) {
  if (!moveInfo.sourceTabId) return;

  try {
    await chrome.tabs.sendMessage(moveInfo.sourceTabId, {
      type: "MOVE_FILE_DONE",
      payload: {
        ok: Boolean(result?.ok),
        error: result?.error || "",
        path: result?.path || "",
        filename: moveInfo.rawFilename || moveInfo.filename
      }
    });
  } catch (error) {
    // The original tab may no longer be available.
  }
}

async function handlePotentialViewerTab(tab) {
  if (!tab?.id || !tab.url || !pendingViewerDownloads.length) return;
  if (!isViewerUrl(tab.url)) return;
  pendingViewerDownloads = pendingViewerDownloads.filter((item) => item.expiresAt > Date.now());
  const index = pendingViewerDownloads.findIndex((item) =>
    tab.openerTabId === item.sourceTabId || tab.id === item.viewerTabId);
  if (index < 0) return;

  const [next] = pendingViewerDownloads.splice(index, 1);
  next.viewerUrl = tab.url;
  if (next.writeBackToTabId || next.captureToHelper) {
    notifyAttachmentCaptureStarted(next);
    const fetched = await fetchViewerFileDirect(tab.url, next);
    if (fetched) {
      try {
        await chrome.tabs.remove(tab.id);
      } catch (error) {
        // The user may already have closed the preview tab.
      }
      return;
    }

    const written = await captureViewerFile(tab, next);
    if (written) {
      try {
        await chrome.tabs.remove(tab.id);
      } catch (error) {
        // The user may already have closed the preview tab.
      }
      return;
    }

    notifyViewerWriteFailed(next);
    return;
  }

  await downloadViewerUrl(tab.url, next);

  try {
    await chrome.tabs.remove(tab.id);
  } catch (error) {
    // The user may already have closed the preview tab.
  }
}

async function writeViewerUrlBackToTab(url, queuedDownload) {
  try {
    const response = await chrome.tabs.sendMessage(queuedDownload.writeBackToTabId, {
      type: "WRITE_VIEWER_URL",
      payload: {
        url,
        filename: queuedDownload.rawFilename || queuedDownload.filename
      }
    });
    return Boolean(response?.ok);
  } catch (error) {
    return false;
  }
}

async function fetchViewerFileDirect(viewerUrl, queuedDownload) {
  const candidateUrls = buildViewerDownloadCandidates(viewerUrl);

  for (const url of candidateUrls) {
    try {
      const response = await fetch(url, {
        credentials: "include",
        cache: "no-store",
        signal: AbortSignal.timeout(35000)
      });
      if (response.status !== 200) {
        queuedDownload.captureError = `附件回應 HTTP ${response.status}`;
        continue;
      }

      const bytes = new Uint8Array(await response.arrayBuffer());
      const filename = resolveCapturedFilename(queuedDownload.rawFilename || queuedDownload.filename,
        bytes, response.headers.get("content-type"), response.headers.get("content-disposition"));
      if (!isExpectedFileBytes(bytes, filename)) {
        queuedDownload.captureError ||= `附件內容驗證失敗（${response.headers.get("content-type") || "未知類型"}，${bytes.length} bytes）`;
        continue;
      }
      const base64 = bytesToBase64(bytes);
      recordCapturedOriginalPdf(queuedDownload.sourceTabId, filename, base64);
      const payload = {
        filename,
        base64,
        mimeType: response.headers.get("content-type") || "application/octet-stream"
      };
      const result = queuedDownload.captureToHelper
        ? await helperWriteBase64File({
          ...payload,
          targetFolder: queuedDownload.targetFolder
        })
        : await chrome.tabs.sendMessage(queuedDownload.writeBackToTabId, {
          type: "WRITE_FILE_BYTES",
          payload
        }, { frameId: queuedDownload.sourceFrameId });

      if (result?.ok) {
        if (queuedDownload.captureToHelper && result.path) {
          queuedDownload.savedPath = result.path;
          archivedDownloadJobs.add(queuedDownload);
          await cleanupArchivedDownloads();
        }
        await notifyAttachmentCaptureDone(queuedDownload, true, "");
        return true;
      }
      queuedDownload.captureError = result?.error || "附件寫入失敗";
    } catch (error) {
      queuedDownload.captureError ||= error.message;
    }
  }

  return false;
}

function buildViewerDownloadCandidates(viewerUrl) {
  const viewer = new URL(viewerUrl);
  if (!isViewerUrl(viewer.href)) return [viewerUrl];
  // Verified in the live viewer's iframe on 2026-09-09. Preserve the encoded token.
  const file = new URL(viewer.href);
  file.pathname = "/FKEditor/Editor_LIB_FileContent.ashx";
  return [file.href, viewerUrl];
}

async function captureViewerFile(tab, queuedDownload) {
  const debuggee = { tabId: tab.id };

  try {
    await chrome.debugger.attach(debuggee, "1.3");
    viewerCaptures.set(tab.id, {
      queuedDownload,
      resolve: null,
      responses: new Map()
    });
    await chrome.debugger.sendCommand(debuggee, "Network.enable");

    const capture = new Promise((resolve) => {
      const current = viewerCaptures.get(tab.id);
      viewerCaptures.set(tab.id, { ...current, resolve });
      setTimeout(() => resolve(null), 10000);
    });

    await chrome.debugger.sendCommand(debuggee, "Page.reload", { ignoreCache: true });
    const file = await capture;

    if (!file) return false;

    const bytes = Uint8Array.from(atob(file.base64), char => char.charCodeAt(0));
    const filename = resolveCapturedFilename(queuedDownload.rawFilename || queuedDownload.filename, bytes, file.mimeType);
    if (!isExpectedFileBytes(bytes, filename)) return false;
    recordCapturedOriginalPdf(queuedDownload.sourceTabId, filename, file.base64);

    const response = queuedDownload.captureToHelper
      ? await helperWriteBase64File({
        targetFolder: queuedDownload.targetFolder,
        filename,
        base64: file.base64,
        mimeType: file.mimeType
      })
      : await chrome.tabs.sendMessage(queuedDownload.writeBackToTabId, {
        type: "WRITE_FILE_BYTES",
        payload: {
          filename,
          base64: file.base64,
          mimeType: file.mimeType
        }
      }, { frameId: queuedDownload.sourceFrameId });

    if (response?.ok) {
      if (queuedDownload.captureToHelper && response.path) {
        queuedDownload.savedPath = response.path;
        archivedDownloadJobs.add(queuedDownload);
        await cleanupArchivedDownloads();
      }
      await notifyAttachmentCaptureDone(queuedDownload, true, "");
    }
    return Boolean(response?.ok);
  } catch (error) {
    queuedDownload.captureError = error.message;
    return false;
  } finally {
    viewerCaptures.delete(tab.id);
    try {
      await chrome.debugger.detach(debuggee);
    } catch (error) {
      // Debugger may already be detached if the tab closed.
    }
  }
}

function matchesArchivedDownload(item, job) {
  const time = Date.parse(item.startTime);
  if (item.state !== "complete" || !job.savedPath || !job.viewerUrl ||
      !Number.isFinite(time) || time < job.startedAt || time > job.startedAt + 120000) return false;
  const expected = new URL(job.viewerUrl);
  return [item.url, item.finalUrl].filter(Boolean).some(value => {
    try {
      const url = new URL(value);
      return url.origin === expected.origin &&
        url.pathname === "/FKEditor/Editor_LIB_FileContent.ashx" &&
        Boolean(expected.searchParams.get("PathFile")) &&
        url.searchParams.get("PathFile") === expected.searchParams.get("PathFile");
    } catch { return false; }
  });
}

async function cleanupArchivedDownloads() {
  for (const job of archivedDownloadJobs) {
    if (Date.now() > job.startedAt + 300000) { archivedDownloadJobs.delete(job); continue; }
    try {
      const items = await chrome.downloads.search({startedAfter:new Date(job.startedAt).toISOString(),state:"complete"});
      for (const item of items) {
        if (!matchesArchivedDownload(item, job) || cleanupInProgress.has(item.id) || item.exists === false) continue;
        cleanupInProgress.add(item.id);
        try {
          const options = await chrome.storage.sync.get(DEFAULT_OPTIONS);
          const response = await fetch(`${options.helperUrl}/recycle-duplicate`, {
            method:"POST", headers:{"Content-Type":"application/json"}, signal:AbortSignal.timeout(10000),
            body:JSON.stringify({source:item.filename,target:job.savedPath,startedAt:new Date(job.startedAt).toISOString()})
          });
          const result = await response.json();
          if (!result.ok) console.warn("Duplicate retained:", result.error);
        } finally { cleanupInProgress.delete(item.id); }
      }
    } catch (error) { console.warn("Duplicate cleanup skipped:", error.message); }
  }
}

function recordCapturedOriginalPdf(tabId, filename, base64) {
  if (!tabId || !base64 || getFileExtension(filename) !== "pdf") return;
  if (!/本文原檔/i.test(String(filename || ""))) return;
  const list = capturedOriginalPdfsByTab.get(tabId) || [];
  list.push(base64);
  capturedOriginalPdfsByTab.set(tabId, list.slice(-6));
}

function base64ToUint8Array(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function mergePdfBase64List(base64List) {
  if (typeof PDFLib === "undefined" || !PDFLib?.PDFDocument) {
    throw new Error("瀏覽器 PDF 合併元件尚未載入");
  }
  const merged = await PDFLib.PDFDocument.create();
  let totalPages = 0;
  for (const item of base64List) {
    if (!item) continue;
    const bytes = base64ToUint8Array(item);
    const src = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
    const indices = src.getPageIndices();
    const pages = await merged.copyPages(src, indices);
    for (const page of pages) {
      merged.addPage(page);
      totalPages += 1;
    }
  }
  if (totalPages === 0) throw new Error("合併後的 PDF 沒有頁面");
  const outBytes = await merged.save();
  return { base64: bytesToBase64(outBytes), pages: totalPages };
}

async function mergeLeavePdfs(payload, sender) {
  const tabId = sender?.tab?.id;
  const originals = Array.isArray(payload?.originalBase64List) && payload.originalBase64List.length
    ? payload.originalBase64List
    : (tabId ? (capturedOriginalPdfsByTab.get(tabId) || []) : []);
  const approval = String(payload?.approvalBase64 || "");
  const inputs = [...originals, approval].filter(Boolean);
  let jsError = "";

  if (originals.length > 0 && approval) {
    try {
      const merged = await mergePdfBase64List(inputs);
      if (payload?.writeToHelper && payload?.targetFolder) {
        const saved = await helperWriteBase64File({
          targetFolder: payload.targetFolder,
          filename: payload.outputFilename || "合併本文與批核紀錄.pdf",
          base64: merged.base64,
          mimeType: "application/pdf",
          skipRename: true
        });
        if (saved?.ok) {
          return {
            ok: true,
            pages: merged.pages,
            path: saved.path || `${payload.targetFolder}\\${payload.outputFilename || "合併本文與批核紀錄.pdf"}`
          };
        }
        jsError = saved?.error || "寫入合併 PDF 失敗";
      } else {
        return { ok: true, pages: merged.pages, base64: merged.base64 };
      }
    } catch (error) {
      jsError = error?.message || "瀏覽器端 PDF 合併失敗";
    }
  }

  if (payload?.writeToHelper && payload?.targetFolder) {
    const fallback = await helperMergePdfs({
      targetFolder: payload.targetFolder,
      outputFilename: payload.outputFilename,
      extraBase64: approval ? [approval] : []
    });
    if (fallback?.ok) return fallback;
    if (/Unknown route/i.test(String(fallback?.error || ""))) {
      return {
        ok: false,
        error: jsError
          ? `${jsError}（本機助手版本較舊，不支援 /merge-pdfs，建議更新本機助手或重試）`
          : "找不到剛擷取的本文 PDF 且本機助手版本較舊，請重新按一次「合併本文與批核紀錄」或更新本機助手。"
      };
    }
    return fallback;
  }

  return { ok: false, error: jsError || "無法取得本文 PDF 內容進行合併，請確認文稿總管已展開「本文.pdf」後重試。" };
}

async function helperMergePdfs(payload) {
  const options = await chrome.storage.sync.get(DEFAULT_OPTIONS);
  try {
    const response = await fetch(`${options.helperUrl}/merge-pdfs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000)
    });
    const data = await response.json();
    return data?.ok ? data : { ok: false, error: data?.error || "PDF 合併失敗" };
  } catch (error) {
    return { ok: false, error: `本機助手未連線或合併失敗：${error.message}` };
  }
}

function collectFrameAndResourceEntries(node, out = []) {
  if (!node) return out;
  const frameId = node.frame?.id || "";
  if (node.frame?.url) out.push({ frameId, url: node.frame.url, mimeType: node.frame.mimeType || "" });
  for (const res of node.resources || []) {
    if (res?.url) out.push({ frameId, url: res.url, mimeType: res.mimeType || "" });
  }
  for (const child of node.childFrames || []) collectFrameAndResourceEntries(child, out);
  return out;
}

async function tryGetArmedPdfFromResourceContent(tabId, frameId, url) {
  const armed = pdfArmCaptures.get(tabId);
  if (!armed || armed.result || !frameId || !url) return false;
  try {
    const res = await chrome.debugger.sendCommand({ tabId }, "Page.getResourceContent", { frameId, url });
    if (!res?.content) return false;
    const base64 = res.base64Encoded ? res.content : btoa(unescape(encodeURIComponent(res.content)));
    const head = atob(base64.slice(0, 16));
    if (!head.trimStart().startsWith("%PDF-")) return false;
    const current = pdfArmCaptures.get(tabId);
    if (!current || current.result) return true;
    current.result = { ok: true, base64, url };
    current.resolve(current.result);
    return true;
  } catch {
    return false;
  }
}

async function scanArmedTabFramesForPdf(tabId) {
  const armed = pdfArmCaptures.get(tabId);
  if (!armed || armed.result) return;
  try {
    const tree = await chrome.debugger.sendCommand({ tabId }, "Page.getResourceTree");
    const entries = collectFrameAndResourceEntries(tree?.frameTree);
    for (const entry of entries) {
      const url = entry.url || "";
      const mime = String(entry.mimeType || "").toLowerCase();
      if (!url || armed.initialUrls?.has(url)) continue;
      const looksPdf = mime.includes("pdf") || /\.pdf(?:$|\?)|print|preview|report|ashx|file/i.test(url);
      if (!looksPdf) continue;
      if (/^https?:\/\//i.test(url)) {
        await tryFetchArmedPdfUrl(tabId, url);
        if (pdfArmCaptures.get(tabId)?.result) return;
      }
      if (entry.frameId) {
        const ok = await tryGetArmedPdfFromResourceContent(tabId, entry.frameId, url);
        if (ok) return;
      }
    }
  } catch {}
}

async function closePrintPreviewInTab(tabId) {
  if (!tabId) return { ok: false };
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      world: "MAIN",
      func: () => {
        let closed = false;
        const norm = s => String(s || "").replace(/\s+/g, "").trim();
        const clickReal = el => {
          if (!el) return;
          const opts = { bubbles: true, cancelable: true, view: window, button: 0, buttons: 1, which: 1 };
          try { el.dispatchEvent(new MouseEvent("mousedown", opts)); } catch {}
          try { el.dispatchEvent(new MouseEvent("mouseup", opts)); } catch {}
          try { el.click(); } catch {}
        };
        // 1. Try DHTMLX Windows JS API directly in MAIN world
        for (const key of ["dhxWins", "dhxWins_Main", "oWins", "wins"]) {
          try {
            const mgr = window[key];
            if (mgr && typeof mgr.forEachWindow === "function") {
              mgr.forEachWindow(win => {
                const t = norm(win.getText?.());
                if (/^(?:列印預覽|簽稿列印)$/.test(t) && typeof win.close === "function") {
                  win.close();
                  closed = true;
                }
              });
            }
          } catch {}
        }
        // 2. Click close button on any visible 列印預覽 / 簽稿列印 title bar
        const titles = [...document.querySelectorAll("*")].filter(el => {
          const t = norm(el.textContent);
          return /^(?:列印預覽|簽稿列印)$/.test(t) && ![...el.children].some(ch => /^(?:列印預覽|簽稿列印)$/.test(norm(ch.textContent)));
        });
        for (const titleEl of titles) {
          const titleRect = titleEl.getBoundingClientRect?.();
          if (titleRect && (titleRect.width === 0 || titleRect.height === 0)) continue;
          let bar = titleEl.parentElement;
          for (let up = 0; up < 6 && bar; up++) {
            const btn = bar.querySelector('.dhxwin_button_close, .dhtmlx_wins_btns_button[title*="Close" i], .panel-tool-close, .rwCloseButton, .k-i-close, .ui-dialog-titlebar-close, [title*="關閉"], [title*="Close" i]');
            if (btn) {
              clickReal(btn);
              closed = true;
              break;
            }
            const btns = [...bar.querySelectorAll('.dhxwin_button, .dhtmlx_wins_btns_button, a, button, div, span')].filter(el => {
              if (el === titleEl || el.contains(titleEl)) return false;
              const r = el.getBoundingClientRect?.();
              return r && r.width >= 10 && r.width <= 44 && r.height >= 10 && r.height <= 44
                && titleRect && r.left > titleRect.right && Math.abs(r.top - titleRect.top) < 36;
            }).sort((a, b) => {
              const diff = b.getBoundingClientRect().right - a.getBoundingClientRect().right;
              return Math.abs(diff) > 2 ? diff : (a.children.length - b.children.length);
            });
            if (btns.length) {
              clickReal(btns[0]);
              closed = true;
              break;
            }
            bar = bar.parentElement;
          }
        }
        // 3. Inside 簽稿列印 inner iframe, click the explicit '離開' toolbar button
        if (!closed && /行高|異常處理/.test(document.body?.innerText || "")) {
          const leaveBtn = [...document.querySelectorAll("a, button, span, div, td, li")].find(el => {
            if (norm(el.innerText || el.textContent) !== "離開") return false;
            if ([...el.children].some(ch => norm(ch.innerText || ch.textContent) === "離開")) return false;
            const r = el.getBoundingClientRect?.();
            return r && r.width > 0 && r.height > 0 && r.width < 120 && r.height < 60;
          });
          if (leaveBtn) {
            clickReal(leaveBtn);
            closed = true;
          }
        }
        return closed;
      }
    });
    return { ok: true, closed: results.some(r => Boolean(r?.result)) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

async function armTabPdfCapture(tabId) {
  if (!tabId) return { ok: false, error: "找不到公文分頁" };
  await disarmTabPdfCapture(tabId);
  try {
    await chrome.debugger.attach({ tabId }, "1.3");
    await chrome.debugger.sendCommand({ tabId }, "Network.enable");
    await chrome.debugger.sendCommand({ tabId }, "Page.enable").catch(() => {});
    const initialUrls = new Set();
    try {
      const tree = await chrome.debugger.sendCommand({ tabId }, "Page.getResourceTree");
      for (const e of collectFrameAndResourceEntries(tree?.frameTree)) {
        if (e.url) initialUrls.add(e.url);
      }
    } catch {}
    let resolvePdf = null;
    const promise = new Promise(resolve => { resolvePdf = resolve; });
    const pollTimer = setInterval(() => { scanArmedTabFramesForPdf(tabId); }, 450);
    pdfArmCaptures.set(tabId, { responses: new Map(), initialUrls, pollTimer, promise, resolve: resolvePdf, result: null });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

async function tryFetchArmedPdfUrl(tabId, url) {
  const armed = pdfArmCaptures.get(tabId);
  if (!armed || armed.result || !url) return;
  if (!armed.fetchedUrls) armed.fetchedUrls = new Set();
  if (armed.fetchedUrls.has(url)) return;
  armed.fetchedUrls.add(url);
  try {
    const res = await fetch(url, { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!res.ok) return;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length < 32) return;
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, 8));
    if (!head.trimStart().startsWith("%PDF-")) return;
    const current = pdfArmCaptures.get(tabId);
    if (!current || current.result) return;
    current.result = { ok: true, base64: bytesToBase64(bytes), url };
    current.resolve(current.result);
  } catch {}
}

async function handleArmedPdfResponse(tabId, params, sessionId) {
  const armed = pdfArmCaptures.get(tabId);
  if (!armed || armed.result) return;
  const response = armed.responses.get(params.requestId);
  if (!response) return;
  armed.responses.delete(params.requestId);
  try {
    const target = sessionId ? { tabId, sessionId } : { tabId };
    const body = await chrome.debugger.sendCommand(target, "Network.getResponseBody", { requestId: params.requestId });
    if (body?.body) {
      const base64 = body.base64Encoded ? body.body : btoa(unescape(encodeURIComponent(body.body)));
      const head = atob(base64.slice(0, 16));
      if (head.trimStart().startsWith("%PDF-")) {
        const current = pdfArmCaptures.get(tabId);
        if (!current || current.result) return;
        current.result = { ok: true, base64, url: response.url };
        current.resolve(current.result);
        return;
      }
    }
  } catch {}
  if (response?.url && /^https?:\/\//i.test(response.url)) {
    await tryFetchArmedPdfUrl(tabId, response.url);
  }
}

async function waitTabPdfCapture(tabId, timeoutMs = 12000) {
  const armed = pdfArmCaptures.get(tabId);
  if (!armed) return { ok: false, error: "尚未啟動批核紀錄擷取" };
  try {
    if (armed.result) return armed.result;
    await scanArmedTabFramesForPdf(tabId);
    if (armed.result) return armed.result;
    const result = await Promise.race([
      armed.promise,
      new Promise(resolve => setTimeout(() => resolve({ ok: false, error: "等待批核紀錄 PDF 逾時" }), timeoutMs))
    ]);
    return result;
  } finally {
    await disarmTabPdfCapture(tabId);
  }
}

async function disarmTabPdfCapture(tabId) {
  if (!tabId || !pdfArmCaptures.has(tabId)) return { ok: true };
  const armed = pdfArmCaptures.get(tabId);
  if (armed?.pollTimer) clearInterval(armed.pollTimer);
  pdfArmCaptures.delete(tabId);
  try { armed?.resolve?.({ ok: false, error: "已取消擷取" }); } catch {}
  try { await chrome.debugger.detach({ tabId }); } catch {}
  return { ok: true };
}

async function helperWriteBase64File(payload) {
  const options = await chrome.storage.sync.get(DEFAULT_OPTIONS);

  try {
    const response = await fetch(`${options.helperUrl}/write-base64`, {
      method: "POST",
      signal: AbortSignal.timeout(35000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    return await response.json();
  } catch (error) {
    return { ok: false, error: "本機搬檔助手未啟動或寫檔失敗" };
  }
}

async function handleDebugResponse(tabId, params) {
  const capture = viewerCaptures.get(tabId);
  if (!capture?.resolve) return;
  const response = capture.responses.get(params.requestId);
  if (!response) return;
  capture.responses.delete(params.requestId);

  try {
    const body = await chrome.debugger.sendCommand({ tabId }, "Network.getResponseBody", {
      requestId: params.requestId
    });
    const base64 = body.base64Encoded ? body.body : textToBase64(body.body);
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    if (!isExpectedFileBytes(bytes, capture.queuedDownload.rawFilename || capture.queuedDownload.filename)) return;
    capture.resolve({
      base64,
      mimeType: response.mimeType || "application/octet-stream"
    });
  } catch (error) {
    // Some PDF viewer internal responses cannot expose bodies.
  }
}

function resolveCapturedFilename(filename, bytes, mimeType = "", disposition = "") {
  const currentExt = getFileExtension(filename);
  const head = new TextDecoder().decode(bytes.subarray(0, 8));
  const magicExt = head.startsWith("%PDF-") ? "pdf"
    : (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ? "jpg"
    : (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) ? "png"
    : (bytes.length >= 4 && head.startsWith("GIF8")) ? "gif"
    : "";
  const mime = String(mimeType || "").split(";")[0].trim().toLowerCase();
  const mimeExt = ({
    "application/pdf": "pdf", "application/msword": "doc",
    "application/vnd.ms-excel": "xls", "application/vnd.ms-powerpoint": "ppt",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
    "application/vnd.oasis.opendocument.text": "odt",
    "application/vnd.oasis.opendocument.spreadsheet": "ods",
    "application/vnd.oasis.opendocument.presentation": "odp",
    "application/zip": "zip", "image/png": "png", "application/png": "png",
    "image/jpeg": "jpg", "application/jpeg": "jpg", "image/jpg": "jpg",
    "image/gif": "gif", "image/webp": "webp",
    "text/csv": "csv", "text/plain": "txt"
  })[mime] || "";

  // Fix mismatched fallback .pdf extension when server actually returned an image (e.g. application/jpeg)
  if (currentExt === "pdf" && (magicExt === "jpg" || magicExt === "png" || magicExt === "gif" || ["jpg", "png", "gif", "webp"].includes(mimeExt))) {
    const fixed = magicExt || mimeExt;
    return filename.replace(/\.pdf$/i, `.${fixed}`);
  }
  if (currentExt !== "bin") return filename;

  let sourceName = "";
  const encoded = String(disposition || "").match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  const plain = String(disposition || "").match(/filename\s*=\s*(?:"([^"]+)"|([^;]+))/i);
  try { sourceName = encoded ? decodeURIComponent(encoded[1]) : plain?.[1] || plain?.[2] || ""; } catch {}
  let extension = getFileExtension(sourceName.trim());
  if (!/^(pdf|docx?|xlsx?|pptx?|odt|ods|odp|zip|rar|7z|csv|txt|jpg|jpeg|png|gif|webp)$/i.test(extension)) extension = "";
  if (magicExt) extension = magicExt;
  if (!extension) extension = mimeExt;
  return extension ? filename.replace(/\.bin$/i, `.${extension}`) : filename;
}

function isExpectedFileBytes(bytes, filename) {
  if (bytes.length < 8) return false;
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart();
  if (/^<(?:!doctype|html|head|body|script)/i.test(head)) return false;
  const extension = getFileExtension(filename);
  if (extension === "pdf") {
    const tail = new TextDecoder().decode(bytes.subarray(Math.max(0, bytes.length - 2048)));
    return head.startsWith("%PDF-") && tail.includes("%%EOF");
  }
  if (["xlsx", "docx", "pptx", "odt", "ods", "odp", "zip"].includes(extension)) {
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
    // A ZIP must include its end-of-central-directory record, not just a header.
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 5 && bytes[i + 3] === 6) return true;
    }
    return false;
  }
  return !head.startsWith("<");
}

function isLikelyFileResponse(response, queuedDownload) {
  const mime = String(response?.mimeType || "").toLowerCase();
  const url = String(response?.url || "");
  const filename = queuedDownload.rawFilename || queuedDownload.filename || "";
  const extension = getFileExtension(filename);

  if (mime.includes("text/html")) return false;
  if (extension === "pdf" && mime.includes("pdf")) return true;
  if (["jpg", "jpeg", "png", "gif", "webp"].includes(extension) && /image\/|application\/(?:jpeg|png)/i.test(mime)) return true;
  if (["xlsx", "docx", "pptx"].includes(extension) && /spreadsheet|wordprocessing|presentation|octet-stream|zip/i.test(mime)) return true;
  if (/Editor_LIB_FileContent\.ashx|Editor_LIB_Viewer_File|Editor_LIB_Download_File|Viewer_File|Download_File/i.test(url) && !mime.includes("html")) return true;
  return false;
}

function textToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  return bytesToBase64(bytes);
}

function arrayBufferToBase64(buffer) {
  return bytesToBase64(new Uint8Array(buffer));
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function notifyViewerWriteFailed(queuedDownload) {
  try {
    await chrome.tabs.sendMessage(queuedDownload.writeBackToTabId, {
      type: "VIEWER_WRITE_FAILED",
      payload: {
        filename: queuedDownload.rawFilename || queuedDownload.filename
      }
    }, { frameId: queuedDownload.sourceFrameId });
  } catch (error) {
    // The original tab may no longer be active.
  }

  await notifyAttachmentCaptureDone(queuedDownload, false,
    queuedDownload.captureError || "無法直接存取附件本體");
}

// Large files need longer than the wait for the viewer to open.
async function notifyAttachmentCaptureStarted(queuedDownload) {
  try {
    await chrome.tabs.sendMessage(queuedDownload.writeBackToTabId, {
      type: "ATTACHMENT_CAPTURE_STARTED",
      payload: { filename: queuedDownload.rawFilename || queuedDownload.filename }
    }, { frameId: queuedDownload.sourceFrameId });
  } catch (error) {
    // The original tab may no longer be active.
  }
}

async function notifyAttachmentCaptureDone(queuedDownload, ok, error) {
  try {
    await chrome.tabs.sendMessage(queuedDownload.writeBackToTabId, {
      type: "ATTACHMENT_CAPTURE_DONE",
      payload: {
        ok,
        error,
        filename: queuedDownload.rawFilename || queuedDownload.filename
      }
    }, { frameId: queuedDownload.sourceFrameId });
  } catch (sendError) {
    // The original tab may no longer be active.
  }
}

async function downloadViewerUrl(url, queuedDownload) {
  const result = await downloadUrl({
    url, filename: queuedDownload.rawFilename, targetFolder: queuedDownload.targetFolder
  });
  if (!result.ok) await notifyViewerWriteFailed(queuedDownload);
  return result;
}

function isViewerUrl(url) {
  return /^https:\/\/edms\.tycg\.gov\.tw\/FKEditor\/Editor_LIB_Viewer_File/i.test(url);
}

function joinDownloadPath(folder, filename) {
  return folder ? `${folder}/${filename}` : filename;
}

function sanitizePathSegment(value) {
  return String(value || "")
    .replace(/^[a-zA-Z]:[\\/]/, "")
    .split(/[\\/]+/)
    .map(sanitizeFilename)
    .filter(Boolean)
    .join("/");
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

function getFileExtension(filename) {
  const match = String(filename || "").match(/\.([A-Za-z0-9]+)$/);
  return match ? match[1].toLowerCase() : "";
}
