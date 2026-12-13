'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const script = new vm.Script(fs.readFileSync(require.resolve('../extension/library.js'), 'utf8'), {filename:'library.js'});
const chunk = 1024 * 1024;
const raw = Buffer.alloc(chunk * 2 + 93, 42);
raw.fill(81, chunk, 2 * chunk);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const settings = {server:'http://spark.test:8793',target:'Korean'};

function library(fetch, api, timeout = 2000) {
  const box = {chrome:{storage:{onChanged:{addListener(){}}}}, settings:async()=>settings, URL, AbortSignal,
    AbortController, Blob, fetch, api, clearTimeout, setTimeout:(fn,ms)=>setTimeout(fn,ms===25000?timeout:1)};
  script.runInNewContext(box);
  return box.MangaLibrary;
}
function part(start, end, data = raw) {
  end = Math.min(end, data.length - 1);
  return new Response(data.subarray(start, end + 1), {status:206,headers:{
    'Content-Type':'image/png','Content-Range':`bytes ${start}-${end}/${data.length}`, 'Last-Modified':'Wed, 01 Jan 2025 00:00:00 GMT'
  }});
}
const bytes = async blob => Buffer.from(await blob.arrayBuffer());

(async()=>{
  let active = 0, peak = 0, calls = 0;
  const limited = library(async (url, options) => {
    assert(url.startsWith('http://spark.test:8794/api/library/assets/'));
    assert(!options.signal.aborted);
    calls++;
    peak = Math.max(peak, ++active);
    return new Response(new ReadableStream({async start(controller) {
      await pause(8);
      controller.enqueue(new Uint8Array([16,32]));
      active--;
      controller.close();
    }}));
  });
  const images = await Promise.all(Array.from({length:20}, (_,i) => limited.asset('job-'+(i%10), 'original.png')));
  assert.equal(peak, 3);
  assert.equal(calls, 10, 'in-flight duplicate requests should share one image');
  assert(images.every(blob => blob.size===2));

  const offsets = [];
  const ranges = library(async (url,{headers})=>{
    const [,start,end] = /^bytes=(\d+)-(\d+)$/.exec(headers.Range).map(Number);
    offsets.push(start);
    if (start) assert.equal(headers['If-Range'], 'Wed, 01 Jan 2025 00:00:00 GMT');
    if (offsets.length===2) throw new TypeError('connection lost');
    return part(start,end);
  });
  assert.deepEqual(await bytes(await ranges.asset('job','cleaned.png')), raw);
  assert.deepEqual(offsets, [0,chunk,chunk,2*chunk], 'only the interrupted range should be retried');

  let index=0;
  const changed = library(async()=>++index===1?part(0,chunk-1):new Response('new image'));
  assert.equal(await (await changed.asset('job','original.png')).text(),'new image');
  await assert.rejects(library(async()=>part(5,62)).asset('job','original.png'),/전송 범위/);
  let fallback=0;
  const native = async()=>{ fallback++;return new Response('native'); };
  const old = library(async()=>new Response('',{status:404}),native);
  assert.equal(await (await old.asset('job','original.png')).text(),'native');
  assert.equal(fallback,1);
  await assert.rejects(library(async()=>new Response('',{status:403}),native).asset('job','original.png'),/403/);
  assert.equal(fallback,1,'access errors must not switch servers');
  let attempts=0;
  const stalled = library(async(url,{signal})=>{
    attempts++;
    return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)));
  },native,20);
  await assert.rejects(stalled.asset('job','original.png'),/전송이 멈췄습니다/);
  assert.equal(attempts,3);
  assert.equal(fallback,1,'timeouts must not fan out to the native server');
  const slow = library(async(url,{signal})=>new Response(new ReadableStream({
    async start(controller) {
      for (let n=0;n<10;n++) {
        await pause(15);
        if(signal.aborted) return controller.error(signal.reason);
        controller.enqueue(new Uint8Array([n]));
      }
      controller.close();
    }
  })),native,90);
  assert.equal((await slow.asset('job','restored-v1.png')).size,10,'a progressing response must outlive the idle timeout');
  const negotiated=library(async url=>{
    const compact=new URL(url).searchParams.get('delta')==='1';
    return new Response(compact?'MCD1':'png',{headers:{'Content-Type':compact?'application/vnd.manga.cleaned-delta':'image/png'}});
  },native);
  const [delta,png]=await Promise.all([negotiated.asset('job','cleaned.png',true),negotiated.asset('job','cleaned.png')]);
  assert.equal(delta.type,'application/vnd.manga.cleaned-delta');
  assert.equal(await delta.text(),'MCD1');
  assert.equal(await png.text(),'png');
  console.log('PASS asset queue, range recovery, changed files, native fallback, progress and idle timeout');
})().catch(error=>{console.error(error);process.exitCode=1;});
