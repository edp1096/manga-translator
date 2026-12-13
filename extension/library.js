// Persistent rereading uses the controller, without starting inference models.
(()=>{
 async function request(path,options={},connection){
  const s=connection||await settings(),u=new URL(s.managementServer||s.server);
  if(!s.managementServer)u.port='8794';
  const q=path.indexOf('?');
  u.pathname='/api/library'+(q<0?path:path.slice(0,q));
  u.search=q<0?'':path.slice(q);
  const r=await fetch(u.href,{...options,headers:{...options.headers,...(s.token?{Authorization:'Bearer '+s.token}: {})},signal:options.signal||AbortSignal.timeout(30000)});
  if(r.ok)return r;
  if(path.startsWith('/chapters/')||r.status===412){
   const detail=await r.json().catch(()=>null);
   throw Object.assign(Error(detail?.error||'회차 작업 서버 '+r.status),{status:r.status});
  }
  if(path==='/work-titles'){const detail=await r.json().catch(()=>null);throw Error(detail?.error||'작품 이름 동기화에 실패했습니다.');}
  if(path.startsWith('/assets/'))await r.body?.cancel().catch(()=>{});
  throw Object.assign(Error('저장 결과 서버 '+r.status),{status:r.status});
 }

 // Leave HTTP connections free for status, edits and chapter uploads. A page
 // slot can request several images, so count actual transfers across all tabs.
 const transfers=new Map(),waiting=[];
 let active=0;
 async function transfer(task){
  if(active>=3)await new Promise(resolve=>waiting.push(resolve));
  else active++;
  try{return await task();}
  finally{
   if(waiting.length)waiting.shift()();
   else active--;
  }
 }
 async function asset(id,name,delta=false){
  const s=await settings();
  const key=JSON.stringify([s.managementServer,s.server,s.token,id,name,delta]);
  if(!transfers.has(key)){
   transfers.set(key,transfer(()=>download(s,id,name,delta)).finally(()=>transfers.delete(key)));
  }
  return transfers.get(key);
 }
 async function download(s,id,name,delta){
  // Only immutable native page assets can be assembled from separate reads.
  // Bounded ranges also work with older controllers' fixed write deadline.
  const ranged=['original.png','cleaned.png','mask.png'].includes(name);
  const parts=[];
  let offset=0,total,modified,native=false,failures=0;
  const path='/assets/'+encodeURIComponent(id)+'/'+name+(delta&&name==='cleaned.png'?'?delta=1':'');
  for(;;){
   const controller=new AbortController();
   let timer,received=false;
   const progress=()=>{
    clearTimeout(timer);
    timer=setTimeout(()=>controller.abort(),25000);
   };
   const headers={};
   if(ranged&&!native){
    headers.Range='bytes='+offset+'-'+(offset+1048575);
    if(modified)headers['If-Range']=modified;
   }
   const options={headers,signal:controller.signal};
   try{
    progress();
    const response=native?await api('/api/jobs/'+encodeURIComponent(id)+'/'+name,options,s):await request(path,options,s);
    received=true;
    const partial=response.status===206;
    let expected,stamp;
    if(partial){
     const match=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('Content-Range')||'');
     stamp=response.headers.get('Last-Modified');
     if(!match||!ranged||Number(match[1])!==offset||Number(match[2])<offset||Number(match[2])>=Number(match[3])||
        !Number.isSafeInteger(Number(match[3]))||total!==undefined&&(total!==Number(match[3])||stamp!==modified)){
      controller.abort();
      throw Error('이미지의 저장 버전이나 전송 범위가 달라졌습니다.');
     }
     expected=Number(match[2])-offset+1;
     total=Number(match[3]);modified=stamp;
    }
    const reader=response.body.getReader(),blocks=[];
    let bytes=0;
    for(;;){
     const {value,done}=await reader.read();
     if(done)break;
     if(value.byteLength){
      progress();bytes+=value.byteLength;blocks.push(value);
     }
    }
    if(!bytes||partial&&bytes!==expected)throw new TypeError('이미지 전송이 중간에 끊겼습니다.');
    const type=response.headers.get('Content-Type')||'image/png';
    // A server ignoring Range (or a changed If-Range validator) sent the
    // complete file. Never append it to a previously accepted prefix.
    if(!partial)return new Blob(blocks,{type});
    parts.push(new Blob(blocks));
    offset+=bytes;
    if(offset===total)return new Blob(parts,{type});
    failures=0;
   }catch(error){
    clearTimeout(timer);
    const stalled=error.name==='TimeoutError'||error.name==='AbortError'&&controller.signal.aborted;
    const unavailable=error.name==='TypeError'||error.name==='NetworkError'||error.name==='AbortError';
    // A slow library is not an absent library. Don't start an additional
    // full-size native request while a range is being transferred.
    if(!native&&!offset&&!received&&!stalled&&(error.status===404||error.status===405||unavailable&&failures>=1)){
     native=true;failures=0;continue;
    }
    if(!stalled&&!unavailable&&![408,429,502,503,504].includes(error.status))throw error;
    if(++failures>2)throw Error(name+' 받기 실패 · '+(stalled?'25초 동안 전송이 멈췄습니다.':'서버 연결을 확인하세요.'));
    await new Promise(resolve=>setTimeout(resolve,failures*400));
   }finally{clearTimeout(timer);}
  }
 }
 async function restore(url,tabId){const s=await settings();if(Number.isInteger(tabId)){const override=(await chrome.storage.session.get('libraryTarget:'+tabId))['libraryTarget:'+tabId];if(override?.url===MangaReaders.pageIdentity(url))s.target=override.target;}const key=pageCacheKey(url),cache=(await chrome.storage.local.get(key))[key];let saved;
 try{saved=await(await request('/restore?pageURL='+encodeURIComponent(MangaReaders.pageIdentity(url))+'&target='+encodeURIComponent(s.target))).json();}catch{ return cache?.server===s.server?(cache.items||[]).filter(x=>Date.now()-x.updated<86400000&&x.result?.target===s.target):[]; }
 if(!Array.isArray(saved))throw Error('저장 결과 목록 형식 오류');
 return saved.map(item=>{const prior=cache?.server===s.server?cache.items?.find(x=>x.id===item.id&&x.sourceURL===item.sourceURL&&x.result?.target===s.target):null;return prior&&prior.updated>=item.updated?{...item,...prior}:item;});
 }
 async function remember(msg){
  catalog=null;
  const headers={'Content-Type':'application/json'};
  if(msg.version)headers['If-Match']=msg.version;
  const response=await request('/presentation/'+encodeURIComponent(msg.id),{method:'POST',headers,body:JSON.stringify({result:msg.result,bubbles:msg.bubbles})});
  return msg.version?response.headers.get('ETag'):undefined;
 }
 let catalog=null,catalogAt=0,catalogServer='';
 async function known(url,tabId){if(Number.isInteger(tabId)){const selected=(await chrome.storage.session.get('libraryTarget:'+tabId))['libraryTarget:'+tabId];if(selected?.url===MangaReaders.pageIdentity(url))return true;}const s=await settings();if(!catalog||Date.now()-catalogAt>30000||catalogServer!==(s.server+'|'+(s.managementServer||''))){catalog=(await(await request('')).json()).chapters;catalogAt=Date.now();catalogServer=s.server+'|'+(s.managementServer||'');}return catalog.some(c=>MangaReaders.pageIdentity(c.url)===MangaReaders.pageIdentity(url));}
 chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.target)chrome.storage.session.get(null).then(all=>chrome.storage.session.remove(Object.keys(all).filter(k=>k.startsWith('libraryTarget:'))));});
 globalThis.MangaLibrary={request,asset,restore,remember,known};
})();
