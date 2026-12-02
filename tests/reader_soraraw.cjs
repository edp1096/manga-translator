// Keep the artwork identity when a spread with an intro card becomes a lazy vertical reader.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require(process.env.MANGA_PLAYWRIGHT || 'playwright');

(async () => {
 const browser = await chromium.launch({headless:true,channel:process.env.MANGA_BROWSER_CHANNEL || 'chromium'});
 try {
  const page = await browser.newPage();
  const url = 'https://soraraw.com/manga/sample/ch-10-1';
  const spread = '<main class="swiper-horizontal-reader swiper-initialized"><div class="swiper-wrapper">'+
   '<div class="swiper-slide" data-swiper-slide-index="0">Intro</div>'+
   '<div class="swiper-slide" data-swiper-slide-index="1"><canvas aria-label="頁 1" width="100" height="200" style="display:block;width:300px;height:300px;object-fit:contain;object-position:100% 50%"></canvas></div>'+
   '<div class="swiper-slide" data-swiper-slide-index="2"></div><div class="swiper-slide">End</div></div></main>';
  await page.route(url, route=>route.fulfill({contentType:'text/html; charset=utf-8',body:spread}));
  await page.goto(url);
  await page.evaluate(()=>{
   document.querySelector('main').swiper = {slideTo:index=>{window.targetSlide=index;}};
   const asset = document.querySelector('canvas').toDataURL();
   window.chrome={runtime:{
    onMessage:{addListener:listener=>{window.scan=()=>new Promise(resolve=>listener({type:'control',action:'scan'},null,resolve));}},
    sendMessage:async message=>{
     if(message.type==='readerMetadata')return {ok:true,value:await MangaReaders.metadata(message.command)};
     if(message.type==='restore')return {ok:true,value:[{key:'cached',id:'job',sourceURL:location.href+'#manga-page=1',result:{width:100,height:200,regions:[]}}]};
     if(message.type==='settings')return {ok:true,value:{lightweightDisplay:true}};
     if(message.type==='asset')return {ok:true,value:asset};
     throw Error(message.type);
    }
   }};
  });
  for(const file of ['readers.js','polygon.js','render.js','content.js'])
   await page.addScriptTag({path:path.join(process.env.MANGA_EXTENSION_ROOT || path.resolve(__dirname,'../extension'),file)});
  assert.deepEqual(await page.evaluate(async()=>{
   const meta=await MangaReaders.metadata({action:'locate',slot:2});return [meta.slots,window.targetSlide];
  }),[[1,2],2]);
  const savedKeys=()=>page.evaluate(async()=>(await window.scan()).items.map(e=>[e.sourceURL,e.key]));
  const initial=await savedKeys();
  assert.equal(initial.length,2);
  assert.deepEqual(initial[0],[url+'#manga-page=1','cached']);
  const overlay=page.locator('[data-manga-translator-overlay]');
  await overlay.waitFor({state:'visible'});
  const box=await page.locator('[aria-label="頁 1"]').boundingBox();
  assert.deepEqual(await overlay.boundingBox(),{x:box.x+150,y:box.y,width:150,height:300});
  await page.evaluate(()=>{
   const root=document.createElement('main');
   root.id='chapter-vertical-scroll';
   root.innerHTML='<div data-index="0"></div><div data-index="1"><p>サーバー D に切り替えてお試しください。</p></div><footer>End</footer>';
   document.querySelector('main').replaceWith(root);
  });
  assert.deepEqual(await page.evaluate(async()=>(await MangaReaders.metadata()).slots),[1,2]);
  await page.evaluate(()=>{
   const canvas=document.createElement('canvas');
   canvas.width=100;canvas.height=200;canvas.setAttribute('aria-label','頁 1');
   document.querySelector('[data-index="0"]').append(canvas);
  });
  await page.locator('#chapter-vertical-scroll [data-manga-translator-overlay]').waitFor({state:'visible'});
  assert.deepEqual(await overlay.boundingBox(),await page.locator('[aria-label="頁 1"]').boundingBox());
  assert.deepEqual(await savedKeys(),initial);
  const sourceError=await page.evaluate(async()=>{
   const reader=MangaReaders.create({metadata:MangaReaders.metadata});
   await reader.prepare();
   try {await reader.read(reader.pages()[1]);return '';}catch(error){return error.message;}
  });
  assert.match(sourceError,/다른 이미지 서버/);
  console.log('PASS Soraraw spread index, stable keys, cached overlay geometry after lazy repaint, and source failure');
 } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
