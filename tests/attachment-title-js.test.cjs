const { test } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const api = require('../src/attachment-title.js');

function buildStoreZip(files) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.from(content, 'utf8');
    const compBuf = zlib.deflateRawSync(dataBuf);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    localParts.push(local, compBuf);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(dataBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);
    cdParts.push(cd);

    offset += local.length + compBuf.length;
  }
  const cdSize = cdParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(cdParts.length, 8);
  eocd.writeUInt16LE(cdParts.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...localParts, ...cdParts, eocd]));
}

test('extracts official letter heading skipping binding margin dots', () => {
  const margin = Array(20).fill('. ').concat(['裝 ', '訂 ', '線 ', '第 1 頁，共 1 頁']).join('\n');
  assert.equal(api.extractContentHeading(margin + '\n桃園市政府 函\n地址：桃園市'), '桃園市政府函');
  assert.equal(api.extractContentHeading(margin + '\n財團法人華碩文教基金會 函\n受文者：桃園市政府'), '財團法人華碩文教基金會函');
});

test('extracts DOCX title in pure JS without Python', async () => {
  const docx = buildStoreZip({
    'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>中小學校長及教師</w:t></w:r><w:r><w:t>專業學習社群實施計畫</w:t></w:r></w:p></w:body></w:document>'
  });
  const title = await api.extractAttachmentTitleFromBytes(docx, 'EXAMPLEORG01_115001_ATTACH1.docx');
  assert.equal(title, '中小學校長及教師專業學習社群實施計畫');
  assert.equal(
    api.buildRenamedAttachmentFilename('EXAMPLEORG01_115001_ATTACH1.docx', title),
    '附件1_中小學校長及教師專業學習社群實施計畫.docx'
  );
});

test('extracts XLSX title in pure JS without Python', async () => {
  const xlsx = buildStoreZip({
    'xl/workbook.xml': '<workbook/>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c t="inlineStr"><is><t>115社群通過名單-基礎</t></is></c></row></sheetData></worksheet>'
  });
  const title = await api.extractAttachmentTitleFromBytes(xlsx, 'EXAMPLEORG01_115001_ATTACH2.xlsx');
  assert.equal(title, '115社群通過名單');
});

test('extracts ODT title in pure JS without Python', async () => {
  const odt = buildStoreZip({
    'content.xml': '<office:document-content><office:body><text:p>桃園市115年度學生資訊教育競賽實施計畫</text:p></office:body></office:document-content>'
  });
  const title = await api.extractAttachmentTitleFromBytes(odt, 'ATTACH3.odt');
  assert.equal(title, '桃園市115年度學生資訊教育競賽實施計畫');
});
