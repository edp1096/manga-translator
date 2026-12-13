const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');
(async()=>{
 const browser=await chromium.launch({channel:process.env.MANGA_BROWSER_CHANNEL||'chromium'});
 try{
  const page=await browser.newPage({viewport:{width:960,height:720}});
  const url='https://bigcomics.jp/episodes/f47faf65f02c6';
  await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<body style="margin:0"></body>'}));
  await page.goto(url);
  await page.evaluate(()=>{
   const art='<div class="-cv-page mode-loaded"><div class="-cv-page-content"><div class="-cv-page-canvas"><i></i></div></div></div>';
   document.body.innerHTML='<style>#xCVVMainWrap{height:620px;overflow:auto}.-cv-page,.-cv-page-canvas,canvas{display:block;width:700px;height:989px}</style>'+
    '<div id="comici-viewer" class="-cv mode-v"><div id="xCVVMainWrap"><div id="xCVPages" class="-cv-v-main">'+art.repeat(32)+
    '<div class="-cv-page mode-pr"></div><div class="-cv-page mode-good"></div><div class="-cv-page mode-last"></div></div></div></div>';
   const wrap=document.querySelector('#xCVVMainWrap'),slots=[...document.querySelectorAll('.mode-loaded')];
   function paint(){
    const center=Math.floor((wrap.scrollTop+310)/989);
    slots.forEach((slot,i)=>{
     const holder=slot.querySelector('.-cv-page-canvas'),active=Math.abs(center-i)<=2;
     if(active===slot.classList.contains('mode-rendered'))return;
     slot.classList.toggle('mode-rendered',active);
     if(!active)return holder.replaceChildren(document.createElement('i'));
     const canvas=document.createElement('canvas');canvas.width=1050;canvas.height=1483;
     canvas.getContext('2d').fillRect(0,0,1050,1483);holder.replaceChildren(canvas);
    });
   }
   wrap.scrollTop=19*989-250;paint();wrap.addEventListener('scroll',paint);
  });
  await page.addScriptTag({path:path.resolve(__dirname,'../extension/readers.js')});
  const report=await page.evaluate(async()=>{
   const reader=MangaReaders.create();await reader.prepare();
   const pos=reader.position(),pages=reader.pages(),count=document.querySelectorAll('canvas').length;
   const src=await reader.read(pages[0]);
   await reader.locate(pages.at(-1));const last=reader.currentIndex();
   await reader.restore(pos);
   return [pages.length,count,pos.index,src.width,src.height,last,reader.position().comiciY===pos.comiciY];
  });
  assert.deepEqual(report,[32,5,19,1050,1483,31,true]);
  // Horizontal RTL spreads reserve a permanent empty slot before the cover.
  const spread=await page.evaluate(async()=>{
   const viewer=document.querySelector('#comici-viewer');
   viewer.className='mode-h mode-spread mode-has-top-emptypage mode-first-page';
   const slot=cls=>'<div class="-cv-page '+cls+'"><div class="-cv-page-content"><div class="-cv-page-canvas"><i></i></div></div></div>';
   viewer.innerHTML='<style>#xCVPagesWrap{width:800px;height:600px;overflow:hidden}#xCVPages .-cv-page,#xCVPages canvas{width:400px;height:565px}#xCVPages .-cv-page{position:absolute;left:-2000px}</style>'+
    '<div id="xCVPagesWrap"><div id="xCVPages" dir="rtl">'+slot('mode-empty')+slot('mode-loaded').repeat(3)+slot('mode-empty mode-pr')+
    '</div></div><input id="xCVSeekBar" type="range" min="1" max="23" step="2" value="23">';
   const slider=viewer.querySelector('input'),slots=[...viewer.querySelectorAll('.-cv-page')],moves=[];
   function paint(){
    const start=23-Number(slider.value);
    slots.forEach((el,i)=>{
     if(!el.classList.contains('mode-loaded'))return;
     const active=i===start||i===start+1;
     el.style.left=active?(i%2?0:400)+'px':'-2000px';
     el.classList.toggle('mode-rendered',active);
     const holder=el.querySelector('.-cv-page-canvas');
     if(!active){holder.innerHTML='<i></i>';return;}
     const canvas=document.createElement('canvas');canvas.width=897;canvas.height=1267;
     const ctx=canvas.getContext('2d');ctx.fillStyle=i===1?'white':'black';ctx.fillRect(0,0,897,1267);
     holder.replaceChildren(canvas);
    });
   }
   slider.oninput=()=>{moves.push(slider.value);paint();};paint();
   const reader=MangaReaders.create();await reader.prepare();
   const pages=reader.pages(),first=await reader.read(pages[0]);
   const cover=reader.element(pages[0]).closest('.-cv-page')===slots[1];
   await reader.read(pages[1]);await reader.read(pages[2]);
   return [pages.map(p=>p.slot),first.width,first.height,cover,moves];
  });
  assert.deepEqual(spread,[[1,2,3],897,1267,true,['21']]);
  console.log('PASS horizontal padding excluded, white cover retained, original RTL slider offsets');
  console.log('PASS vertical Comici, recycled canvases, split viewport and position restore');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
