const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const src = name => fs.readFileSync(path.join(__dirname, '../src', name), 'utf8');
const context = vm.createContext({ URL, URLSearchParams, Intl });
vm.runInContext(src('title.js') + src('calendar.js'), context);
// Spread into arrays of this realm; the vm context has its own Array.
const find = (...lines) => [...context.calendarCandidates(lines, '2026-09-01')]
  .map(item => [item.name, item.day, item.endDay, item.startTime, item.endTime, item.dueTime].join('|'));

test('finds event times in the ways official letters write them', () => {
  for (const [line, expected] of [
    ['時間：115年12月31日(四)下午2時至4時。', '活動|2026-12-31||14:00|16:00|'],
    ['時間：115年9月30日(星期三)下午1時30分至3時30分。', '活動|2026-09-30||13:30|15:30|'],
    ['３、日期／時間：115年10月25日（二）13:00－16:00', '活動|2026-10-25||13:00|16:00|'],
    ['時間：115年10月2日(週五)，13:00~16:00，三小時。', '活動|2026-10-02||13:00|16:00|'],
    ['時間：115年9月16日(星期三)下午1時至下午16時。', '活動|2026-09-16||13:00|16:00|'],
    ['辦理日期：115年10月30日(星期五)上午9時至下午4時30分。', '活動|2026-10-30||09:00|16:30|'],
    ['說明會時間：115年9月11日(星期五)下午2時。', '活動|2026-09-11||14:00||'],
    ['競賽日期：115年12月12日(星期六)至12月13日(星期日)。', '活動|2026-12-12|2026-12-13|||'],
    ['預訂12月13日(週日)辦理國中組。', '活動|2026-12-13||||']
  ]) assert.deepEqual(find(line), [expected], line);
  assert.deepEqual(find('線上研習：115年9月8日至10日，每日18時30分至20時'),
    ['08', '09', '10'].map(day => `活動|2026-09-${day}||18:30|20:00|`));
});

test('separates deadlines and periods from events, and ignores letter numbers', () => {
  for (const [line, expected] of [
    ['報名時間及代碼：115年12月21日至12月31日。', '報名截止|2026-12-31||||'],
    ['報名期間：即日起至115年10月11日(星期日)。', '報名截止|2026-10-11||||'],
    ['報名截止時間：115年10月26日(星期一)下午5時止。', '報名截止|2026-10-26||||17:00'],
    ['報名時間：採網路報名，自115年12月1日起至116年1月14日下午5時止。', '報名截止|2027-01-14||||17:00'],
    ['報名資訊：9/21(6:00)起至9/28止，至網站報名。', '報名截止|2026-09-28||||'],
    ['請於115年10月21日(星期三)17時前完成表單回報', '期限|2026-10-21||||17:00'],
    ['授權期間：自115年2月1日起至118年1月31日止（共3年）。', '期間結束|2029-01-31||||'],
    ['報名日期：12月21日至1月5日', '報名截止|2027-01-05||||']
  ]) assert.deepEqual(find(line), [expected], line);
  assert.deepEqual(find('依據某大學115年12月17日某大科字第1150000001號函辦理。', '發文日期：中華民國115年12月21日', '日期：115年2月30日'), []);
});

test('each session keeps its own place and topic; a shared place applies to all', () => {
  const sessions = [...context.calendarCandidates(['主題一：程式設計。', '時間：115年10月2日13:00-16:00。', '地點：甲教室。', '主題二：無人機。', '時間：115年10月14日14:00-16:00。', '地點：乙教室。'], '2026-09-01')];
  assert.deepEqual(sessions.map(s => `${s.topic}@${s.place}`), ['程式設計@甲教室', '無人機@乙教室']);
  const shared = [...context.calendarCandidates(['時間：115年10月2日13:00-16:00。', '時間：115年10月9日13:00-16:00。', '會議連結：Google Meet 線上會議室 https://meet.google.com/abc-defg-hij 。'], '2026-09-01')];
  assert.deepEqual(shared.map(s => s.place), Array(2).fill('https://meet.google.com/abc-defg-hij'));
});

