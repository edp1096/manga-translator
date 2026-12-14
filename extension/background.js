const defaults = {server:'http://127.0.0.1:8793',token:'',managementServer:'',target:'Korean',selector:'',captureFallback:true,displayMode:'auto',outsideTextMode:'tooltip',lightweightDisplay:false,forceTooltipRestoration:false,soundEffectRestoration:true,nameCorrectionScope:'chapter',fontPolicy:{}};
importScripts('server-addresses.js','fonts.js','panel_scope.js','readers.js','names.js','glossary-search.js','work-font-settings.js','job_cache.js','library.js','chapter-runs.js','editor-session.js');
async function settings(){return {...defaults,...await chrome.storage.local.get(Object.keys(defaults))};}
async function api(path, options={},connection) {
  const s=connection||await settings();
  if(!s.token) throw Error('관리 앱의 크롬 확장에서 ‘확장 연결하기’를 먼저 누르세요. 토큰은 자동으로 전달됩니다.');
  const timeout=options.timeout||25000;delete options.timeout;
  const response=await fetch(s.server.replace(/\/$/,'')+path,{...options,headers:{...options.headers,Authorization:`Bearer ${s.token}`},signal:options.signal||AbortSignal.timeout(timeout)});
  if(!response.ok) {
    const message=(await response.text()).slice(0,1000);
    if(path.includes('/restoration')&&(message.includes('Manga LaMa model is missing')||message.includes('이미지 복원 모델이 없습니다')))
      throw Error('이미지 복원 모델이 설치되지 않았습니다. 관리 앱 → 설치 관리 → 배경 이미지 복원에서 Manga LaMa를 다운로드한 뒤 다시 시도하세요.');
    throw Object.assign(Error(`서버 ${response.status}: ${message.slice(0,250)}`),{status:response.status,detail:message});
  }
  return response;
}
// Service workers have no FileReader. Convert in bounded chunks instead.
async function encoded(blob){
  const bytes=new Uint8Array(await blob.arrayBuffer());
  let binary=''; for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
  return `data:${blob.type||'image/png'};base64,${btoa(binary)}`;
}
async function addedFonts(){
 try{
  const response=await fetch(chrome.runtime.getURL('fonts/added/catalog.json'),{cache:'no-store'});
  if(response.ok){const list=await response.json();if(Array.isArray(list))return list;}
 }catch{}
 return [];
}
let imageChain=Promise.resolve();
function browserImage(url,referrer){
  const task=imageChain.catch(()=>{}).then(async()=>{
    if(!/^https?:/.test(url))throw Error('이미지 URL을 읽을 수 없습니다.');
    // Apply the page's Referer only to this extension's own image request.
    const id=913701;
    await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:[id],addRules:[{id,priority:1,action:{type:'modifyHeaders',requestHeaders:[{header:'referer',operation:'set',value:referrer}]},condition:{urlFilter:'|'+url+'|',initiatorDomains:[chrome.runtime.id],resourceTypes:['xmlhttprequest']}}]});
    try {
      const r=await fetch(url,{credentials:'include',signal:AbortSignal.timeout(20000)});
      if(!r.ok)throw Error(`이미지 HTTP ${r.status}`);
      const blob=await r.blob();
      if(blob.size>24*1024*1024)throw Error('이미지가 24 MiB를 넘습니다.');
      if(!blob.type||blob.type==='application/octet-stream'){
        const header=new Uint8Array(await blob.slice(0,12).arrayBuffer());
        const starts=(...signature)=>signature.every((byte,i)=>header[i]===byte);
        let mime;
        if(starts(0xff,0xd8,0xff))mime='image/jpeg';
        else if(starts(137,80,78,71,13,10,26,10))mime='image/png';
        else if(starts(82,73,70,70)&&String.fromCharCode(...header.slice(8,12))==='WEBP')mime='image/webp';
        if(mime)return encoded(blob.slice(0,blob.size,mime));
      }
      if(!blob.type.startsWith('image/'))throw Error('이미지 대신 접근 차단 응답을 받았습니다.');
      return await encoded(blob);
    } finally {await chrome.declarativeNetRequest.updateSessionRules({removeRuleIds:[id]});}
  });
  imageChain=task;return task;
}
async function coverPageBlob(data){
  if(!data?.startsWith('data:image/'))throw Error('원본 이미지 데이터를 받지 못했습니다.');
  let blob=await (await fetch(data)).blob();
  if(!blob.size)throw Error('원본 이미지가 비어 있습니다.');
  if(!['image/png','image/jpeg'].includes(blob.type)){
    const bitmap=await createImageBitmap(blob).catch(()=>{throw Error('원본을 PNG로 변환할 수 없습니다.');});
    try{
      const canvas=new OffscreenCanvas(bitmap.width,bitmap.height);
      canvas.getContext('2d').drawImage(bitmap,0,0);
      blob=await canvas.convertToBlob({type:'image/png'});
    }finally{bitmap.close();}
  }
  if(blob.size>12*1024*1024)throw Error('원본 이미지가 12 MiB를 넘습니다.');
  return blob;
}
async function importCoverPages({tabId,pageIdentity,keys,direction}){
  if(!Array.isArray(keys)||keys.length<1||keys.length>2||new Set(keys).size!==keys.length||keys.some(key=>typeof key!=='string'||!key))
    throw Error('포스터에 보낼 원본 페이지를 1~2장 선택하세요.');
  if(!['rtl','ltr'].includes(direction))throw Error('페이지 순서가 올바르지 않습니다.');
  const s=await settings();
  if(!s.managementServer||!s.token)throw Error('관리 앱의 크롬 확장에서 ‘확장 연결하기’를 먼저 누르세요.');
  const origin=MangaServers.origin(s.managementServer);
  if(!Number.isInteger(tabId)||tabId<0)throw Error('만화 페이지에서 원본을 선택하세요.');
  const tab=await chrome.tabs.get(tabId);
  if(!/^https?:/.test(tab.url||'')||MangaReaders.pageIdentity(tab.url)!==pageIdentity)
    throw Error('만화 페이지가 바뀌었습니다. 새로고침 후 다시 선택하세요.');
  const exportId=crypto.randomUUID();
  const command=async(action,key)=>{
    const result=await chrome.tabs.sendMessage(tabId,{type:'control',action,key,exportId,pageIdentity,originalOnly:action==='export'});
    if(result?.error)throw Error(result.error);
    return result;
  };
  const form=new FormData();
  form.append('direction',direction);
  try{
    const state=await command('exportStart');
    const pages=(state?.items||[]).filter(page=>keys.includes(page.key)).sort((a,b)=>a.index-b.index);
    if(pages.length!==keys.length)throw Error('선택한 페이지가 바뀌었습니다. 새로고침 후 다시 선택하세요.');
    for(const page of pages){
      try{
        const item=await command('export',page.key);
        if(item?.kind!=='original')throw Error('원본 이미지를 읽지 못했습니다.');
        const blob=await coverPageBlob(item.data);
        form.append('pages',blob,`page-${page.index+1}.${blob.type==='image/jpeg'?'jpg':'png'}`);
      }catch(error){throw Error(`${page.index+1}번 페이지 · ${error.message}`);}
    }
  }finally{await command('exportEnd').catch(()=>{});}
  const response=await fetch(new URL('/api/covers/import',origin),{
    method:'POST',body:form,redirect:'error',signal:AbortSignal.timeout(60000),
    headers:{Authorization:`Bearer ${s.token}`,'X-Manga-Extension':chrome.runtime.id}
  });
  const data=await response.json().catch(()=>null);
  if(!response.ok)throw Error(data?.error||`포스터 가져오기 실패 (HTTP ${response.status})`);
  if(typeof data?.id!=='string'||!data.id.trim())throw Error('포스터 초안 번호를 받지 못했습니다.');
  const url=new URL('/',origin);
  url.search=new URLSearchParams({view:'covers',cover:data.id});
  await chrome.tabs.create({windowId:tab.windowId,url:url.href});
  return true;
}
const pageCacheKey=url=>'page:'+MangaReaders.pageIdentity(url);
async function nameContext(url,target){const saved=await chrome.storage.local.get('nameWorks'),works=saved.nameWorks||[];target=target||(await settings()).target;return {works,target,work:url?MangaNames.forURL(works,url,target):null};}
async function checkDialectSupport(dictionary){
 if(!dictionary?.dialects)return;
 const info=await(await api('/api/ping')).json();
 if(info.dialectMapping!==true)throw Error(info.dialectMapping===false?'작품의 사투리 설정을 사용하려면 번역 모델을 Gemma로 바꾸거나 사투리 설정을 해제하세요.':'사투리 번역을 지원하는 최신 관리 앱과 API를 실행하세요.');
 if(dictionary.dialects.any==='auto'&&!info.automaticDialect)throw Error('사투리 자동 선택을 지원하는 최신 관리 앱과 API를 실행하세요.');
}
async function nameTargets(url){const context=await nameContext(url);if(!context.work)return [];const stored=await MangaJobCache.pages(),server=(await settings()).server;return Object.entries(stored).filter(([key,value])=>key.startsWith('page:')&&value?.server===server&&Date.now()-value.updated<86400000&&MangaNames.forURL(context.works,key.slice(5),context.target)?.id===context.work.id).flatMap(([key,value])=>(value.items||[]).filter(item=>item.result&&!item.pendingJob&&(item.result.target||'Korean')===context.target).map(item=>({cacheKey:key,pageURL:key.slice(5),sourceURL:item.sourceURL,key:item.key,id:item.id,result:item.result})));}
function rememberNameTarget(msg,sender){const task=cacheWrites.catch(()=>{}).then(async()=>{const context=await nameContext(sender.tab?.url||'');if(!context.work||MangaNames.forURL(context.works,msg.target.pageURL,context.target)?.id!==context.work.id||(msg.target.result?.target||'Korean')!==context.target||(msg.result?.target||'Korean')!==context.target)throw Error('다른 작품의 결과에는 적용할 수 없습니다.');const key=pageCacheKey(msg.target.pageURL),saved=(await chrome.storage.local.get(key))[key];if(saved?.server!==(await settings()).server)return false;const item=saved.items?.find(item=>item.id===msg.target.id&&item.sourceURL===msg.target.sourceURL);if(!item||JSON.stringify(item.result)!==JSON.stringify(msg.target.result))return false;item.result=msg.result;item.updated=Date.now();saved.updated=Date.now();await MangaLibrary.remember(item);await MangaJobCache.writePage(key,saved).catch(error=>console.warn('명칭 표시 캐시:',error.message));const tabs=await chrome.tabs.query({});for(const tab of tabs)if(tab.id!==sender.tab?.id&&tab.url&&pageCacheKey(tab.url)===key)chrome.tabs.sendMessage(tab.id,{type:'namesApplied',id:item.id,sourceURL:item.sourceURL,before:msg.target.result,result:msg.result}).catch(()=>{});return true;});cacheWrites=task;return task;}
let nameWrites=Promise.resolve();
async function requestWorkTitles(works,edit){
 const rows=works.map(w=>({id:w.id,title:w.title,scopes:w.scopes||[],...(edit?.id===w.id&&typeof edit.previous==='string'?{previous:edit.previous}:{})}));
 const options=rows.length?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({works:rows})}:{};
 const response=await MangaLibrary.request('/work-titles',options);
 const result=await response.json();
 if(!result||Array.isArray(result)||typeof result!=='object'||Object.values(result).some(title=>typeof title!=='string'))throw Error('작품 이름을 공유하려면 최신 관리 앱에 연결하세요.');
 return result;
}
function applyWorkTitles(works,titles){
 return works.map(work=>{const title=MangaNames.sharedTitle(work.scopes,titles);return title&&title!==work.title?{...work,title}:work;});
}
function refreshWorkTitles(register=false){
 const task=nameWrites.catch(()=>{}).then(async()=>{
  const {works}=await nameContext('');
  const titles=await requestWorkTitles(register?works.filter(w=>w.scopes?.length):[]);
  const updated=applyWorkTitles(works,titles);
  if(updated.some((w,i)=>w!==works[i]))await chrome.storage.local.set({nameWorks:updated});
  return {titles,works:updated};
 });
 nameWrites=task;return task;
}
function saveNames(work,guard,titleEdit){
 const task=nameWrites.catch(()=>{}).then(async()=>{
  const validated=MangaNames.validate(work),saved=await nameContext('');
  if(guard){const recent=MangaNames.forURL(saved.works,guard.url,work.target);if((recent?.revision||'')!==guard.revision)throw Error('명칭 사전이 바뀌었습니다. 다시 생성하세요.');}
  const others=saved.works.filter(item=>item.id!==validated.id).map(item=>({...item,scopes:(item.scopes||[]).filter(scope=>(item.target||'Korean')!==validated.target||!validated.scopes.includes(scope))}));
  if(others.length>=100)throw Error('작품 사전은 100개까지 저장할 수 있습니다.');
  let works=[...others,validated],warning='';
  if(titleEdit&&(validated.scopes.length||saved.works.find(w=>w.id===validated.id)?.scopes?.length)){
   try{works=applyWorkTitles(works,await requestWorkTitles(works,{id:validated.id,previous:titleEdit.previous}));}
   catch(e){if(typeof titleEdit.previous==='string')throw e;warning='관리 앱 연결 후 작품 이름이 동기화됩니다.';}
  }
  await chrome.storage.local.set({nameWorks:works});return {works,work:works.at(-1),warning};
 });nameWrites=task;return task;
}
const languagePost=async(path,payload)=>await(await api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),timeout:240000})).json();
async function libraryNames(url,mode='',chapters,dialogue=false){
 const params=new URLSearchParams({pageURL:url});
 if(mode)params.set(mode,'1');
 if(dialogue){params.set('dialogue','1');if(chapters===undefined)params.set('scope','work');}
 if(Array.isArray(chapters))for(const chapter of chapters.length?chapters:[''])params.append('chapter',chapter);
 return (await MangaLibrary.request('/name-candidates?'+params,{signal:AbortSignal.timeout(180000)})).json();
}
async function applyWorkPage(msg,tab){
 const {work,target}=await nameContext(tab.url);
 if(!work||target!=='Korean'||work.revision!==msg.revision||!work.scopes.includes(MangaNames.identity(msg.chapter)))throw Error('작품 연결 또는 사전이 바뀌었습니다. 다시 실행하세요.');
 const payload=MangaNames.dictionary(work,target);
 const entities=payload.entries.filter(e=>['term','person','place','organization'].includes(e.kind));
 const spellings=entities.flatMap(entry=>[entry,...(entry.aliases||[]),{source:entry.familySource,translation:entry.familyTranslation},{source:entry.givenSource,translation:entry.givenTranslation}]).filter(e=>e.source&&e.translation);
 const relevant=text=>spellings.filter(e=>text.includes(e.source));
 const changes=[],pending=[];
 for(const line of msg.lines){
  const names=relevant(line.text);
  if(!names.length)continue;
  const exact=entities.find(e=>line.text.trim()===e.source&&e.kind==='term');
  if(exact){
   if(line.translation!==exact.translation)changes.push({id:line.id,text:line.text,before:line.translation,after:exact.translation});
  }else if(names.some(e=>!line.translation.includes(e.translation)))pending.push(line.id);
 }
 let warnings=0;
 if(pending.length){
  const rows=msg.lines.map(l=>({...l,type:'text'}));
  const response=await languagePost('/api/names/correct',{result:{target,regions:rows},dictionary:{...payload,entries:entities,interjections:[],honorifics:[]}});
  warnings=response.warnings?.length||0;
  for(const id of pending){
   const before=rows.find(l=>l.id===id),after=response.result?.regions.find(l=>l.id===id);
   if(after?.text===before.text&&after.translation&&after.translation!==before.translation)changes.push({id,text:before.text,before:before.translation,after:after.translation});
  }
 }
 if(!changes.length)return {applied:0,conflicts:warnings};
 const recent=await nameContext(tab.url);
 if(recent.work?.revision!==work.revision||recent.target!==target)throw Error('분석 중 명칭 사전이 바뀌었습니다.');
 const result=await (await MangaLibrary.request('/presentation/'+msg.id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({namePatch:{work:work.id,revision:work.revision,chapter:msg.chapter,changes}})})).json();
 if(!Array.isArray(result.applied))throw Error('명칭 교정을 지원하는 관리 앱을 다시 시작하세요.');
 if(result.applied.length){
  const key=pageCacheKey(msg.chapter);
  const task=cacheWrites.catch(()=>{}).then(async()=>{
   const cached=(await chrome.storage.local.get(key))[key];
   const item=cached?.items?.find(i=>i.id===msg.id&&!i.pendingJob);
   // The controller owns the durable result. Invalidate only this job's snapshot.
   if(item){cached.items=cached.items.filter(i=>i!==item);await MangaJobCache.writePage(key,cached);}
  });cacheWrites=task;await task;
  for(const open of await chrome.tabs.query({}))if(open.url&&pageCacheKey(open.url)===key)
   chrome.tabs.sendMessage(open.id,{type:'libraryNamesApplied',id:msg.id,work:work.id,revision:work.revision,changes:changes.filter(c=>result.applied.includes(c.id))}).catch(()=>{});
 }
 return {applied:result.applied.length,conflicts:result.conflicts+warnings};
}

