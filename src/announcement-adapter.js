// Runs in the school's MAIN world so CKEditor receives HTML through its own API.
async function announcementAdapter(action, payload = {}) {
  const title = document.querySelector('#content_title, #news_title_input, input[name="news_title"]');
  const body = document.querySelector('#editor_content, textarea[name="news_content"], #news_content');
  const form = title?.form;
  if (!form || !body || body.form !== form) throw new Error('找不到公告表單，請先登入並開啟新增公告。');
  if(title.disabled || title.readOnly || body.disabled) throw new Error('公告欄位無法修改。');
  if (form.querySelector('[name="nsn"]')?.value && form.querySelector('[name="nsn"]').value !== '0') throw new Error('目前是編輯既有公告，請開啟新增公告。');
  const contentId = form.querySelector('[name="content_id"]')?.value;
  const pageUrl = new URL(location.href);
  const schoolCreate = /\/modules\/school\/index\.php$/.test(pageUrl.pathname) && pageUrl.searchParams.get('op') === 'school_content_create' && pageUrl.searchParams.get('type') === 'news' && !pageUrl.searchParams.get('content_id');
  // School can allocate an upload/content identifier before a new item is saved.
  if (title.id === 'content_title' && !schoolCreate && pageUrl.protocol !== 'file:') throw new Error('目前不是學校模組的新增公告頁，請重新開啟公告。');
  if (!schoolCreate && contentId && contentId !== '0') throw new Error('目前是編輯既有公告，請開啟新增公告。');
  const controls = kind => {
    const names = kind === 'tags' ? ['tag_sn', 'tags', 'tag', 'tag_sns', 'news_tag'] : ['enable_group', 'groups'];
    return [...form.querySelectorAll('input[type="checkbox"], select')].filter(el => {
      if(names.includes(el.name.replace(/\[\]$/, ''))) return true;
      const legend = el.closest('fieldset')?.querySelector('legend')?.textContent || '';
      return el.type === 'checkbox' && (kind === 'tags' ? /套用標籤/.test(legend) : /可讀群組/.test(legend));
    });
  };
  const choices = kind => controls(kind).flatMap(el => el.tagName === 'SELECT'
    ? [...el.options].filter(o => o.value).map(o => ({value:o.value,label:o.textContent.trim(),checked:o.selected}))
    : [{value:el.value,label:([...(el.labels || [])].map(l => l.textContent).join(' ') || el.parentElement.textContent).trim(),checked:el.checked}]);
  const snapshot = {tags:choices('tags'),groups:choices('groups'),title:title.value};
  if (action === 'inspect') return snapshot;
  if (!snapshot.groups.length) throw new Error('無法辨識可讀群組，停止填入，請人工確認此校表單。');
  for (const kind of ['tags','groups']) {
    if (payload[kind].some(value => !choices(kind).some(c => c.value === value))) throw new Error('標籤或群組已變動，請重新讀取。');
    if (controls(kind).some(el => el.disabled)) throw new Error('標籤或群組欄位無法修改。');
  }
  const editor = window.CKEDITOR?.instances?.[body.id];
  if (editor && editor.status !== 'ready') throw new Error('編輯器尚未就緒，請稍後重試。');
  if (!editor && (document.querySelector('.cke, .tox') || body.hidden || getComputedStyle(body).display === 'none')) throw new Error('無法辨識編輯器，停止填入。');
  if (editor) await new Promise((resolve,reject) => {
    const timer = setTimeout(() => reject(new Error('編輯器填入逾時，請重新讀取並核對內容。')), 10000);
    editor.setData(payload.html, {callback:() => { clearTimeout(timer); editor.updateElement(); resolve(); }});
  });
  else body.value = payload.html;
  title.value = payload.title;
  for (const kind of ['tags','groups']) for (const el of controls(kind)) {
    if (el.tagName === 'SELECT') for (const option of el.options) option.selected = payload[kind].includes(option.value);
    else el.checked = payload[kind].includes(el.value);
    el.dispatchEvent(new Event('change', {bubbles:true}));
  }
  for (const el of [title,body]) el.dispatchEvent(new Event('input', {bubbles:true}));
  if (title.value !== payload.title || !body.value.trim()) throw new Error('標題或內容回讀失敗，請核對網站表單。');
  const verified = {tags:choices('tags').filter(c=>c.checked).map(c=>c.value),groups:choices('groups').filter(c=>c.checked).map(c=>c.value)};
  for (const kind of ['tags','groups']) if (JSON.stringify(verified[kind].sort()) !== JSON.stringify([...payload[kind]].sort())) throw new Error('選項回讀不一致，請核對網站表單。');
  title.focus();
  return {ok:true,...verified};
}
