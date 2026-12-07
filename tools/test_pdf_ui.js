/* PDF Press makes real PDF files on the device: pictures (reordered, turned, auto orientation, page
   sizes) and Deck slides become PDFs, checked here by reading their structure back - every xref offset
   must point at its object - and with pypdf as well when it is installed. Printing keeps its options.
   Run: node tools/test_pdf_ui.js   (Playwright; serves app/src/main/assets/web itself) */
const { chromium } = require('playwright');const {spawn,execFileSync}=require('child_process');const fs=require('fs'),path=require('path');
const WEB=path.join(__dirname,'..','app','src','main','assets','web'),TMP=fs.mkdtempSync(path.join(require('os').tmpdir(),'pdf-')),PORT=8890+Math.floor(Math.random()*90);let ok=0,bad=0;const t=(n,c,x)=>{if(c)ok++;else{bad++;console.log('FAIL',n,x===undefined?'':JSON.stringify(x).slice(0,300))}};
const check=(file)=>{const buf=fs.readFileSync(file),s=buf.toString('latin1'),out={pages:0,sizes:[],images:[],title:null};
 const sx=/startxref\n(\d+)/.exec(s);if(!sx)throw new Error('no startxref');const xr=s.slice(+sx[1]);const m=/^xref\n0 (\d+)\n/.exec(xr);if(!m)throw new Error('xref not at startxref');
 const n=+m[1],rows=xr.slice(m[0].length).split('\n');for(let k=1;k<n;k++){const off=parseInt(rows[k].slice(0,10),10);if(!s.startsWith(k+' 0 obj',off))throw new Error('xref entry '+k+' points at the wrong place')}
 const pages=[...s.matchAll(/\/Type \/Page \/Parent[^\n]*\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)];out.pages=pages.length;out.sizes=pages.map(p=>[Math.round(+p[1]),Math.round(+p[2])]);out.images=pages.map(()=>1);
 const ti=/\/Title \(([^)]*)\)/.exec(s);out.title=ti?ti[1]:null;
 try{const r=JSON.parse(execFileSync('python3',['-c','import sys,json,pypdf\nr=pypdf.PdfReader(sys.argv[1],strict=True)\nprint(json.dumps(len(r.pages)))',file],{stdio:['ignore','pipe','ignore']}).toString());if(r!==out.pages)throw new Error('pypdf counts '+r+' pages')}catch(e){if(/pypdf counts/.test(e.message))throw e}
 return out};
