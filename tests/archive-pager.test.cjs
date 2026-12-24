const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const src = name => join(__dirname, '../src', name);

function runArchivePageInFakeDom({ url, pagerText, pagerSpans = [], pagerLinks = [], pageSize = '10', rows = [] }) {
  const mkNode = (text, extra = {}) => ({
    textContent: text,
    getClientRects: () => [{ width: 10, height: 10 }],
    disabled: false,
    getAttribute: () => null,
    querySelectorAll: () => [],
    querySelector: () => null,
    closest: () => null,
    ...extra
  });
  const headerCells = ['操作', '公文文號', '主旨', '決行日期', '結案方式', '決行長官'].map(t => mkNode(t));
  const dataRows = rows.map((r, idx) => ({
    cells: [
      mkNode(''),
      mkNode(r.id),
      mkNode(r.subject),
      mkNode(r.date),
      mkNode(r.status),
      mkNode(r.actor)
    ],
    querySelector: sel => sel.includes('ibtnNext') ? mkNode('', { id: `FKI_GRID1_ibtnNext_${idx}` }) : null,
    querySelectorAll: () => []
  }));
  const pagerRow = {
    textContent: pagerText,
    cells: [mkNode(pagerText)],
    querySelector: () => null,
    querySelectorAll: sel => {
      if (sel.includes('span')) return pagerSpans.map(s => mkNode(s));
      if (sel === 'a') return pagerLinks.map(s => mkNode(s));
      return [];
    }
  };
  const grid = {
    rows: [
      pagerRow,
      { cells: headerCells, querySelector: () => null, querySelectorAll: () => [] },
      ...dataRows
    ]
  };
  const u = new URL(url);
  const ctx = vm.createContext({
    location: { origin: u.origin, pathname: u.pathname, search: u.search },
    window: { frameElement: null },
    getComputedStyle: () => ({ visibility: 'visible' }),
    URLSearchParams,
    document: {
      body: { innerText: '' },
      querySelector: sel => {
        if (sel === '#FKI_GRID1') return grid;
        if (sel === '#PAGE_HEAD1_ddlPAGE_COUNT') return { value: pageSize };
        return null;
      }
    }
  });
  vm.runInContext(readFileSync(src('archive-page.js'), 'utf8'), ctx);
  return ctx.archivePageAction('list-state', {});
}

test('list-state keeps Page 1/10 consistent when archiving shrinks list from 2 pages (Page 1 2) to 1 page (Page 1)', () => {
  const url = 'https://odis.tycg.gov.tw/USER/USER_LIST_WORK_Commit.aspx';
  const baseRows = [
    { id: '1150000061', subject: '補助案', date: '115/12/23 16:27', status: '存查', actor: '測試主任' },
    { id: '1150000095', subject: '研習案', date: '115/12/23 16:27', status: '存查', actor: '測試主任' }
  ];
  const before = runArchivePageInFakeDom({ url, pagerText: 'Page 1 2', pagerSpans: ['1'], pagerLinks: ['2'], rows: baseRows });
  const after = runArchivePageInFakeDom({ url, pagerText: 'Page 1', pagerSpans: ['1'], rows: baseRows.slice(1) });
  const page2 = runArchivePageInFakeDom({ url, pagerText: 'Page 1 2', pagerSpans: ['2'], pagerLinks: ['1'], rows: baseRows.slice(1) });
  const page2PlainText = runArchivePageInFakeDom({ url, pagerText: 'Page 1 2', pagerSpans: [], pagerLinks: ['1'], rows: baseRows.slice(1) });
  assert.equal(before.view, 'Page 1/10');
  assert.equal(after.view, 'Page 1/10');
  assert.equal(page2.view, 'Page 2/10');
  assert.equal(page2PlainText.view, 'Page 2/10');
  assert.equal(before.view, after.view);
  assert.notEqual(before.view, page2.view);
});

