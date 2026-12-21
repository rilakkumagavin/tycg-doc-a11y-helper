const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

test('Monica repairs escaped HTML and Markdown hrefs without changing prose or valid URLs', () => {
  const context = vm.createContext({});
  const source = fs.readFileSync(path.join(__dirname,'../src/monica.js'),'utf8');
  vm.runInContext(source.split('// Only tabs opened')[0], context);
  const input = String.raw`\<div class="container">
&#x20; \<p>主旨：公告\</p>
&#x20; \<a href="[https://pads.moe.edu.tw/teacher\_list.php](https://pads.moe.edu.tw/teacher_list.php)" target="\_blank" title="另開新視窗">講師名單\</a>
\</div>`;
  const output = context.normalizeMonicaHtml(input);
  assert.ok(output.startsWith('<div'));
  assert.ok(output.endsWith('</div>'));
  assert.ok(output.includes('<p>主旨：公告</p>'));
  assert.ok(output.includes('<a href="https://pads.moe.edu.tw/teacher_list.php">講師名單</a>'));
  assert.ok(!/\\<|&#x20;|target=|另開新視窗/.test(output));
  const valid = '<p>保留正文及 C:\\temp <a href="https://example.org/a_(b)?x=1&amp;y=2" title="用途">資料</a></p>';
  assert.equal(context.normalizeMonicaHtml(valid), valid);
  assert.equal(context.normalizeMonicaHtml(output), output);
  assert.equal(context.normalizeMonicaHtml('```html\n<div>正文</div>\n```'), '<div>正文</div>');
  assert.equal(context.isCompleteMonicaHtml('<h3>主旨</h3><p>說明</p><ol><li>內容</li></ol>'), true);
  assert.equal(context.isCompleteMonicaHtml('<h3>主旨</h3><ol><li>未完成'), false);
  assert.equal(context.isCompleteMonicaHtml('<div><ol><li>錯誤</ol></li></div>'), false);
  assert.equal(context.isCompleteMonicaHtml('<p>正文<br>續文</p>'), true);
});

test('Monica excludes history, waits for stable HTML and returns once', async () => {
  let blocks = ['<div>old</div>'], now = 0, tick, streaming = false;
  const listeners = {}, messages = [];
  const element = () => ({style:{}, setAttribute(){}, append(){}, contains(){return false;}});
  const context = vm.createContext({
    chrome:{runtime:{async sendMessage(message){
      messages.push(message);
      return message.type === 'MONICA_JOB' ? {ok:true,prompt:'this document'} : {ok:true};
    }}},
    document:{
      createElement:element, body:{append(){}},
      addEventListener(type, handler){listeners[type] = handler;},
      querySelector(){return streaming ? {} : null;},
      querySelectorAll(selector){return selector === 'pre'
        ? blocks.map(textContent => ({textContent,querySelector(){return null;}}))
        : [{value:'this document'}];}
    },
    window:{addEventListener(){}}, navigator:{clipboard:{writeText:async()=>{}}},
    Date:{now:()=>now}, setInterval(fn){tick=fn;return 1;}, clearInterval(){}, setTimeout
  });
  await vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/monica.js'),'utf8'),context);
  tick();
  assert.equal(messages.length,1);
  listeners.keydown({isTrusted:true,key:'Enter',target:{}});
  tick(); now=11000; tick();
  assert.equal(messages.length,1);
  blocks.push('<div>unfinished'); tick(); now=22000; tick();
  assert.equal(messages.length,1);
  blocks[1]='<div>new reply</div>'; tick();
  now=33000; streaming=true; tick();
  assert.equal(messages.length,1);
  streaming=false; tick();
  assert.equal(messages.length,1, 'generation time must not count toward stability');
  now=42000; tick();
  assert.equal(messages.length,1);
  streaming=true; tick();
  now=44000; streaming=false; tick();
  now=53000; tick();
  assert.equal(messages.length,1, 'resumed generation must restart the quiet period');
  blocks[1]=String.raw`\<h3>主旨\</h3>\<p>說明\</p>\<ol>\<li>final reply\</li>\</ol>`; tick();
  now=62000; tick();
  assert.equal(messages.length,1, 'changed HTML must restart the quiet period');
  now=63000; tick();
  await Promise.resolve(); tick();
  assert.equal(messages.length,2);
  assert.equal(messages[1].html,'<h3>主旨</h3><p>說明</p><ol><li>final reply</li></ol>');
});
