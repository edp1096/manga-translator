const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../extension/editor.js'),'utf8');
const start=source.indexOf('async function loadEditorAssets(');
const end=source.indexOf('(async()=>{try{let saved;',start);
assert(start>=0&&end>start);

async function check(saved,replies,expected){
 const calls=[];
 let pending=0,peak=0;
 async function message(route,payload,response){
  calls.push([route,{...payload}]);
  peak=Math.max(peak,++pending);
  await Promise.resolve();
  pending--;
  if(response instanceof Error)throw response;
  return response;
 }
 const load=vm.runInNewContext(source.slice(start,end)+'\nloadEditorAssets',{
  job:'job1',
  chrome:{tabs:{sendMessage:(tab,m)=>message(tab,m,replies.shift())}},
  rpc:m=>message('rpc',m,'fallback:'+m.name)
 });
 const [original,cleaned]=await load(saved);
 assert.equal(calls.some(([,m])=>m.name==='cleaned.png'),false);
 const first=cleaned();
 assert.equal(first,cleaned());
 const assets=[original,await first];
 assert.equal(await cleaned(),assets[1]);
 const requests=[];
 for(const [i,name] of ['original.png','cleaned.png'].entries()){
  if(saved.key&&saved.tabId!=null)requests.push([42,{type:'getEditAsset',id:'job1',key:'page1',name}]);
  if(!expected[i])requests.push(['rpc',{type:'asset',id:'job1',name}]);
  assert.equal(assets[i],expected[i]||'fallback:'+name);
 }
 assert.deepEqual(calls,requests);
 assert.equal(peak,1);
}

(async()=>{
 const saved={tabId:42,key:'page1'};
 await check(saved,[{data:'a'},{data:'b'}],['a','b']);
 await check(saved,[undefined,{data:'b'}],[null,'b']);
 await check(saved,[{data:'a'},new Error('tab closed')],['a',null]);
 await check(saved,[{data:''},{data:42}],[]);
 await check({tabId:42},[],[]);
 await check({key:'page1'},[],[]);
})().catch(error=>{console.error(error);process.exitCode=1;});
