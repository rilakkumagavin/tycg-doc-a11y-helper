// Local integration check; supply an already-downloaded DOCX as the fixture.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

async function main() {
  const source = process.argv[2];
  if (!source || path.extname(source).toLowerCase() !== '.docx') throw new Error('Supply a DOCX fixture path');
  const content = fs.readFileSync(source);
  const context = vm.createContext({ document: {body:{innerText:''}}, window:{top:1,self:2} });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/content.js'), 'utf8'), context);
  const folderName = context.buildArchiveFolderName({subject:'Archive smoke test', documentNo:'TEST'});
  const targetFolder = path.resolve(__dirname, '../test-output/archive-smoke', folderName);
  const post = async (route, payload) => {
    const port = Number(process.argv[3] || 17630);
    const response = await fetch(`http://127.0.0.1:${port}/${route}`, {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload),
      signal:AbortSignal.timeout(10000)
    });
    const result = await response.json();
    assert.equal(result.ok, true, result.error);
    return result;
  };
  const html = await post('write-text', {targetFolder,filename:'document.html',content:'<!doctype html><html lang="en"><title>Test</title><h1>Archive test</h1></html>'});
  const file = await post('write-base64', {targetFolder,filename:'renamed-attachment.docx',base64:content.toString('base64')});
  assert.equal(path.dirname(html.path), path.dirname(file.path));
  const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
  assert.equal(hash(fs.readFileSync(file.path)), hash(content));
  assert.ok(fs.readFileSync(html.path, 'utf8').includes('Archive test'));
  console.log(JSON.stringify({ok:true,targetFolder,attachmentBytes:content.length,sha256:hash(content)},null,2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
