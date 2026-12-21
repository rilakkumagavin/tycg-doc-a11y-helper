const QINGXI_DOWNLOAD_PAGE = 'https://sites.google.com/csps.tyc.edu.tw/shis-local/' + encodeURIComponent('公文助手-程式下載');
let versionCheck;
let versionCheckUntil = 0;

function compareQingxiVersions(left, right) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] || 0) - (b[i] || 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

async function readQingxiVersion() {
  const response = await fetch(QINGXI_DOWNLOAD_PAGE, {
    credentials: 'omit', redirect: 'error', cache: 'no-cache', signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error('無法讀取下載頁');
  const html = await response.text();
  const visibleText = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<[^>]*>/g, '');
  const versions = new Set([...visibleText.matchAll(/公文小助手_VERSION\s*=\s*v?(\d{1,5}\.\d{1,5}\.\d{1,5})(?![\d.])/g)].map(match => match[1]));
  if (versions.size !== 1) throw new Error('下載頁沒有唯一的版本標記');
  const latest = [...versions][0];
  const installed = chrome.runtime.getManifest().version;
  return { installed, latest, available: compareQingxiVersions(latest, installed) > 0, url: QINGXI_DOWNLOAD_PAGE };
}

function checkQingxiVersion() {
  if (!versionCheck || Date.now() >= versionCheckUntil) {
    versionCheckUntil = Date.now() + 60 * 60 * 1000;
    versionCheck = readQingxiVersion().catch(() => {
      versionCheckUntil = Date.now() + 60 * 1000;
      return { installed: chrome.runtime.getManifest().version, url: QINGXI_DOWNLOAD_PAGE, unavailable: true };
    });
  }
  return versionCheck;
}
