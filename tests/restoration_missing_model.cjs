const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const event={addListener(){}};
let message='Manga LaMa model is missing',onMessage;
const context=vm.createContext({URL,AbortSignal,setTimeout,clearTimeout,importScripts(){},
 chrome:{runtime:{onMessage:{addListener(f){onMessage=f}},onMessageExternal:event},tabs:{onRemoved:event,onActivated:event,onUpdated:event,query:async()=>[]},sidePanel:{setPanelBehavior(){}},storage:{local:{get:async()=>({token:'test'})}}},
 fetch:async()=>({ok:false,status:500,text:async()=>JSON.stringify({error:message})})});
vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../extension/background.js'),'utf8'),context);
(async()=>{
 for(const error of ['Manga LaMa model is missing','이미지 복원 모델이 없습니다. Manga LaMa 모델이 포함된 실행 폴더를 사용하세요.']){
  message=error;
  for(const route of ['/api/jobs/test/restoration/manual','/api/jobs/test/restoration'])
   await assert.rejects(vm.runInContext(`api(${JSON.stringify(route)})`,context),e=>e.message.includes('설치 관리')&&!e.message.includes('서버 500'));
 }
 message='Unexpected inference failure';
 await assert.rejects(vm.runInContext("api('/api/jobs/test/restoration/manual')",context),e=>e.message.includes(message));
 let reads=0,posts=0;
 const job='11111111-1111-4111-8111-111111111111';
 context.MangaLibrary={request:async route=>{
  reads++;assert.equal(route,'/assets/'+job+'/restoration-sfx-v1.json');
  return {json:async()=>({version:1,asset:'restored-sfx-v1.png',cacheKey:{algorithm:52}})};
 }};
 const request=fields=>new Promise(resolve=>onMessage({type:'restoration',id:job,sounds:true,...fields},{},resolve));
 context.fetch=async()=>{posts++;return {ok:true,json:async()=>({version:1,cached:true})}};
 const preview=await request({savedOnly:true});assert(preview.ok);assert.equal(preview.value.asset,'restored-sfx-v1.png');assert(!('cacheKey' in preview.value));assert.equal(posts,0);
 assert((await request({})).value.cached);assert.equal(reads,1);assert.equal(posts,1);
 const routes=[];
 context.fetch=async url=>{routes.push(new URL(url).search);return {ok:true,json:async()=>({version:1})}};
 await request({parallel:true,onlySounds:true});
 await request({parallel:true,sounds:false});
 await request({type:'manualRestoration',parallel:true,mask:{}});
 await request({type:'bubbles',parallel:true});
 assert.deepEqual(routes,['?sounds=only&parallel=1','?parallel=1','?parallel=1','?parallel=1']);
 context.fetch=async()=>({ok:true,json:async()=>({soundModelMissing:true})});
 assert.equal((await request({onlySounds:true})).value.asset,'restored-sfx-v1.png');
 context.fetch=async()=>{throw Error('offline')};
 assert.equal((await request({})).value.asset,'restored-sfx-v1.png');
 console.log('PASS restoration install guidance, saved reader preview, current engine validation and offline reuse');
})().catch(e=>{console.error(e);process.exitCode=1});