test('archiveRecordRemoved handles closed, redirected, loading, and still-open editor tabs safely', async () => {
  let editorTab = null;
  let editorDoc = undefined;
  let listView = 'Page 1/10';
  let listIds = ['1150000095'];
  const ctx = vm.createContext({
    crypto,
    Date,
    setTimeout,
    chrome: {
      runtime: { onMessage: { addListener() {} } },
      tabs: {
        onRemoved: { addListener() {} },
        get: async () => editorTab
      },
      storage: { session: { get: async () => ({}), set: async () => {}, remove: async () => {} } },
      scripting: {
        executeScript: async ({ args: [action] }) => {
          if (action === 'list-state') {
            return [{ frameId: 0, result: { view: listView, records: listIds.map(id => ({ id })) } }];
          }
          if (action === 'editor-state') {
            return editorDoc === null ? [] : [{ frameId: 0, result: { documentNo: editorDoc } }];
          }
          return [];
        }
      }
    }
  });
  vm.runInContext(readFileSync(src('archive-batch.js'), 'utf8') + '\nfunction archivePageAction() {}', ctx);
  const item = { id: '1150000061', editorTab: 2, editorFrame: 0, listView: 'Page 1/10', neighborIds: ['1150000095'] };

  // Editor closed & item removed on same Page 1/10 -> true
  assert.equal(await ctx.archiveRecordRemoved(1, item), true);

  // Page switched to Page 2/10 -> false
  listView = 'Page 2/10';
  assert.equal(await ctx.archiveRecordRemoved(1, item), false);
  listView = 'Page 1/10';

  // Editor still open showing same doc -> false
  editorTab = { id: 2, status: 'complete', url: 'https://edms.tycg.gov.tw/DocEditorHome?doc=1150000061' };
  editorDoc = '1150000061';
  assert.equal(await ctx.archiveRecordRemoved(1, item), false);

  // Editor still on DocEditorHome with unreadable doc -> false
  editorDoc = undefined;
  assert.equal(await ctx.archiveRecordRemoved(1, item), false);

  // Editor still loading -> false
  editorTab = { id: 2, status: 'loading', url: 'https://edms.tycg.gov.tw/Close.aspx' };
  assert.equal(await ctx.archiveRecordRemoved(1, item), false);

  // Editor navigated away from DocEditorHome (e.g. completion page) -> true
  editorTab = { id: 2, status: 'complete', url: 'https://edms.tycg.gov.tw/Close.aspx' };
  editorDoc = null;
  assert.equal(await ctx.archiveRecordRemoved(1, item), true);

  // Archiving the very last item on the list (0 rows left, pager disappeared) -> true
  editorTab = null;
  listIds = [];
  listView = '/10';
  assert.equal(await ctx.archiveRecordRemoved(1, { ...item, neighborIds: [] }), true);
});

test('inspect matches decision date with seconds or unpadded zeros and trailing (決) suffix while rejecting wrong minute', () => {
  const url = 'https://edms.tycg.gov.tw/DocEditorHome';
  const u = new URL(url);
  const runInspect = (signerText, treeDate, rowDate) => {
    const mk = (text, extra = {}) => ({
      textContent: text,
      getClientRects: () => [{ width: 10, height: 10 }],
      disabled: false,
      getAttribute: () => null,
      ...extra
    });
    const branch = {
      querySelector: sel => sel.includes('.rtText') ? mk(signerText) : null,
      querySelectorAll: sel => sel.includes('ul > li') ? [mk(treeDate), mk('如擬')] : []
    };
    const tree = {
      querySelector: () => branch,
      querySelectorAll: () => [branch]
    };
    const ctx = vm.createContext({
      location: { origin: u.origin, pathname: u.pathname, search: '' },
      window: { frameElement: null },
      getComputedStyle: () => ({ visibility: 'visible' }),
      document: {
        querySelector: sel => {
          if (sel === '#showDocType') return mk('文號1150000094便簽');
          if (sel.includes('RadTreeView_SignMemo')) return tree;
          return null;
        },
        querySelectorAll: sel => sel.includes('RadMenu_Top') ? [mk('傳送歸檔')] : []
      }
    });
    vm.runInContext(readFileSync(src('archive-page.js'), 'utf8'), ctx);
    return ctx.archivePageAction('inspect', { id: '1150000094', actor: '測試主任', date: rowDate });
  };
  assert.equal(runInspect('教務主任測試主任(決)', '115/12/23 16:27:08', '115/12/23 16:27').qualified, true);
  assert.equal(runInspect('教務主任測試主任', '115/12/7 9:05', '115/12/07 09:05').qualified, true);
  assert.equal(runInspect('教務主任測試主任', '115/12/23 16:28', '115/12/23 16:27').qualified, false);
});
