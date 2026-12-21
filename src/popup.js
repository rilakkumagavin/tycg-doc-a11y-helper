const versionStatus = document.getElementById('qingxi-version');
const installedVersion = chrome.runtime.getManifest().version;
chrome.runtime.sendMessage({type: 'CHECK_QINGXI_VERSION'}).then(result => {
  if (!result || result.unavailable) throw new Error('版本檢查暫時無法使用');
  versionStatus.textContent = result.available
    ? `已安裝 v${installedVersion}，可更新至 v${result.latest}。`
    : `已安裝 v${installedVersion}，下載頁目前發布 v${result.latest}。`;
}).catch(() => {
  versionStatus.textContent = `已安裝 v${installedVersion}，暫時無法檢查最新版本。`;
});
