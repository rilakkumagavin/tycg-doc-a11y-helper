(() => {
  const grid = document.querySelector('#FKI_GRID1');
  const rows = archivePageAction('rows');
  if (!grid || !rows || document.querySelector('.qx-archive')) return;

  function element(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }

  function button(text, onClick) {
    const node = element('button', text);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }

  const panel = element('section');
  panel.className = 'qx-archive';
  panel.title = `公文助手 v${chrome.runtime.getManifest().version}`;
  panel.setAttribute('aria-label', '公文助手批次歸檔');
  const status = element('span');
  status.setAttribute('role', 'status');
  const review = element('div');
  review.className = 'qx-archive-review';
  const controls = new Map();
  let token;
  let busy = false;
  let remoteBusy = false;
  let reviewed = [];
  let confirmedIds;
  const reviewSelection = new Set();

  const start = button('一鍵歸檔', () => run('REVIEW', { ids: selected() }));
  panel.append(start, status, review);
  grid.before(panel);
  for (const item of rows.filter(row => row.eligible)) {
    const arrow = document.getElementById(item.arrowId);
    if (!arrow || controls.has(item.id)) continue;
    const input = element('input');
    input.type = 'checkbox';
    input.setAttribute('aria-label', `選取公文 ${item.id} 歸檔`);
    input.className = 'qx-archive-check';
    input.addEventListener('click', event => event.stopPropagation());
    input.addEventListener('change', refresh);
    arrow.after(input);
    controls.set(item.id, input);
  }

  function selected() {
    return [...controls].filter(([, input]) => input.checked).map(([id]) => id);
  }

  function refresh() {
    const locked = busy || remoteBusy || Boolean(token);
    start.disabled = locked || !selected().length;
    controls.forEach(input => { input.disabled = locked; });
    if (!locked) status.textContent = selected().length ? `已勾選 ${selected().length} 件` : '請勾選要核對的存查公文';
  }

  function render(result) {
    if (result.reviewed) reviewed = result.reviewed;
    if (result.token) token = result.token;
    if (result.confirmedIds) confirmedIds = new Set(result.confirmedIds);
    if (!token) return;
    review.replaceChildren();
    const count = reviewed.filter(item => !item.reason).length;
    const selecting = !confirmedIds && !result.busy && !result.pending && !result.complete;
    const send = button('', () => run('SEND', { ids: [...reviewSelection] }));
    function refreshConfirmation() {
      send.textContent = `確認送歸檔 ${reviewSelection.size} 件`;
      send.disabled = reviewSelection.size === 0;
    }
    const outcomes = new Map((result.results || []).map(item => [item.id, item]));
    const rows = element('ul');
    for (const item of reviewed) {
      const line = element('li');
      if (selecting && !item.reason) {
        const choice = element('input');
        choice.type = 'checkbox';
        choice.checked = reviewSelection.has(item.id);
        choice.className = 'qx-archive-check qx-archive-review-check';
        choice.setAttribute('aria-label', `確認送歸檔公文 ${item.id}`);
        choice.addEventListener('change', () => {
          if (choice.checked) reviewSelection.add(item.id);
          else reviewSelection.delete(item.id);
          refreshConfirmation();
        });
        line.append(choice);
      }
      line.append(`${item.id}　${item.subject}`);
      if (item.opinion) {
        line.append(`　｜${item.deputy || item.actor}「`);
        if (!/^如擬[。．.]?$/.test(item.opinion)) line.append(item.opinion);
        else {
          const highlight = element('mark', item.opinion);
          highlight.className = 'qx-archive-opinion-match';
          line.append(highlight);
        }
        line.append('」');
      }
      const outcome = outcomes.get(item.id);
      const detail = outcome?.state === 'sent' ? '已送歸檔' :
        outcome?.reason || item.reason || (confirmedIds && !confirmedIds.has(item.id) ? '未選取' : '');
      if (detail) line.append(`　｜${detail}`);
      rows.append(line);
    }
    review.append(rows);
    if (result.busy) {
      status.textContent = result.progress || '批次處理中…';
      return;
    }
    if (result.pending) {
      status.textContent = `${result.pending.id}　${result.pending.reason}`;
      review.append(button('已完成，檢查並續送', () => run('RESUME')));
    } else if (result.complete) {
      const sent = [...outcomes.values()].filter(outcome => outcome.state === 'sent').length;
      status.textContent = `批次處理完成，已確認送歸檔 ${sent} 件`;
    } else {
      status.textContent = count ? '請核對批示，勾選要送至檔案室的公文。' : '沒有讀到可供確認的批示。';
      if (selecting && count) {
        refreshConfirmation();
        review.append(send);
      }
    }
    review.append(button(result.complete ? '關閉結果' : '取消批次', () => run('CANCEL')));
  }

  async function run(action, data = {}) {
    if (busy) return;
    busy = true;
    refresh();
    const buttons = [...review.querySelectorAll('button, input')].filter(node => !node.disabled);
    buttons.forEach(node => { node.disabled = true; });
    status.textContent = action === 'REVIEW' ? '正在逐件核對決行意見…' : '正在處理批次歸檔…';
    let error;
    try {
      const attempt = {};
      const result = await request({ type: `ARCHIVE_BATCH_${action}`, token, ...data }, attempt);
      if (!result) {
        const saved = await request({ type: 'ARCHIVE_BATCH_STATUS' });
        if (saved?.token || saved?.busy) {
          remoteBusy = Boolean(saved.busy);
          if (saved.token) render(saved);
          else status.textContent = saved.progress || '批次處理中…';
          if (saved.busy) setTimeout(restore, 750);
          return;
        }
        if (saved?.error) throw new Error(saved.error);
        throw new Error(attempt.code + ' ' + (action === 'REVIEW'
          ? '公文助手未收到背景回覆。請重新整理「決行公文」頁後再核對。'
          : '公文助手未收到背景回覆。請先核對公文是否已送出，再重新整理「決行公文」頁。'));
      }
      if (result.error) throw new Error(result.error);
      if (action === 'CANCEL') {
        token = undefined;
        reviewed = [];
        confirmedIds = undefined;
        reviewSelection.clear();
        review.replaceChildren();
      } else render(result);
    } catch (reason) {
      error = reason.message;
    } finally {
      busy = false;
      refresh();
      buttons.forEach(node => { node.disabled = false; });
      if (error) status.textContent = error;
    }
  }

  // Only fall back before dispatch. Never replay a command after a lost reply.
  function viaPort(message, attempt) {
    return new Promise((resolve, reject) => {
      const port = chrome.runtime.connect({ name: 'qx-archive-v1' });
      let finished = false;
      function finish(value, error) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        try { port.disconnect(); } catch {}
        if (error) reject(error);
        else resolve(value);
      }
      const timer = setTimeout(() => finish(null, new Error('Handshake timeout')), 2000);
      port.onDisconnect.addListener(() => finish(null, chrome.runtime.lastError || new Error('Port closed')));
      port.onMessage.addListener(reply => {
        if (finished) return;
        if (attempt.dispatched) {
          if (reply?.progress) {
            status.textContent = reply.progress;
            return;
          }
          return finish(reply);
        }
        if (!reply?.ready) return finish(null, new Error('Missing handshake'));
        clearTimeout(timer);
        attempt.dispatched = true;
        try { port.postMessage(message); } catch (error) { finish(null, error); }
      });
    });
  }

  async function request(message, attempt = {}) {
    attempt.code = 'A03（背景未回傳結果）';
    try {
      if (chrome.runtime?.connect) {
        try { return await viaPort(message, attempt); }
        catch (error) { if (attempt.dispatched) throw error; }
      }
      return await chrome.runtime.sendMessage(message);
    } catch (error) {
      const detail = error?.message || '';
      attempt.code = /context invalidated/i.test(detail) || !chrome.runtime
        ? 'A01（外掛頁面已失效）'
        : /receiving end|establish connection/i.test(detail)
          ? 'A02（找不到背景接收端）'
          : 'A06（背景連線中斷）';
      return null;
    }
  }

  async function restore(retries = 4) {
    const result = await request({ type: 'ARCHIVE_BATCH_STATUS' });
    if (busy) return;
    remoteBusy = Boolean(result?.busy);
    if (result?.busy && !result.token) {
      refresh();
      status.textContent = result.progress || '批次處理中…';
      setTimeout(() => restore(retries), 750);
      return;
    }
    if (!result?.token) {
      refresh();
      if (retries > 0) setTimeout(() => restore(retries - 1), 750);
      return;
    }
    render(result);
    refresh();
    if (result.busy) setTimeout(restore, 750);
    else if (result.canContinue) await run('RESUME');
  }
  refresh();
  restore();
})();
