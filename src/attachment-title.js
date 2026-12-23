// Pure-JS, zero-dependency, offline attachment title extractor for store-ready mode.
// Supports DOCX, XLSX, ODT, ODS, PPTX, TXT, and standard FlateDecode/uncompressed PDFs.
(function (root) {
  const TITLE_END = /(實施計畫|研習計畫|實施辦法|競賽辦法|簡章|申請表|調查表|檢核表|確認表|確認單|紀錄單|初驗紀錄|清冊|名冊|名單|核定表|數量表|金額表|彙整表|概算表|結算表|明細表|一覽表|統計表|分配表|配置表|對照表|資料表|登帳資料|清單|成果報告|操作手冊|使用手冊|會議議程|採購需求規格(?:[（(]草案[）)])?|查詢方式|說明會|啟動會議|說明會簡報|培訓.*課程|培訓說明|時數管理)$/;
  const MARGIN_NOISE = /^(?:[.\-－_‧·•]+|裝|訂|線|第\d+頁(?:[，,]共\d+頁)?)$/;

  function headingLine(line) {
    return line.length >= 4 && line.length <= 100
      && /[\u4e00-\u9fff]/.test(line)
      && !/[：:。；□■]|https?:\/\//.test(line)
      && !/^(?:\d+[.、]|[一二三四五六七八九十壹貳參肆伍陸柒捌玖拾]+[、.]|請|檢附|檢送|依據|序號|編號)/.test(line);
  }

  function extractTitleFromLines(text) {
    const lines = String(text || '').split(/\r?\n/)
      .map(l => l.replace(/\s+/g, ''))
      .filter(Boolean);
    const candidates = [];
    for (let index = 0; index < lines.length; index++) {
      let line = lines[index];
      if (headingLine(line) && line.endsWith('停車注意事項')) candidates.push([index, line]);
      if (index > 0 && index < 5 && /^【[^【】]{2,40}場次】$/.test(line)
          && headingLine(lines[index - 1]) && lines[index - 1].endsWith('競賽')) {
        candidates.push([index - 1, lines[index - 1] + line]);
      }
      if (!headingLine(line) || !TITLE_END.test(line)) continue;
      if (index > 0) {
        const prior = lines[index - 1];
        if (headingLine(prior) && !TITLE_END.test(prior)
            && !/(教育署|教育局|學校|大學|辦公室|基金會)$/.test(prior)
            && (/[」）)]$/.test(prior) || /(國民中小學|競賽|研習|工作坊|更新|採購|補助|建置|設備|計畫)$/.test(prior)
                || /^(?:桃園市|本市|教育部)?1\d{2}年(?:度)?/.test(prior))
            && (prior.length + line.length) <= 100) {
          line = prior + line;
        }
      }
      candidates.push([index, line]);
    }
    if (candidates.length) {
      candidates.sort((a, b) => a[0] - b[0]);
      return candidates[0][1];
    }
    if (lines.length) {
      const material = lines[0].match(/^請各校自備([^（(：:。；]{2,40})[（(]如下圖[，,]/);
      if (material) return '自備' + material[1];
    }
    return '';
  }

  function extractContentHeading(text) {
    const cleanLines = String(text || '').split(/\r?\n/)
      .filter(line => line.trim() && !MARGIN_NOISE.test(line.replace(/\s+/g, '')));
    let opening = cleanLines.slice(0, 5).map(l => l.replace(/\s+/g, ''));
    opening = opening.map(line => {
      if (line.length >= 8 && line.length % 2 === 0) {
        let doubled = true;
        for (let i = 0; i < line.length; i += 2) if (line[i] !== line[i + 1]) { doubled = false; break; }
        if (doubled) {
          let out = '';
          for (let i = 0; i < line.length; i += 2) out += line[i];
          return out;
        }
      }
      return line;
    });
    opening = opening.filter(line => !/^\d+$/.test(line) && !/^[（(]附表[一二三四五六七八九十0-9]+[）)]$/.test(line));
    if (opening.length && headingLine(opening[0]) && !/[，,]|應將|應於|請|學校名稱|學校代號|姓名/.test(opening[0])) {
      if (/(要點|申請書|金額表|書函|函|開會通知單|會勘通知單)$/.test(opening[0])) return opening[0];
    }
    for (const raw of cleanLines) {
      const line = raw.replace(/\s+/g, '');
      if (headingLine(line) && /^\d{2,3}學年度第[12一二]學期國民[中小]學[^，。；：:]{4,65}補助金額表$/.test(line)) {
        return line;
      }
    }
    if (opening.length && ['Q&A', 'FAQ'].includes(opening[0].toUpperCase())) return opening[0];
    if (opening.length >= 2 && headingLine(opening[0]) && headingLine(opening[1])) {
      if (/(系統|作業)$/.test(opening[0]) && /計畫|手冊|說明/.test(opening[1])) return opening[0] + opening[1];
    }
    const merged = opening.join('\n') + '\n' + cleanLines.slice(5).join('\n');
    const title = extractTitleFromLines(merged);
    if (title) return title;
    for (const raw of merged.split(/\r?\n/).slice(0, 8)) {
      const line = raw.replace(/\s+/g, '');
      if (!line || line.length < 4) continue;
      if (/^(?:通過|合計|總計)[（(]?\d+[^）)]*[）)]?$/.test(line)) return '';
      if (/\t|\S\s{2,}\S/.test(raw) || /序號|編號|學校名稱|姓名|申請金額/.test(line)) return '';
      if (/(教育局|教育署|國民小學|國民中學)$/.test(line)) continue;
      return headingLine(line) ? line : '';
    }
    return '';
  }

  async function inflateBytes(bytes, format) {
    if (typeof DecompressionStream !== 'function') return null;
    try {
      const ds = new DecompressionStream(format);
      const writer = ds.writable.getWriter();
      writer.write(bytes);
      writer.close();
      const chunks = [];
      const reader = ds.readable.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
      }
      const total = chunks.reduce((sum, c) => sum + c.length, 0);
      const out = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) { out.set(c, offset); offset += c.length; }
      return out;
    } catch {
      return null;
    }
  }

  function parseZipEntries(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    const minPos = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minPos; i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) return new Map();
    const cdSize = view.getUint32(eocd + 12, true);
    const cdOffset = view.getUint32(eocd + 16, true);
    const entries = new Map();
    const decoder = new TextDecoder('utf-8');
    let pos = cdOffset;
    while (pos + 46 <= cdOffset + cdSize && pos + 46 <= bytes.length) {
      if (view.getUint32(pos, true) !== 0x02014b50) break;
      const method = view.getUint16(pos + 10, true);
      const compSize = view.getUint32(pos + 20, true);
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);
      const localOffset = view.getUint32(pos + 42, true);
      const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
      entries.set(name, { method, compSize, localOffset });
      pos += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  async function readZipEntryText(bytes, entries, name) {
    const entry = entries.get(name);
    if (!entry) return '';
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const lo = entry.localOffset;
    if (lo + 30 > bytes.length || view.getUint32(lo, true) !== 0x04034b50) return '';
    const nameLen = view.getUint16(lo + 26, true);
    const extraLen = view.getUint16(lo + 28, true);
    const dataStart = lo + 30 + nameLen + extraLen;
    const raw = bytes.subarray(dataStart, dataStart + entry.compSize);
    let plain = null;
    if (entry.method === 0) plain = raw;
    else if (entry.method === 8) plain = await inflateBytes(raw, 'deflate-raw');
    if (!plain) return '';
    return new TextDecoder('utf-8').decode(plain);
  }

  function stripXmlTags(xml) {
    return xml.replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'");
  }

  async function extractZipDocumentTitle(bytes) {
    const entries = parseZipEntries(bytes);
    if (!entries.size) return '';
    if (entries.has('word/document.xml')) {
      const xml = await readZipEntryText(bytes, entries, 'word/document.xml');
      const paras = [...xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)].slice(0, 30)
        .map(m => [...m[1].matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map(t => stripXmlTags(t[1])).join(''));
      return extractContentHeading(paras.join('\n'));
    }
    const sheets = [...entries.keys()].filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort();
    if (entries.has('xl/workbook.xml') || sheets.length) {
      const sharedXml = await readZipEntryText(bytes, entries, 'xl/sharedStrings.xml');
      const shared = [...sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)]
        .map(m => [...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => stripXmlTags(t[1])).join(''));
      const titles = [];
      for (const sheet of sheets) {
        const xml = await readZipEntryText(bytes, entries, sheet);
        const rows = [...xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].slice(0, 3);
        let title = '';
        for (const row of rows) {
          const values = [];
          for (const cell of row[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
            const attrs = cell[1];
            const inner = cell[2];
            let val = '';
            if (/t="s"/.test(attrs)) {
              const idx = inner.match(/<v>(\d+)<\/v>/);
              if (idx) val = shared[Number(idx[1])] || '';
            } else if (/t="inlineStr"/.test(attrs)) {
              val = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => stripXmlTags(t[1])).join('');
            } else {
              const v = inner.match(/<v>([\s\S]*?)<\/v>/);
              if (v) val = stripXmlTags(v[1]);
            }
            if (val.trim()) values.push(val.replace(/\s+/g, ''));
          }
          if (values.length === 1) {
            const cand = values[0].replace(/[-－](?:基礎|初階|進階)$/, '');
            title = extractContentHeading(cand);
            if (title) break;
          }
        }
        if (!title) return '';
        titles.push(title);
      }
      return titles.length && new Set(titles).size === 1 ? titles[0] : '';
    }
    if (entries.has('content.xml')) {
      const xml = await readZipEntryText(bytes, entries, 'content.xml');
      const paras = [...xml.matchAll(/<text:[ph]\b[^>]*>([\s\S]*?)<\/text:[ph]>/g)].slice(0, 40)
        .map(m => stripXmlTags(m[1]));
      return extractContentHeading(paras.join('\n'));
    }
    return '';
  }

  function decodePdfTextOperators(streamText) {
    const out = [];
    for (const m of streamText.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g)) {
      out.push(m[1].replace(/\\([()\\])/g, '$1'));
    }
    for (const m of streamText.matchAll(/\[([\s\S]*?)\]\s*TJ/g)) {
      const parts = [...m[1].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)].map(p => p[1].replace(/\\([()\\])/g, '$1'));
      if (parts.length) out.push(parts.join(''));
    }
    return out.join('\n');
  }

  async function extractPdfTitle(bytes) {
    const latin = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 2 * 1024 * 1024)));
    const chunks = [];
    const streamRe = /<<([\s\S]{0,600}?)>>\s*stream\r?\n/g;
    let match;
    let inspectedStreams = 0;
    while ((match = streamRe.exec(latin)) !== null && inspectedStreams < 40) {
      const dict = match[1];
      const start = match.index + match[0].length;
      const end = latin.indexOf('endstream', start);
      if (end < 0 || end - start > 512 * 1024) continue;
      inspectedStreams++;
      let rawText = '';
      if (/\/FlateDecode\b/.test(dict)) {
        const inflated = await inflateBytes(bytes.subarray(start, end), 'deflate');
        if (!inflated) continue;
        rawText = new TextDecoder('utf-8', { fatal: false }).decode(inflated);
      } else {
        rawText = latin.slice(start, end);
      }
      if (/BT[\s\S]*?ET/.test(rawText)) {
        const decoded = decodePdfTextOperators(rawText);
        if (/[\u4e00-\u9fff]/.test(decoded)) chunks.push(decoded);
      }
    }
    if (!chunks.length) return '';
    return extractContentHeading(chunks.join('\n'));
  }

  async function extractAttachmentTitleFromBytes(bytes, filename = '') {
    if (!bytes || bytes.length < 4) return '';
    // ZIP-based Office / ODF (PK..)
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      return extractZipDocumentTitle(bytes);
    }
    // PDF (%PDF-)
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
      return extractPdfTitle(bytes);
    }
    // Plain text fallback (skip binary)
    let hasNull = false;
    const sampleLen = Math.min(bytes.length, 1024);
    for (let i = 0; i < sampleLen; i++) if (bytes[i] === 0) { hasNull = true; break; }
    if (!hasNull) {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 200000)));
      if (!text.trimStart().startsWith('<')) return extractContentHeading(text);
    }
    return '';
  }

  function buildRenamedAttachmentFilename(originalName, extractedTitle) {
    const title = String(extractedTitle || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').trim();
    if (!title) return originalName;
    const extMatch = String(originalName).match(/(\.[A-Za-z0-9]+)$/);
    const ext = extMatch ? extMatch[1] : '';
    const numMatch = String(originalName).match(/(?:ATT(?:A)?CH|附件)[_\-\s]*(\d+)/i);
    const prefix = numMatch ? `附件${numMatch[1]}_` : '';
    return `${prefix}${title.slice(0, 70)}${ext}`;
  }

  const api = {
    extractContentHeading,
    extractAttachmentTitleFromBytes,
    buildRenamedAttachmentFilename
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.QingxiAttachmentTitle = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
