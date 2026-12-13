const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const source=require('node:fs').readFileSync(require.resolve('../extension/content.js'),'utf8');
function setup(){
 const entries=['a','b','c','d'].map(key=>({key,job:key,result:{},cachedRestore:{id:key}}));
 const starts=[],gates=[],edits=[];
 const ctx={entries,scannedURL:'chapter',visible:'b',editOpening:false,running:false,exporting:false,nameBusy:false,
  coverMode:'none',lightweightDisplay:true,outsideTextMode:'tooltip',forceTooltipRestoration:false,soundEffectRestoration:false,
  pageIdentity:()=>ctx.url||'chapter',currentPageKey:()=>ctx.visible,sleep:()=>Promise.resolve(),
  queueDisplay(){},rpc:m=>edits.push(m.key),
  async restoreEntryNow(e){
   starts.push(e.key);
   await new Promise(resolve=>gates.push(resolve));
   e.cachedRestore=null;
  }};
 vm.runInNewContext(source.slice(source.indexOf('const restoreTasks='),source.indexOf('function suspectDialogue'))+
  source.slice(source.indexOf('async function openEditor('),source.indexOf('\n}',source.indexOf('async function openEditor('))+2),ctx);
 const tasks=entries.map(e=>ctx.restoreEntry(e));
 return {ctx,starts,gates,edits,tasks};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('serial restore follows scrolling and promotes a clicked page ahead of visible work',async()=>{
 const {ctx,starts,gates,edits,tasks}=setup();
 await tick();
 assert.deepEqual(starts,['b']);
 ctx.visible='d';
 gates.shift()();
 await tick();
 assert.deepEqual(starts,['b','d']);
 ctx.visible='a';
 const edit=ctx.openEditor('c');
 assert.equal(ctx.restoreEntry(ctx.entries[2]),tasks[2]);
 gates.shift()();
 await tick();
 assert.deepEqual(starts,['b','d','c']);
 assert.deepEqual(edits,[]);
 gates.shift()();
 await tick();
 assert.deepEqual(edits,['c']);
 assert.deepEqual(starts,['b','d','c','a']);
 gates.shift()();
 await Promise.all([...tasks,edit]);
});

test('navigation discards pending restores and prevents stale editor launch',async()=>{
 const {ctx,starts,gates,edits,tasks}=setup();
 await tick();
 const rejected=assert.rejects(ctx.openEditor('c'),/페이지가 바뀌었습니다/);
 ctx.url='next';
 gates.shift()();
 await Promise.all([...tasks,rejected]);
 assert.deepEqual(starts,['b']);
 assert.deepEqual(edits,[]);
 assert.ok(ctx.entries.every(e=>!e.restoring));
});
