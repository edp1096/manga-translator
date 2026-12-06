const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');

(async()=>{
 const root=process.env.MANGA_EXTENSION_ROOT||path.resolve(__dirname,'../extension');
 const browser=await chromium.launch({channel:process.env.MANGA_BROWSER_CHANNEL||'chromium',headless:true});
 try{
  const page=await browser.newPage();
  await page.route('https://reader.test/**',route=>route.fulfill({contentType:'text/html',body:'<main></main>'}));
  await page.goto('https://reader.test/chapter');
  await page.evaluate(()=>{
   const width=400,height=600,canvas=document.createElement('canvas');
   canvas.width=width;canvas.height=height;
   const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);
   const clean=canvas.toDataURL();ctx.fillStyle='red';ctx.fillRect(106,104,4,2);
   const original=canvas.toDataURL(),box=[80,80,221,198];
   const row={id:2,text:'ガガ',translation:'쿠구구구',bbox:box,box,mode:'tooltip',type:'effect',fontSize:32};
   const small=document.createElement('canvas').toDataURL();
   const items=['busy','saved','damaged'].map(id=>{
    const img=new Image();img.src=original+'#'+id;img.alt='Page '+id;document.querySelector('main').append(img);
    return {id,key:id,sourceURL:img.src,result:{width,height,target:'Korean',regions:[row]}};
   });
   const mask={version:1,width,height,asset:'restored-sfx-v1.png',soundEffectsChecked:true,regions:[{
    id:2,sourceText:row.text,sourceBox:box,sourceTranslation:row.translation,translation:'쿠구구',
    proof:'instance-and-glyphs-v1',scope:'sound-effect',bounds:[100,100,116,112],runs:[70,4,86,4],maskPixels:8,characterSize:48
   }]};
   window.attempts=[];window.listeners=[];
   window.chrome={runtime:{onMessage:{addListener:f=>listeners.push(f)},sendMessage:async m=>{
    let value;
    if(m.type==='settings')value={selector:'main img',outsideTextMode:'restore'};
    else if(m.type==='restore')value=items;
    else if(m.type==='asset')value=m.name==='original.png'?original:m.name===mask.asset&&m.id==='damaged'?small:clean;
    else if(m.type==='restoration'){
     attempts.push([m.id,!!m.savedOnly]);
     if(m.savedOnly)value=m.id==='busy'?null:mask;
     else if(m.id==='busy')return {ok:false,error:'서버 500: 앞 페이지 복원 중단'};
     else value=mask;
    }else if(m.type==='remember')value=true;
    else throw Error('unexpected '+m.type);
    return {ok:true,value};
   }}};
   window.send=m=>new Promise(resolve=>listeners[0](m,null,resolve));
  });
  for(const f of ['polygon','render','content'])await page.addScriptTag({path:path.join(root,f+'.js')});
  await page.evaluate(()=>send({type:'control',action:'scan'}));
  await page.waitForFunction(()=>document.querySelectorAll('[data-manga-translator-overlay] canvas').length===3);
  const out=await page.evaluate(async()=>{
   const state=await send({type:'control',action:'status'});
   const view=await send({type:'getEditState',key:'saved',id:'saved'});
   const overlay=document.querySelector('[data-manga-source$="#saved"]');
   const damaged=await send({type:'getEditState',key:'damaged',id:'damaged'});
   const pixel=overlay.querySelector('canvas').getContext('2d').getImageData(106,104,1,1).data;
   return {damaged:damaged.result.regions[0].mode,paused:state.displayPaused,mode:view.result.regions[0].mode,translation:view.result.regions[0].translation,hasRedInk:pixel[0]>200&&pixel[1]<30,calls:attempts};
  });
  assert.equal(out.damaged,'tooltip');
  assert.equal(out.paused,true);
  assert.equal(out.mode,'restore');
  assert.equal(out.translation,'쿠구구');
  assert.equal(out.hasRedInk,false);
  assert(!out.calls.some(([job,savedOnly])=>job==='saved'&&!savedOnly));
  console.log('PASS persisted sound is painted with its restoration while an earlier page is paused');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
