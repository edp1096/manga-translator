// Persistent rereading uses the controller, without starting inference models.
(()=>{
 async function request(path,options={}){const s=await settings(),u=new URL(s.managementServer||s.server);if(!s.managementServer)u.port='8794';u.pathname='/api/library'+path;u.search='';const q=path.indexOf('?');if(q>=0){u.pathname='/api/library'+path.slice(0,q);u.search=path.slice(q)};const r=await fetch(u.href,{...options,headers:{...options.headers,...(s.token?{Authorization:'Bearer '+s.token}: {})},signal:options.signal||AbortSignal.timeout(30000)});if(!r.ok){
  if(path.startsWith('/chapters/')||r.status===412){
   const detail=await r.json().catch(()=>null);
   throw Object.assign(Error(detail?.error||'회차 작업 서버 '+r.status),{status:r.status});
  }
  if(path==='/work-titles'){const detail=await r.json().catch(()=>null);throw Error(detail?.error||'작품 이름 동기화에 실패했습니다.');}
  throw Error('저장 결과 서버 '+r.status);
 }
 return r;}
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
 globalThis.MangaLibrary={request,restore,remember,known};
})();
