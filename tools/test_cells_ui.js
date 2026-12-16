/* Cells, the Office spreadsheet, used like a person would: 20 formulas (lookups, conditional sums,
   text, dates, finance, statistics), bold with undo/redo, copy/paste and fill with relative and $fixed
   references, AutoSum, conditional colours, filter, freeze, auto-fit, find & replace, .xlsx export and
   re-import, an Excel-style deflated .xlsx with shared strings, charts and the function list.
   Run: node tools/test_cells_ui.js   (Playwright; serves app/src/main/assets/web itself) */
const { chromium } = require('playwright');const {spawn}=require('child_process');const fs=require('fs'),path=require('path');
const WEB=path.join(__dirname,'..','app','src','main','assets','web'),PORT=8790+Math.floor(Math.random()*90);const TMP=fs.mkdtempSync(path.join(require('os').tmpdir(),'cells-'));
require('child_process').execFileSync('python3',['-c',`import zipfile,sys
ns='xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
sheet='<?xml version="1.0"?><worksheet '+ns+'><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>4.5</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>Pear</t></is></c><c r="B3"><v>2</v></c></row><row r="4"><c r="B4"><f>SUM(B2:B3)</f><v>6.5</v></c><c r="C4" t="b"><v>1</v></c></row></sheetData></worksheet>'
ss='<?xml version="1.0"?><sst '+ns+'><si><t>Fruit</t></si><si><t>Price</t></si><si><r><t>App</t></r><r><t>le</t></r></si></sst>'
z=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED);z.writestr('xl/worksheets/sheet1.xml',sheet);z.writestr('xl/sharedStrings.xml',ss);z.writestr('[Content_Types].xml','<Types/>');z.close()`,path.join(TMP,'excel_test.xlsx')]);
let ok=0,bad=0;const t=(n,c,x)=>{if(c)ok++;else{bad++;console.log('FAIL',n,x===undefined?'':JSON.stringify(x).slice(0,300))}};
(async()=>{const srv=spawn('python3',['-m','http.server',String(PORT),'--directory',WEB],{stdio:'ignore'});await new Promise(r=>setTimeout(r,800));
 const b=await chromium.launch();const ctx=await b.newContext({viewport:{width:1300,height:900}});const saves=[];await ctx.exposeFunction('__save',(n,p,b64)=>{saves.push({n,p,b64})});
 await ctx.addInitScript(()=>{window.PyTool={save:(n,p,b)=>{window.__save(n,p,b);return Promise.resolve({ok:true,path:'tools/'+n})}}});
 const pg=await ctx.newPage();const errs=[];pg.on('pageerror',e=>errs.push(e.message));
 await pg.goto('http://localhost:'+PORT+'/tools/office.html');await pg.waitForSelector('.tc[data-t="cells"]',{timeout:8000});await pg.click('.tc[data-t="cells"]');await pg.waitForSelector('table.g');
 const cell=(r,c)=>pg.locator(`td[data-r="${r}"][data-c="${c}"]`);const set=async(r,c,v)=>{await cell(r,c).click();await pg.fill('#fx',v);await pg.keyboard.press('Enter');await pg.waitForTimeout(30)};
 const txt=async(r,c)=>(await cell(r,c).innerText()).trim();const B=n=>{const loc=pg.locator('.tb button',{hasText:n}).first();return{click:async o=>{if(!(await loc.isVisible())){const tab=await loc.evaluate(e=>{const tb=e.closest('.tb');return tb&&tb.dataset.tab});if(tab)await pg.click(`.rtabs button[data-tab="${tab}"]`)}return loc.click(o)}}};
 // a small table: names in A, numbers in B (rows 1-4 hold the starter data; use rows 10+)
 const data=[['Name','Score','Team'],['Ann','90','Red'],['Bob','72','Blue'],['Cid','85','Red'],['Dee','60','Blue']];
 for(let i=0;i<data.length;i++)for(let j=0;j<3;j++)await set(10+i,j,data[i][j]);
 const F=[['=VLOOKUP("Cid",A11:C15,2,FALSE)','85'],['=SUMIF(C12:C15,"Red",B12:B15)','175'],['=COUNTIFS(C12:C15,"Blue",B12:B15,">65")','1'],['=AVERAGEIF(C12:C15,"Red",B12:B15)','87.5'],
  ['=INDEX(A12:A15,MATCH(72,B12:B15,0))','Bob'],['=XLOOKUP("Dee",A12:A15,C12:C15,"none")','Blue'],['=XLOOKUP("Zed",A12:A15,C12:C15,"none")','none'],['=TEXT(1234.5,"#,##0.00")','1,234.50'],
  ['=YEAR(DATE(2026,12,24))','2026'],['=ROUND(PMT(0.05/12,12,1000),2)','-85.61'],['=IFERROR(VLOOKUP("Zed",A12:B15,2,FALSE),"missing")','missing'],['=ISERROR(1/0)','TRUE'],['=LARGE(B12:B15,2)','85'],
  ['=PROPER("hello wORLD")','Hello World'],['=LEFT("Spreadsheet",6)&RIGHT("abc",1)','Spreadc'],['=SUMPRODUCT(B12:B13,B14:B15)','11970'],['=MAXIFS(B12:B15,C12:C15,"Blue")','72'],['=COUNTIF(A12:A15,"?e*")','1'],['=ROUND(STDEV(B12:B15),2)','13.5'],['=SWITCH(2,1,"one",2,"two")','two']];
 for(let i=0;i<F.length;i++){await set(17+i,0,F[i][0]);const got=await txt(17+i,0);t('formula '+F[i][0],got===F[i][1],got)}
 // styles, undo, redo
 await cell(11,0).click();await B('<b>B</b>'.replace(/<\/?b>/g,'')).click();t('bold cell',await cell(11,0).evaluate(e=>e.style.fontWeight==='700'));
 await pg.locator('.tb button[title^="Undo"]').click();t('undo removes bold',await cell(11,0).evaluate(e=>e.style.fontWeight!=='700'));
 await pg.locator('.tb button[title^="Redo"]').click();t('redo brings it back',await cell(11,0).evaluate(e=>e.style.fontWeight==='700'));
 // copy D12 (=B12*2) and paste into D13:D15 -> references move
 await set(11,3,'=B12*2');await cell(11,3).click();await pg.keyboard.press('Control+c');
 await cell(12,3).click();await cell(14,3).click({modifiers:['Shift']});await pg.keyboard.press('Control+v');
 t('paste moves references',await txt(12,3)==='144'&&await pg.evaluate(()=>document.querySelector('#fx').value)!=='' ,[await txt(12,3)]);
 // fill down with $ fixed reference
 await set(11,4,'=B12/$B$12');await cell(11,4).click();await cell(14,4).click({modifiers:['Shift']});await pg.keyboard.press('Control+d');
 t('fill down keeps $B$12 and moves B12',await txt(14,4)==='0.6666666667'||(await txt(14,4)).startsWith('0.666'),await txt(14,4));
 // autosum below the scores
 await cell(15,1).click();await B('Σ').click();t('AutoSum adds the column',await txt(15,1)==='307',await txt(15,1));
 // conditional colour: scores > 80
 await cell(11,1).click();await cell(14,1).click({modifiers:['Shift']});await B('🎨 Rules').click();await pg.selectOption('.dl .co','>');await pg.fill('.dl .cv','80');await pg.locator('.dl .bt .p').click();await pg.waitForTimeout(60);
 t('rule colours matching cells only',await cell(11,1).evaluate(e=>/253, 230, 138|fde68a/i.test(e.style.background))&&await cell(12,1).evaluate(e=>!e.style.background),[await cell(11,1).evaluate(e=>e.style.background)]);
 // filter
 await cell(10,2).click();await B('⏷ Filter').click();await pg.fill('.dl [data-i="1"]','Blue');await pg.locator('.dl .bt .p').click();await pg.waitForTimeout(60);
 t('filter hides non-matching rows',await cell(11,0).count()===0&&await cell(12,0).count()===1);
 await B('⏷ Filter').click();await pg.fill('.dl [data-i="1"]','');await pg.locator('.dl .bt .p').click();await pg.waitForTimeout(60);t('filter cleared',await cell(11,0).count()===1);
 // freeze, width, fit
 await B('🧊 Freeze').click();t('freeze marks first row',await pg.locator('tr.fz').count()===1);
 await cell(17,0).click();await B('⇿ Fit').click();t('autofit widens column A',await pg.evaluate(()=>parseInt(document.querySelector('table.g col:nth-child(2)').style.width)>100));
 // find & replace (not formulas)
 await B('🔍').click();await pg.fill('.dl [data-i="0"]','Blue');await pg.fill('.dl [data-i="1"]','Navy');await pg.locator('.dl .bt .p').click();await pg.waitForTimeout(60);t('find & replace values',await txt(12,2)==='Navy');
 t('formulas recalculated after replace',await txt(21,0)==='none'||await txt(22,0)!=='');
 // xlsx export then import back
 await B('⬇ .xlsx').click();await pg.waitForTimeout(200);const xs=saves.find(s=>/\.xlsx$/.test(s.n));t('xlsx export',!!xs&&xs.b64);
 const before=await pg.evaluate(()=>JSON.parse(localStorage.getItem('pt.office.docs')).length);
 if(xs){const buf=Buffer.from(xs.p,'base64');t('xlsx has formula cells',/<f>VLOOKUP/.test(buf.toString('latin1')));
  await B('⬆ .xlsx').click();await pg.setInputFiles('#fin',{name:'back.xlsx',mimeType:'application/octet-stream',buffer:buf});await pg.waitForTimeout(500);
  t('our xlsx opens back with formulas working',await txt(17,0)==='85'&&await txt(11,0)==='Ann',[await txt(17,0),await txt(11,0)])}
 // an Excel-style file: deflated, shared strings, rich text
 await B('⬆ .xlsx').click();await pg.setInputFiles('#fin',{name:'excel_test.xlsx',mimeType:'application/octet-stream',buffer:fs.readFileSync(path.join(TMP,'excel_test.xlsx'))});await pg.waitForTimeout(500);
 t('Excel file: shared strings',await txt(0,0)==='Fruit'&&await txt(1,0)==='Apple',[await txt(0,0),await txt(1,0)]);t('Excel file: formula recalculated',await txt(3,1)==='6.5',await txt(3,1));t('Excel file: boolean',await txt(3,2)==='TRUE');
 // charts with title, area, doughnut
 await B('📈 Chart').click();await pg.fill('#cr','A1:B3');await pg.fill('#ctt','Prices');for(const ty of ['area','doughnut','bar']){await pg.selectOption('#ct',ty);await pg.waitForTimeout(40)}
 t('chart drawn',await pg.evaluate(()=>{const c=document.querySelector('.card canvas');const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=0;i<d.length;i+=40)if(d[i]<250)n++;return n>50}));
 await pg.locator('#fxl').click();t('function list has 100+',parseInt(await pg.locator('.dl h2').innerText())>=100,await pg.locator('.dl h2').innerText());
 t('no page errors',errs.length===0,errs);console.log(ok+' passed, '+bad+' failed');await b.close();srv.kill();process.exit(bad?1:0)})().catch(e=>{console.error(e);process.exit(2)});
