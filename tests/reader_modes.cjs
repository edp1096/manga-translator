const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');
(async()=>{
 const browser=await chromium.launch({channel:process.env.MANGA_BROWSER_CHANNEL||'chromium'});
 try{
  const page=await browser.newPage();
  await page.route('https://**/*',r=>r.fulfill({contentType:'text/html',body:'<body></body>'}));
  async function open(url){
   await page.goto(url);
   await page.evaluate(()=>{
    document.body.innerHTML='<img alt="Page 1" src="/cover"><div id="comici-viewer"><div id="xCVPages">'+
     '<div class="-cv-page mode-rendered"><div class="-cv-page-content"><div class="-cv-page-canvas"><canvas width="100" height="150"></canvas></div></div></div>'.repeat(2)+'</div></div>';
    let listener;
    window.command=(action,mode,type='control')=>new Promise(resolve=>listener({type,action,mode,runId:'test'},null,resolve));
    window.chrome={storage:{local:{
     get:async()=>JSON.parse(localStorage.modes||'{}'),
     set:async v=>{localStorage.modes=JSON.stringify(v);},remove:async()=>{delete localStorage.modes;}
    }},runtime:{onMessage:{addListener:f=>listener=f},sendMessage:async m=>({ok:true,value:m.type==='restore'?[]:{lightweightDisplay:true,target:'Korean'}})}};
   });
   for(const f of ['readers','render','content'])await page.addScriptTag({path:path.resolve(__dirname,'../extension/'+f+'.js')});
  }
  const site='https://reader.test/';
  await open(site+'one');
  const scan=(mode)=>page.evaluate(m=>command(m?'readerMode':'scan',m),mode);
  const detected=await scan();
  assert.equal(detected.readerEngine,'Comici');assert.equal(detected.items.length,2);
  const wrong=await scan('gigaviewer');
  assert.match(wrong.readerError,/GigaViewer/);assert.equal(wrong.items.length,0);
  const plain=await scan('scroll');assert.equal(plain.items.length,1);assert.equal(plain.readerMode,'scroll');
  await open(site+'two');assert.equal((await scan()).readerMode,'scroll');
  assert.equal((await scan('auto')).items.length,2);
  assert.equal(await page.evaluate(()=>localStorage.modes),undefined);
  assert.equal((await scan('comici')).readerMode,'comici');
  await open(site+'three');
  await page.evaluate(()=>document.querySelector('#comici-viewer').removeAttribute('id'));
  await page.evaluate(()=>command('prepare',null,'chapterBatch'));
  const state=await page.evaluate(async()=>{for(let n=0;n<80;n++){const s=await command("status",null,"chapterBatch");if(s.phase!=="preparing")return s;await new Promise(resolve=>setTimeout(resolve,50));}});
  assert.equal(state?.phase,"ready",JSON.stringify(state));assert.equal(state.total,2);assert.equal(state.failures.length,0);
  assert.equal((await page.evaluate(()=>command('status'))).readerMode,'comici');
  await open('https://other.test/chapter');
  assert.equal((await scan()).readerMode,'auto');
  const engines=await page.evaluate(async()=>{
   document.body.innerHTML='<div class="js-viewer"><div class="js-page-area"></div></div><script id="episode-json"></script>';
   document.querySelector('#episode-json').dataset.value=JSON.stringify({readableProduct:{pageStructure:{pages:[{type:'main',src:'one'}]}}});
   const giga=MangaReaders.create();await giga.prepare();const count=giga.pages().length;
   document.body.innerHTML='<div id="content_base"><div id="content" class="pages"></div></div>';
   window.SpeedBinb={getInstance:()=>({content:{page:[{index:0},{index:1}]},recommendPageIndex:1})};
   const speed=MangaReaders.create({metadata:MangaReaders.metadata});await speed.prepare();
   return [giga.name,count,speed.name,speed.pages().length,MangaReaders.create({mode:'scroll'})];
  });
  assert.deepEqual(engines,['GigaViewer',1,'SpeedBinb',1,null]);
  const offset=await page.evaluate(async()=>{
   const moves=[],viewer={content:{page:[10,-1,11,12].map(index=>({index}))},recommendPageIndex:3,
    moveTo(position){
     moves.push(position);
     document.getElementById('content').innerHTML='<div id="content-p'+(position+1)+'"><div class="pt-img"><div><img width="40" height="40"></div></div></div>';
     const canvas=document.createElement('canvas');canvas.width=canvas.height=40;
     document.querySelector('.pt-img img').src=canvas.toDataURL();
    }};
   window.SpeedBinb.getInstance=()=>viewer;
   document.getElementById('content_base').style.cssText='width:100px;height:100px';
   document.getElementById('content').style.cssText='width:40px;line-height:0';
   const reader=MangaReaders.create({metadata:MangaReaders.metadata});await reader.prepare();
   const rows=reader.pages(),record=await reader.read(rows[1]);
   await reader.locate(rows[0]);
   return [rows.map(r=>r.sourceURL.split('#')[1]),moves,record.width,reader.currentIndex()];
  });
  assert.deepEqual(offset,[['manga-page=10','manga-page=11'],[2,0],40,0]);
  console.log('PASS viewer detection, selection, rescan, reset, host isolation and batch reuse');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
