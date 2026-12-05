// An unpacked update may leave the service worker with the previous font catalog.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const extension=path.resolve(__dirname,'../extension');
const requests=[];let onMessage;
const event={addListener(){}};
const runtime={onMessage:{addListener(fn){onMessage=fn;}},onMessageExternal:event,getURL:file=>'chrome-extension://test/'+file};
const context={chrome:{runtime,tabs:{onUpdated:event,onRemoved:event}},importScripts(){},console,btoa,Blob,
 MangaFonts:{catalog:{dialogue:'바른돋움'},isAdded:id=>/^added-[a-f0-9]{64}$/.test(id),fileName:id=>id+'.woff'},
 fetch:async url=>{requests.push(url);const file=path.join(extension,new URL(url).pathname);return {ok:fs.existsSync(file),blob:async()=>new Blob([fs.readFileSync(file)])};}};
vm.runInNewContext(fs.readFileSync(path.join(extension,'background.js'),'utf8'),context);
const send=msg=>new Promise(resolve=>onMessage({type:'font',...msg},{},resolve));
(async()=>{
 for(const [id,weight,file] of [['yisunshin',700,'yisunshin-bold.ttf'],['clova-patriot',400,'clova-patriot.woff2'],['dialogue',400,undefined]]){
  const expected=file||'dialogue.woff',response=await send({id,weight,file});assert(response.ok,response.error);
  assert.deepEqual(Buffer.from(response.value.split(',')[1],'base64'),fs.readFileSync(path.join(extension,'fonts',expected)));
 }
 const count=requests.length;
 for(const file of ['dialogue-bold.ttf','../fonts/dialogue.woff','added/dialogue.ttf','other.woff','dialogue.js']){
  assert.equal((await send({id:'dialogue',weight:400,file})).ok,false);
 }
 assert.equal(requests.length,count);
 console.log('PASS current packaged faces with an older worker catalog, legacy requests and filename validation');
})().catch(e=>{console.error(e);process.exitCode=1;});