async function discoverNames(msg,sender){
 if(sender.url?.split('?')[0]!==chrome.runtime.getURL('names.html'))throw Error('명칭 사전 화면에서 실행하세요.');
 const tab=await chrome.tabs.get(msg.tabId),context=await nameContext(tab.url);
 if(context.target!=='Korean')throw Error('한국어 번역에서 사용할 수 있습니다.');
 const work=context.work,title=MangaGlossary.cleanTitle(msg.title||work?.title||tab.title);
 if(!title)throw Error('작품명을 입력하세요.');
 if(MangaReaders.pageIdentity(tab.url)!==MangaReaders.pageIdentity(msg.pageURL))throw Error('만화 탭 주소가 바뀌었습니다.');
 const known=new Set(msg.reserved||[]);
 for(const r of MangaNames.entries(work||{target:'Korean'})){
  for(const term of [r.source,r.familySource,r.givenSource,r.matchReading&&r.reading,...(r.aliases||[]).map(a=>a.source)])if(term)known.add(term);
 }
 const plan=msg.analysis;
 if(plan&&(work?.revision||'')!==plan.revision)throw Error('분석 중 사전이 바뀌었습니다. 다시 실행하세요.');
 let local=[],libraryError='',sourceError='';
 if(plan)local=plan.entries.filter(e=>!known.has(e.source));
 else if(!msg.source){
  try{
   const names=await libraryNames(tab.url);
   local=MangaGlossary.libraryEntries(names,[]).entries.filter(e=>!known.has(e.source));
  }catch(error){libraryError=error.message;}
 }
 let verified=[],terms=[];
 const conflicts=(plan?.conflicts||[]).filter(term=>!known.has(term));
 if(msg.source||!plan?.fromDialogue&&(plan||!local.length)){
  try{
   const response=msg.source&&!plan?await chrome.tabs.sendMessage(tab.id,{type:'control',action:'nameRegions'}).catch(()=>null):null;
   const all=(response?.regions||[]).filter(r=>r.type!=='effect'&&typeof r.text==='string').map(r=>r.text.trim()).filter(text=>text&&new TextEncoder().encode(text).length<=420);
   ({entries:verified,terms,warning:sourceError=''}=await officialEntries(all));
   if(plan?.fromDialogue){
    const observed=new Set(plan.observed);
    verified=verified.filter(e=>observed.has(e.source));
    for(const e of local)if(!verified.some(v=>v.source===e.source))known.delete(e.source);
   }
  }catch(error){
   if(!plan?.fromDialogue&&(msg.source||!local.length))throw Error([libraryError,error.message].filter(Boolean).join(' · '));
   sourceError=error.message;
  }
 }
 const proposals=[...verified,...local.filter(e=>!known.has(e.source))];
 const existing=MangaNames.entries(work||{target:'Korean'});
 const entries=proposals.slice(0,Math.max(0,500-existing.length));
 const covered=new Set(entries.flatMap(e=>[e.source,...(e.aliases||[]).map(a=>a.source)]));
 const counts={official:Math.min(entries.length,verified.length),library:Math.max(0,entries.length-verified.length),limited:proposals.length-entries.length,
  unchecked:[...new Set([...terms,...conflicts])].filter(term=>!covered.has(term)).length,warning:sourceError||libraryError};
 if(plan?.fromDialogue){
  const chapters=await libraryNames(tab.url,'chapters');
  const linked=[...new Set([tab.url,...chapters.map(c=>c.url)].map(MangaNames.identity))];
  for(const scope of linked){
   const bound=MangaNames.forURL(context.works,scope,'Korean');
   if(bound&&bound.id!==work?.id)throw Error('서재에 묶인 사이트에 서로 다른 사전이 있습니다. 작품 연결을 먼저 확인하세요.');
  }
  if(!entries.length&&(!work||linked.every(s=>work.scopes.includes(s))))return {...counts,added:0,entries:[],work};
  return commit(entries,counts,linked);
 }
 if(!entries.length)return {...counts,added:0};
 return commit(entries,counts);

 async function askGemma(path,payload){
  const deadline=Date.now()+45000;
  for(;;){
   try{return await languagePost(path,payload);}
   catch(error){
    if(!error.message.includes('서버 409:')||Date.now()>=deadline)throw error;
    await new Promise(resolve=>setTimeout(resolve,1200));
   }
  }
 }
 async function officialEntries(all){
  const lines=all.length<=84?all:Array.from({length:84},(_,i)=>all[Math.floor(i*all.length/84)]);
  const candidates=lines.length?await askGemma('/api/language/candidates',{title,lines}):{title,terms:[]};
  const searchTitle=MangaGlossary.cleanTitle(candidates.title||title);
  const terms=all.length?MangaGlossary.lookupTerms(candidates.terms,all,known):[];

  const corpus=[...all.slice(0,4000),...conflicts];
  let evidence,warning='';
  if(terms.length){
   evidence=await MangaGlossary.discover({title:searchTitle,originalTitle:title,corpus,known,terms,source:msg.source});
  }else{
   ({evidence,warning}=await MangaGlossary.discoverFromTitle({title,pageURL:tab.url,source:msg.source,known,
    extractTerms:async lines=>(await askGemma('/api/language/candidates',{title,lines})).terms}));
  }
  if(!evidence.length)return {entries:[],terms,warning};
  const verdicts=await askGemma('/api/language/verify',{rows:evidence.map(({term,reading,context},i)=>({id:String(i),term,reading,context}))});
  const entries=[];
  for(const [i,proof] of evidence.entries()){
   const result=verdicts[String(i)],translation=result?.korean?.trim();
   if(result?.status!=='confirmed'||!['person','place','organization','term'].includes(result.kind)||!translation||!/[가-힣]/u.test(translation)||/[ぁ-ヿ㐀-鿿\r\n\t]/u.test(translation)||[...translation].length>60||(result.kind==='person'&&!proof.reading)||known.has(proof.term))continue;
   const aliases=proof.alias&&!known.has(proof.alias)?[{source:proof.alias,translation}]:[];
   entries.push({kind:result.kind,source:proof.term,translation,reading:proof.reading,aliases,reference:proof.reference,contextual:result.kind==='person'&&/^[\p{Script=Han}]{2,3}$/u.test(proof.term)});known.add(proof.term);if(proof.alias)known.add(proof.alias);
  }
  return {entries,terms,warning:entries.length?'':'공식 자료에서 한국어 표기나 읽기를 확정할 새 명칭이 없습니다.'};
 }

 async function commit(entries,counts,linked){
  if((await chrome.tabs.get(tab.id)).url!==tab.url)throw Error('만화 탭이 바뀌었습니다. 다시 생성하세요.');
  const next={...work,id:work?.id||crypto.randomUUID(),revision:crypto.randomUUID(),title:work?.title||title,target:'Korean',scopes:[...(work?.scopes||[]),...(linked||[tab.url])],entries:[...(work?.entries||[]),...entries]};
  const saved=await saveNames(next,{url:tab.url,revision:work?.revision||''});
  const state=linked?null:await chrome.tabs.sendMessage(tab.id,{type:'control',action:'contextReview',namesOnly:true}).catch(()=>null);
  const added=new Set(entries.map(e=>e.source));
  return {...saved,...counts,entries:saved.work.entries.filter(e=>e.kind!=='honorific'&&added.has(e.source)),added:entries.length,started:state?.running===true};
 }
}
let cacheWrites=Promise.resolve();
const discardedJobs=new Set();
function rememberPage(msg,sender){
 const task=cacheWrites.catch(()=>{}).then(async()=>{
  if(discardedJobs.has(msg.id))return false;
  if(!sender.tab?.url||typeof msg.sourceURL!=='string'||msg.sourceURL.length>8192||!msg.result||!Array.isArray(msg.result.regions)||msg.result.regions.length>150)return false;
  let persisted=msg.cacheOnly===true,version;
  if(!persisted){
   try{version=await MangaLibrary.remember(msg);persisted=true;}
   catch(error){if(msg.requirePersist||msg.version)throw error;console.warn('표시 정보 저장:',error.message);}
  }
  try{
   const key=pageCacheKey(sender.tab.url),server=(await settings()).server,saved=(await chrome.storage.local.get(key))[key],now=Date.now();
   const prior=saved?.server===server?saved.items||[]:[],items=prior.filter(x=>x.sourceURL!==msg.sourceURL&&now-x.updated<86400000);
   items.push({sourceURL:msg.sourceURL,key:msg.key,id:msg.id,result:msg.result,...(msg.bubbles?{bubbles:msg.bubbles}:{}),updated:now});
   await MangaJobCache.writePage(key,{server,updated:now,items:items.slice(-200)});
  }catch(error){if(!persisted&&msg.requirePersist)throw error;console.warn('브라우저 표시 캐시:',error.message);}
  return version||true;
 });cacheWrites=task;return task;
}
// All tabs share the capture quota. Count rendering and loading time toward
// the interval, and check the active tab after waiting, just before capture.
const captureIntervalMs=550;
let captureQueue=Promise.resolve(),nextCaptureAt=0;
function capturePageTab(tabId){
 const task=captureQueue.then(async()=>{
  while(performance.now()<nextCaptureAt){
   await new Promise(resolve=>setTimeout(resolve,Math.ceil(nextCaptureAt-performance.now())));
  }
  const tab=await chrome.tabs.get(tabId);
  if(!tab.active)throw Error('화면 캡처를 위해 이 탭을 활성화하세요.');
  nextCaptureAt=performance.now()+captureIntervalMs;
  return chrome.tabs.captureVisibleTab(tab.windowId,{format:'png'});
 });
 captureQueue=task.then(()=>{},()=>{});
 return task;
}
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
  (async()=>{
    switch(msg.type){
      case 'page-panel-closed':await globalThis.MangaPagePanels?.closed(sender);return true;
      case 'settings':{
        const prefs=await settings(),tabURL=sender.tab?.url||'';
        const fromManga=/^https?:/.test(tabURL);
        if(fromManga&&msg.chapters)prefs.chapters=await MangaChapterRuns.handles(tabURL,prefs,msg.batch,sender.tab.id);
        if(fromManga&&prefs.lightweightDisplay)return {...prefs,addedFonts:[],workFontPolicy:null};
        const pageURL=fromManga?tabURL:msg.pageURL,tabId=fromManga?sender.tab.id:msg.tabId;
        const fonts=await addedFonts();MangaFonts.registerAdded(fonts);
        const {key,profile}=await MangaWorkFonts.read(pageURL,tabId);
        return {...prefs,addedFonts:fonts,workFontKey:key,workFontPolicy:profile};
      }
      case 'openWorkFonts':{
        const tab=Number.isInteger(msg.tabId)?await chrome.tabs.get(msg.tabId):sender.tab;
        if(!tab||!/^https?:/.test(tab.url||''))throw Error('만화 페이지에서 작품 글꼴을 여세요.');
        const url=new URL(chrome.runtime.getURL('work-fonts.html'));
        url.searchParams.set('page',tab.url);url.searchParams.set('tab',tab.id);
        if(tab.title)url.searchParams.set('title',tab.title);
        await chrome.tabs.create({windowId:tab.windowId,url:url.href});
        return true;
      }
      case 'saveWorkFontPolicy':{
        if(sender.url?.split('?')[0]!==chrome.runtime.getURL('work-fonts.html'))throw Error('작품 글꼴 설정 화면에서 저장하세요.');
        return MangaWorkFonts.save(msg.key,msg.profile);
      }
      case 'readerMetadata':{
        // On other hosts expose only page indices and navigation for recognized viewer structures.
        if((msg.command?.reader==='speedbinb'||MangaReaders.usesMetadata(msg.command?.reader))&&Number.isInteger(sender.tab?.id)&&sender.frameId===0&&/^https?:\/\//.test(sender.url||'')){
          const command={reader:msg.command.reader};
          if(msg.command.action==='locate'&&Number.isInteger(msg.command.slot)){
            command.action='locate';command.slot=msg.command.slot;
          }
          const result=await chrome.scripting.executeScript({target:{tabId:sender.tab.id,frameIds:[0]},world:'MAIN',func:MangaReaders.metadata,args:[command]});
          return result[0]?.result||null;
        }
        if(!Number.isInteger(sender.tab?.id)||sender.frameId!==0||!/^https:\/\/(?:manga-one\.com\/manga\/\d+\/chapter\/\d+|manga-mee\.jp\/detail\/\d+|soraraw\.com\/manga\/[^/?#]+\/ch-[^/?#]+|palcy\.jp\/comics\/\d+|www\.manga-up\.com\/titles\/\d+\/chapters\/\d+|www\.pixiv\.net\/(?:[a-z]{2}\/)?artworks\/\d+|ynjn\.jp\/viewer\/\d+\/\d+|yanmaga\.jp\/viewer\/comics\/[^/?#]+\/[^/?#]+)(?:[/?#]|$)/.test(sender.url||''))return null;
        const result=await chrome.scripting.executeScript({target:{tabId:sender.tab.id,frameIds:[0]},world:'MAIN',func:MangaReaders.metadata,args:[msg.command?.action==='locate'&&Number.isInteger(msg.command.slot)?{action:'locate',slot:msg.command.slot}:null]});
        return result[0]?.result||null;
      }
      case 'namesContext':return nameContext(/^https?:/.test(sender.tab?.url||'')?sender.tab.url:msg.pageURL||'');
      case 'namesSave':return saveNames(msg.work,null,msg.titleEdit);
      case 'namesWorkTitles':return refreshWorkTitles(msg.register===true);
      case 'nameCorrectionScope':{const scope=msg.scope==='work'?'work':'chapter';await chrome.storage.local.set({nameCorrectionScope:scope});return scope;}
      case 'namesTargets':return nameTargets(sender.tab?.url||'');
      case 'namesRememberTarget':return rememberNameTarget(msg,sender);
      case 'openNames':{
        const tab=Number.isInteger(msg.tabId)?await chrome.tabs.get(msg.tabId):sender.tab;if(!tab||!/^https?:/.test(tab.url||''))throw Error('만화 페이지에서 명칭 사전을 여세요.');const url=new URL(chrome.runtime.getURL('names.html'));url.searchParams.set('tab',tab.id);url.searchParams.set('page',tab.url);url.searchParams.set('title',MangaGlossary.cleanTitle(tab.title));if(msg.auto===true)url.searchParams.set('auto','1');await chrome.tabs.create({windowId:tab.windowId,url:url.href});return true;
      }
      case 'namesScanPage':{
        if(sender.url?.split('?')[0]!==chrome.runtime.getURL('names.html')||!/^([0-9a-f]{8}-[0-9a-f-]{27})$/i.test(msg.id))throw Error('명칭 사전에서 다시 실행하세요.');
        return languagePost('/api/jobs/'+msg.id+'/glossary',{});
      }
      case 'namesApplyWorkPage':
      case 'namesVerifyWork':{
        if(sender.url?.split('?')[0]!==chrome.runtime.getURL('names.html'))throw Error('명칭 사전 화면에서 실행하세요.');
        const tab=await chrome.tabs.get(msg.tabId);
        if(MangaReaders.pageIdentity(tab.url)!==MangaReaders.pageIdentity(msg.pageURL))throw Error('현재 만화 탭이 바뀌었습니다.');
        if(msg.type==='namesVerifyWork'){
         const verdicts=await languagePost('/api/language/verify',{rows:msg.rows});
         const check=msg.rows.filter(row=>!row.role.includes('제목')&&verdicts[row.id]?.status==='confirmed');
         if(check.length){
          const lines=[...new Set(check.flatMap(row=>row.context.map(s=>s.split(' → ')[0]).filter(s=>new TextEncoder().encode(s).length<=450).slice(0,4)))];
          const source=await languagePost('/api/language/candidates',{title:msg.title,lines});
          for(const row of check)if(!source.terms.includes(row.term))verdicts[row.id]={status:'uncertain'};
          const generic=check.filter(row=>!row.role&&verdicts[row.id]?.status==='confirmed'&&['place','organization'].includes(verdicts[row.id].kind));
          if(generic.length){
           const independent=await languagePost('/api/language/verify',{rows:generic.map(row=>({...row,reading:row.reading,observed:[],context:row.context.map(s=>s.split(' → ')[0])}))});
           for(const row of generic)if(independent[row.id]?.status!=='confirmed'||independent[row.id]?.kind!==verdicts[row.id].kind)verdicts[row.id]={status:'uncertain'};
          }
         }
         return verdicts;
        }
        if(!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(msg.id)||!Array.isArray(msg.lines)||msg.lines.length>150)throw Error('저장된 페이지를 확인하세요.');
        return applyWorkPage(msg,tab);
      }
      case 'namesChapters':
      case 'namesPlan':
      case 'namesLibrary':{
        if(sender.url?.split('?')[0]!==chrome.runtime.getURL('names.html'))throw Error('명칭 사전 화면에서 실행하세요.');
        const tab=await chrome.tabs.get(msg.tabId);
        if(MangaReaders.pageIdentity(tab.url)!==MangaReaders.pageIdentity(msg.pageURL))throw Error('만화 탭 주소가 바뀌었습니다.');
        if(msg.type==='namesChapters')return libraryNames(tab.url,'chapters');
        if(msg.type==='namesPlan'){
         const plan=await libraryNames(tab.url,'pages',msg.chapters,msg.dialogue===true);
         if(msg.dialogue&&!plan.dialogueCorpus)throw Error('작품 전체 명칭 분석을 사용하려면 업데이트된 관리 앱을 다시 시작하세요.');
         if(!Array.isArray(plan.pages)||!plan.chapterSelection)throw Error('회차 선택을 지원하는 관리 앱으로 업데이트하세요.');
         const context=await nameContext(tab.url);return {...plan,revision:context.work?.revision||''};
        }
        return libraryNames(tab.url);
      }
      case 'namesDiscover':return discoverNames(msg,sender);
      case 'contextReview':{
        if(!/^[0-9a-f-]+$/.test(msg.id)||!sender.tab?.url)throw Error('저장된 만화 페이지에서 실행하세요.');
        const context=await nameContext(sender.tab.url,'Korean'),dictionary=MangaNames.dictionary(context.work,context.target);
        const rows=msg.result.regions.map(({id,text,translation,manual,manualRecognition,textEdited,nameEdit,contextEdit})=>({id,text,translation,manual,manualRecognition,textEdited,nameEdit,contextEdit}));
        // Only memoize a completed automatic review with no applicable changes.
        // Fingerprint the visible rows and glossary so editing either re-enables it.
        let memoKey,signature;
        if(msg.automatic){
          memoKey=(msg.meaningOnly?'dialogueSenseReview:':'dialogueReview:')+msg.id;
          const input=JSON.stringify([rows,msg.screenMeaning,msg.priorityIds,msg.previousPage,context.work?.id,context.work?.revision,dictionary?.interjections]);
          const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input));
          signature=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
          if((await chrome.storage.session.get(memoKey))[memoKey]===signature)return [];
        }
        const proposals=await languagePost(`/api/jobs/${msg.id}/context-review`,{result:{regions:rows},dictionary:dictionary||{},parallel:msg.parallel===true,namesOnly:msg.namesOnly===true,meaningOnly:msg.meaningOnly===true,previousPage:msg.previousPage||[],screenMeaning:msg.screenMeaning===true,priorityIds:msg.priorityIds||[],...(msg.automatic?{duplicateIds:msg.duplicateIds}:{})});
        if((await nameContext(sender.tab.url,'Korean')).work?.revision!==context.work?.revision)throw Error('명칭 사전이 바뀌었습니다. 다시 실행하세요.');
        if(memoKey&&!proposals.some(change=>change.apply))await chrome.storage.session.set({[memoKey]:signature}).catch(()=>{});
        return proposals;
      }
      case 'contextApply':{
        if(!/^[0-9a-f-]+$/.test(msg.id)||!sender.tab?.url)throw Error('저장된 만화 페이지에서 실행하세요.');
        const response=await languagePost(`/api/jobs/${msg.id}/context-apply`,{changes:msg.changes});
        if(response.applied>0){
          const cache=cacheWrites.catch(()=>{}).then(async()=>{
            const key=pageCacheKey(sender.tab.url),saved=(await chrome.storage.local.get(key))[key];
            if(!saved?.items?.some(item=>item.id===msg.id))return;
            const updated=Date.now();await MangaJobCache.writePage(key,{...saved,updated,items:saved.items.map(item=>item.id===msg.id?{...item,updated,result:response.result}:item)});
          });cacheWrites=cache;await cache.catch(()=>{});
        }
        return response;
      }
      case 'namesSuggest':return (await api('/api/names/suggest',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source:msg.source,translation:msg.translation}),timeout:90000})).json();
      case 'namesCorrect':{
        const context=await nameContext(sender.tab?.url||''),dictionary=MangaNames.dictionary(context.work,context.target);
        if(!context.work||!(dictionary?.entries.length||dictionary?.interjections?.length))throw Error('현재 번역 언어의 명칭 사전을 먼저 저장하세요.');
        if((msg.result?.target||'Korean')!==context.target)throw Error('결과와 명칭 사전의 번역 언어가 다릅니다.');
        if(msg.revision&&dictionary.revision!==msg.revision)throw Error('작업 중 명칭 사전이 바뀌었습니다. 다시 실행하세요.');
        const response=await (await api('/api/names/correct',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({result:msg.result,dictionary}),timeout:120000})).json();
        const latest=await nameContext(sender.tab?.url||'');if(latest.target!==context.target||latest.work?.id!==dictionary.id||latest.work?.revision!==dictionary.revision)throw Error('작업 중 명칭 사전이 바뀌었습니다. 다시 실행하세요.');return response;
      }
      case 'nameReading':return (await api(`/api/jobs/${msg.id}/names/reading`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({region:msg.region,preview:!!msg.preview}),timeout:120000})).json();
      case 'forceTooltipRestoration':{const enabled=msg.enabled===true;await chrome.storage.local.set({forceTooltipRestoration:enabled});return enabled;}
      case 'soundEffectRestoration':{const enabled=msg.enabled===true;await chrome.storage.local.set({soundEffectRestoration:enabled});return enabled;}
      case 'lightweightDisplay':{const enabled=msg.enabled===true;await chrome.storage.local.set({lightweightDisplay:enabled});return enabled;}
      case 'outsideTextMode':{const mode=['white','restore'].includes(msg.mode)?msg.mode:'tooltip';await chrome.storage.local.set({outsideTextMode:mode});return mode;}
      case 'displayMode':{
        if(!['auto','white'].includes(msg.mode))throw Error('표시 방식이 올바르지 않습니다.');
        await chrome.storage.local.set({displayMode:msg.mode});return msg.mode;
      }
      case 'connect':{
        if(!Number.isInteger(msg.tabId)||msg.tabId<0)throw Error('만화 페이지를 선택한 뒤 새로고침을 눌러주세요.');
        await chrome.scripting.executeScript({target:{tabId:msg.tabId},files:['polygon.js','fonts.js','rotation.js','render.js','readers.js','names.js','content.js']});
        if(msg.injectOnly===true)return true;
        return chrome.tabs.sendMessage(msg.tabId,{type:'control',action:'scan'});
      }
      case 'control':{
        if(!Number.isInteger(msg.tabId)||msg.tabId<0)throw Error('만화 페이지를 선택한 뒤 새로고침을 눌러주세요.');
        const command={type:'control',action:msg.action,followPage:msg.followPage===true,keys:msg.keys,key:msg.key,sourceURL:msg.sourceURL,mode:msg.mode,enabled:msg.enabled,scope:msg.scope,parallel:msg.parallel};
        if(msg.action==='coverAppearance'){command.appearance=msg.appearance;command.pageIdentity=msg.pageIdentity;}
        if(msg.action==='locate')await chrome.tabs.update(msg.tabId,{active:true});
        try{return await chrome.tabs.sendMessage(msg.tabId,command);}
        catch(error){
          if(!/Receiving end does not exist|Could not establish connection|message port closed/i.test(error.message||''))throw error;
          const tab=await chrome.tabs.get(msg.tabId);
          if(!/^https?:/.test(tab.url||''))throw Error('만화 페이지를 연 뒤 다시 연결하세요.');
          await chrome.scripting.executeScript({target:{tabId:msg.tabId},files:['polygon.js','fonts.js','rotation.js','render.js','readers.js','names.js','content.js']});
          const state=await chrome.tabs.sendMessage(msg.tabId,{type:'control',action:'scan'});
          if(['status','scan'].includes(msg.action))return state;
          if(msg.action==='locate'&&msg.sourceURL)return chrome.tabs.sendMessage(msg.tabId,command);
          return {...state,message:'페이지에 다시 연결했습니다. 새 목록에서 작업을 다시 선택하세요.'};
        }
      }
      case 'remember':return rememberPage(msg,sender);
      case 'restore':return sender.tab?.url?MangaLibrary.restore(sender.tab.url,sender.tab.id):[];
      case 'openBatch':await chrome.tabs.create({url:chrome.runtime.getURL('batch.html')});return true;
      case 'openOptions':await chrome.runtime.openOptionsPage();return true;
      case 'importCoverPages':return importCoverPages(msg);
      case 'thumbnail':{
        const data=await browserImage(msg.url,msg.referrer);
        const bitmap=await createImageBitmap(await (await fetch(data)).blob());
        const scale=Math.min(1,120/bitmap.width,170/bitmap.height);
        const c=new OffscreenCanvas(Math.max(1,Math.round(bitmap.width*scale)),Math.max(1,Math.round(bitmap.height*scale)));
        c.getContext('2d').drawImage(bitmap,0,0,c.width,c.height);bitmap.close();
        return encoded(await c.convertToBlob({type:'image/jpeg',quality:0.7}));
      }
      case 'fetchImage':return browserImage(msg.url,sender.tab?.url || msg.referrer);
      case 'capture':return capturePageTab(sender.tab.id);
      case 'createDraft':
      case 'submit':{
        if(msg.type==='createDraft'&&(await(await api('/api/ping')).json()).manualDraftVersion!==1)throw Error('번역 전 편집을 지원하는 최신 관리 앱으로 실행하세요.');
        const blob=await (await fetch(msg.data)).blob(), form=new FormData();
        const options=await settings(),target=options.target,context=await nameContext(sender.tab?.url||'',target),dictionary=MangaNames.dictionary(context.work,context.target);
        if(msg.type==='submit')await checkDialectSupport(dictionary);
        if(msg.type==='submit'&&msg.parallel===true){
          form.append('parallel','true');
          if(!options.lightweightDisplay)form.append('displayGeometry','true');
        }
        form.append('lightweightDisplay',String(!!options.lightweightDisplay));form.append('contextFonts',String(target==='Korean'&&!options.lightweightDisplay));form.append('contextReview',String(target==='Korean'&&!options.lightweightDisplay));form.append('image',blob,'page.png');form.append('target',target);form.append('pageURL',(sender.tab?.url||'').slice(0,8192));form.append('title',(sender.tab?.title||'').slice(0,1024));if(typeof msg.sourceURL==='string'&&msg.sourceURL.length<=8192)form.append('sourceURL',msg.sourceURL);if(Number.isInteger(msg.page)&&msg.page>0)form.append('page',String(msg.page));
        if(msg.type==='createDraft')form.append('draft','true');
        if(dictionary?.entries.length||dictionary?.interjections?.length||dictionary?.dialects)form.append('dictionary',JSON.stringify(dictionary));
        return (await api('/api/jobs',{method:'POST',body:form})).json();
      }
      case 'status':return (await api(`/api/jobs/${msg.id}`)).json();
      case 'parallelCapacity':return (await api('/api/parallel-pages')).json();
      case 'chapterStart':
      case 'chapterAttach':
      case 'chapterUpload':
      case 'chapterStatus':
      case 'chapterResult':
      case 'chapterPause':
      case 'chapterResume':
      case 'chapterFinish':
        return MangaChapterRuns.handle(msg,sender);
      case 'torsoCapability':{
        try{return await (await api('/api/torso-mask/capability',{timeout:5000})).json();}
        catch(error){return {ready:false,reason:error.status===404?'몸통 가림을 지원하는 이미지 API가 필요합니다.':error.message};}
      }
      case 'torsoMask':{
        try{return await (await api('/api/jobs/'+encodeURIComponent(msg.id)+'/torso-mask',{method:'POST',timeout:100000})).json();}
        catch(error){
          if(msg.waitWhenBusy===true&&error.status===409){
            const detail=await new Response(error.detail).json().catch(()=>null);
            if(detail?.error==='다른 작업이 진행 중입니다.')return {waiting:true};
          }
          throw error;
        }
      }
      case 'exposure':{
        try{return (await api('/api/jobs/'+encodeURIComponent(msg.id)+'/exposure',{method:'POST',timeout:180000})).json();}
        catch(error){
          if(msg.waitWhenBusy===true&&error.status===409){
            const detail=await new Response(error.detail).json().catch(()=>null);
            if(detail?.error==='다른 작업이 진행 중입니다.')return {waiting:true};
          }
          throw error;
        }
      }
      case 'bubbles':{
        try{return await(await MangaLibrary.request('/bubbles/'+msg.id)).json();}
        catch{
          const query=msg.parallel?'?parallel=1':'';
          return (await api(`/api/jobs/${msg.id}/bubbles${query}`,{method:'POST'})).json();
        }
      }
      case 'recognizeRegion':{
        if(!/^[0-9a-f-]+$/.test(msg.id))throw Error('잘못된 작업 ID입니다.');
        const saved=await MangaEditorSessions.load(msg.id,sender);
        const payload={box:msg.box,rotation:msg.rotation,type:msg.regionType};
        let pageURL=saved.pageURL;
        if(!pageURL)try{pageURL=(await chrome.tabs.get(saved.tabId)).url;}catch{}
        if(pageURL){const context=await nameContext(pageURL,saved.result?.target||'Korean');payload.dictionary=MangaNames.dictionary(context.work,context.target);}
        await checkDialectSupport(payload.dictionary);
        return (await api(`/api/jobs/${msg.id}/recognize-region`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),timeout:240000})).json();
      }
      case 'manualRestoration':{
        const query=msg.parallel?'?parallel=1':'';
        return (await api(`/api/jobs/${msg.id}/restoration/manual${query}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(msg.mask),timeout:240000})).json();
      }
      case 'restoration':{
        const stored=async()=>{
          const file=msg.sounds?'restoration-sfx-v1.json':'restoration-v1.json';
          try{
            const mask=await(await MangaLibrary.request('/assets/'+msg.id+'/'+file)).json();
            delete mask.cacheKey;
            return mask;
          }catch{return null;}
        };
        if(msg.savedOnly||!msg.sounds){
          const mask=await stored();
          if(mask||msg.savedOnly)return mask;
        }
        try{
          const params=[];
          if(msg.sounds)params.push(msg.onlySounds?'sounds=only':'sounds=1');
          if(msg.parallel)params.push('parallel=1');
          const query=params.length?'?'+params.join('&'):'';
          const mask=await(await api('/api/jobs/'+msg.id+'/restoration'+query,{method:'POST',timeout:240000})).json();
          if(mask.soundModelMissing&&msg.sounds)return await stored()||mask;
          return mask;
        }catch(error){
          if(msg.sounds){const mask=await stored();if(mask)return mask;}
          throw error;
        }
      }
      case 'font':{
        let file;
        if(MangaFonts.isAdded(msg.id)){
          const added=(await addedFonts()).find(font=>font?.id===msg.id&&['ttf','otf'].includes(font.format));
          if(!added)throw Error('Invalid font');
          file=MangaFonts.fileName(msg.id,msg.weight,added);
        }else if(msg.file!==undefined){
          // The renderer which chose the face knows the current package filename.
          // A running worker can still have an older fonts.js after a portable update.
          if(typeof msg.id!=='string'||!/^[a-z][a-z0-9-]{0,79}$/.test(msg.id)||
             typeof msg.file!=='string'||!['woff','woff2','ttf','otf'].some(ext=>
               msg.file===msg.id+'.'+ext||(msg.weight===700&&msg.file===msg.id+'-bold.'+ext)))throw Error('Invalid font');
          file=msg.file;
        }else{
          // Tabs opened before this protocol change send only the catalog ID.
          if(!Object.hasOwn(MangaFonts.catalog,msg.id))throw Error('Invalid font');
          file=MangaFonts.fileName(msg.id,msg.weight);
        }
        const response=await fetch(chrome.runtime.getURL('fonts/'+file));
        if(!response.ok)throw Error('Font unavailable: '+msg.id);
        return encoded(await response.blob());
      }
      case 'asset':{
        if(!['original.png','cleaned.png','mask.png','result.json','restored-v1.png','restored-sfx-v1.png'].includes(msg.name)&&!/^manual-[0-9a-f]{32}\.png$/.test(msg.name))throw Error('Invalid asset');
        return encoded(await MangaLibrary.asset(msg.id,msg.name,msg.name==="cleaned.png"&&!msg.full));
      }
      case 'edit':return MangaEditorSessions.open(msg,sender);
      case 'loadEdit':return MangaEditorSessions.load(msg.id,sender);
      case 'apply':{
        const saved=await MangaEditorSessions.route(msg.id,sender);
        if(!Number.isInteger(saved.tabId)||!saved.key)throw Error('원본 만화 탭에서 편집을 다시 열어주세요.');
        let applied;try{applied=await chrome.tabs.sendMessage(saved.tabId,{type:'applyEdited',id:msg.id,key:saved.key,result:msg.result});}catch{throw Error('원본 만화 탭에 연결하지 못했습니다. 편집 내용은 현재 창에 남아 있습니다. 원본 탭을 확인하세요.');}
        if(applied?.error)throw Error(applied.error);
        if(!applied?.result||!applied.baseResult)throw Error('원본 페이지에서 편집 저장을 확인하지 못했습니다. 원본 탭을 확인하세요.');
        return applied;
      }
    }
    throw Error('Unknown request');
  })().then(value=>respond({ok:true,value}),error=>respond({ok:false,error:String(error.message||error)}));
  return true;
});
// Only the configured management origin may request pairing. The access token stays in the
// extension; it is never returned to the management page.
chrome.runtime.onMessageExternal.addListener((msg,sender,respond)=>{
 let origin;try{origin=new URL(sender.url).origin;}catch{return false;}
 (async()=>{
  if(!MangaServers.allowed(origin,await settings())){
   if(msg.type==='control-status')return {installed:true,connected:false,configurationRequired:true};
   if(msg.type!=='control-pair'||typeof msg.code!=='string'||!/^[a-f0-9]{64}$/.test(msg.code))throw Error('설정에 등록되지 않은 관리 서버입니다.');
   if(!['http:','https:'].includes(new URL(origin).protocol))throw Error('잘못된 관리 서버 주소');
   const old=(await chrome.storage.session.get('pendingServerConnection')).pendingServerConnection;
   if(old&&Date.now()-old.created<10000)throw Error('열린 확장 연결 화면에서 확인하세요.');
   const nonce=crypto.randomUUID();await chrome.storage.session.set({pendingServerConnection:{nonce,origin,code:msg.code,created:Date.now()}});
   await chrome.tabs.create({url:chrome.runtime.getURL('connect.html')+'?request='+encodeURIComponent(nonce)});
   return {installed:true,connected:false,pending:true};
  }
  if(msg.type==='control-sync-work-titles'){await refreshWorkTitles(msg.register!==false);return true;}
  if(msg.type==='control-read'){
   const u=new URL(msg.url);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('잘못된 회차 주소');
   const tab=await chrome.tabs.create({url:'about:blank'});await chrome.storage.session.set({['libraryTarget:'+tab.id]:{url:MangaReaders.pageIdentity(u.href),target:msg.target}});await chrome.tabs.update(tab.id,{url:u.href});return true;
  }
  if(msg.type==='control-cache-stats')return MangaJobCache.stats();
  if(msg.type==='control-cache-prune'){
   const task=cacheWrites.catch(()=>{}).then(async()=>{if(msg.all){const stored=await MangaJobCache.pages();for(const value of Object.values(stored))for(const item of value.items||[])discardedJobs.add(item.id);for(const key of await MangaJobCache.keys())if(key.startsWith('edit:'))discardedJobs.add(key.slice(5));}else for(const id of msg.ids||[])discardedJobs.add(id);while(discardedJobs.size>10000)discardedJobs.delete(discardedJobs.values().next().value);return MangaJobCache.prune(msg.ids,!!msg.all);});cacheWrites=task;const result=await task;
   for(const tab of await chrome.tabs.query({}))chrome.tabs.sendMessage(tab.id,{type:'jobsRemoved',ids:msg.ids||[],all:!!msg.all}).catch(()=>{});
   return result;
  }
  if(msg.type==='control-pair'){
   if(typeof msg.code!=='string'||!/^[a-f0-9]{64}$/.test(msg.code))throw Error('연결 코드가 올바르지 않습니다.');
   const response=await fetch(origin+'/api/extension/pair',{method:'POST',headers:{'Content-Type':'application/json','X-Manga-Extension':chrome.runtime.id},body:JSON.stringify({code:msg.code}),signal:AbortSignal.timeout(10000)});
   const data=await response.json();if(!response.ok)throw Error(data.error||'관리 앱에 연결하지 못했습니다.');
   if(MangaServers.origin(data.managementServer||origin)!==origin||!MangaServers.sameOrigin(MangaServers.origin(data.server),MangaServers.origin((await settings()).server))||typeof data.token!=='string'||data.token.length<32)throw Error('관리 앱의 연결 정보가 올바르지 않습니다.');
   await chrome.storage.local.set({server:data.server,managementServer:origin,token:data.token});
  }else if(msg.type!=='control-status')throw Error('지원하지 않는 관리 요청입니다.');
  const s=await settings();let connected=false,error='';
  try{if(!MangaServers.allowed(origin,s))throw Error('다른 관리 서버에 연결되어 있습니다.');if(!s.token)throw Error('API 연결 설정이 필요합니다.');await api('/api/ping');connected=true;}catch(e){error=e.message;}
  return {installed:true,version:chrome.runtime.getManifest().version,server:s.server,connected,error};
 })().then(value=>respond({ok:true,value}),e=>respond({ok:false,error:e.message}));
 return true;
});

// Reapply stored results on completed navigation; no panel is opened automatically.
chrome.tabs.onUpdated.addListener((tabId,change,tab)=>{
 if(change.status!=='complete'||!/^https?:/.test(tab.url||'')||/^http:\/\/(localhost|127\.0\.0\.1):8794/.test(tab.url||''))return;
 (async()=>{
 const worker=(await chrome.storage.session.get('mangaChapterBatchWorker')).mangaChapterBatchWorker;
 if(worker?.tabId===tabId)return;
 const prefs=await settings();
 if(MangaServers.allowed(tab.url,prefs))return;
 const chapters=await MangaChapterRuns.handles(tab.url,prefs,false,tabId);
 if(!chapters.length){
  if(!await MangaLibrary.known(tab.url,tabId))return;
  const saved=await MangaLibrary.restore(tab.url,tabId);
  if(!saved.length)return;
 }
 const current=await chrome.tabs.get(tabId);if(current.url!==tab.url)return;
 await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},files:['polygon.js','fonts.js','rotation.js','render.js','readers.js','names.js','content.js']});
 await chrome.tabs.sendMessage(tabId,{type:'control',action:'scan'});
 })().catch(error=>console.debug('저장 번역 불러오기:',error.message));
});
chrome.tabs.onRemoved.addListener(tabId=>chrome.storage.session.remove('libraryTarget:'+tabId));
