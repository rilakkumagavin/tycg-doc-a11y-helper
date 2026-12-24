# 桃園公文小助手（公文無障礙轉換與附件下載）

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-安裝擴充功能-1b6f45?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/%E5%85%AC%E6%96%87%E7%84%A1%E9%9A%9C%E7%A4%99%E8%BD%89%E6%8F%9B%E8%88%87%E9%99%84%E4%BB%B6%E4%B8%8B%E8%BC%89/hkkjbcplbkbjlmbeihepolallemeamgo)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

專為桃園市各級學校行政人員設計的 Chrome／Edge 瀏覽器擴充功能（最新版 **v0.10.49**），協助將桃園市公文系統（`odis.tycg.gov.tw`／`edms.tycg.gov.tw`）的公文快速轉為無障礙 HTML、進行本機離線影像文字辨識（OCR）、自動命名下載與合併 PDF，並免切換分頁直接發佈與同步更新至學校網站及建立 Google 行事曆提醒。

> **隱私與資安承諾**：本擴充功能不設有開發者伺服器，開發者**不會蒐集、追蹤或販售**任何公文或個人資料。所有無障礙轉換、PDF 合併（`pdf-lib`）與離線 OCR（`Tesseract.js`）皆於本機瀏覽器內執行；僅在使用者主動點擊對應按鈕時，才將使用者確認的內容傳送至其指定的學校網站、Google 行事曆或 Monica。詳見 [隱私權政策](docs/privacy.html) 與 [第三方開源元件授權說明](src/vendor/THIRD-PARTY-LICENSES.txt)。

---

## 安裝方式（方案 A：商店版＋選配本機轉檔與 OCR 助手）

### 步驟 1（必裝）：從 Chrome 線上應用程式商店一鍵安裝
👉 **[前往 Chrome 線上應用程式商店安裝「公文無障礙轉換與附件下載」](https://chromewebstore.google.com/detail/%E5%85%AC%E6%96%87%E7%84%A1%E9%9A%9C%E7%A4%99%E8%BD%89%E6%8F%9B%E8%88%87%E9%99%84%E4%BB%B6%E4%B8%8B%E8%BC%89/hkkjbcplbkbjlmbeihepolallemeamgo)**

免安裝任何本機軟體即可直接使用完整核心功能：
- **免切換分頁直接發佈與同步更新學校公告**（背景讀取標籤與可讀群組、所見即所得直接編輯、一鍵修正裸網址含短網址、自動排除內部批核合併檔防誤上傳、發佈後「一鍵同步更新已發佈公告」與「關閉視窗並一鍵簽辦」）
- **本機離線影像文字辨識（OCR）**：內建離線 `Tesseract.js` 繁體中文 WebAssembly 辨識引擎（圖片不離開瀏覽器），於公告視窗一鍵將海報圖片轉成無障礙公告文字
- **合併本文與批核紀錄（純瀏覽器 `pdf-lib` 無損合併）**：一鍵合併來文本文與批核紀錄／簽稿列印 PDF，講師公假自動依「`姓名_日期_單位_公假.pdf`」命名，一般公文自動以公文主旨命名
- **一鍵下載與純 JS 附檔自動命名**（瀏覽器原生資料夾存檔＋IndexedDB 權限記憶，支援 DOCX／XLSX／ODT／ODS／TXT、表格頁首兩行 PDF 與 JPG／PNG 圖片附件）
- **一鍵簽辦、決行公文批次歸檔（支援代理人決行比對、多頁／多件即時進度與清空清單確認）與 Google 行事曆多筆時間／地點選擇**

### 步驟 2（選配）：本機離線轉檔與 OCR 助手（Windows）
👉 **[前往 Google 協作平台下載頁取得本機轉檔與 OCR 助手（`Qingxi-Converter-*-windows-x64.zip`）](https://sites.google.com/csps.tyc.edu.tw/shis-local/%E5%85%AC%E6%96%87%E5%8A%A9%E6%89%8B-%E7%A8%8B%E5%BC%8F%E4%B8%8B%E8%BC%89)**

若需要以下進階本機離線能力，可選配安裝本機轉檔助手（含免安裝版 LibreOffice 與 Windows 內建 OCR 橋接；舊版使用者下載後直接重新執行安裝即可覆蓋升級，不需移除舊版）：
1. 下載公文附件時，自動將舊版 Word（`.doc`/`.docx`）與 Excel（`.xls`/`.xlsx`）離線轉為無障礙 ODT／ODS 與 PDF。
2. 啟用 **Windows 10/11 內建繁中 OCR（`Windows.Media.Ocr`）**：海報圖片與掃描版 PDF 自動辨識標題重新命名，公告海報 OCR 更快速精準。
3. 自動安全重用既有公文資料夾並保留 `_舊版` 備份。

安裝方式：完整解壓縮後雙擊執行 `安裝本機轉檔助手.cmd`，商店版外掛即會自動串接，不需手動載入未封裝外掛。

---

## 功能介面預覽（去識別化示意範例）

### 1. 精簡浮動面板與合併本文與批核紀錄
![浮動面板示意圖](docs/images/step1-panel.png)

### 2. 免切頁背景讀取、所見即所得編輯與離線 OCR
![免切頁公告與預覽示意圖](docs/images/step2-announcement-preview.png)

### 3. 常用標籤群組組合、一鍵附檔發佈與一鍵同步更新
![標籤組合與附檔發佈示意圖](docs/images/step3-presets-attachments.png)

---

## 本機開發與測試

### 載入開發版擴充功能
1. 複製本倉庫：
   ```bash
   git clone https://github.com/rilakkumagavin/tycg-doc-a11y-helper.git
   ```
2. 在 Chrome／Edge 開啟 `chrome://extensions/`，啟用右上角「開發人員模式」。
3. 按「載入未封裝項目」，選擇本專案根目錄（含 `manifest.json`）。

### 執行自動化測試
```bash
# 執行純 Node.js 單元測試（免安裝外部套件）
node --test tests/archive-pager.test.cjs tests/attachment-title-js.test.cjs tests/announcement-background.test.cjs tests/archive.test.cjs tests/attachments.test.cjs tests/monica.test.cjs

# 執行 Python 附檔標題與 PDF 合併測試
python -m unittest tests/attachment_title_test.py tests/merge_pdfs_test.py -v
```

---

## 專案結構
- `manifest.json`：Manifest V3 擴充功能設定
- `src/`：浮動面板、背景 Service Worker、免切頁公告模組、純 JS 附檔命名模組、簽辦／歸檔／行事曆邏輯，以及離線 `src/vendor/`（`pdf-lib`、`Tesseract.js` 與第三方授權聲明）
- `icons/`：擴充功能圖示（16／48／128 px）
- `helper/`：選配本機離線轉檔、Windows OCR 與標題辨識腳本（PowerShell + Python）
- `installer/`：選配本機轉檔助手與更新包安裝腳本
- `tests/`：自動化單元與整合測試
- `docs/`：隱私權政策與去識別化操作教學截圖

## 授權條款
本專案以 **GNU General Public License v3.0 (GPL-3.0)** 釋出，詳見 [LICENSE](LICENSE)。第三方開源元件授權說明請見 [src/vendor/THIRD-PARTY-LICENSES.txt](src/vendor/THIRD-PARTY-LICENSES.txt)。

設計・開發：青溪國小 Gavin Huang
