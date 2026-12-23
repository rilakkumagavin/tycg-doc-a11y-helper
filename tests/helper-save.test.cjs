const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

// Runs a copy of the helper on its own port, never the installed one.
test('helper reuses a document folder without duplicating or losing files', { skip: process.platform !== 'win32' }, async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'qx-helper-'));
  const port = 18000 + Math.floor(Math.random() * 1000);
  fs.mkdirSync(path.join(work, 'helper'));
  fs.copyFileSync(path.join(__dirname, '../helper/start-helper.ps1'), path.join(work, 'helper/start-helper.ps1'));
  const helper = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(work, 'helper/start-helper.ps1'), '-Port', String(port)], { stdio: 'ignore', windowsHide: true });
  const call = async (route, body = {}) => (await fetch(`http://127.0.0.1:${port}${route}`, { method: 'POST', body: JSON.stringify(body) })).json();
  try {
    for (let i = 0; ; i++) {
      try { if ((await call('/ping')).keepsPreviousVersions) break; } catch {}
      if (i > 100) throw new Error('helper did not start');
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    const root = path.join(work, 'archive');
    const older = path.join(root, '1150901-研習計畫_1150000108'), folder = path.join(root, '1150902-研習計畫_1150000108');
    for (const dir of [older, folder, path.join(root, '1150903-別的主旨_1150000108')]) fs.mkdirSync(dir, { recursive: true });
    const find = folderTail => call('/list-folder', { rootFolder: root, documentNo: '1150000108', folderTail });
    const found = await find('研習計畫_1150000108');
    assert.equal(found.folder, folder);
    assert.equal(found.reuse, true);
    assert.equal((await find('不同主旨_1150000108')).folder, '');

    const save = (filename, text, extra) => call('/write-base64', { targetFolder: folder, filename, base64: Buffer.from(text).toString('base64'), ...extra });
    const pdf = text => `%PDF-1.4 ${text} %%EOF`;
    const names = () => fs.readdirSync(folder).sort();
    fs.writeFileSync(path.join(folder, '附件1_計畫.pdf'), pdf('one'));
    const same = await save('115_ATTACH1.pdf', pdf('one'));
    assert.equal(same.unchanged, true);
    assert.equal(path.basename(same.path), '附件1_計畫.pdf');
    assert.deepEqual(names(), ['附件1_計畫.pdf']);

    // Same bytes under another attachment number is a separate attachment.
    await save('115_ATTACH2.pdf', pdf('one'));
    assert.ok(names().includes('115_ATTACH2.pdf'));

    await save('115_本文原檔.pdf', pdf('old'));
    await save('115_本文原檔.pdf', pdf('new'));
    assert.equal(fs.readFileSync(path.join(folder, '115_本文原檔.pdf'), 'utf8'), pdf('new'));
    const kept = names().filter(name => /_舊版\d/.test(name));
    assert.equal(kept.length, 1);
    assert.equal(fs.readFileSync(path.join(folder, kept[0]), 'utf8'), pdf('old'));

    // A broken download leaves the good file alone.
    assert.equal((await save('115_本文原檔.pdf', '%PDF-1.4 cut')).ok, false);
    assert.equal(fs.readFileSync(path.join(folder, '115_本文原檔.pdf'), 'utf8'), pdf('new'));

    await save('合併.pdf', pdf('m1'), { skipRename: true });
    assert.equal((await save('合併.pdf', pdf('m2'), { skipRename: true })).ok, true);
    assert.equal(fs.readFileSync(path.join(folder, '合併.pdf'), 'utf8'), pdf('m2'));

    const write = content => call('/write-text', { targetFolder: folder, filename: '115_無障礙.html', content });
    await write('甲'); await write('甲');
    assert.equal(names().filter(name => name.includes('無障礙')).length, 1);
    await write('乙');
    assert.equal(names().filter(name => name.includes('無障礙')).length, 2);
    assert.equal(names().some(name => name.startsWith('_tmp_')), false);
    assert.deepEqual(fs.readdirSync(older), []);
  } finally {
    helper.kill();
    await new Promise(resolve => setTimeout(resolve, 300));
    fs.rmSync(work, { recursive: true, force: true });
  }
});