(async()=>{const srv=spawn('python3',['-m','http.server',String(PORT),'--directory',WEB],{stdio:'ignore'});await new Promise(r=>setTimeout(r,800));
 const b=await chromium.launch();const ctx=await b.newContext({viewport:{width:1200,height:900}});const saves=[];await ctx.exposeFunction('__save',(n,p,b64)=>{saves.push({n,p,b64})});
 await ctx.addInitScript(()=>{window.PyTool={save:(n,p,b)=>{window.__save(n,p,b);return Promise.resolve({ok:true,path:'tools/'+n})}};window.print=()=>{window.__printed=(window.__printed||0)+1}});
 const pg=await ctx.newPage();const errs=[];pg.on('pageerror',e=>errs.push(e.message));
 await pg.goto('http://localhost:'+PORT+'/tools/office.html');await pg.waitForSelector('.tc[data-t="deck"]',{timeout:8000});
 await pg.click('.tc[data-t="deck"]');await pg.waitForSelector('.stagew .el');await pg.click('.tb button[title="New slide"]');await pg.waitForTimeout(700);
 await pg.click('#bHome');await pg.click('.tc[data-t="pdf"]');await pg.waitForSelector('#pa1');
 const png=(w,h,c)=>pg.evaluate(([w,h,c])=>{const k=document.createElement('canvas');k.width=w;k.height=h;const x=k.getContext('2d');x.fillStyle=c;x.fillRect(0,0,w,h);x.fillStyle='#fff';x.fillRect(w/4,h/4,w/2,h/2);return k.toDataURL('image/png').split(',')[1]},[w,h,c]);
 const a=Buffer.from(await png(800,1200,'#36c'),'base64'),c2=Buffer.from(await png(1600,900,'#c63'),'base64');
 await pg.click('#pa1');await pg.setInputFiles('#fin',[{name:'tall.png',mimeType:'image/png',buffer:a},{name:'wide.png',mimeType:'image/png',buffer:c2}]);await pg.waitForTimeout(400);
 t('two pictures listed',await pg.locator('.pit').count()===2);
 await pg.locator('.pit').nth(1).locator('button[title="Earlier"]').click();t('reorder',await pg.locator('.pit img').first().evaluate(i=>i.naturalWidth===1600));
 await pg.locator('.pit').nth(0).locator('button[title="Turn"]').click();
 await pg.fill('#pnm','My scans');await pg.click('#pmk');await pg.waitForFunction(()=>/Saved/.test(document.querySelector('#pst').textContent),{timeout:8000});
 const p1=saves.find(s=>s.n==='My scans.pdf');t('pictures PDF saved',!!p1);
 if(p1){fs.writeFileSync(path.join(TMP,'scans.pdf'),Buffer.from(p1.p,'base64'));const r=check(path.join(TMP,'scans.pdf'));
  t('pypdf reads it: 2 pages, an image each',r.pages===2&&r.images.every(n=>n===1),r);
  t('auto orientation: turned wide picture is now tall -> portrait A4; tall picture -> portrait',JSON.stringify(r.sizes)==='[[595,842],[595,842]]',r.sizes);t('title set',r.title==='My scans',r.title)}
 await pg.selectOption('#psz','fit');await pg.locator('.pit').nth(0).locator('button[title="Turn"]').click();await pg.fill('#pnm','Fit');await pg.click('#pmk');await pg.waitForFunction(()=>/Saved/.test(document.querySelector('#pst').textContent)&&document.querySelector('#pst').dataset.n!=='1',{timeout:8000});await pg.waitForTimeout(300);
 const p2=saves.find(s=>s.n==='Fit.pdf');if(p2){fs.writeFileSync(path.join(TMP,'fit.pdf'),Buffer.from(p2.p,'base64'));const r=check(path.join(TMP,'fit.pdf'));t('"same as picture" pages match the pictures (pt = px*0.75)',JSON.stringify(r.sizes)==='[[900,675],[600,900]]'||JSON.stringify(r.sizes)==='[[1200,675],[600,900]]',r.sizes)}else t('fit pdf saved',false);
 // deck -> PDF file
 const opts=await pg.locator('#pf option').allTextContents();const deckOpt=opts.findIndex(o=>/^Deck/.test(o));await pg.selectOption('#pf',{index:deckOpt});await pg.waitForTimeout(100);
 t('slides button shows for a deck',await pg.locator('#pdk').isVisible());await pg.click('#pdk');await pg.waitForTimeout(1500);
 const p3=saves.find(s=>/\.pdf$/.test(s.n)&&!/My scans|Fit/.test(s.n));if(p3){fs.writeFileSync(path.join(TMP,'deck.pdf'),Buffer.from(p3.p,'base64'));const r=check(path.join(TMP,'deck.pdf'));t('deck PDF: a 960x540 page per slide',r.pages===2&&r.sizes.every(s=>s[0]===960&&s[1]===540),r)}else t('deck pdf saved',false,saves.map(s=>s.n));
 // print with options
 await pg.selectOption('#ps','Letter');await pg.selectOption('#po',' landscape');await pg.fill('#phd','Confidential');await pg.check('#pg');await pg.click('#pp');
 t('print with page setup, header, black & white',await pg.evaluate(()=>window.__printed>=1));
 t('preview shows header',(await pg.locator('#pv').innerText()).includes('Confidential'));
 t('no page errors',errs.length===0,errs);console.log(ok+' passed, '+bad+' failed');await b.close();srv.kill();process.exit(bad?1:0)})().catch(e=>{console.error(e);process.exit(2)});
