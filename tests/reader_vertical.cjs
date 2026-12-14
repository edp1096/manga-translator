const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');
(async()=>{
 const b=await chromium.launch({channel:process.env.MANGA_BROWSER_CHANNEL||'chromium'});
 try{
  const p=await b.newPage();
  await p.route('https://vertical.test/**',r=>r.fulfill({contentType:'text/html',body:'<style>body{margin:0}#port{overflow-y:scroll;width:250px;height:300px}.test_page_container{height:560px}img{display:block;width:200px;height:560px}</style><div id="port"><div class="test_viewer_wrapper"><div id="pages"></div></div></div>'}));
  await p.goto('https://vertical.test/book');
  await p.addScriptTag({path:path.resolve(__dirname,'../extension/readers.js')});
  const result=await p.evaluate(async()=>{
   const port=document.querySelector('#port'),list=document.querySelector('#pages');
   list.innerHTML='<div class="test_page_container"></div>'.repeat(4);
   list.__reactProps$test={children:{props:{src:[{type:'image'},{type:'image',anchor:{}},{type:'image'},{type:'image'}]}}};
   const show=i=>{
    list.querySelector('img')?.remove();
    const image=new Image(),source=document.createElement('canvas');source.width=200;source.height=560;
    image.alt='page_'+i;image.src=source.toDataURL();list.children[i].append(image);
   };
   show(0);
   let events=0;
   port.addEventListener('scroll',()=>{if(++events>1)show(Math.floor(port.scrollTop/560))});
   const make=()=>MangaReaders.create({metadata:MangaReaders.metadata});
   const r=make();await r.prepare();
   const rows=r.pages(),record=await r.read(rows[2]),last=r.currentIndex();
   const reopened=make();await reopened.prepare();
   port.scrollTop+=100;const position=r.position();await r.locate(rows[0]);await r.restore(position);
   return [r.layout,rows.map(x=>x.slot),record.width,record.height,last,reopened.pages().length,port.scrollTop];
  });
  assert.deepEqual(result,['vertical',[0,2,3],200,560,2,3,1780]);
  console.log('PASS tall lazy images, non-art gaps, jump retries, reopening mid-chapter and restoring scroll offset');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
