// Keep small reconnect handles in the extension. The controller owns the
// originals, the queue and the saved page results, even after the tab closes.
const MangaChapterRuns=(()=>{
 const prefix='chapterRun:';
 const storage=chrome.storage.local;
 const keyFor=(url,mode,batch)=>prefix+JSON.stringify([MangaReaders.pageIdentity(url),mode,!!batch]);
 const serverKey=options=>JSON.stringify([options.server,MangaServers.management(options)]);
 const dictionaryKey=work=>JSON.stringify([work?.id,work?.revision]);
 const post=value=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});
 async function request(id,suffix='',options={}){
  if(!/^[0-9a-f-]{36}$/.test(id))throw Error('회차 작업 ID가 올바르지 않습니다.');
  // A short network interruption can lose a response after acceptance.
  // Retry only reads and idempotent writes with the same run and page IDs.
  const retry=!options.method||!suffix||suffix.startsWith('/pages/');
  for(let attempt=0;;attempt++){
   try{
    const response=await MangaLibrary.request('/chapters/'+id+suffix,options);
    return await response.json();
   }catch(error){
    const transient=['TypeError','TimeoutError','NetworkError','SyntaxError'].includes(error.name)||[502,503,504].includes(error.status);
    if(!retry||!transient||attempt>=2)throw error;
    await new Promise(resolve=>setTimeout(resolve,attempt?1000:250));
   }
  }
 }
 async function signatures(mode,pages){
  return Object.fromEntries(await Promise.all(pages.map(async page=>{
   const input=JSON.stringify([page.sourceURL,mode==='context'||page.reviewOnly?page.job:null]);
   const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input));
   return [page.page,Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')];
  })));
 }
 async function handles(url,options,batch=false,tabId){
  const keys=['translate','context'].map(mode=>keyFor(url,mode,batch));
  const records=await storage.get(keys);
  const matches=[];
  for(const r of Object.values(records)){
   if(r.server!==serverKey(options)||r.target!==options.target||!r.sources)continue;
   if(!batch&&r.tabId&&tabId&&tabId!==r.tabId){
    const original=await chrome.tabs.get(r.tabId).catch(()=>null);
    if(original?.url&&MangaReaders.pageIdentity(original.url)===MangaReaders.pageIdentity(url))continue;
   }
   const handle={id:r.id,mode:r.mode,pages:Object.keys(r.sources).map(Number)};
   if(r.reviewOnly?.length)handle.reviewOnly=r.reviewOnly;
   matches.push(handle);
  }
  return matches;
 }
 async function forget(key,id){
  if((await storage.get(key))[key]?.id===id)await storage.remove(key);
 }
 async function start(msg,tab,key,options,prior){
  const target=msg.mode==='context'?'Korean':options.target;
  const context=await nameContext(tab.url,target);
  const server=serverKey(options),revision=dictionaryKey(context.work);
  const sources=await signatures(msg.mode,msg.pages);
  const attaching=msg.type==='chapterAttach';
  const sameServer=prior?.server===server;
  const resuming=sameServer&&prior.id===(msg.resumeID||msg.id);
  const samePages=sameServer&&Object.keys(sources).every(page=>prior.sources?.[page]===sources[page]);
  if(resuming&&!samePages){
   if(attaching)return null;
   throw Error('회차의 이미지 또는 번역 결과가 변경되었습니다. 페이지를 다시 확인하세요.');
  }
  const afterContext=msg.afterContext===true;
  const matches=samePages&&!!prior.afterContext===afterContext&&prior.target===target&&prior.revision===revision&&
   (resuming||Object.keys(sources).length===Object.keys(prior.sources).length);
  if(matches&&(!attaching||resuming)){
   try{
    const saved=await request(prior.id);
    if(saved.pages.some(p=>p.stage!=='done'&&!Object.hasOwn(sources,p.page))){
     if(attaching)return null;
     throw Error('이전 작업에 필요한 페이지를 모두 불러온 뒤 다시 시도하세요.');
    }
    if(attaching)return ['running','done'].includes(saved.state)?saved:null;
    if(saved.state==='paused'||saved.state==='error')return request(prior.id,'/resume',post({}));
    return saved;
   }catch(error){
    if(error.status!==404)throw error;
    await forget(key,prior.id);
   }
  }
  if(attaching)return null;
  const dictionary=MangaNames.dictionary(context.work,target);
  await checkDialectSupport(dictionary);
  if(sameServer&&!matches){
   await request(prior.id,'/discard',post({})).catch(error=>{if(error.status!==404)throw error;});
  }
  const id=crypto.randomUUID();
  const pages=msg.pages.map(page=>({
   page:page.page,sourceURL:page.sourceURL?.length<=8192?page.sourceURL:'',
   job:msg.mode==='context'||page.reviewOnly||!prior?page.job:undefined,
   prior:page.prior,reviewOnly:page.reviewOnly,previousPage:page.previousPage
  }));
  const body={mode:msg.mode,parallel:msg.parallel,pages,target,dictionary:dictionary||{},afterContext,
   pageURL:tab.url,title:(tab.title||'').slice(0,1024),lightweightDisplay:!!options.lightweightDisplay,
   outsideTextMode:options.outsideTextMode,soundEffectRestoration:options.soundEffectRestoration!==false};
  const reviewOnly=pages.filter(p=>p.reviewOnly).map(p=>p.page);
  await storage.set({[key]:{id,mode:msg.mode,sources,server,target,revision,url:tab.url,tabId:tab.id,afterContext,reviewOnly}});
  return request(id,'',post(body));
 }

 const starting=new Map();
 async function handle(msg,sender){
  const tab=sender.tab;
  if(!tab?.url||!['translate','context'].includes(msg.mode))throw Error('만화 탭에서 회차 작업을 실행하세요.');
  const key=keyFor(tab.url,msg.mode,msg.batch);
  if(['chapterStart','chapterResume','chapterAttach'].includes(msg.type)){
   const task=(starting.get(key)||Promise.resolve()).catch(()=>{}).then(async()=>{
    const prior=(await storage.get(key))[key];
    return start(msg,tab,key,await settings(),prior);
   });
   starting.set(key,task);
   try{return await task;}finally{if(starting.get(key)===task)starting.delete(key);}
  }
  const options=await settings();
  const saved=(await storage.get(key))[key];
  if(!saved||saved.id!==msg.id||saved.server!==serverKey(options))throw Error('회차 또는 서버가 변경되었습니다.');
  const id=msg.id;
  if(msg.type==='chapterPause')return request(id,'/pause',post({}));
  if(msg.type==='chapterFinish'){
   await request(id,'/finish',post({})).catch(error=>{if(error.status!==404)throw error;});
   await forget(key,id);
   return true;
  }
  if(saved.revision!==dictionaryKey((await nameContext(tab.url,saved.target)).work)){
   await request(id,'/pause',post({}));
   throw Error('명칭 사전이 바뀌었습니다. 다시 실행하세요.');
  }
  if(msg.type==='chapterStatus')return request(id);
  if(!Number.isInteger(msg.page)||msg.page<1)throw Error('페이지 번호가 올바르지 않습니다.');
  const path='/pages/'+msg.page;
  if(msg.type==='chapterResult')return request(id,path);
  if(msg.type==='chapterUpload'){
   if(msg.error){
    await request(id,path+'?failed=1',{method:'POST',body:msg.error.slice(0,900)});
    return false;
   }
   if(!msg.data?.startsWith('data:image/'))throw Error('원본 이미지를 읽을 수 없습니다.');
   const blob=await (await fetch(msg.data)).blob();
   const response=await request(id,path,{method:'POST',body:blob});
   return response?.accepted===true;
  }
  throw Error('지원하지 않는 회차 작업입니다.');
 }

 // A hidden reader may not get another poll before a queued review completes.
 chrome.storage.onChanged?.addListener((changes,area)=>{
  if(area!=='local'||!changes.nameWorks)return;
  (async()=>{
   const server=serverKey(await settings());
   const keys=(await storage.getKeys()).filter(key=>key.startsWith(prefix));
   for(const run of Object.values(await storage.get(keys))){
    if(run.server!==server)continue;
    const work=MangaNames.forURL(changes.nameWorks.newValue||[],run.url,run.target);
    if(dictionaryKey(work)!==run.revision)await request(run.id,'/pause',post({})).catch(()=>{});
   }
  })().catch(()=>{});
 });
 return {handle,handles};
})();
