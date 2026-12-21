# 桃園公文小助手（公文無障礙轉換與附件下載）

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-安裝擴充功能-1b6f45?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/%E5%85%AC%E6%96%87%E7%84%A1%E9%9A%9C%E7%A4%99%E8%BD%89%E6%8F%9B%E8%88%87%E9%99%84%E4%BB%B6%E4%B8%8B%E8%BC%89/hkkjbcplbkbjlmbeihepolallemeamgo)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

專為桃園市各級學校行政人員設計的 Chrome／Edge 瀏覽器擴充功能，協助將桃園市公文系統（`odis.tycg.gov.tw`／`edms.tycg.gov.tw`）的公文快速轉為無障礙 HTML、自動命名下載附件，並免切換分頁直接發佈至學校網站與串接簽辦、行事曆流程。

> **隱私與資安承諾**：本專案全程於使用者本機瀏覽器執行，**不蒐集、不上傳、不追蹤**任何公文內容或個人帳號資料。詳見 [隱私權政策](docs/privacy.html)。

---

## 安裝方式（方案 A：商店版＋選配本機轉檔器）

### 步驟 1（必裝）：從 Chrome 線上應用程式商店一鍵安裝
👉 **[前往 Chrome 線上應用程式商店安裝「公文無障礙轉換與附件下載」](https://chromewebstore.google.com/detail/%E5%85%AC%E6%96%87%E7%84%A1%E9%9A%9C%E7%A4%99%E8%BD%89%E6%8F%9B%E8%88%87%E9%99%84%E4%BB%B6%E4%B8%8B%E8%BC%89/hkkjbcplbkbjlmbeihepolallemeamgo)**

免安裝任何本機軟體即可直接使用所有核心功能：
- **免切換分頁直接發佈學校公告**（背景讀取標籤與可讀群組、所見即所得預覽、一鍵修正裸網址、常用組合記憶、附檔一併上傳、發佈後一鍵接續簽辦）
- **一鍵下載與純 JS 附檔自動命名**（瀏覽器原生 File System Access API 存檔，內建純 JS 辨識 DOCX／XLSX／ODT／ODS／TXT 與標準 PDF 標題）
- **公假合併 PDF（本文＋批核紀錄）**：一鍵合併來文本文與批核紀錄並依 姓名_日期_單位_公假.pdf 自動命名
- **一鍵簽辦、決行公文批次歸檔與 Google 行事曆提醒**

### 步驟 2（選配）：本機離線轉檔助手（Windows）
若需要於下載公文附件時，**自動將舊版 Word（`.doc`/`.docx`）與 Excel（`.xls`/`.xlsx`）離線轉為無障礙 ODT／ODS 與 PDF**，可至 GitHub Releases 下載 `Qingxi-Converter-*-windows-x64.zip`：
1. 完整解壓縮後雙擊執行 `安裝本機轉檔助手.cmd`。
2. 安裝完成後，已從商店安裝的擴充功能會自動偵測並串接轉檔，不需手動載入未封裝外掛。

---

## 功能介面預覽（示意範例）

### 1. 精簡浮動面板與一鍵操作
![浮動面板示意圖](docs/images/step1-panel.png)

### 2. 免切頁背景讀取與所見即所得預覽
![免切頁公告與預覽示意圖](docs/images/step2-announcement-preview.png)

### 3. 常用標籤群組組合、一鍵帶入附檔與接續簽辦
![標籤組合與附檔發佈示意圖](docs/images/step3-presets-attachments.png)

---

## 本機開發與測試

### 載入開發版擴充功能
1. 複製本倉庫：
   ```bash
   git clone <your-repo-url>
   ```
2. 在 Chrome／Edge 開啟 `chrome://extensions/`，啟用右上角「開發人員模式」。
3. 按「載入未封裝項目」，選擇本專案根目錄（含 `manifest.json`）。

### 執行自動化測試
```bash
# 執行純 Node.js 單元測試（免安裝外部套件）
node --test tests/attachment-title-js.test.cjs tests/announcement-background.test.cjs

# 執行 Python 附檔標題辨識測試
python -m unittest tests/attachment_title_test.py -v
```

---

## 專案結構
- `manifest.json`：Manifest V3 擴充功能設定
- `src/`：擴充功能前景面板、背景 Service Worker、免切頁公告模組、純 JS 附檔命名模組、簽辦與歸檔邏輯
- `icons/`：擴充功能圖示（16／48／128 px）
- `helper/`：選配本機離線轉檔與標題辨識腳本（PowerShell + Python）
- `installer/`：選配本機轉檔助手與更新包安裝腳本
- `tests/`：自動化單元與整合測試
- `docs/`：隱私權政策與去識別化操作教學截圖

## 授權條款
本專案以 **GNU General Public License v3.0 (GPL-3.0)** 釋出，詳見 [LICENSE](LICENSE)。

設計・開發：青溪國小 Gavin Huang
