// Repair copy-format artifacts without rewriting the document's wording.
function normalizeMonicaHtml(source) {
  return String(source || '')
    .replace(/^\s*```(?:html)?\s*\n([\s\S]*?)\n```\s*$/i, '$1')
    .replace(/\\(?=<\/?[a-z][^>]*>)/gi, '')
    .replace(/^(?:[ \t]|&#(?:x20|32);)+/gmi, '')
    .replace(/\bhref\s*=\s*(["'])(.*?)\1/gi, (attribute, quote, value) => {
      const unescaped = value.replace(/\\([_\[\]()])/g, '$1');
      const markdown = unescaped.match(/^\[[^\]]*\]\((https?:\/\/[^\s]+)\)$/i);
      if (!markdown) return attribute;
      const url = markdown[1];
      if (/[<>"']/.test(url)) return attribute;
      return `href=${quote}${url}${quote}`;
    })
    .replace(/<a\b[^>]*>/gi, tag => tag
      .replace(/\s+target\s*=\s*(["'])\\?_blank\1/gi, '')
      .replace(/\s+title\s*=\s*(["'])另開新視窗\1/gi, ''))
    .trim();
}

// Require explicit balanced tags; multiple sibling roots are valid fragments.
function isCompleteMonicaHtml(text) {
  if (!/^<(div|section|article|p|h[1-6]|ol|ul)\b/i.test(text)) return false;
  const stack = [];
  const voidTags = new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
  const tokens = /<!--[\s\S]*?-->|<\/?([a-z][\w:-]*)\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
  let end = 0;
  for (const match of text.matchAll(tokens)) {
    if (text.slice(end, match.index).includes('<')) return false;
    end = match.index + match[0].length;
    if (!match[1]) continue;
    const tag = match[1].toLowerCase();
    if (match[0].startsWith('</')) {
      if (stack.pop() !== tag) return false;
    } else if (!voidTags.has(tag)) stack.push(tag);
  }
  return stack.length === 0 && text.slice(end).trim() === '';
}

// Only tabs opened by the document extension receive an associated job.
(async () => {
  let job;
  for (let attempt = 0; attempt < 3; attempt++) {
    job = await chrome.runtime.sendMessage({type:"MONICA_JOB"});
    if (job?.ok) break;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (!job?.ok) return;
  const readBlocks = () => [...document.querySelectorAll('pre')]
    .map(e => normalizeMonicaHtml((e.querySelector('code') || e).textContent));
  let baseline = new Set(readBlocks());
  let armed = false, returned = false, pending = false;
  let latest = '', stableSince = null;
  const normalize = text => text.replace(/\s+/g, '');
  // Arm before a user sends this job, not while old conversations are loading.
  const armFromEditor = event => {
    if (!event.isTrusted || panel.contains(event.target)) return;
    if (event.type === 'keydown' && (event.key !== 'Enter' || event.shiftKey || event.isComposing)) return;
    const matches = [...document.querySelectorAll('textarea, [contenteditable="true"]')]
      .some(e => normalize(e.value || e.textContent || '').includes(normalize(job.prompt)));
    if (!matches || armed || returned) return;
    baseline = new Set(readBlocks());
    armed = true;
    status.textContent = '等待本次 HTML 回覆，內容穩定後自動回傳。';
  };
  const panel = document.createElement('section');
  panel.setAttribute('aria-label', '公文 HTML 回傳');
  Object.assign(panel.style,{position:'fixed',right:'16px',bottom:'16px',zIndex:'2147483647',background:'#fff',color:'#111',padding:'16px',border:'1px solid #777',borderRadius:'8px',maxWidth:'320px'});
  const heading = document.createElement('strong');
  heading.textContent = '公文 HTML 回傳';
  const status = document.createElement('p');
  status.setAttribute('role','status');
  status.textContent = '請先登入 Monica，再複製公文正文、貼上並送出。';
  const copy = document.createElement('button');
  copy.textContent = '複製公文正文';
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(job.prompt); status.textContent = '已複製，請貼入對話並送出。'; }
    catch { status.textContent = '剪貼簿無法寫入，請回公文頁重新開啟。'; }
  };
  const back = document.createElement('button');
  back.textContent = '取回本次 HTML';
  const findHtml = () => readBlocks().reverse().find(text => {
    return !baseline.has(text) && isCompleteMonicaHtml(text);
  });
  const returnHtml = async html => {
    if (pending || returned) return;
    pending = true;
    back.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({type:'MONICA_RETURN',html});
      returned = !!result.ok;
      status.textContent = result.ok ? '已回傳公文頁，請核對並複製 HTML。' : result.error;
      if (!result.ok) armed = false;
    } catch (error) {
      status.textContent = /context invalidated/i.test(error.message)
        ? '公文助手已更新，請先複製 Monica 的回覆，再重新整理此頁。' : error.message;
      armed = false;
    }
    finally { pending = false; back.disabled = returned; }
  };
  back.onclick = async () => {
    const html = findHtml();
    if (!html) { status.textContent = '尚未找到新的 HTML 程式碼區塊，請等回覆完成。'; return; }
    await returnHtml(html);
  };
  for (const button of [copy,back]) Object.assign(button.style,{display:'block',marginTop:'10px',padding:'8px',width:'100%',cursor:'pointer'});
  panel.append(heading,copy,back,status);
  document.body.append(panel);
  for (const event of ['keydown', 'click', 'submit']) document.addEventListener(event, armFromEditor, true);
  const timer = setInterval(() => {
    if (returned) { clearInterval(timer); return; }
    if (!armed || pending) return;
    const html = findHtml() || '';
    const streaming = document.querySelector('[aria-busy="true"], button[aria-label*="Stop"], button[aria-label*="停止"]');
    // Streaming time never counts toward the quiet period, even if the HTML
    // temporarily looks complete while Monica is still generating a response.
    if (!html || streaming) { latest = html; stableSince = null; return; }
    if (html !== latest || stableSince === null) {
      latest = html;
      stableSince = Date.now();
      return;
    }
    if (Date.now() - stableSince >= 10000) void returnHtml(html);
  }, 1000);
  window.addEventListener('pagehide', () => clearInterval(timer), {once:true});
})();
