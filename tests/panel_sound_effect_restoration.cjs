const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');
const extension=process.env.MANGA_EXTENSION_ROOT||path.resolve(__dirname,'../extension');

(async()=>{
 const browser=await chromium.launch({channel:process.env.MANGA_BROWSER_CHANNEL||'chromium',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:430,height:900}});
  await page.route('https://display.test/**',route=>route.fulfill({contentType:'text/html',body:'<div id="manga"></div>'}));
  await page.addInitScript(()=>{
   const width=720,height=1020,canvas=document.createElement('canvas');
   canvas.width=width;canvas.height=height;
   const ctx=canvas.getContext('2d');
   ctx.fillStyle='white';ctx.fillRect(0,0,width,height);
   const clean=canvas.toDataURL();
   ctx.fillStyle='red';ctx.fillRect(106,104,4,2);
   ctx.fillStyle='blue';ctx.fillRect(196,296,4,2);
   const original=canvas.toDataURL();
   const sound={id:1,text:'ガガ',translation:'쿠구구구',bbox:[80,80,221,198],box:[80,80,221,198],mode:'tooltip',type:'effect',fontSize:32};
   const dialogue={id:2,text:'Outside thought',translation:'생각입니다',bbox:[200,300,320,450],box:[200,300,320,450],mode:'tooltip',type:'text',fontSize:32};
   const manual={id:3,text:'ドン',translation:'쿵!',bbox:[450,90,590,200],box:[450,90,590,200],mode:'white',type:'effect',fontSize:32,rotation:-9,layoutOverride:true,displayOverride:true,whiteBackground:{kind:'box'}};
   const soundMask={id:1,sourceText:sound.text,sourceBox:sound.bbox,sourceTranslation:sound.translation,translation:'쿠구구',
    proof:'instance-and-glyphs-v1',scope:'sound-effect',bounds:[100,100,116,112],runs:[70,4,86,4],maskPixels:8,characterSize:48};
   const dialogueMask={id:2,sourceText:dialogue.text,sourceBox:dialogue.bbox,scope:'outside',bounds:[195,295,325,455],runs:[]};
   for(let y=0;y<160;y++)dialogueMask.runs.push(y*130,15);
   const result={width,height,target:'Korean',regions:[sound,dialogue,manual]};
   const saved={id:'11111111-1111-4111-8111-111111111111',key:'page',sourceURL:original,result,
    bubbles:{version:3,width,height,bubbles:[]}};
   let enabled=localStorage.getItem('sounds')!=='false',light=false;
   const listeners=[],changes=[];
   window.attempts=[];
   window.call=message=>new Promise(resolve=>listeners[0]({type:'control',...message},null,resolve));
   window.view=()=>new Promise(resolve=>listeners[0]({type:'getEditState',id:saved.id,key:saved.key},null,resolve));
   window.applySoundEdit=()=>{
    const edit=structuredClone(saved.result);
    Object.assign(edit.regions[0],{translation:'쿵쿵!',textEdited:true,mode:'restore',layoutOverride:true,displayOverride:true,restorationMask:soundMask});
    return new Promise(resolve=>listeners[0]({type:'applyEdited',id:saved.id,key:saved.key,result:edit},null,resolve));
   };
   const setPreference=(key,value)=>changes.forEach(fn=>fn({[key]:{newValue:value}},'local'));
   window.fixture={original,saved};
   window.chrome={storage:{onChanged:{addListener:fn=>changes.push(fn)}},runtime:{
    onMessage:{addListener:fn=>listeners.push(fn)},
    sendMessage:async m=>{
     let value;
     if(m.type==='settings')value={selector:'#manga img',outsideTextMode:'restore',soundEffectRestoration:enabled,lightweightDisplay:light};
     else if(m.type==='restore')value=[structuredClone(saved)];
     else if(m.type==='asset')value=m.name==='original.png'?original:clean;
     else if(m.type==='restoration'){
      attempts.push({sounds:m.sounds===true,savedOnly:m.savedOnly===true});
      value={version:1,width,height,asset:m.sounds?'restored-sfx-v1.png':'restored-v1.png',soundEffectsChecked:!!m.sounds,regions:m.sounds?[soundMask,dialogueMask]:[dialogueMask]};
     }else if(m.type==='namesContext')value={};
     else if(m.type==='thumbnail')value=original;
     else if(m.type==='remember'){saved.result=structuredClone(m.result);value=true;}
     else if(m.type==='soundEffectRestoration'){enabled=m.enabled;localStorage.setItem('sounds',String(enabled));setPreference(m.type,enabled);value=enabled;}
     else if(m.type==='lightweightDisplay'){light=m.enabled;setPreference(m.type,light);value=light;}
     else if(m.type==='control')value=await call(m);
     else if(m.type==='connect')value=await call({action:'scan'});
     else throw Error(m.type);
     return {ok:true,value};
    }
   }};
   window.MangaPagePanel={root:document,tabId:1,isOpen:()=>true};
  });
  const panel=fs.readFileSync(path.join(extension,'panel.html'),'utf8');
  const toggle=page.locator('#sound-effect-restoration');
  async function load(){
   await page.goto('https://display.test/chapter');
   await page.evaluate(html=>{
    const parsed=new DOMParser().parseFromString(html,'text/html');
    document.head.append(parsed.querySelector('style'));
    document.body.prepend(parsed.querySelector('main'));
    const image=new Image();image.src=fixture.original;image.width=720;image.height=1020;image.alt='Page 1';
    document.getElementById('manga').append(image);
   },panel);
   for(const name of ['polygon.js','rotation.js','render.js','content.js','zip.js','panel.js'])
    await page.addScriptTag({path:path.join(extension,name)});
   await page.locator('#display-tools summary').click();
   await page.locator('[data-manga-translator-overlay] canvas').waitFor();
  }
  async function check(enabled,rendered){
   await page.waitForFunction(enabled=>{
    const ctx=document.querySelector('[data-manga-translator-overlay] canvas')?.getContext('2d');
    if(!ctx)return false;
    const sound=ctx.getImageData(106,104,1,1).data,dialogue=ctx.getImageData(196,296,1,1).data;
    return sound[0]===255&&sound[1]===(enabled?255:0)&&dialogue[0]===255;
   },enabled);
   const proof=await page.evaluate(async()=>{
    const node=document.querySelector('[data-manga-translator-overlay] canvas'),ctx=node.getContext('2d'),current=await view();
    const pix=(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data).slice(0,3);
    return {sound:pix(106,104),dialogue:pix(196,296),modes:current.result.regions.map(r=>r.mode),angle:current.result.regions[2].rotation,
     baseSound:current.baseResult.regions[0].mode,tips:[...document.querySelectorAll('[data-tip]')].map(n=>n.title)};
   });
   assert.deepEqual(proof.sound,enabled?[255,255,255]:[255,0,0]);
   assert.deepEqual(proof.dialogue,[255,255,255]);
   assert.deepEqual(proof.modes,[rendered,'restore','white']);
   assert.equal(proof.angle,-9);
   assert.equal(proof.baseSound,'tooltip');
   assert.equal(proof.tips.some(t=>t.includes('쿠구구구')),!enabled);
  }
  await load();
  assert(await toggle.isChecked());
  await check(true,'restore');
  const first=await page.evaluate(()=>attempts.length);
  await toggle.uncheck();
  await check(false,'tooltip');
  assert(await page.evaluate(first=>attempts.slice(first).every(x=>!x.sounds),first));
  await load();
  await check(false,'tooltip');
  assert.equal(await toggle.isChecked(),false);
  assert(await page.evaluate(()=>attempts.every(x=>!x.sounds)));
  await toggle.check();
  await check(true,'restore');
  await page.locator('#lightweight-display').check();
  assert(await toggle.isDisabled());
  await page.locator('#lightweight-display').uncheck();
  await check(true,'restore');
  await toggle.uncheck();
  await load();
  await check(false,'tooltip');
  // An editor can reuse a saved sound patch that this reader did not load.
  const edited=await page.evaluate(()=>applySoundEdit());
  assert.equal(edited?.result?.regions[0].mode,'restore',edited?.error);
  assert.equal(edited.result.regions[0].translation,'쿵쿵!');
  assert.equal(edited.restoration.asset,'restored-sfx-v1.png');
  assert(await page.evaluate(()=>attempts.some(x=>x.sounds&&x.savedOnly)&&attempts.every(x=>!x.sounds||x.savedOnly)));
  if(process.env.MANGA_TEST_SCREENSHOT)await page.locator('#display-tools').screenshot({path:process.env.MANGA_TEST_SCREENSHOT});
  console.log('PASS panel sound switch updates saved pages, retains dialogue and manual edits, skips sound requests while off, and persists');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
