/* Quill, the Office word processor, used like a person would: Markdown shortcuts, checklists, fonts and
   styles, table and picture tools, symbols, contents, page breaks, Word (.docx) import of a real deflated
   file and of its own export, page setup, page view, zoom, navigation, watermark, versions, word count,
   Markdown/.docx export, safe pasting and printing.
   Run: node tools/test_quill_ui.js   (Playwright; serves app/src/main/assets/web itself) */
const { chromium } = require('playwright');const {spawn}=require('child_process');const fs=require('fs');
const os=require('os'),TMP=fs.mkdtempSync(require('path').join(os.tmpdir(),'quill-'));
require('child_process').execFileSync('python3',['-c',`import zipfile,sys
W='xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
doc='<?xml version="1.0" encoding="UTF-8"?><w:document '+W+'><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Imported Title</w:t></w:r></w:p><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>Bold centre</w:t></w:r><w:r><w:t xml:space="preserve"> and </w:t></w:r><w:r><w:rPr><w:i/><w:color w:val="FF0000"/></w:rPr><w:t>red italic</w:t></w:r></w:p><w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>List one</w:t></w:r></w:p><w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>List two</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B1</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>'
z=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED);z.writestr('[Content_Types].xml','<Types/>');z.writestr('word/document.xml',doc);z.close()`,require('path').join(TMP,'word_test.docx')]);
let ok=0,bad=0;const t=(n,c,x)=>{if(c)ok++;else{bad++;console.log('FAIL',n,x===undefined?'':JSON.stringify(x).slice(0,300))}};
(async()=>{const PORT=8771+Math.floor(Math.random()*100);const srv=spawn('python3',['-m','http.server',String(PORT),'--directory',require('path').join(__dirname,'..','app','src','main','assets','web')],{stdio:'ignore'});await new Promise(r=>setTimeout(r,800));
 const b=await chromium.launch();const ctx=await b.newContext({viewport:{width:1200,height:900}});const saves=[];
 await ctx.exposeFunction('__save',(n,p,b64)=>{saves.push({n,p,b64})});
 await ctx.addInitScript(()=>{window.PyTool={save:(n,p,b)=>{window.__save(n,p,b);return Promise.resolve({ok:true,path:'tools/'+n})}};window.print=()=>{window.__printed=(window.__printed||0)+1}});
 const pg=await ctx.newPage();const errs=[];pg.on('pageerror',e=>errs.push(e.message));
 await pg.goto('http://localhost:'+PORT+'/tools/office.html');await pg.waitForSelector('.tc[data-t="quill"]',{timeout:8000});await pg.click('.tc[data-t="quill"]');await pg.waitForSelector('.paper[contenteditable]');
 const tab=n=>pg.locator('.qtabs button[data-t="'+n.toLowerCase()+'"]').click();const B=(t)=>pg.locator('.qpane:not([hidden]) button',{hasText:t}).first();const ed='.paper[contenteditable]';
 const html=()=>pg.evaluate(()=>document.querySelector('.paper[contenteditable]').innerHTML);
 await pg.click(ed);await pg.keyboard.press('Control+A');await pg.keyboard.press('Delete');
 // markdown shortcuts
 await pg.keyboard.type('# Big heading');await pg.keyboard.press('Enter');await pg.keyboard.type('- first');await pg.keyboard.press('Enter');await pg.keyboard.type('second');await pg.keyboard.press('Enter');await pg.keyboard.press('Enter');
 await pg.keyboard.type('[] buy milk');await pg.keyboard.press('Enter');await pg.keyboard.press('Enter');await pg.keyboard.type('Plain paragraph text here.');
 let h=await html();t('# makes a heading',/<h1>Big heading<\/h1>/.test(h),h);t('- makes a list',/<ul><li>first<\/li><li>second<\/li><\/ul>/.test(h),h);t('[] makes a checklist',/<ul class="chk"><li>buy milk/.test(h),h);
 // tick the checklist box
 const li=await pg.evaluate(()=>{const r=document.querySelector('ul.chk>li').getBoundingClientRect();return{x:r.left+8,y:r.top+8}});await pg.mouse.click(li.x,li.y);t('tapping the box ticks it',await pg.evaluate(()=>document.querySelector('ul.chk>li').classList.contains('done')));
 // font size on a selection
 await pg.evaluate(()=>{const p=[...document.querySelectorAll('.paper p')].pop();const r=document.createRange();r.setStart(p.firstChild,0);r.setEnd(p.firstChild,5);const s=getSelection();s.removeAllRanges();s.addRange(r);document.querySelector('.paper').dispatchEvent(new KeyboardEvent('keyup'))});
 await pg.selectOption('.qpane:not([hidden]) select[title="Font size"]','24');t('font size wraps the selection',/<span style="font-size: ?24pt;?">Plain<\/span>/.test(await html()),await html());
 await pg.selectOption('.qpane:not([hidden]) select[title="Font"]',{label:'Courier'});{const hh=await html();t('font family wraps the selection',/font-family: ?(&quot;|")?Courier New/.test(hh),hh.match(/<p[^>]*>.{0,160}Plain/)&&hh.match(/<p[^>]*>.{0,160}Plain/)[0]);}
 // styles
 await pg.click(ed);await pg.keyboard.press('Control+End');await pg.keyboard.press('Enter');await pg.keyboard.type('A subtitle');await pg.selectOption('.qpane:not([hidden]) select[title="Paragraph style"]','subtitle');
 t('Subtitle style',/<p style="font-size: 19px; color: rgb\(85, 85, 85\);">A subtitle<\/p>/.test(await html()),await html());
 // table tools
 await tab('Insert');await B('▦').click();await pg.locator('.dl .bt .p').click();await pg.waitForTimeout(80);
 await pg.click('.paper td');await pg.waitForSelector('.qctx:not([hidden])');await pg.locator('.qctx button',{hasText:'＋ Row'}).first().click();await pg.click('.paper td');await pg.locator('.qctx button',{hasText:'＋ Column'}).click();
 t('table grows a row and a column',await pg.evaluate(()=>{const tb=document.querySelector('.paper table');return tb.rows.length===4&&tb.rows[0].cells.length===4}));
 await pg.click('.paper td');await pg.locator('.qctx button',{hasText:'− Row'}).click();t('row deleted',await pg.evaluate(()=>document.querySelector('.paper table').rows.length===3));
 // image tools
 await pg.click(ed);await pg.keyboard.press('Control+End');await B('🖼').click();await pg.setInputFiles('#fin',{name:'a.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mP8z8DwnwEJMDKgCxgAAEoTBgGpw9VkAAAAAElFTkSuQmCC','base64')});await pg.waitForTimeout(500);
 await pg.click('.paper img');await pg.locator('.qctx button',{hasText:'50%'}).click();await pg.locator('.qctx button',{hasText:'↔ Centre'}).click();
 t('picture resized and centred',await pg.evaluate(()=>{const i=document.querySelector('.paper img');return i.style.width==='50%'&&i.style.display==='block'}));
 // symbol, date, TOC, page break
 await pg.click(ed);await pg.keyboard.press('Control+End');await B('Ω').click();await pg.locator('.qsym button',{hasText:'€'}).click();t('symbol inserted',(await pg.locator(ed).innerText()).includes('€'));
 await B('📑 Contents').click();t('table of contents lists the headings',await pg.evaluate(()=>{const u=document.querySelector('.paper ul.toc');return !!u&&u.textContent.includes('Big heading')}));
 await B('⤓ Page break').click();t('page break',await pg.evaluate(()=>!!document.querySelector('.paper .pb')));
 // insert a real (deflated) Word file
 await pg.click(ed);await pg.keyboard.press('Control+End');await B('📂 From file').click();await pg.setInputFiles('#fin',{name:'word_test.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:fs.readFileSync(require('path').join(TMP,'word_test.docx'))});await pg.waitForTimeout(600);
 h=await html();t('Word import: heading',/<h1>Imported Title<\/h1>/.test(h),h.slice(-900));t('Word import: bold, centred, colour',/<p style="text-align:center"><b>Bold centre<\/b> and <span style="color:#FF0000"><i>red italic<\/i><\/span><\/p>/i.test(h.replace(/text-align: center;?/,'text-align:center')),h.slice(-900));
 t('Word import: list and table',/<li>List one<\/li><li>List two<\/li>/.test(h)&&/<td>A1<\/td><td>B1<\/td>/.test(h));
 // layout + view
 await tab('Layout');await pg.selectOption('.qpane:not([hidden]) select[title="Orientation"]','landscape');await tab('View');await B('📄 Page view').click();
 t('page view: landscape A4 width',await pg.evaluate(()=>document.querySelector('.paper[contenteditable]').style.width==='1123px'));
 await B('+').click();t('zoom 110%',(await pg.locator('.qpane:not([hidden]) .mut').innerText())==='110%');
 await B('🧭 Navigation').click();t('navigation pane lists headings',(await pg.locator('.qnav').innerText()).includes('Big heading'));
 await tab('Layout');pg.once('dialog',()=>{});await B('💧 Watermark').click();await pg.fill('.dl input','DRAFT');await pg.locator('.dl .bt .p').click();t('watermark',await pg.evaluate(()=>document.querySelector('.paper[contenteditable]').dataset.mark==='DRAFT'));
 // versions: one was kept when editing began
 await tab('Review');await B('📸 Save version').click();await B('🕘 Versions').click();const vers=await pg.locator('.dl .fl').count();t('versions kept (when opened + saved)',vers>=2,vers);
 await pg.locator('.dl .fl').last().locator('button').click();await pg.waitForTimeout(100);t('restore the opened version',(await html()).includes('Start typing here'),(await html()).slice(0,200));
 await pg.click(ed);await pg.keyboard.press('Control+z');
 // word count dialog
 await B('🔢 Word count').click();t('word count dialog',(await pg.locator('.dl').innerText()).includes('Reading time'));await pg.locator('.dl .bt button').click();
 // exports
 const ex=v=>pg.selectOption('.qexp',v);await ex('md');await pg.waitForTimeout(150);await ex('docx');await pg.waitForTimeout(200);
 const md=saves.find(s=>/\.md$/.test(s.n));t('markdown export',!!md&&/^# /m.test(md.p),md&&md.p.slice(0,200));
 const dx=saves.find(s=>/\.docx$/.test(s.n));t('docx export',!!dx&&dx.b64);
 // the exported docx (stored zip) imports back
 if(dx){fs.writeFileSync(require('path').join(TMP,'roundtrip.docx'),Buffer.from(dx.p,'base64'));const n0=(await html()).length;await tab('Insert');await B('📂 From file').click();await pg.setInputFiles('#fin',{name:'roundtrip.docx',mimeType:'application/octet-stream',buffer:fs.readFileSync(require('path').join(TMP,'roundtrip.docx'))});await pg.waitForTimeout(600);t('our own .docx imports back',(await html()).length>n0)}
 const docxXml=dx?Buffer.from(dx.p,'base64').toString('latin1'):'';t('docx has landscape page setup',/w:orient="landscape"/.test(docxXml));
 // paste keeps formatting but drops scripts/handlers
 await pg.click(ed);await pg.keyboard.press('Control+End');await pg.evaluate(()=>{const e=new ClipboardEvent('paste',{clipboardData:new DataTransfer()});e.clipboardData.setData('text/html','<p onclick="evil()"><b>pasted bold</b><script>evil()</script><span style="color:red;position:fixed">red</span></p>');e.clipboardData.setData('text/plain','pasted bold red');document.querySelector('.paper[contenteditable]').dispatchEvent(e)});
 h=await html();t('paste keeps bold, drops script and handlers',h.includes('<b>pasted bold</b>')&&!/onclick|<script|position/.test(h),h.slice(-300));
 // print
 await pg.click('#tbtn button:has-text("PDF")');t('print called with page setup',await pg.evaluate(()=>window.__printed>=1&&/landscape/.test(document.getElementById('pa').innerHTML||'landscape')));
 t('no page errors',errs.length===0,errs);console.log(ok+' passed, '+bad+' failed');await b.close();srv.kill();process.exit(bad?1:0)})().catch(e=>{console.error(e);process.exit(2)});
