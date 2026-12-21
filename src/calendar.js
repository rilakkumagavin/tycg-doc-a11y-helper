function calendarDay(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || year > 9998 || date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return '';
  return date.toISOString().slice(0, 10);
}

function calendarDeadline(text) {
  const dates = new Set();
  const normalized = String(text).normalize('NFKC');
  for (const match of normalized.matchAll(/(?:民國\s*)?(\d{2,4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:\s*\([^)]{1,12}\))?/g)) {
    const prefix = normalized.slice(Math.max(0, match.index - 16), match.index);
    const suffix = normalized.slice(match.index + match[0].length);
    if (!/截止(?:日期|日)?\s*[:：]?\s*$/.test(prefix) && !/^\s*(?:以前|前|截止)/.test(suffix)) continue;
    const year = Number(match[1]) + (match[1].length < 4 ? 1911 : 0);
    const date = calendarDay(year, Number(match[2]), Number(match[3]));
    if (date) dates.add(date);
  }
  return dates.size === 1 ? [...dates][0] : '';
}

function calendarEventUrl(title, day, notes) {
  const next = new Date(day + 'T00:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  const url = new URL('https://calendar.google.com/calendar/render');
  url.search = new URLSearchParams({
    action: 'TEMPLATE', text: title,
    dates: day.replaceAll('-', '') + '/' + next.toISOString().slice(0,10).replaceAll('-', ''),
    details: notes
  });
  return url.href;
}

function showCalendarReminder(data) {
  const dialog = document.createElement('dialog');
  dialog.id = 'tycg-calendar-dialog';
  dialog.setAttribute('aria-labelledby', 'tycg-calendar-heading');
  dialog.innerHTML = `<form>
    <h2 id="tycg-calendar-heading">Google 行事曆提醒</h2>
    <label>事件名稱 <input name="eventTitle" required maxlength="180"></label>
    <label>到期日期 <input name="day" type="date" required min="1900-01-01" max="9998-12-31"></label>
    <p data-hint></p>
    <label>備註（選填） <textarea name="notes" maxlength="500"></textarea></label>
    <p>將以全天活動開啟 Google 行事曆。請選擇自己的月曆，新增通知（例如提前一天），再儲存。</p>
    <p>按下「開啟 Google 行事曆」會將上方欄位傳給 Google。</p>
    <button type="submit">開啟 Google 行事曆</button>
    <button type="button" data-close>取消</button>
  </form>`;
  const form = dialog.querySelector('form');
  const day = calendarDeadline(data.text);
  form.elements.eventTitle.value = String(data.subject || '公文期限提醒').slice(0,180);
  form.elements.day.value = day;
  dialog.querySelector('[data-hint]').textContent = day ? '已找到可能的截止日，請對照公文確認。' : '請對照公文填寫截止日。';
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove(), {once:true});
  form.addEventListener('submit', event => {
    event.preventDefault();
    const title = form.elements.eventTitle.value.trim();
    if (!title) { form.elements.eventTitle.value = ''; form.reportValidity(); return; }
    window.open(calendarEventUrl(title, form.elements.day.value, form.elements.notes.value.trim()), '_blank', 'noopener,noreferrer');
  });
  document.body.append(dialog);
  dialog.showModal();
}