test('calendar links use real times, and the all-day end is exclusive', () => {
  const timed = new URL(context.calendarEventUrl({ title: '研習', day: '2026-12-31', endDay: '2026-12-31', startTime: '14:00', endTime: '16:00', place: '教室', notes: '備註' })).searchParams;
  assert.equal(timed.get('dates'), '20261231T140000/20261231T160000');
  assert.equal(timed.get('ctz'), 'Asia/Taipei');
  assert.equal(timed.get('location'), '教室');
  assert.equal(new URL(context.calendarEventUrl({ title: '競賽', day: '2026-12-31', endDay: '2026-12-31', notes: '' })).searchParams.get('dates'), '20261231/20270101');
});

test('dialog asks when there are several dates and keeps what the user typed', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await page.setContent('<!doctype html><html lang="zh-Hant-TW"><body><p>公文</p></body></html>');
    await page.addStyleTag({ content: src('content.css') });
    await page.addScriptTag({ content: src('title.js') + src('calendar.js') });
    const open = text => page.evaluate(html => {
      window.opened = [];
      window.open = url => { window.opened.push(url); };
      calendarToday = () => '2026-12-23';
      buildAccessibleFragment = () => html;
      showCalendarReminder({ subject: '轉知某大學辦理管理系統教育訓練一案，請資訊組長踴躍報名參加，並准予出席人員公（差）假登記，請查照。', documentNo: '1150000001', text: '' });
    }, text);
    const submit = page.locator('#tycg-calendar-dialog button[type=submit]');
    const field = name => page.locator(`#tycg-calendar-dialog [name=${name}]`);
    await open('<ol><li>報名時間及代碼：115年12月21日至12月31日。</li><li>全教網報名代碼：1234567。</li><li>時間：115年12月31日(四)下午2時至4時。</li><li>會議連結：<a href="https://meet.google.com/abc-defg-hij">Google Meet 線上會議室</a>。</li></ol>');
    assert.equal(await field('eventTitle').inputValue(), '某大學辦理管理系統教育訓練');
    assert.equal(await field('day').inputValue(), '');
    await submit.click();
    assert.equal(await page.evaluate(() => window.opened.length), 0);
    await page.locator('#tycg-calendar-dialog fieldset label', { hasText: '活動' }).first().click();
    assert.equal(await field('startTime').inputValue(), '14:00');
    assert.equal(await field('place').inputValue(), 'https://meet.google.com/abc-defg-hij');
    assert.match(await field('notes').inputValue(), /1150000001[\s\S]*全教網報名代碼：1234567/);
    const output = path.resolve(__dirname, '../test-output/calendar');
    fs.mkdirSync(output, { recursive: true });
    await page.screenshot({ path: path.join(output, 'dialog.png') });
    await submit.click();
    const sent = new URL((await page.evaluate(() => window.opened))[0]).searchParams;
    assert.equal(sent.get('dates'), '20261231T140000/20261231T160000');
    // A typed title survives choosing another date; the deadline becomes an all-day event.
    await field('eventTitle').fill('我的標題');
    await page.locator('#tycg-calendar-dialog fieldset label', { hasText: '報名截止' }).click();
    assert.equal(await field('eventTitle').inputValue(), '我的標題');
    assert.equal(await field('startTime').isVisible(), false);
    await submit.click();
    assert.equal(new URL((await page.evaluate(() => window.opened))[1]).searchParams.get('dates'), '20261231/20270101');
    // An end before the start is refused.
    await field('endDay').fill('2026-12-01');
    await submit.click();
    assert.equal(await page.evaluate(() => window.opened.length), 2);
    // A single upcoming date is filled in directly; a missing end time must be supplied.
    await page.locator('#tycg-calendar-dialog header [data-close]').click();
    await open('<p>說明會時間：115年12月30日下午2時。</p>');
    assert.equal(await field('day').inputValue(), '2026-12-30');
    await submit.click();
    assert.equal(await page.evaluate(() => window.opened.length), 0);
    await page.locator('#tycg-calendar-dialog header [data-close]').click();
    await open('<p>沒有日期。</p>');
    assert.match(await page.locator('#tycg-calendar-dialog [data-hint]').textContent(), /找不到日期/);
  } finally { await browser.close(); }
});
