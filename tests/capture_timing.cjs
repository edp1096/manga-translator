const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../extension/background.js'),'utf8');
const code=source.slice(source.indexOf('const captureIntervalMs='),source.indexOf('chrome.runtime.onMessage.addListener('));
let now=0,active=true,fail=false;
const calls=[];
const capture=vm.runInNewContext(code+'\ncapturePageTab',{
 performance:{now:()=>now},
 setTimeout(resolve,ms){now+=ms;resolve();},
 chrome:{tabs:{
  get:async id=>({active,windowId:id}),
  async captureVisibleTab(id){calls.push([id,now]);now+=80;if(fail)throw Error('capture failed');return id;}
 }}
});
(async()=>{
 await capture(1);
 now+=20;
 await capture(1);
 assert.deepEqual(calls,[[1,0],[1,550]]);
 now+=2000;
 await Promise.all([capture(1),capture(2),capture(1)]);
 assert.deepEqual(calls.slice(2),[[1,2630],[2,3180],[1,3730]]);
 const pending=capture(2);
 active=false;
 await assert.rejects(pending,/활성화/);
 assert.equal(calls.length,5);
 active=true;fail=true;
 await assert.rejects(capture(1),/capture failed/);
 fail=false;
 await capture(2);
 assert.deepEqual(calls.slice(-2),[[1,4280],[2,4830]]);
 console.log('PASS first capture, elapsed load time, shared queue, inactive tab, failure recovery');
})().catch(e=>{console.error(e);process.exitCode=1;});
