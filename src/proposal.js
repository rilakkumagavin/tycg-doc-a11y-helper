function fillAnnouncementProposal(proposalText = '校內公告後文存。') {
  const text = String(proposalText || '').trim();
  if (!text || text.length > 500 || /[\r\n]/.test(text)) return {ok:false,error:'請輸入一段 500 字以內的擬辦用語。'};
  const editor = document.getElementById('editor1');
  if (!editor) return {ok:false,error:'找不到擬辦編輯區，請先開啟便簽。'};
  const candidates = ['不分段有項次','擬辦'].map(id=>editor.querySelector(`[id="${id}"]`))
    .filter(el=>el?.getAttribute('contenteditable')==='true' && el.getClientRects().length && getComputedStyle(el).display!=='none');
  if(candidates.length!==1) return {ok:false,error:'無法唯一辨識擬辦欄位，請手動貼上。'};
  const target = candidates[0];
  const existing = target.innerText.trim().replace(/^擬(?:辦)?\s*[：:]\s*/, '').trim();
  if(existing===text || existing.replace(/^一[、.]\s*/, '')===text) return {ok:true,already:true};
  if(existing) return {ok:false,error:'擬辦已有其他內容，已保留原文；請自行選擇插入位置貼上。'};
  const safeText = text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  const html = `${target.id==='不分段有項次'?'擬：<br>':''}<ol class="rootlist" item-level="1" contenteditable="true" unselectable="off"><li data-bullet="一、" class="item-1" data-ordinal="1">${safeText}</li></ol>`;
  target.focus();
  const range=document.createRange();range.selectNodeContents(target);
  const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
  if(!document.execCommand('insertHTML',false,html)) return {ok:false,error:'編輯器不接受輸入，請手動貼上。'};
  target.dispatchEvent(new Event('input',{bubbles:true}));
  target.dispatchEvent(new Event('change',{bubbles:true}));
  target.dispatchEvent(new KeyboardEvent('keyup',{key:'。',bubbles:true}));
  return {ok:target.innerText.includes(text),error:'擬辦回讀失敗，請檢查編輯區。'};
}
