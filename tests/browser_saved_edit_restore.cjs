const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');

(async()=>{
 const browser=await chromium.launch({channel:process.env.MANGA_BROWSER_CHANNEL||'chromium',headless:true});
 try{
  for(const scenario of ['dialogue','sound','moved','resized','manual','missing-manual','invalid-white','missing-cleaned','damaged-cleaned','no-patch','damaged-patch']){
   const page=await browser.newPage();
   await page.route('https://reader.test/**',route=>route.fulfill({contentType:'text/html',body:'<img id="source" alt="Page 1" width="400" height="600">'}));
   await page.goto('https://reader.test/volume/1');
   await page.evaluate(scenario=>{
    const solid=color=>{
     const canvas=document.createElement('canvas');canvas.width=400;canvas.height=600;
     const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,400,600);
     return canvas.toDataURL();
    };
    source.src=solid('#ffffff');
    const isSound=scenario==='sound',manual=scenario.includes('manual'),scope=isSound?'sound-effect':'outside';
    const job='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const manualAsset='manual-'+'b'.repeat(32)+'.png';
    const mask={id:1,scope,bounds:[8,8,28,28],runs:[0,400],sourceText:'日本語',sourceBox:[8,8,28,28]};
    const restoredName=isSound?'restored-sfx-v1.png':'restored-v1.png';
    const result={width:400,height:600,target:'Korean',regions:[
     {id:1,type:isSound?'effect':'text',text:'日本語',translation:'돌아가자!',bbox:mask.sourceBox,box:[95,50,310,190],rotation:scenario==='moved'||scenario==='resized'?0:-21,fontSize:32,mode:'restore',
      layoutOverride:true,displayOverride:true,restorationMask:mask},
     {id:2,type:'text',text:'別の台詞',translation:'다른 대사',bbox:[80,340,320,480],box:[80,340,320,480],fontSize:28,mode:'replace'}
    ]};
    const edited=result.regions[0];
    if(scenario==='moved')edited.box=[110,45,330,190];
    if(scenario==='resized')edited.box=[95,50,360,220];
    if(manual)edited.manualRestoration={job,asset:manualAsset,version:1,width:400,height:600,mask};
    if(scenario.endsWith('cleaned'))edited.mode='replace';
    if(scenario.endsWith('cleaned'))Object.assign(result.regions[1],{mode:'white',whiteBackground:{kind:'box'}});
    if(scenario==='invalid-white'){
     edited.mode='white';edited.whiteBackground={kind:'bubble',width:-1,height:20,runs:[0,1]};
    }
    const saved={id:job,key:'page',sourceURL:source.src,result};
    const restoration={version:1,width:400,height:600,asset:restoredName,soundEffectsChecked:isSound,regions:[mask]};
    const patch=solid('#ff0000'),listeners=[];
    const manualPatch=document.createElement('canvas');manualPatch.width=manualPatch.height=20;
    manualPatch.getContext('2d').fillStyle='#f00';manualPatch.getContext('2d').fillRect(0,0,20,20);
    window.requests=[];
    window.chrome={runtime:{onMessage:{addListener:f=>listeners.push(f)},sendMessage:async m=>{
     if(m.type==='settings')return {ok:true,value:{selector:'#source'}};
     if(m.type==='restore')return {ok:true,value:[structuredClone(saved)]};
     if(m.type==='restoration'){
      requests.push({sounds:m.sounds,savedOnly:m.savedOnly});
      return {ok:true,value:m.sounds===isSound?restoration:null};
     }
     if(m.type==='asset'){
      if(m.name==='cleaned.png'&&scenario.endsWith('cleaned'))return scenario==='missing-cleaned'
       ?{ok:false,error:'저장 결과 서버 404'}:{ok:true,value:'data:image/png;base64,AA=='};
      if(m.name===manualAsset)return scenario==='missing-manual'?{ok:false,error:'저장 결과 서버 404'}:{ok:true,value:manualPatch.toDataURL()};
      if(m.name!==restoredName)return {ok:true,value:source.src};
      if(scenario==='no-patch')return {ok:false,error:'저장 결과 서버 404'};
      if(scenario==='damaged-patch')return {ok:true,value:'data:image/png;base64,AA=='};
      return {ok:true,value:patch};
     }
     if(m.type==='remember')return {ok:true,value:true};
     throw Error('Unexpected '+m.type);
    }}};
    window.call=m=>new Promise(resolve=>listeners[0](m,null,resolve));
   },scenario);
   for(const file of ['polygon.js','rotation.js','render.js','content.js'])
    await page.addScriptTag({path:path.join(process.env.MANGA_EXTENSION_ROOT||path.resolve(__dirname,'../extension'),file)});
   const control=action=>page.evaluate(action=>call({type:'control',action}),action);
   await control('scan');
   await page.locator("[data-manga-translator-overlay] canvas").waitFor({state:"attached",timeout:8000});
   await page.waitForFunction(async()=> (await call({type:'control',action:'status'})).items[0]?.state.startsWith('완료'),null,{timeout:8000});
   const report=await page.evaluate(async()=>{
    const canvas=document.querySelector('[data-manga-translator-overlay] canvas'),ctx=canvas.getContext('2d');
    const state=(await call({type:'control',action:'status'})).items[0].state;
    const editor=await call({type:'getEditState',id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',key:'page'});
    return {state,requests,patch:[...ctx.getImageData(10,10,1,1).data],ink:ctx.getImageData(80,340,240,140).data.some((v,i)=>i%4===0&&v<150),row:editor.baseResult.regions[0]};
   });
   const degraded=scenario.endsWith('cleaned')||['no-patch','damaged-patch','missing-manual','invalid-white'].includes(scenario);
   assert.equal(report.row.rotation,scenario==='moved'||scenario==='resized'?0:-21);
   if(scenario==='moved')assert.deepEqual(report.row.box,[110,45,330,190]);
   if(scenario==='resized')assert.deepEqual(report.row.box,[95,50,360,220]);
   assert.equal(report.row.mode,scenario==='invalid-white'?'white':scenario.endsWith('cleaned')?'replace':'restore');
   assert.deepEqual(report.patch,degraded?[255,255,255,255]:[255,0,0,255]);
   assert.equal(report.ink,true);
   if(scenario==='invalid-white'||scenario.includes('manual')||scenario.endsWith('cleaned'))assert.equal(report.requests.length,0);
   else assert.equal(report.requests[0].sounds,scenario==='sound');
   assert(report.requests.every(request=>request.savedOnly===true));
   if(degraded)assert.match(report.state,/복원·배경 표시 보류/);
   await page.close();
  }
 }finally{await browser.close();}
 console.log('PASS reopening edits loads saved dialogue and sound backgrounds; unavailable backgrounds preserve other dialogue and saved angles');
})().catch(error=>{console.error(error);process.exitCode=1});
