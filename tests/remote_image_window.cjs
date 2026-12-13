const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const source=require('node:fs').readFileSync(require.resolve('../extension/content.js'),'utf8');
const part=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
const ctx={};
vm.runInNewContext(part('function uploadWindow()', 'async function readImage(')+
 part('function deferredCleaned(', 'const hasPageImages=')+
 part('const hasMaskEdits=', 'async function scheduleParallelPages('),ctx);
const png='data:image/png;base64,AA==',size={width:2,height:1},info={...size,opaque:true};

test('bounded pending uploads are scoped to the same run, job and dimensions',()=>{
 const cache=ctx.uploadWindow();
 for(const key of ['a','b','c','d'])cache.put(key,png,info);
 assert.equal(cache.available(),false);
 assert.equal(cache.take('d',size),undefined);
 assert.equal(ctx.uploadWindow().take('a',size),undefined);
 assert.equal(cache.take('a',size),png);
 assert.equal(cache.take('a',size),undefined);
 assert.equal(cache.take('b',{width:1,height:2}),undefined);
 assert.equal(cache.available(),true);
 cache.put('huge',png+'A'.repeat(8*1024*1024),info);
 assert.equal(cache.take('huge',size),undefined);
 cache.put('transparent',png,size);
 assert.equal(cache.take('transparent',size),undefined);
});

test('only opaque canvas exports qualify',()=>{
 for(const alpha of [0,127,255]){
  const meta={};
  ctx.inspectUpload({...size,getContext:()=>({getImageData:()=>({data:[1,2,3,255,4,5,6,alpha]})})},meta);
  assert.equal(!!meta.opaque,alpha===255);
 }
});

test('lazy clean retries, coalesces requests and exposes only the loaded image',async()=>{
 let requests=0;
 ctx.rpc=async m=>{
  assert.equal(m.name,'cleaned.png');
  if(++requests===1)throw Error('offline');
  return png;
 };
 const load=ctx.deferredCleaned('job');
 assert.equal(requests,0);
 await assert.rejects(load(),/offline/);
 assert.equal(load.cached,undefined);
 assert.equal(load(),load());
 assert.equal(await load(),png);
 assert.equal(load.cached,png);
 assert.equal(requests,2);
});

test('mask carry-over compares server originals even after upload reuse',async()=>{
 const cache=ctx.uploadWindow(),e={},calls=[];
 ctx.rpc=async m=>{calls.push(m.id);return 'native PNG';};
 cache.put('one',png,info);
 await ctx.receivePage(e,'one',{...size},()=>true,null,cache);
 assert.equal(e.original,png);
 assert.deepEqual(calls,[]);
 e.result.coverEdits={version:1};
 await ctx.receivePage(e,'two',{...size},()=>true,null,cache);
 assert.deepEqual(calls,['two','one']);
 assert.equal(e.result.coverEdits.version,1);
});
