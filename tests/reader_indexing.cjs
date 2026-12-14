// Full artwork indexing must not depend on which images have finished loading.
const assert=require('node:assert/strict'),path=require('node:path'),{chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');
(async()=>{const browser=await chromium.launch({headless:true,...(process.env.MANGA_BROWSER_CHANNEL?{channel:process.env.MANGA_BROWSER_CHANNEL}:{})});try{
 const page=await browser.newPage({viewport:{width:1000,height:800}});await page.route('https://**/*',r=>r.fulfill({contentType:'text/html',body:'<body></body>'}));
 for(const host of ['www.sunday-webry.com','shonenjumpplus.com','comic-days.com','comic-earthstar.com','tonarinoyj.jp']){
  await page.goto('https://'+host+'/episode/123?tracking=1');await page.evaluate(()=>{
   const data={readableProduct:{pageStructure:{pages:[{type:'main',src:'a',width:400,height:600},{type:'link',src:'ad'},{type:'main',src:'b',width:400,height:600}]}}};
   document.body.innerHTML='<script id="episode-json"></script><div class="js-viewer"><input type="range" class="js-slider" min="1" max="4"><div class="js-viewer-content"><div class="js-page-area"><div class="page-dummy"></div></div><p class="js-page-area"></p><div class="js-page-area">ad</div><p class="js-page-area"></p></div></div>';
   document.getElementById('episode-json').dataset.value=JSON.stringify(data);
   document.querySelector('.js-slider').addEventListener('input',event=>{const slot=Number(event.target.value);if(slot!==1&&slot!==3)return;const area=document.querySelectorAll('.js-page-area')[slot];if(!area.querySelector('canvas')){const c=document.createElement('canvas');c.className='js-page-image';c.width=400;c.height=600;c.getContext('2d').fillRect(0,0,400,600);area.append(c);}});
  });await page.addScriptTag({path:path.resolve(__dirname,'../extension/readers.js')});
  const preview=await page.evaluate(async()=>{
   const reader=MangaReaders.create(),slider=document.querySelector('.js-slider');
   await reader.prepare();
   let moved=0,scrolled=0;
   slider.addEventListener('input',()=>moved++);
   document.querySelector('.js-viewer').scrollIntoView=()=>scrolled++;
   const last=reader.pages()[1],first=await reader.preview(last);
   await reader.preview(last);
   const stats=[first.width,first.height,first.thumb.width,first.thumb.height,moved,scrolled];
   const full=await reader.read(last);
   return [...stats,full.width,full.height];
  });
  assert.deepEqual(preview,[400,600,113,170,1,0,400,600],'Lazy preview must reuse rendered pages without scrolling or reducing the export');
  const data=await page.evaluate(async()=>{const r=MangaReaders.create();await r.prepare();const rows=r.pages(),last=await r.read(rows[1]);return {rows,last:{width:last.width,height:last.height},value:document.querySelector('.js-slider').value,identity:r.identity};});
  assert.equal(data.rows.length,2);assert.equal(data.rows[1].slot,2);assert.equal(data.value,'3','lazy artwork slot was confused with its missing canvas or leading blank');assert.equal(data.last.width,400);assert(!data.identity.includes('?'));
 }
 await page.goto('https://palcy.jp/comics/123');await page.evaluate(()=>{document.body.innerHTML='<div id="reader" dir="rtl"><div id="page-0"></div><div id="page-1" style="background-image:url(blob:https://palcy.jp/already-loaded)"></div><div id="page-2"></div><div id="page-3"></div></div>';document.getElementById('reader').__reactProps$test={children:{props:{comic:{pages:[{page:1},{page:2}]}}}};});await page.addScriptTag({path:path.resolve(__dirname,'../extension/readers.js')});
 const palcy=await page.evaluate(async()=>{const r=MangaReaders.create({metadata:()=>MangaReaders.metadata()});await r.prepare();window.testReader=r;return {meta:await MangaReaders.metadata(),rows:r.pages()};});assert.equal(palcy.rows.length,2,'unloaded background page disappeared');assert.deepEqual(palcy.rows.map(r=>r.slot),[1,2]);assert.deepEqual(Object.keys(palcy.meta).sort(),['slots','total','url']);
 await page.evaluate(()=>history.replaceState(null,'','/comics/124'));assert.match(await page.evaluate(()=>testReader.read(testReader.pages()[0]).then(()=>'',e=>e.message)),/다른 회차/);
 await page.goto('https://pocket.shonenmagazine.com/title/0123/episode/45');await page.evaluate(()=>{document.body.innerHTML='<div class="c-viewer"><div class="c-viewer__pages-wrap"><div class="c-viewer__pages-item">ad</div><div class="c-viewer__pages-item"><div class="c-viewer__comic-item-image"></div></div><div class="c-viewer__pages-item"><div class="c-viewer__comic-item-image"></div></div><div class="c-viewer__pages-item">recommendations</div></div></div>';});await page.addScriptTag({path:path.resolve(__dirname,'../extension/readers.js')});const pocket=await page.evaluate(async()=>{const r=MangaReaders.create();await r.prepare();return r.pages()});assert.deepEqual(pocket.map(r=>r.slot),[1,2],'index must contain unloaded artwork and exclude ads');
 await page.goto('https://www.manga-up.com/titles/123/chapters/45');await page.evaluate(()=>{document.body.innerHTML='<div class="swiper"><div class="swiper-slide"><img alt="マンガページ0ページ目"></div><div class="swiper-slide">promo</div><div class="swiper-slide"><img alt="マンガページ1ページ目"></div></div>';window.calls=[];document.querySelector('.swiper').swiper={slideTo:(...args)=>calls.push(args)};});await page.addScriptTag({path:path.resolve(__dirname,'../extension/readers.js')});const up=await page.evaluate(async()=>{const meta=await MangaReaders.metadata();await MangaReaders.metadata({action:'locate',slot:1});await MangaReaders.metadata({action:'locate',slot:2});return {meta,calls};});assert.deepEqual(up.meta.slots,[0,2]);assert.deepEqual(up.calls,[[2,0]],'navigation must only accept public artwork slots');
 for(const host of ['younganimal.com','bigcomics.jp']){
 await page.goto(host==='bigcomics.jp'?'https://bigcomics.jp/episodes/f47faf65f02c6/?page=2#3':'https://younganimal.com/episodes/example');
 await page.evaluate(()=>{
  const ad='<div class="-cv-page mode-pr"></div>';
  const art='<div class="-cv-page"><div class="-cv-page-content"><div class="-cv-page-canvas"></div></div></div>';
  document.body.innerHTML='<style>#xCVPagesWrap{width:400px;height:200px;overflow:hidden}.-cv-page{position:absolute;left:-999px}</style><div id="comici-viewer"><input type="range" id="xCVSeekBar" min="1" max="5" step="2" value="5"><div id="xCVPagesWrap"><div id="xCVPages" dir="rtl">'+ad+art+art+art+ad+ad+'</div></div></div>';
  const seek=document.querySelector('#xCVSeekBar'),slots=[...document.querySelector('#xCVPages').children];
  function paint(){
   for(const [i,slot] of slots.entries()){
    const holder=slot.querySelector('.-cv-page-canvas');if(!holder)continue;
    const spread=Math.floor(i/2)*2;
    const shown=Number(seek.value)===5-spread;
    holder.replaceChildren();slot.classList.remove('mode-rendered');slot.style.left=shown?(i%2?12:200)+'px':'-999px';
    if(shown)setTimeout(()=>{const c=document.createElement('canvas');c.width=100;c.height=140;c.getContext('2d').fillRect(0,0,100,140);holder.append(c);slot.classList.add('mode-rendered');},40);
   }
  }
  seek.addEventListener('input',paint);paint();
 });
 await page.addScriptTag({path:path.resolve(__dirname,'../extension/readers.js')});
 if(host==='bigcomics.jp'){
  assert.equal(await page.evaluate(()=>MangaReaders.create().identity),'https://bigcomics.jp/episodes/f47faf65f02c6');
  assert.equal(await page.evaluate(()=>MangaReaders.create().kind),'bigcomics');
 }
 const young=await page.evaluate(async()=>{
  const reader=MangaReaders.create();await reader.prepare();const pages=reader.pages();
  const before=reader.element(pages[2]);const record=await reader.read(pages[2]);
  return {keys:pages.map(p=>p.sourceURL.split('#')[1]),unloaded:before===null,seek:document.querySelector('#xCVSeekBar').value,width:record.width,current:reader.currentIndex()};
 });
 assert.deepEqual(young,{keys:['manga-page=1','manga-page=2','manga-page=3'],unloaded:true,seek:'3',width:100,current:1});
 }
 console.log('PASS Comici, shared GigaViewer lazy navigation/leading blanks/ad exclusion, Palcy complete metadata before images load, Pocket lazy artwork indexing, MangaUP scoped public navigation, chapter guard');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
