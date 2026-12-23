function calendarDay(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || year > 9998 || date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return '';
  return date.toISOString().slice(0, 10);
}

function calendarNextDay(day) {
  const next = new Date(day + 'T00:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

function calendarToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

// One entry per paragraph or list item of the generated HTML; link addresses follow their text.
function calendarLines(html) {
  return String(html)
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 $1 ')
    .replace(/<(?:br|\/?(?:p|li|ol|ul|h\d|div|table|tr))\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&')
    .split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

const CAL_DATE = String.raw`(?:(?:(\d{2,4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*日|(?<![\d/.])(\d{3,4})[/.](\d{1,2})[/.](\d{1,2})(?![\d/.])|(?<![\d/.])(\d{1,2})\/(\d{1,2})(?![\d/]))`;
const CAL_TIME = String.raw`(上午|早上|中午|下午|晚上|晚間)?\s*(\d{1,2})\s*(?::\s*(\d{2})|時\s*(?:(\d{1,2})\s*分|(半))?)`;
const CAL_NOTE = String.raw`(?:\s*\([^)]{1,12}\))?`;
const CAL_TO = String.raw`\s*(?:起)?\s*(?:至|到|~|-|–|—)+\s*`;

function calendarTime(match, after) {
  if (!match) return '';
  let hour = Number(match[2]);
  const minute = match[5] ? 30 : Number(match[3] || match[4] || 0);
  if (/下午|晚/.test(match[1] || '') && hour < 12) hour += 12;
  if (/上午|早上/.test(match[1] || '') && hour === 12) hour = 0;
  const format = () => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  // 下午1時30分至3時30分: the end leaves out 下午.
  if (after && !match[1] && hour < 12 && format() <= after) hour += 12;
  return hour < 24 && minute < 60 ? format() : '';
}

// Finds the dates a reader would put in a calendar. Nothing is chosen here; the dialog asks.
function calendarCandidates(lines, today = calendarToday()) {
  const found = [];
  let year = 0;
  lines.forEach((line, index) => {
    if (/^\s*(?:發文|收文)日期/.test(line)) return;
    const text = line.normalize('NFKC');
    const pattern = new RegExp(CAL_DATE, 'g');
    let match, previous = '';
    const read = parts => {
      const written = parts[1] || parts[4];
      const month = Number(parts[2] || parts[5] || parts[7]), date = Number(parts[3] || parts[6] || parts[8]);
      if (written) {
        const value = Number(written) + (written.length < 4 ? 1911 : 0);
        return { day: calendarDay(value, month, date), year: value };
      }
      const base = previous ? Number(previous.slice(0, 4)) : year || Number(today.slice(0, 4));
      let day = calendarDay(base, month, date);
      // 12月21日至1月5日 crosses the new year.
      if (day && previous && day < previous) day = calendarDay(base + 1, month, date);
      return { day, year: base };
    };
    while ((match = pattern.exec(text))) {
      const first = read(match);
      if (!first.day) continue;
      let rest = text.slice(pattern.lastIndex);
      // 115年7月8日桃教資字第…號 is the number of another letter, not a date to remember.
      if (/^[^,，;。]{0,30}字第/.test(rest)) continue;
      year = first.year;
      previous = first.day;
      const take = expression => {
        const part = new RegExp('^' + expression).exec(rest);
        if (part) rest = rest.slice(part[0].length);
        return part;
      };
      take(CAL_NOTE);
      let end = '', firstTime = '', lastTime = '';
      const time = new RegExp(String.raw`^\s*[,，]?\s*(?:每日|每天)?\s*` + CAL_TIME).exec(rest);
      if (time) { rest = rest.slice(time[0].length); firstTime = calendarTime(time); }
      const range = new RegExp('^' + CAL_TO + CAL_DATE).exec(rest);
      const sameMonth = !range && new RegExp('^' + CAL_TO + String.raw`(\d{1,2})\s*日`).exec(rest);
      if (range || sameMonth) {
        end = range ? read(range).day : calendarDay(Number(first.day.slice(0, 4)), Number(first.day.slice(5, 7)), Number(sameMonth[1]));
        rest = rest.slice((range || sameMonth)[0].length);
        take(CAL_NOTE);
        if (end < first.day) end = '';
        if (end) previous = end;
      }
      const daily = Boolean(end) && /^\s*[,，]?\s*(?:每日|每天)/.test(rest);
      const second = new RegExp((end ? String.raw`^\s*[,，]?\s*(?:每日|每天)?\s*` : '^' + CAL_TO) + CAL_TIME).exec(rest);
      if (second) {
        rest = rest.slice(second[0].length);
        lastTime = calendarTime(second, end ? '' : firstTime);
        if (daily) {
          firstTime = lastTime;
          const third = new RegExp('^' + CAL_TO + CAL_TIME).exec(rest);
          lastTime = calendarTime(third, firstTime);
          if (third) rest = rest.slice(third[0].length);
        }
      }
      pattern.lastIndex = text.length - rest.length;

      const before = text.slice(0, match.index).split(/[。;]/).pop();
      const signup = /報名|徵稿|徵件|投稿|收件/.test(before);
      const until = /^\s*(?:\([^)]*\)\s*)?止/.test(rest);
      const closes = until || /^\s*(?:\([^)]*\)\s*)?(?:以前|之?前|截止)/.test(rest) || /截止[^,，]{0,6}$/.test(before) ||
        (signup && /即日起\s*(?:至|到)\s*$/.test(before));
      const period = /期程|期間|期限|執行時間|實施對象|授權|履約|保固/.test(before) && !signup;
      const add = item => {
        if (!found.some(other => ['kind', 'day', 'endDay', 'startTime', 'endTime'].every(key => other[key] === item[key]))) found.push(item);
      };
      const base = { line: index, source: line, endDay: '', startTime: '', endTime: '', dueTime: '' };
      if (closes || (signup && end)) {
        add({ ...base, kind: period && until ? 'other' : 'deadline', name: /報名/.test(before) ? '報名截止' : period && until ? '期間結束' : '期限',
          day: end || first.day, dueTime: lastTime || (end ? '' : firstTime) });
      } else if (signup) {
        add({ ...base, kind: 'other', name: '報名開始', day: first.day, dueTime: firstTime });
      } else if (period) {
        add({ ...base, kind: 'other', name: '期間', day: first.day, endDay: end });
      } else if (firstTime || /時間|日期|場次|舉行|舉辦|辦理|預[定訂]|召開|[初複決]賽|[A-Z]類/.test(before + rest.slice(0, 20))) {
        if (daily && firstTime) {
          for (let day = first.day, count = 0; day <= end && count < 7; day = calendarNextDay(day), count++) {
            add({ ...base, kind: 'event', name: '活動', day, startTime: firstTime, endTime: lastTime });
          }
        } else {
          add({ ...base, kind: 'event', name: '活動', day: first.day, endDay: end, startTime: firstTime, endTime: firstTime ? lastTime : '' });
        }
      } else {
        add({ ...base, kind: 'other', name: '其他日期', day: first.day, endDay: end });
      }
    }
  });

  const events = found.filter(item => item.kind === 'event');
  const places = lines.map((line, index) => ({ index, text: calendarPlace(line) })).filter(place => place.text);
  const distinct = new Set(places.map(place => place.text));
  for (const item of events) {
    const following = events.find(other => other.line > item.line)?.line ?? Infinity;
    const preceding = events.filter(other => other.line < item.line).pop()?.line ?? -1;
    const own = places.find(place => place.index >= item.line && place.index < following);
    item.place = own?.text || (distinct.size === 1 ? places[0].text : '');
    const inline = /(?:課程|活動|研習)?主題\s*[：:]\s*([^，,；;。]+)/.exec(item.source);
    const heading = lines.slice(preceding + 1, item.line).reverse()
      .map(line => /^(?:主題|場次|課程名稱|活動名稱|研習名稱)[^：:]{0,6}[：:]\s*(.+)$/.exec(line)).find(Boolean);
    item.topic = String(inline?.[1] || heading?.[1] || '').replace(/。$/, '').trim().slice(0, 80);
  }
  const order = { event: 0, deadline: 1, other: 2 };
  return found.sort((a, b) => (a.day < today) - (b.day < today) || order[a.kind] - order[b.kind] || a.day.localeCompare(b.day));
}

function calendarPlace(line) {
  const meeting = /https:\/\/(?:meet\.google\.com|[\w.-]*zoom\.us|[\w.-]*webex\.com|teams\.microsoft\.com)\/[^\s<>"'，。；）)]+/i.exec(line);
  if (meeting) return meeting[0];
  const named = /(?:地點|會場)\s*[：:]\s*(.+)$/.exec(line);
  return named ? named[1].replace(/。$/, '').trim().slice(0, 150) : '';
}

function calendarNotes(data, lines, item) {
  const parts = [];
  if (data.documentNo) parts.push(`公文文號：${data.documentNo}`);
  if (item) parts.push(`公文原文：${item.source.length > 280 ? item.source.slice(0, 280) + '…' : item.source}`);
  for (const line of lines) {
    if (parts.length >= 6) break;
    if (line !== item?.source && line.length <= 160 && /^(?:.{0,8}報名.{0,8}|.{0,6}(?:代碼|活動編號|會議連結|會議代碼|攜帶物品))\s*[：:]/.test(line)) parts.push(line);
  }
  let notes = '';
  for (const part of parts) if (notes.length + part.length < 500) notes += (notes ? '\n' : '') + part;
  return notes;
}

function calendarEventUrl({ title, day, endDay, startTime, endTime, place, notes }) {
  const compact = value => value.replace(/[-:]/g, '');
  const last = endDay || day;
  const dates = startTime
    ? `${compact(day)}T${compact(startTime)}00/${compact(last)}T${compact(endTime)}00`
    : `${compact(day)}/${compact(calendarNextDay(last))}`;
  const url = new URL('https://calendar.google.com/calendar/render');
  const query = { action: 'TEMPLATE', text: title, dates, details: notes || '' };
  if (startTime) query.ctz = 'Asia/Taipei';
  if (place) query.location = place;
  url.search = new URLSearchParams(query);
  return url.href;
}

function calendarWhen(item) {
  const show = day => {
    const date = new Date(day + 'T00:00:00Z');
    return `${date.getUTCFullYear()}/${date.getUTCMonth() + 1}/${date.getUTCDate()}（${'日一二三四五六'[date.getUTCDay()]}）`;
  };
  let text = show(item.day);
  if (item.endDay && item.endDay !== item.day) text += ` 至 ${show(item.endDay)}`;
  if (item.startTime) text += ` ${item.startTime}${item.endTime ? `–${item.endTime}` : ' 開始'}`;
  if (item.dueTime) text += ` ${item.dueTime}`;
  return text;
}

function showCalendarReminder(data) {
  document.getElementById('tycg-calendar-dialog')?.remove();
  const dialog = document.createElement('dialog');
  dialog.id = 'tycg-calendar-dialog';
  dialog.setAttribute('aria-labelledby', 'tycg-calendar-heading');
  dialog.innerHTML = `<form>
    <header><h2 id="tycg-calendar-heading">加入 Google 行事曆</h2><button type="button" aria-label="關閉" title="關閉" data-close>×</button></header>
    <fieldset data-dates><legend>公文中的日期</legend></fieldset>
    <p data-hint role="status"></p>
    <label>事件名稱 <input name="eventTitle" required maxlength="180"></label>
    <label class="inline"><input name="allDay" type="checkbox"> 全天</label>
    <div class="row"><label>開始日期 <input name="day" type="date" required min="1900-01-01" max="9998-12-31"></label>
      <label data-time>開始時間 <input name="startTime" type="time"></label></div>
    <div class="row"><label>結束日期 <input name="endDay" type="date" required min="1900-01-01" max="9998-12-31"></label>
      <label data-time>結束時間 <input name="endTime" type="time"></label></div>
    <label>地點（選填） <input name="place" maxlength="300"></label>
    <label>備註（選填） <textarea name="notes" maxlength="500" rows="4"></textarea></label>
    <p>按下按鈕會把上方欄位傳給 Google，並開啟新增活動頁面。請在那裡選擇月曆、設定通知，再按儲存。</p>
    <footer><button type="submit">開啟 Google 行事曆</button><button type="button" data-close>取消</button></footer>
  </form>`;
  const form = dialog.querySelector('form');
  const fields = form.elements;
  const hint = dialog.querySelector('[data-hint]');
  const today = calendarToday();
  let lines;
  try { lines = calendarLines(buildAccessibleFragment(data)); } catch { lines = String(data.text || '').split('\n').map(line => line.trim()).filter(Boolean); }
  const candidates = calendarCandidates(lines, today).slice(0, 12);
  const subject = tidyTitle(data.subject).replace(/^轉知/, '') || '公文提醒';

  // Switching dates refreshes these fields unless the user has typed in them.
  const filled = {};
  const fill = (name, value) => {
    if (name in filled && fields[name].value !== filled[name]) return;
    fields[name].value = value;
    filled[name] = fields[name].value;
  };
  const syncTimes = () => {
    for (const label of dialog.querySelectorAll('[data-time]')) label.hidden = fields.allDay.checked;
    fields.startTime.required = fields.endTime.required = !fields.allDay.checked;
  };
  const choose = item => {
    const timed = Boolean(item?.startTime);
    let title = subject;
    if (item?.topic) title = `${item.topic}（${subject}）`;
    if (item && item.kind !== 'event') title = `${item.name}：${subject}${item.dueTime ? `（${item.dueTime}）` : ''}`;
    fill('eventTitle', title.slice(0, 180));
    fill('place', item?.place || '');
    fill('notes', calendarNotes(data, lines, item));
    fields.allDay.checked = !timed;
    fields.day.value = item?.day || '';
    fields.endDay.value = item?.endDay || item?.day || '';
    fields.startTime.value = item?.startTime || '';
    fields.endTime.value = item?.endTime || '';
    syncTimes();
    hint.textContent = !item ? '請對照公文填寫日期。'
      : item.day < today ? '這個日期已經過了，請確認是否要加入。'
      : timed && !item.endTime ? '公文沒有寫結束時間，請自行填寫。'
      : '已帶入選擇的日期，請對照公文確認。';
  };

  const list = dialog.querySelector('[data-dates]');
  const addOption = (item, title, detail) => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio'; input.name = 'candidate';
    const text = document.createElement('span');
    const strong = document.createElement('strong');
    strong.textContent = title;
    text.append(strong);
    if (detail) {
      const small = document.createElement('small');
      small.textContent = detail.length > 90 ? detail.slice(0, 90) + '…' : detail;
      text.append(small);
    }
    label.append(input, text);
    input.addEventListener('change', () => choose(item));
    list.append(label);
    return input;
  };
  const inputs = candidates.map(item => addOption(item, `${item.name}　${calendarWhen(item)}${item.day < today ? '（已過）' : ''}`, item.source));
  const manual = addOption(null, '自行填寫日期', '');
  const upcoming = candidates.filter(item => item.day >= today);
  const only = upcoming.length === 1 && upcoming[0].kind !== 'other' ? candidates.indexOf(upcoming[0]) : -1;
  if (only >= 0) { inputs[only].checked = true; choose(candidates[only]); }
  else {
    choose(null);
    if (candidates.length) hint.textContent = `找到 ${candidates.length} 個日期，請選擇要加入的那一個。`;
    else { manual.checked = true; hint.textContent = '公文中找不到日期，請自行填寫。'; }
  }

  fields.allDay.addEventListener('change', syncTimes);
  fields.day.addEventListener('change', () => { if (!fields.endDay.value || fields.endDay.value < fields.day.value) fields.endDay.value = fields.day.value; });
  form.addEventListener('input', () => fields.endDay.setCustomValidity(''));
  for (const button of dialog.querySelectorAll('[data-close]')) button.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const title = fields.eventTitle.value.trim();
    if (!title) { fields.eventTitle.value = ''; form.reportValidity(); return; }
    const timed = !fields.allDay.checked;
    const start = fields.day.value + (timed ? fields.startTime.value : ''), end = fields.endDay.value + (timed ? fields.endTime.value : '');
    if (timed ? end <= start : end < start) {
      fields.endDay.setCustomValidity('結束時間必須晚於開始時間。');
      form.reportValidity();
      return;
    }
    window.open(calendarEventUrl({
      title, day: fields.day.value, endDay: fields.endDay.value,
      startTime: timed ? fields.startTime.value : '', endTime: timed ? fields.endTime.value : '',
      place: fields.place.value.trim(), notes: fields.notes.value.trim()
    }), '_blank', 'noopener,noreferrer');
    hint.textContent = '已開啟 Google 行事曆，請在新分頁按儲存。' + (candidates.length > 1 ? '還要加入其他日期，可以再選一個。' : '');
  });
  document.body.append(dialog);
  dialog.showModal();
}
