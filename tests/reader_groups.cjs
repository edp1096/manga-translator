const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');
(async()=>{
 const browser=await chromium.launch({channel:process.env.MANGA_BROWSER_CHANNEL||'chromium'});
 try{
  const page=await browser.newPage({viewport:{width:1000,height:720}});
  await page.route('https://**/*',r=>r.fulfill({contentType:'text/html',body:'<body></body>'}));
  await page.goto('https://other.test/book/14');
  await page.addScriptTag({path:path.resolve(__dirname,'../extension/readers.js')});
  const result=await page.evaluate(async()=>{
   const M=MangaReaders,make=mode=>M.create({mode,metadata:M.metadata});
   const load=async mode=>{const reader=make(mode);await reader.prepare();return [reader.kind,reader.pages().map(p=>p.slot??p.index)]};
   const banner='<div class="swiper swiper-initialized"><div class="swiper-slide"><img alt="slide 1"></div></div><div class="splide"><div class="splide__slide"><canvas></canvas></div></div>';
   document.body.innerHTML=banner;
   const ignored=[make(),make('swiper')];
   document.body.innerHTML='<div class="sample_root sample_enabletouch"><div class="sample_slide_container"><img alt="page_0"></div></div>';
   document.body.firstChild.__reactProps$fixture={children:{props:{src:[{type:'image'},{type:'image',anchor:{}},{type:'image'}]}}};
   const slides=[await load(),await load('slides')];
   document.body.innerHTML='<div class="splide"><div class="splide__slide" data-type="contents"><canvas mode="pc"></canvas></div></div>';
   const splide=[await load(),await load('splide')];
   document.body.innerHTML='<div class="c-viewer__pages-item"></div><div class="c-viewer__pages-item"><div class="c-viewer__comic-item-image"></div></div>';
   const pocket=[await load(),await load('pocket')];
   document.body.innerHTML=banner+'<div class="swiper"><div class="swiper-slide"><img alt="マンガページ1"></div><div class="swiper-slide"></div><div class="swiper-slide"><img alt="マンガページ2"></div></div>';
   const images=[await load(),await load('swiper')];
   document.body.innerHTML='<div id="__nuxt"><div class="swiper swiper-initialized">'+('<div class="swiper-slide"><canvas></canvas></div>').repeat(3)+'</div></div>';
   const swiper=document.querySelector('.swiper');
   swiper.swiper={slides:swiper.children};
   document.body.firstChild.__vue_app__={config:{globalProperties:{$pinia:{_s:new Map([['viewerComic',{slideList:[{mangaPage:{pageNumber:2}},{},{mangaPage:{pageNumber:1}}]}]])}}}};
   const canvas=[await load(),await load('swiper')];
   document.body.innerHTML='<script id="episode-json"></script><div class="js-viewer"><input class="js-slider" type="range" min="1" max="3"><div class="js-viewer-content is-spread">'+('<div class="js-page-area"><canvas class="js-page-image"></canvas></div>').repeat(6)+'</div></div>';
   document.querySelector('#episode-json').dataset.value=JSON.stringify({readableProduct:{pageStructure:{pages:[{type:'blank'},...Array(5).fill({type:'main',src:'x'})]}}});
   const slider=document.querySelector('.js-slider'),giga=make(),values=[];
   for(const c of document.querySelectorAll('canvas'))c.getContext('2d').fillRect(0,0,300,150);
   for(const row of giga.pages()){await giga.locate(row);values.push(+slider.value)}
   const areas=document.querySelectorAll('.js-page-area'),hiddenValues=[];
   areas[0].classList.add('hide');
   document.querySelector('#episode-json').dataset.value=JSON.stringify({readableProduct:{pageStructure:{pages:[{type:'other'},{type:'link'},...Array(4).fill({type:'main',src:'x'})]}}});
   for(const row of giga.pages()){await giga.locate(row);hiddenValues.push(+slider.value)}
   areas[0].classList.remove('hide');
   document.querySelector('.js-viewer-content').classList.remove('is-spread');
   slider.max=6;
   for(const row of giga.pages()){await giga.locate(row);hiddenValues.push(+slider.value)}
   const slot=(name,i)=>'<div class="js-page-area '+name+'"><img class="js-page-image" src="/'+i+'.png"></div>';
   document.body.innerHTML='<div class="js-horizontal-viewer"><div class="js-viewer-content">'+slot('js-front-flyleaf',0)+slot('',1)+slot('js-ad-area',2)+slot('',3)+slot('js-back-matter-area',4)+'</div></div>';
   const noControls=make()===null;
   document.body.insertAdjacentHTML('beforeend','<button class="js-slide-forward"></button><button class="js-slide-backward"></button>');
   const spread=[await load(),await load('gigaviewer')];
   return {ignored,slides,splide,pocket,images,canvas,values,hiddenValues,spread,noControls};
  });
  assert.deepEqual(result.ignored,[null,null]);
  for(const [key,expected] of Object.entries({slides:['mangaone',[0,2]],splide:['comicwalker',[0]],pocket:['pocket',[1]],images:['mangaup',[0,2]],canvas:['ynjn',[1,2]]})){
   assert.deepEqual(result[key],[expected,expected],key);
  }
  assert.equal(result.noControls,true);
  assert.deepEqual(result.spread,Array(2).fill(['tonari',[0,1]]));
  assert.deepEqual(result.hiddenValues,[1,2,2,3,3,4,5,6]);
  assert.deepEqual(result.values,[1,2,2,3,3]);
  console.log('PASS generic reader groups, manual selection, banner exclusion and spread alignment');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
