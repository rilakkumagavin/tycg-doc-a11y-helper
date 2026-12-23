const DEFAULT_OPTIONS = {
  downloadFolder: "公文無障礙",
  htmlSuffix: "_無障礙",
  attachmentPrefix: "附件",
  overwriteExisting: false,
  askWhereToSave: false,
  filingLevel: "2",
  filingCaseNo: "1",
  panelVisibility: {}
};

const form = document.getElementById("options-form");
const status = document.getElementById("status");
const visibilityInputs = document.querySelectorAll('#panel-visibility input');

load();

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const options = {
    downloadFolder: form.downloadFolder.value.trim() || DEFAULT_OPTIONS.downloadFolder,
    htmlSuffix: form.htmlSuffix.value.trim() || DEFAULT_OPTIONS.htmlSuffix,
    attachmentPrefix: form.attachmentPrefix.value.trim() || DEFAULT_OPTIONS.attachmentPrefix,
    overwriteExisting: form.overwriteExisting.checked,
    askWhereToSave: form.askWhereToSave.checked,
    filingLevel: form.filingLevel.value,
    filingCaseNo: form.filingCaseNo.value.trim() || DEFAULT_OPTIONS.filingCaseNo,
    panelVisibility: Object.fromEntries([...visibilityInputs].map(input => [input.name, input.checked]))
  };

  await chrome.storage.sync.set(options);
  status.textContent = "設定已儲存";
});

async function load() {
  const options = await chrome.storage.sync.get(DEFAULT_OPTIONS);
  form.downloadFolder.value = options.downloadFolder;
  form.htmlSuffix.value = options.htmlSuffix;
  form.attachmentPrefix.value = options.attachmentPrefix;
  form.overwriteExisting.checked = Boolean(options.overwriteExisting);
  form.askWhereToSave.checked = Boolean(options.askWhereToSave);
  form.filingLevel.value = options.filingLevel;
  form.filingCaseNo.value = options.filingCaseNo;
  visibilityInputs.forEach(input => { input.checked = options.panelVisibility?.[input.name] !== false; });
}
