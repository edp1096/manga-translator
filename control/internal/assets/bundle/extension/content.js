(() => {
if(globalThis.__mangaTranslator)return;globalThis.__mangaTranslator=true;
const rpc=async msg=>{const r=await chrome.runtime.sendMessage(msg);if(!r?.ok)throw Error(r?.error||'확장 연결이 끊어졌습니다. 새로고침하세요.');return r.value;};
MangaRender.setAssetLoader((id,name)=>rpc({type:'asset',id,name}));
globalThis.MangaFonts?.setLoader((id,weight)=>rpc({type:'font',id,weight,file:MangaFonts.isAdded(id)?undefined:MangaFonts.fileName(id,weight)}));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const pageIdentity=()=>{if(globalThis.MangaReaders)return MangaReaders.pageIdentity(location.href);const u=new URL(location.href);u.hash='';return u.href;};
const captureReader=async()=>{if((await rpc({type:'settings'})).captureFallback===false)throw Error('이 뷰어는 확장 설정의 화면 캡처 허용이 필요합니다.');return rpc({type:'capture'});};
const readerModes=globalThis.MangaReaders?.modes?.map(m=>m.id)||['auto','scroll'];
const readerStorageKey=()=> 'readerMode:'+location.hostname;
let readerMode='auto',readerError='',readerChanging=false;
const createReader=()=>globalThis.MangaReaders?.create({mode:readerMode,fetchImage:url=>rpc({type:'fetchImage',url}),metadata:command=>rpc({type:'readerMetadata',command}),capture:captureReader,onWait:text=>status(text),cancelled:()=>running&&stopped})||null;
let reader=createReader();
let pageCache=null,exportPosition=null,pendingFontPreferences;
const overlayInstance=crypto.randomUUID();
let tooltipClipSequence=0;
let chapterBatch;
let entries=[],running=false,stopped=false,showOriginal=false,message='이미지를 탐지하세요.',scannedURL=pageIdentity();
let editOpening=false,coverScanning=false,coverMode='off',coverIdentity;
const {coverAppearanceKey,coverImageKey,sameCoverAppearance,coverUsesImage}=MangaRender;
let coverAppearance=MangaRender.coverAppearance(),coverImageData;
const coverKey=identity=>'cover-mode:'+identity;
function normalizedCover(mode){return ['chest','groin','intimate','body','torso','manual'].includes(mode)?mode:'off';}
function setCover(mode,appearance=coverAppearance,imageData=coverImageData){
 mode=normalizedCover(mode);appearance=MangaRender.coverAppearance(appearance);
 const appearanceChanged=!sameCoverAppearance(appearance,coverAppearance)||
  coverUsesImage(appearance)&&imageData!==coverImageData;
 coverAppearance=appearance;coverImageData=imageData;
 if(coverMode===mode&&!appearanceChanged)return;
 const previous=coverMode;coverMode=mode;if(coverScanning&&!['chest','groin','intimate','body','torso'].includes(mode))stopped=true;
 for(const e of entries)if(hasPageImages(e)&&e.result&&(MangaRender.hasExposureCover(e.result,previous)||MangaRender.hasExposureCover(e.result,mode)))overlay(e).catch(error=>status(error.message));
}
chrome.storage?.onChanged?.addListener((changes,area)=>{
 if(area!=='local')return;
 const identity=pageIdentity(),mode=changes[coverKey(identity)],appearance=changes[coverAppearanceKey(identity)],image=changes[coverImageKey];
 if(coverIdentity===identity&&(mode||appearance||image)){
  setCover(mode?mode.newValue:coverMode,appearance?(appearance.newValue??null):coverAppearance,image?(image.newValue??null):coverImageData);
 }
});
const currentCoverImage=()=>coverUsesImage(coverAppearance)?MangaRender.loadCoverImage(coverImageData):undefined;
let forceTooltipRestoration=false,soundEffectRestoration=true;
let lightweightDisplay=false,displayMode='auto',outsideTextMode='tooltip',displayRevision=0,displayBusy=false,displayMessage='',displayPaused=false,displayTask=null,displayTimer=0,exporting=false,pendingDisplayMode;
let nameMessage='',nameBusy=false;
const tinyBalloonSources=new WeakMap();
// A cleaned raster is required only for native replacement rows. Keep one
// in-flight request per entry and expose the successful result to its editor.
function deferredCleaned(id){
 let pending;
 function load(){
  return pending??=rpc({type:'asset',id,name:'cleaned.png'}).then(data=>{
   load.cached=data;
   return data?.startsWith?.('data:application/vnd.manga.cleaned-delta;')?
    {delta:data,fallback:()=>rpc({type:'asset',id,name:'cleaned.png',full:true})}:data;
  }).catch(error=>{
   pending=undefined;
   throw error;
  });
 }
 return load;
}
const hasPageImages=entry=>!!entry.original&&entry.cleaned!==undefined;
const hasSavedSharedRestoration=row=>row.mode==='restore'&&!row.manualRestoration&&!!row.translation?.trim();
function matchesSavedMask(restoration,row){
 const mask=row.restorationMask;
 return !!mask&&restoration?.regions?.some(saved=>saved.id===row.id&&saved.scope===mask.scope&&
  JSON.stringify(saved.bounds)===JSON.stringify(mask.bounds)&&JSON.stringify(saved.runs)===JSON.stringify(mask.runs));
}
function presentation(entry){
 const mode=lightweightDisplay?'auto':displayMode,outside=lightweightDisplay?'tooltip':outsideTextMode;
 const restoration=entry.restored?entry.restoration:undefined;
 if(entry.presentationForce!==forceTooltipRestoration||entry.presentationLight!==lightweightDisplay||entry.presentationSound!==soundEffectRestoration||entry.presentationFontRevision!==(globalThis.MangaFonts?.revision||0)||entry.presentationBase!==entry.result||entry.presentationGeometry!==entry.bubbles||entry.presentationMode!==mode||entry.presentationOutsideMode!==outside||entry.presentationRestoration!==restoration||entry.presentationEditing!==entry.applyingEdit){
  const base=entry.result;
  const visible=entry.savedRestorationChecked&&!entry.applyingEdit?{...base,regions:base.regions.map(row=>
   hasSavedSharedRestoration(row)&&!matchesSavedMask(restoration,row)?{...row,mode:'tooltip'}:row)}:base;
  entry.presentation=MangaRender.presentation(visible,mode,entry.bubbles,outside,restoration,lightweightDisplay,forceTooltipRestoration,soundEffectRestoration);entry.presentationSound=soundEffectRestoration;entry.presentationForce=forceTooltipRestoration;entry.presentationLight=lightweightDisplay;entry.presentationFontRevision=globalThis.MangaFonts?.revision||0;entry.presentationRestoration=restoration;
  entry.presentationEditing=entry.applyingEdit;entry.presentationBase=entry.result;entry.presentationGeometry=entry.bubbles;entry.presentationMode=mode;entry.presentationOutsideMode=outside;
 }
 return entry.presentation;
}
async function prepareTinyBalloons(entry,original){
 if(!entry.result||lightweightDisplay||(outsideTextMode!=='restore'&&displayMode!=='white'))return;
 const {result,job}=entry,revision=displayRevision;
 let local=tinyBalloonSources.get(result);
 if(local?.original!==original){
  local={original,proof:MangaRender.sourceTinyBalloons(result,original).catch(()=>({}))};
  tinyBalloonSources.set(result,local);
 }
 const proof=await local.proof;
 if(entry.job!==job||entry.result!==result||displayRevision!==revision||tinyBalloonSources.get(result)!==local)return;
 if(result.sourceTinyBalloons===proof)return;
 if(Object.keys(proof).length)result.sourceTinyBalloons=proof;else delete result.sourceTinyBalloons;
 entry.presentationBase=null;
}
function setDisplayMode(mode,retry=false){setDisplayModes(mode,outsideTextMode,retry);}
function setDisplayModes(mode,outside,retry=false,light=lightweightDisplay,force=forceTooltipRestoration,sounds=soundEffectRestoration){
 light=light===true;force=force===true;sounds=sounds!==false;
 mode=mode==='white'?'white':'auto';outside=['white','restore'].includes(outside)?outside:'tooltip';
 if(exporting){pendingDisplayMode={mode,outside,light,force,sounds};return;}
 if(mode===displayMode&&outside===outsideTextMode&&light===lightweightDisplay&&force===forceTooltipRestoration&&sounds===soundEffectRestoration&&!retry)return;
 forceTooltipRestoration=force;soundEffectRestoration=sounds;displayMode=mode;outsideTextMode=outside;lightweightDisplay=light;displayRevision++;displayPaused=false;displayMessage='';clearTimeout(displayTimer);
 const paused=globalThis.__mangaPausedBatch;
 if(!chapterBatch&&!running&&paused?.phase==='display'&&(retry||paused.reason==='display-error')){run(paused.keys,undefined,paused.parallel).catch(error=>status(error.message));return;}
 if(!running&&paused?.phase==='display')displayPaused=true;
 for(const entry of entries)if(entry.result&&hasPageImages(entry)&&!entry.restoring&&!entry.pendingJob)overlay(entry).catch(()=>{});
 queueDisplay();
}
const needsDisplay=entry=>!entry.applyingEdit&&entry.result&&hasPageImages(entry)&&!entry.restoring&&!entry.cachedRestore&&!entry.pendingJob&&(entry.displayRevision!==displayRevision||entry.displayResult!==entry.result||!lightweightDisplay&&displayMode==='white'&&entry.whiteRevision!==displayRevision);
const needsGeometry=result=>!lightweightDisplay&&(displayMode==='white'&&result.regions.some(MangaRender.whiteCandidate)||result.regions.some(MangaRender.outsideCandidate));
const needsSound=result=>soundEffectRestoration&&outsideTextMode==='restore'&&result.target==='Korean'&&result.regions.some(MangaRender.soundCandidate);
const needsDialogueRestoration=entry=>outsideTextMode==='restore'&&entry.result.regions.some(MangaRender.outsideCandidate)||entry.result.regions.some(r=>MangaRender.bubbleRestorationCandidate(r,entry.result,entry.bubbles));
const restorationReady=(entry,prepareOnly=false)=>{
 if(lightweightDisplay)return true;
 const sound=needsSound(entry.result),dialogue=needsDialogueRestoration(entry);
 const missing=entry.soundMissingJob===entry.job&&entry.soundMissingRevision===displayRevision;
 if(!dialogue&&(!sound||missing))return true;
 return (prepareOnly||!!entry.restored)&&entry.restoration?.version===1&&(!sound||missing||entry.restoration.soundEffectsChecked&&!entry.savedSoundPreview);
};
const geometryReady=entry=>entry.bubbles&&(entry.bubbles.version>=3||entry.geometryChecked===entry.job);
async function applyEntryDisplay(entry,active=()=>true,progress=()=>{},parallel=false,prepareOnly=false){
 const revision=displayRevision,job=entry.job,result=entry.result;
 const samePage=()=>active()&&!entry.applyingEdit&&!displayPaused&&entries.includes(entry)&&entry.job===job&&entry.result===result&&pageIdentity()===scannedURL;
 const current=()=>revision===displayRevision&&samePage();
 const stage=text=>{displayMessage=`${text} · ${entry.index+1}/${entries.length}장`;progress(text);};
 if(!current())return false;
 try{
 if(needsGeometry(result)&&!geometryReady(entry)){
  stage('말풍선 경계 분석');const geometry=await rpc({type:'bubbles',id:job,parallel});
  // Boundary analysis belongs to the image. A display toggle during the
  // request can reuse it, but must render with the new preferences.
  if(!samePage())return false;
  if(geometry?.width!==result.width||geometry?.height!==result.height||!Array.isArray(geometry?.bubbles))throw Error('말풍선 경계 응답이 올바르지 않습니다.');
  entry.bubbles=geometry;entry.geometryChecked=job;
  if(!current())return false;
  if(!entry.pendingJob)remember(entry);
 }
 if(!restorationReady(entry,prepareOnly)){
  stage('이미지 복원');
  const restoration=await rpc({type:'restoration',id:job,parallel,sounds:needsSound(result),onlySounds:!needsDialogueRestoration(entry)});
  if(!current())return false;
  if(restoration?.soundModelMissing){entry.soundMissingJob=job;entry.soundMissingRevision=revision;}else{
  if(restoration?.version!==1||restoration.width!==result.width||restoration.height!==result.height||!Array.isArray(restoration.regions)||!['restored-v1.png','restored-sfx-v1.png'].includes(restoration.asset))throw Error('복원 응답이 올바르지 않습니다.');
  const restored=prepareOnly?undefined:await rpc({type:'asset',id:job,name:restoration.asset});if(!current())return false;
  entry.restoration=restoration;entry.restored=restored;entry.savedSoundPreview=false;
  }
 }
 if(!current())return false;
 if(displayMode==='white'&&!lightweightDisplay){
  const shown=MangaRender.presentation(result,displayMode,entry.bubbles,outsideTextMode,entry.restoration,false,false,soundEffectRestoration),whites={...(result.sourceWhites||{})};
  for(const r of shown.regions){if(!MangaRender.forceCandidate(r))continue;await sleep(0);if(!current())return false;
   const background=await MangaRender.sourceWhiteBackground(shown,r,entry.bubbles,entry.original);if(!current())return false;if(background)whites[r.id]=background;
  }
  result.sourceWhites=whites;entry.whiteRevision=revision;entry.presentationBase=null;
  if(!entry.pendingJob)remember(entry);
 }
 if(forceTooltipRestoration&&!lightweightDisplay){
  const shown=MangaRender.presentation(result,displayMode,entry.bubbles,outsideTextMode,entry.restoration,false,false,soundEffectRestoration);
  // The caller has already loaded this job's original. Reuse those exact
  // pixels instead of fetching the whole page again for a forced mask.
  const request=message=>message.type==='asset'&&message.id===job&&message.name==='original.png'&&entry.original
   ?Promise.resolve(entry.original):rpc({...message,parallel});
  const forced=await MangaRender.forceRestore(shown,job,request,current,()=>stage('대사·독백 툴팁 복원'),entry.bubbles);if(!current()||!forced)return false;
  result.forcedRestorations=forced.saved;entry.forceFailed=forced.failed;entry.forceRevision=revision;entry.forceResult=result;entry.presentationBase=null;
  if(!entry.pendingJob)remember(entry);
 }
 if(prepareOnly){
  stage('표시 정보 준비');
  if(!lightweightDisplay&&result.regions.length){
   await prepareTinyBalloons(entry,entry.original);
   if(!current())return false;
   await globalThis.MangaFonts?.analyze(result,entry.original,entry.bubbles,false,soundEffectRestoration?entry.restoration:undefined);
  }
  return current();
 }
 stage('최종 표시 적용');await overlay(entry);if(!current())return false;
 entry.displayRevision=revision;entry.displayResult=result;
 // A running page slot awaits its own final save before accepting another page.
 if(!entry.pendingJob)remember(entry);
 if(entry.completionState){entry.state=entry.completionState;delete entry.completionState;}
 return true;
 }catch(error){if(!current())return false;throw error;}
}
function displaySummary(){
 if(lightweightDisplay)return '경량 처리 · 추가 경계 분석·복원 생략 · 개별 편집과 툴팁 겹침 방지 유지';
 const count=entries.reduce((sum,entry)=>sum+(entry.presentation?.regions.filter(region=>outsideTextMode==='restore'?region.automaticRestoration:region.automaticOutside).length||0),0);
 return (displayMode==='white'?'말풍선 흰 배경':'말풍선 기본 표시')+' · '+(outsideTextMode==='white'?`바깥 글자 흰 배경 ${count}곳`:outsideTextMode==='restore'?`글자 이미지 복원 ${count}곳 · 나머지 툴팁`:'바깥 글자 툴팁')+(forceTooltipRestoration?` · 추가 복원 ${entries.reduce((n,e)=>n+(e.presentation?.regions.filter(r=>r.automaticForced).length||0),0)}곳 · 보류 ${entries.reduce((n,e)=>n+(e.forceFailed||0),0)}곳`:'')+' · 개별 편집 유지';
}
function queueDisplay(){
 if(chapterBatch||reconnecting||displayTask||displayPaused||running||coverScanning||exporting||pageIdentity()!==scannedURL||!entries.some(needsDisplay))return;
 displayTask=Promise.resolve().then(async()=>{
  for(const entry of entries){
   if(displayPaused||running||coverScanning||exporting||pageIdentity()!==scannedURL)break;
   if(!needsDisplay(entry))continue;
   const revision=displayRevision,job=entry.job,result=entry.result;
   displayBusy=true;
   try{if(!await applyEntryDisplay(entry))break;}
   catch(error){
    if(displayPaused||entry.job!==job||entry.result!==result||revision!==displayRevision||pageIdentity()!==scannedURL)break;
    displayPaused=true;
    displayMessage=/서버 409:/.test(error.message)?'서버 작업이 끝나면 표시 적용을 계속합니다.':'표시 적용 대기 · '+error.message+' · 다시 적용을 누르세요.';
    if(/서버 409:/.test(error.message))displayTimer=setTimeout(()=>{displayPaused=false;queueDisplay();},5000);
    break;
   }
  }
  if(!displayPaused)displayMessage=displaySummary();
 }).catch(error=>{displayPaused=true;displayMessage='표시 적용 대기 · '+error.message;}).finally(()=>{
  displayBusy=false;displayTask=null;
  if(!displayPaused&&!running&&!exporting&&entries.some(needsDisplay))queueDisplay();
 });
}
function applyFontPreferences(value){
 if(exporting){pendingFontPreferences=value;return false;}
 const fontsChanged=globalThis.MangaFonts?.registerAdded(value.addedFonts);
 const policyChanged=globalThis.MangaFonts?.configure(value.fontPolicy,value.workFontPolicy);
 return fontsChanged||policyChanged;
}
async function refreshFontPreferences(){
 const page=pageIdentity(),preferences=await rpc({type:'settings'});
 if(pageIdentity()===page&&applyFontPreferences(preferences))setDisplayMode(displayMode,true);
}
chrome.storage?.onChanged?.addListener((changes,area)=>{if(area!=='local')return;if(changes.fontPolicy||changes.workFontPolicies||changes.lightweightDisplay)refreshFontPreferences().catch(()=>{});if(changes.displayMode||changes.outsideTextMode||changes.lightweightDisplay||changes.forceTooltipRestoration||changes.soundEffectRestoration)setDisplayModes(changes.displayMode?changes.displayMode.newValue:(pendingDisplayMode?.mode||displayMode),changes.outsideTextMode?changes.outsideTextMode.newValue:(pendingDisplayMode?.outside||outsideTextMode),false,changes.lightweightDisplay?changes.lightweightDisplay.newValue:(pendingDisplayMode?.light??lightweightDisplay),changes.forceTooltipRestoration?changes.forceTooltipRestoration.newValue:(pendingDisplayMode?.force??forceTooltipRestoration),changes.soundEffectRestoration?changes.soundEffectRestoration.newValue:(pendingDisplayMode?.sounds??soundEffectRestoration));if(changes.nameWorks||changes.target)nameMessage='';});
const status=t=>message=t;
const updateRow=()=>{};
function urlOf(img){return img.currentSrc||img.getAttribute('data-src')||img.getAttribute('data-original')||img.src;}
function currentPageKey(){
 if(!entries.length||scannedURL!==pageIdentity())return null;
 if(reader){
  const entry=entries[reader.currentIndex()];
  if(entry?.readerPage){
   const node=reader.element(entry.readerPage),r=node?.getBoundingClientRect();
   if(r&&r.width>0&&r.height>0&&r.right>0&&r.bottom>0&&r.left<innerWidth&&r.top<innerHeight&&node.checkVisibility({visibilityProperty:true}))return entry.key;
  }
 }
 let best=null,area=0;
 for(const entry of entries){
  const node=entry.img;if(!node?.isConnected||(!entry.readerPage&&urlOf(node)!==entry.sourceURL))continue;
  const r=node.getBoundingClientRect();
  const width=Math.min(r.right,innerWidth)-Math.max(r.left,0);
  const height=Math.min(r.bottom,innerHeight)-Math.max(r.top,0);
  if(width>0&&height>0&&width*height>area&&node.checkVisibility({visibilityProperty:true})){
   area=width*height;best=entry.key;
  }
 }
 return best;
}
function snapshot(){return {coverMode,coverAppearance,hasCoverImage:!!coverImageData,contextCount:contextSuggestions.filter(p=>p.identity===pageIdentity()).length,message,running:running||!!reconnecting,editing:editOpening||entries.some(e=>e.applyingEdit),nameMessage,nameBusy,displayMode,outsideTextMode,lightweightDisplay,forceTooltipRestoration,soundEffectRestoration,displayBusy:displayBusy||!!displayTask,displayMessage,displayPaused,forceFailures:forceTooltipRestoration&&!lightweightDisplay?entries.reduce((n,e)=>n+(e.forceFailed||0),0):0,pageURL:location.href,pageIdentity:pageIdentity(),reader:reader?.name,readerMode,readerChoices:globalThis.MangaReaders?.modes,readerEngine:reader?.kind==='mangaone'&&reader.layout==='vertical'?'세로 웹툰':globalThis.MangaReaders?.groupFor?.(reader?.kind)?.label||reader?.name||'일반 스크롤',readerError,items:entries.map(e=>({key:e.key,index:e.index,sourceURL:e.sourceURL||urlOf(e.img),state:e.state+(coverMode==='torso'&&e.result?.torsoMask?.review?' · 몸통 확인 필요':''),done:!!e.result&&(!e.result.manualDraft||e.result.regions.some(r=>r.translation?.trim())),error:e.error,readerPagePreview:!!e.panelThumb&&!e.readerPreview,preview:e.readerPage?(e.readerPreview||MangaReaders.placeholder(e.index)):(e.sourceURL||urlOf(e.img)),title:e.title||e.img?.alt||`이미지 ${e.index+1}`,sourceWarnings:e.result?.ocrWarnings||[],width:e.readerWidth||e.img?.naturalWidth||e.img?.width||0,height:e.readerHeight||e.img?.naturalHeight||e.img?.height||0}))};}
function readerScan(options={}){
 const previous=new Map(entries.map(e=>[e.sourceURL,e]));
 const next=reader.pages().map(page=>{
  let e=previous.get(page.sourceURL);
  if(!e){const saved=pageCache.find(x=>x.sourceURL===page.sourceURL);e={key:saved?.key||crypto.randomUUID(),state:'대기'};if(saved){e.job=saved.id;e.result=saved.result;e.bubbles=saved.bubbles;e.cachedRestore=saved;e.state='이전 결과 불러오는 중';}}
  Object.assign(e,{readerPage:page,index:page.index,sourceURL:page.sourceURL,title:`${reader.name} · ${page.index+1}페이지`,readerWidth:page.width||e.readerWidth,readerHeight:page.height||e.readerHeight});
  const node=reader.element(page);if(e.img!==node&&e.resizeObserver){e.resizeObserver.disconnect();if(node)e.resizeObserver.observe(node);}e.img=node;return e;
 });
 for(const e of entries)if(!next.includes(e)){e.overlay?.remove();e.resizeObserver?.disconnect();}
 entries=next;for(const e of entries)place(e);
 restoreChapterPages(options.settings);
 queueDisplay();if(!options.passive)status(`${reader.name} · 본문 ${entries.length}장 · 새로고침으로 페이지를 불러옵니다.`);return snapshot();
}

async function scan(options={}){
 if(editOpening||entries.some(e=>e.applyingEdit))return snapshot();
 if(running&&!options.loading)return snapshot();
 const key=readerStorageKey(),url=pageIdentity();
 const savedMode=(await chrome.storage?.local?.get?.(key))?.[key];
 if(url!==pageIdentity())return snapshot();
 const mode=readerModes.includes(savedMode)?savedMode:'auto';
 const samePage=scannedURL===url&&mode===readerMode;
 scannedURL=url;readerMode=mode;
 if(!samePage){
  pageCache=null;contextSuggestions=[];
  for(const e of entries){e.overlay?.remove();e.resizeObserver?.disconnect();}
  entries=[];reader=createReader();
 }else if(!reader&&readerMode!=='scroll'&&(!entries.length||!options.append&&!options.loading)){
  reader=createReader();
  if(reader)pageCache=null;
 }
 readerError='';
 if(reader?.confirm){
  const candidate=reader;
  const confirmed=await candidate.confirm().catch(()=>false);
  if(reader!==candidate||url!==pageIdentity())return snapshot();
  if(confirmed)delete candidate.confirm;
  else reader=null;
 }
 if(!reader&&readerMode!=='auto'&&readerMode!=='scroll'){
  readerError='선택한 만화 뷰어를 찾지 못했습니다. 본문을 열고 새로고침하세요.';
  if(options.loading||chapterBatch)throw Error(readerError);
  status(readerError);return snapshot();
 }
 const identity=pageIdentity();
 if(coverIdentity!==identity){
  const key=coverKey(identity),appearanceKey=coverAppearanceKey(identity);
  const value=await chrome.storage?.local?.get?.([key,appearanceKey,coverImageKey])||{};
  if(pageIdentity()!==identity)return snapshot();
  coverIdentity=identity;setCover(value[key],value[appearanceKey]??null,value[coverImageKey]??null);
 }
 const settings=options.settings||await rpc({type:'settings',chapters:true,batch:!!chapterBatch});
 const fontPolicyChanged=applyFontPreferences(settings);
 setDisplayModes(settings.displayMode,settings.outsideTextMode,!!fontPolicyChanged,settings.lightweightDisplay,settings.forceTooltipRestoration,settings.soundEffectRestoration);
 if(pageCache===null){const saved=await rpc({type:'restore'}).catch(()=>[]);pageCache=Array.isArray(saved)?saved:[];}
 if(reader){
  const active=reader;
  try{
   if(!options.loading&&readerMode!=='auto'){
    const root=MangaReaders.rootFor(readerMode);
    if(root&&!document.querySelector(root))throw Error(active.name+' 뷰어를 찾지 못했습니다. 본문을 열고 새로고침하거나 다른 뷰어를 선택하세요.');
   }
   await active.prepare?.();
  }
  catch(error){
   if(active!==reader||active.identity!==pageIdentity())return snapshot();
   if(options.loading||chapterBatch)throw error;
   readerError=error.message;status(readerError);return snapshot();
  }
  if(reader!==active||active.identity!==pageIdentity())return snapshot();
  return readerScan({...options,settings});
 }
 let imgs;
 try{imgs=[...document.querySelectorAll(settings.selector||'img')].filter(i=>i instanceof HTMLImageElement);}catch{throw Error('CSS 선택자가 올바르지 않습니다.');}
 imgs=imgs.filter(i=>settings.selector||/^(page\s*\d+|.*chapter.*image\s*\d+)/i.test(i.alt)||(i.getBoundingClientRect().width>=350&&i.getBoundingClientRect().height>=180));
 if(pageCache===null){const saved=await rpc({type:'restore'}).catch(()=>[]);pageCache=Array.isArray(saved)?saved:[];}
 const previous=samePage?entries:[];
 const byNode=new Map(previous.map(e=>[e.img,e]));
 const byURL=new Map();for(const e of previous){const url=e.sourceURL||urlOf(e.img);if(!byURL.has(url))byURL.set(url,[]);byURL.get(url).push(e);}
 const used=new Set();
 const discovered=imgs.map(img=>{
  const url=urlOf(img);let e=byNode.get(img);if(e&&e.sourceURL!==url)e=null;
  if(!e||used.has(e))e=(byURL.get(url)||[]).find(candidate=>!used.has(candidate));
  if(!e){
   const saved=pageCache.find(item=>item.sourceURL===url);
   e={key:saved?.key||crypto.randomUUID(),state:'대기'};
   if([...used].some(other=>other.key===e.key))e.key=crypto.randomUUID();
   if(saved){e.job=saved.id;e.result=saved.result;e.bubbles=saved.bubbles;e.cachedRestore=saved;e.state='이전 결과 불러오는 중';}
  }
  used.add(e);
  if(e.img!==img&&e.resizeObserver){e.resizeObserver.disconnect();e.resizeObserver.observe(img);}
  e.img=img;e.sourceURL=url;e.title=img.alt;return e;
 });
 // Keep entries discovered earlier while scrolling virtualized readers.
 entries=options.append&&samePage?[...previous,...discovered.filter(e=>!previous.includes(e))]:discovered;
 if(entries.every(entry=>entry.img?.isConnected))entries.sort((first,second)=>{const position=first.img.compareDocumentPosition(second.img);return position&Node.DOCUMENT_POSITION_FOLLOWING?-1:position&Node.DOCUMENT_POSITION_PRECEDING?1:0;});
 entries.forEach((e,index)=>{e.index=index;place(e);});
 restoreChapterPages(settings);
 queueDisplay();status(`${entries.length}장 불러옴 · 번역할 이미지를 선택하세요.`);return snapshot();
}
async function preload(checkEnd=false){
 if(reader)return preloadReader();
 if(running)return;running=true;stopped=false;
 const startX=scrollX,initialURL=pageIdentity();
 const scrollStyle=document.documentElement.style.scrollBehavior;document.documentElement.style.scrollBehavior='auto';
 let settings;
 try{
  settings=await rpc({type:'settings'});
  await scan({loading:true,append:true,settings});
  let bottomHits=0;
  for(let i=0;i<200&&!stopped;i++){
   if(pageIdentity()!==initialURL)break;
   status(`이미지 불러오는 중 · ${entries.length}장`);
   const bottom=Math.max(document.documentElement.scrollHeight,document.body.scrollHeight)-innerHeight;
   const next=Math.min(bottom,i===0?0:scrollY+Math.max(300,innerHeight*0.85));
   scrollTo({top:next,left:startX,behavior:'instant'});await sleep(300);
   const previousCount=entries.length;
   await scan({loading:true,append:true,settings});
   status(`이미지 불러오는 중 · ${entries.length}장`);
   if(entries.length!==previousCount)bottomHits=0;
   const after=Math.max(document.documentElement.scrollHeight,document.body.scrollHeight)-innerHeight;
   if(scrollY>=after-5){bottomHits++;await sleep(700);if(bottomHits>=2)break;}else bottomHits=0;
  }
  if(checkEnd&&!stopped&&pageIdentity()===initialURL&&bottomHits<2)throw Error('목록 끝을 확인하지 못했습니다. 페이지를 더 불러온 뒤 다시 검사하세요.');
 }finally{
  document.documentElement.style.scrollBehavior=scrollStyle;running=false;
  await scan({append:pageIdentity()===initialURL,settings});
 }
}
// The embedded panel lives in this tab's isolated world. Never serialize
// viewer canvases or use their thumbnails as translation/export inputs.
globalThis.mangaPanelThumbnail=key=>entries.find(e=>e.key===key)?.panelThumb;
async function preloadReader(){
 if(running)return;running=true;stopped=false;const active=reader,identity=pageIdentity();let loaded=0,failed=0;const readFailures=[];
 try{
  await active.openForPreload?.();
  await scan({loading:true});
  for(const e of entries){if(stopped||pageIdentity()!==identity)break;status(`${active.name} · ${e.index+1}/${entries.length} 불러오는 중`);
   try{
    if(active.preview&&!chapterBatch&&globalThis.MangaPagePanel?.root){
     if(!e.panelThumb&&!e.readerPreview){
      const {thumb,width,height}=await active.preview(e.readerPage);
      e.panelThumb=thumb;e.readerWidth=width;e.readerHeight=height;
     }
    }else await readImage(e);
    loaded++;if(!e.result)e.state='대기';}catch(error){if(stopped)break;failed++;readFailures.push({page:e.index+1,error:error.message});if(!e.result)e.state='읽기 실패: '+error.message;if(/활성화|activeTab|all_urls|화면 캡처 허용/.test(error.message))throw error;}
  }
 }finally{
  try{await scan({loading:true,append:true});}finally{running=false;status(`${stopped?'불러오기 중지':'불러오기 완료'} · ${loaded}장 · 읽기 실패 ${failed}장`);}
 }
 return readFailures;
}
// Cached pages used to restore simultaneously, delivering all layout/image
// work in one burst. Serialize them and let input/paint run between pages.
const restoreTasks=new Map();
let drainingRestores=false;
function restoreVisibleEntry(e){
 if(!chapterBatch&&!e.reconnecting&&e.cachedRestore&&!e.restoring&&Date.now()>=(e.restoreRetryAt||0))restoreEntry(e);
}
function restoreEntry(e,urgent=false){
 const existing=restoreTasks.get(e);
 if(existing){if(urgent)existing.urgent=true;return existing.promise;}
 if(!e.cachedRestore||e.pendingJob)return;
 let finish;
 const promise=new Promise(resolve=>{finish=resolve;});
 restoreTasks.set(e,{saved:e.cachedRestore,identity:scannedURL,urgent,promise,finish});
 e.restoring=true;
 if(!drainingRestores)drainRestores();
 return promise;
}
async function drainRestores(){
 drainingRestores=true;
 while(restoreTasks.size){
  await sleep(0);
  // Recheck the viewport after yielding; Map order breaks ties.
  let e=restoreTasks.keys().next().value;
  let urgent;
  for(const [entry,task] of restoreTasks)if(task.urgent){urgent=entry;break;}
  if(urgent)e=urgent;
  else try{
   const visible=currentPageKey(),center=entries.findIndex(entry=>entry.key===visible);
   if(center>=0){
    // The active spread may have two pages. Prefer the next page on ties.
    for(const i of [center,center+1,center-1]){
     if(restoreTasks.has(entries[i])){e=entries[i];break;}
    }
   }
  }catch{} // A detached reader can lose its viewport during navigation.
  const {saved,identity,finish}=restoreTasks.get(e);
  const current=()=>identity===scannedURL&&identity===pageIdentity()&&entries.includes(e)&&e.cachedRestore===saved&&e.job===saved.id&&!e.pendingJob;
  try{
   if(current())await restoreEntryNow(e,saved,current);
  }catch(error){console.warn(error);}
  finally{restoreTasks.delete(e);e.restoring=false;finish();}
 }
 drainingRestores=false;
}
function suspectDialogue(result){
 const groups=new Map(),suspects=new Set();
 const normalize=text=>(text||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
 for(const row of result.regions||[]){
  if(row.type==='effect'||row.ocrTruncated||row.ocrUnreliable)continue;
  const source=normalize(row.text),translation=normalize(row.translation);
  if(!source||!translation)continue;
  const previous=groups.get(translation)||[];
  for(const other of previous){
   if(source.includes(other.source)||other.source.includes(source))continue;
   // Short replies are often identical on purpose. A full sentence paired
   // with a much shorter source still warrants checking (e.g. a shifted batch).
   const longer=Math.max(source.length,other.source.length),shorter=Math.min(source.length,other.source.length);
   if(translation.length<8&&(longer<10||longer<shorter*2))continue;
   suspects.add(row.id);suspects.add(other.id);
  }
  previous.push({id:row.id,source});groups.set(translation,previous);
 }
 return suspects;
}
// These cues select lines for a source-based review. They never choose Korean wording.
function senseReviewCandidate(row){
 if(row.type!=='text'||row.manual||row.manualRecognition||row.textEdited||row.contextEdit||row.nameEdit||
    row.ocrUnreliable||row.ocrTruncated||!row.translation?.trim()||!row.text)return false;
 const source=row.text.normalize('NFKC').replace(/\s+/gu,''),korean=row.translation;
 const kin=/(?:奥(?:さん|様|さま)|女房|妻|嫁|夫婦|旦那|主人|父(?:さん|様|親)|母(?:さん|様|親)|兄(?:さん|貴)|姉(?:さん|貴)|妹|弟)/u;
 const office=/(?:部長|課長|社長|会長|局長|係長|店長|所長|上司)/u;
 if(kin.test(source)&&!office.test(source)&&/(?:부장|과장|사장|회장|국장|계장|점장|소장|상사)님/u.test(korean))return true;
 if(office.test(source)&&!kin.test(source)&&/(?:아내|남편|아버님|어머님|사모님|부인께)/u.test(korean))return true;
 // Figurative predicates and reproaches often survive as grammatical Korean
 // with a different action, or with the subject and object exchanged.
 return /(?:こと|事)(?:ばかり|ばっかり|ばっか)(?:言|云|い[うっわ])|一服(?:を)?盛|(?:ツバ|つば|唾)(?:を)?つけ|口(?:を)?滑ら|手(?:を)?焼(?:い|く)|足(?:を)?引っ張|顔(?:を)?立て/u.test(source);
}
function previousDialogue(entry){
 const index=entries.indexOf(entry),previous=index>0?entries[index-1]:null;
 if(!previous?.result||previous.index+1!==entry.index||previous.pendingJob||previous.result.manualDraft)return [];
 const result=previous.result,byId=new Map(result.regions.map(r=>[r.id,r]));
 const order=result.translationOrder?.after;
 const rows=Array.isArray(order)&&order.length?order.map(id=>byId.get(id)):result.regions;
 return rows.filter(r=>r?.type==='text'&&!r.ocrTruncated&&!r.ocrUnreliable&&!r.manual&&!r.textEdited&&
  typeof r.text==='string'&&r.text.length<=100&&/\p{L}/u.test(r.text)).slice(-4).map(r=>r.text);
}
async function requestContextReview(message,current){
 const deadline=Date.now()+240000;
 while(current()){
  try{return await rpc(message);}
  catch(error){
   if(!message.parallel||!/서버 429:/.test(error.message)||Date.now()>=deadline)throw error;
   await sleep(500);
  }
 }
}
async function repairDialogue(entry,fresh=false,parallel=false,active=()=>true,progress=()=>{}){
 if(lightweightDisplay||entry.result?.target!=='Korean'||entry.result.manualDraft||entry.result.models?.translation?.startsWith('plamo'))return;
 const job=entry.job,identity=pageIdentity();
 const current=before=>active()&&entry.job===job&&entry.result===before&&entries.includes(entry)&&pageIdentity()===identity&&!entry.applyingEdit;
 const before=entry.result,suspects=suspectDialogue(before);
 const eligible=before.regions.filter(row=>!MangaRender.originalPunctuation(row)&&!row.manual&&!row.textEdited&&!row.manualRecognition);
 const duplicates=eligible.filter(row=>suspects.has(row.id)&&
  !(row.duplicateReview?.source===row.text&&row.duplicateReview.translation===row.translation));
 const priority=eligible.filter(senseReviewCandidate);
 const meanings=fresh?eligible.filter(row=>senseReviewCandidate(row)||(row.type==='text'&&!row.nameEdit&&!row.contextEdit&&
  !row.ocrTruncated&&!row.ocrUnreliable&&row.translation?.trim()&&/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(row.text)&&
  (row.text.match(/\p{L}/gu)||[]).length>=4)):priority;
 if(!duplicates.length&&!meanings.length)return;
 try{
  const changes=new Map();
  for(const [rows,meaningOnly] of [[duplicates,false],[meanings,true]]){
   if(!rows.length)continue;
   progress(meaningOnly?'대사 의미 검토':'중복 대사 검토');
   const ids=new Set(rows.map(row=>row.id));
   const proposals=await requestContextReview({type:'contextReview',id:job,result:{regions:rows},automatic:true,parallel,
    meaningOnly,previousPage:meaningOnly?previousDialogue(entry):[],screenMeaning:meaningOnly&&fresh,priorityIds:meaningOnly?priority.map(row=>row.id):[],duplicateIds:meaningOnly?[]:[...ids]},()=>current(before));
   if(!current(before))return;
   for(const proposal of proposals)if(proposal.apply&&ids.has(proposal.id))changes.set(proposal.id,proposal);
  }
  if(!changes.size)return;
  const response=await rpc({type:'contextApply',id:job,changes:[...changes.values()]});
  if(!current(before)||!response.applied||!response.result)return;
  entry.result=response.result;entry.presentationBase=null;
  const cached=pageCache?.find(item=>item.id===job);
  if(cached)cached.result=response.result;
 }catch{return;} // Offline rereading and older servers still show saved pages.
}
async function loadSavedBackground(job,result,current,withDialogue=false){
 const edited=result.regions.filter(hasSavedSharedRestoration);
 const wantsSound=!lightweightDisplay&&needsSound(result);
 if(!edited.length&&!wantsSound&&!withDialogue)return null;
 const editedSound=edited.some(row=>row.restorationMask?.scope==='sound-effect');
 const variants=edited.length||wantsSound&&withDialogue?[editedSound||wantsSound,!(editedSound||wantsSound)]:[wantsSound];
 let best=null;
 for(const sounds of variants){
  const mask=await rpc({type:'restoration',id:job,sounds,savedOnly:true}).catch(()=>null);
  if(!current())return null;
  const asset=sounds?'restored-sfx-v1.png':'restored-v1.png';
  if(mask?.version!==1||mask.width!==result.width||mask.height!==result.height||mask.asset!==asset||!Array.isArray(mask.regions))continue;
  const matched=edited.filter(row=>matchesSavedMask(mask,row)).length;
  const soundPreview=sounds&&mask.soundEffectsChecked&&mask.regions.some(row=>row.scope==='sound-effect');
  const dialogue=withDialogue&&mask.regions.some(row=>row.scope!=='sound-effect');
  if((!matched&&!soundPreview&&!dialogue)||(best&&matched<=best.matched))continue;
  const restored=await rpc({type:'asset',id:job,name:asset}).catch(()=>null);
  if(!current())return null;
  if(!restored)continue;
  const image=await MangaRender.image(restored).catch(()=>null);
  if(!current())return null;
  if(!image||image.width!==result.width||image.height!==result.height)continue;
  best={mask,restored,matched,soundPreview};
  if(matched===edited.length)return best;
 }
 return best;
}
async function restoreEntryNow(e,saved,isActive){
 let loadedPageImages=false;
 try{
  const original=await rpc({type:'asset',id:saved.id,name:'original.png'});
  const cleaned=deferredCleaned(saved.id);
  if(!isActive()||e.result!==saved.result)return;
  await repairDialogue(e);
  if(!isActive())return;
  const base=e.result,current=()=>isActive()&&e.result===base;
  const background=await loadSavedBackground(saved.id,base,current);
  if(!current())return;
  const edited=base.regions.filter(hasSavedSharedRestoration);
  e.savedRestorationChecked=edited.length>0;
  if(background){
   e.restoration=background.mask;e.restored=background.restored;e.savedSoundPreview=background.soundPreview;
  }
  Object.assign(e,{original,cleaned});loadedPageImages=true;
  await overlay(e);
  if(!current())return;
  const unavailable=e.unavailableRegions?.size||0;
  e.completionState=e.result.manualDraft?draftState(e.result):pendingTranslationState(e.result)||(e.result.ocrWarnings?.length?`원문 확인 필요 ${e.result.ocrWarnings.length}곳 · 이전 결과 복원`:e.result.nameWarnings?.length?'명칭 확인 필요 · 이전 결과 복원':e.result.regions.length?unavailable?'완료 · 복원·배경 표시 보류 '+unavailable+'곳, 툴팁 표시':'완료 · 이전 결과 복원':'글자 없음 · 원본 유지');e.state=e.displayRevision===displayRevision&&e.displayResult===e.result?e.completionState:'이전 결과 표시 준비';if(e.state===e.completionState)delete e.completionState;
 }catch(error){
  if(isActive()){
   if(/서버 404:/.test(error.message||'')){e.cachedRestore=null;e.result=null;e.job=null;e.state='지난 결과 만료 · 다시 번역';}
   else if(loadedPageImages)e.state='저장 결과 표시 실패 · '+error.message;
   else{e.state='API 연결 후 결과 복원';e.restoreRetryAt=Date.now()+5000;}
  }
 }finally{if(isActive()&&e.state!=='API 연결 후 결과 복원')e.cachedRestore=null;e.restoring=false;queueDisplay();}
}
async function remember(e,requirePersist=false,cacheOnly=false,version){
 const saved={sourceURL:e.sourceURL||urlOf(e.img),key:e.key,id:e.job,result:e.result,...(e.bubbles?{bubbles:e.bubbles}:{}),updated:Date.now()};
 try{
  const ok=await rpc({type:'remember',...saved,requirePersist,cacheOnly,version});
  if((version||requirePersist)&&!ok)throw Error('작업이 삭제되었거나 편집 결과를 저장하지 못했습니다.');
  pageCache=(pageCache||[]).filter(x=>x.sourceURL!==saved.sourceURL);
  pageCache.push(saved);
  return ok;
 }catch(error){if(version||requirePersist)throw error;return false;}
}
function pendingTranslationState(result){
 const count=result.regions?.filter(r=>r.translationVerificationFailed&&!r.translation?.trim()).length;
 return count?`부분 번역 · 미번역 ${count}곳`:'';
}
const draftState=result=>result.regions.length?`직접 편집 · ${result.regions.length}개 영역`:'미번역 · 편집 준비됨';
async function createPageDraft(e,identity){
   const data=await readImage(e);
   if(identity!==pageIdentity()||!entries.includes(e))throw Error('페이지가 바뀌었습니다. 목록을 새로고침하세요.');
   const draft=await rpc({type:'createDraft',data,sourceURL:e.sourceURL||urlOf(e.img),page:e.index+1});
   if(!draft.id||!draft.result?.manualDraft||!Array.isArray(draft.result.regions)||draft.result.regions.length)throw Error('빈 편집 작업 응답이 올바르지 않습니다. 관리 앱을 최신 빌드로 실행하세요.');
   // Drafts are created by copying the canonical original to cleaned.png.
   const original=await rpc({type:'asset',id:draft.id,name:'original.png'}),cleaned=original;
   if(identity!==pageIdentity()||!entries.includes(e))throw Error('페이지가 바뀌었습니다. 목록을 새로고침하세요.');
   Object.assign(e,{job:draft.id,result:draft.result,original,cleaned,savedRestorationChecked:false,error:null,bubbles:undefined,restoration:undefined,restored:undefined,savedSoundPreview:false});
   e.state=draftState(e.result);await remember(e);
}
function validExposure(exposure,result){
 return exposure?.version===1&&exposure.width===result.width&&exposure.height===result.height&&
  ['chest','body',...(exposure.groin===undefined?[]:['groin'])].every(mode=>Array.isArray(exposure[mode])&&exposure[mode].every(box=>
   Array.isArray(box)&&box.length===4&&box.every(Number.isFinite)&&box[0]<box[2]&&box[1]<box[3]));
}
function duplicateExposureBox(a,b){
 const width=Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]));
 const height=Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]));
 return width*height>=0.75*Math.min((a[2]-a[0])*(a[3]-a[1]),(b[2]-b[0])*(b[3]-b[1]));
}
function mergeExposure(previous,fresh,edits){
 const merged={...fresh};
 const hidden=new Set(Array.isArray(edits?.hidden)?edits.hidden:[]);
 for(const mode of ['chest','groin','body']){
  const boxes=previous[mode];
  if(!Array.isArray(boxes)||!Array.isArray(fresh[mode]))continue;
  if(!boxes.some((_,index)=>hidden.has(mode+'-'+index)||edits?.adjust?.[mode+'-'+index]))continue;
  // Keep edited IDs and their source geometry stable, including hidden boxes.
  const retained=boxes.slice();
  for(const box of fresh[mode]){
   if(!retained.some(existing=>duplicateExposureBox(existing,box)))retained.push(box);
  }
  merged[mode]=retained;
 }
 return merged;
}
async function inspectChapter(batch){
 if(running||exporting||editOpening||displayBusy||entries.some(e=>e.applyingEdit))throw Error('진행 중인 작업이 끝난 뒤 검사하세요.');
 if(!['chest','groin','intimate','body','torso'].includes(coverMode))throw Error('이 회차의 가림 범위를 고르세요.');
 const identity=pageIdentity();if(identity!==scannedURL||!entries.length)await scan();
 if(identity!==scannedURL||identity!==pageIdentity()||!entries.length)throw Error('페이지 목록을 먼저 새로고침하세요.');
 stopped=false;const position=reader?.position(),scroll=[scrollX,scrollY];
 if(!reader&&!batch){try{await preload(true);}finally{if(identity===pageIdentity())scrollTo({left:scroll[0],top:scroll[1],behavior:'instant'});}}
 if(stopped||pageIdentity()!==identity)return;
 const pages=entries.slice();running=true;stopped=false;let done=0,masked=0,review=0;
 try{
  for(const e of pages){
   if(stopped||identity!==pageIdentity()||!entries.includes(e))break;
   status('노출 가림 검사 · '+(done+1)+'/'+pages.length+'장');
   if(!batch&&(e.restoring||e.cachedRestore))await restoreEntry(e,true);
   if(stopped||identity!==pageIdentity()||identity!==scannedURL||!entries.includes(e))break;
   if(!e.result)await createPageDraft(e,identity);
   if(stopped||identity!==pageIdentity())break;
   const job=e.job,result=e.result;
   const previous=result.exposure,compatible=validExposure(previous,result);
   const needsTorso=coverMode==='torso';
   const needsGroin=['groin','intimate','torso'].includes(coverMode),needsChest=['chest','intimate','torso'].includes(coverMode);
   const revision=needsChest?4:needsGroin?3:2;
   const hasTorso=()=>MangaRender.validTorsoMask(result.torsoMask,result)&&result.torsoMask.detectorRevision===result.exposure?.detectorRevision;
   const current=()=>!stopped&&identity===pageIdentity()&&entries.includes(e)&&e.result===result&&e.job===job;
   if(!compatible||!(previous.detectorRevision>=revision)||needsGroin&&!Array.isArray(previous.groin)||needsTorso&&!hasTorso()){
    const deadline=Date.now()+15*60*1000;
    let data;
    let waiting=false;
    while(current()){
     const response=await rpc({type:'exposure',id:job,waitWhenBusy:true});
     if(!response?.waiting){data=response;break;}
     if(!current())break;
     if(Date.now()>=deadline)throw Error('다른 서버 작업을 15분 동안 기다렸습니다. 검사를 다시 누르면 남은 페이지부터 처리합니다.');
     if(!waiting){status(`가림 검사 대기 · ${done+1}/${pages.length}장 · 다른 서버 작업이 끝나면 계속합니다.`);waiting=true;}
     await sleep(1500);
    }
    if(!current())break;
    if(waiting)status('노출 가림 검사 · '+(done+1)+'/'+pages.length+'장');
    if(!validExposure(data,result))throw Error('가림 영역 응답이 잘못되었습니다.');
    if(needsGroin&&!Array.isArray(data.groin))throw Error('사타구니 가림을 지원하는 최신 API를 실행하세요.');
    if(needsChest&&!(data.detectorRevision>=4))throw Error('가슴 영역 보정을 지원하는 최신 API를 실행하세요.');
    const hadExposure=Object.hasOwn(result,'exposure');
    result.exposure=compatible?mergeExposure(previous,data,result.coverEdits):data;
    try{await remember(e,true);}catch(error){
     if(hadExposure)result.exposure=previous;
     else delete result.exposure;
     throw error;
    }
    e.presentationBase=null;
   }
   if(needsTorso&&!hasTorso()){
    const deadline=Date.now()+15*60*1000;
    let mask;
    while(current()){
     const response=await rpc({type:'torsoMask',id:job,waitWhenBusy:true});
     if(!response?.waiting){mask=response;break;}
     if(Date.now()>=deadline)throw Error('몸통 마스크 검사 대기 시간이 초과됐습니다.');
     await sleep(1500);
    }
    if(!current())break;
    if(!MangaRender.validTorsoMask(mask,result)||mask.detectorRevision!==result.exposure?.detectorRevision)throw Error('몸통 마스크 응답이 올바르지 않습니다.');
    const oldMask=result.torsoMask;
    result.torsoMask=mask;
    try{await remember(e,true);}catch(error){
     if(oldMask)result.torsoMask=oldMask;else delete result.torsoMask;
     throw error;
    }
    e.presentationBase=null;
   }
   if(needsTorso&&result.torsoMask?.review)review++;
   if(MangaRender.hasExposureCover(result,coverMode))masked++;
   if(hasPageImages(e))await overlay(e);done++;
  }
  if(identity===pageIdentity())status('이 회차 검사 '+(done===pages.length?'완료':'중지')+' · '+done+'/'+pages.length+'장 · 가림 '+masked+'장'+(review?' · 확인 필요 '+review+'장':''));
 }catch(error){status('이 회차 검사 중단 · '+(done+1)+'페이지 · '+error.message);if(batch)throw Error(message);}
 finally{running=false;if(reader&&position!=null&&identity===pageIdentity())await reader.restore(position);}
}
async function openEditor(key){
 if(editOpening)throw Error('편집 화면을 준비하고 있습니다.');
 if(running||exporting||nameBusy)throw Error('진행 중인 작업이 끝난 뒤 편집하세요.');
 const e=entries.find(entry=>entry.key===key);
 if(!e)throw Error('해당 페이지를 찾지 못했습니다. 목록을 새로고침하세요.');
 const identity=pageIdentity(),current=()=>identity===scannedURL&&identity===pageIdentity()&&entries.includes(e);
 if(!current()||e.pendingJob||e.reconnecting)throw Error('페이지 작업이 끝난 뒤 편집하세요.');
 editOpening=true;let priorState=e.state;
 try{
  if(e.restoring||e.cachedRestore)await restoreEntry(e,true);
  if(!current())throw Error('원본 페이지가 바뀌었습니다. 편집기를 다시 여세요.');
  priorState=e.state;
  if(e.restoring||e.cachedRestore||e.pendingJob)throw Error('페이지 작업이 끝난 뒤 편집하세요.');
  if(!e.result){
   e.state='편집용 원본 준비';status(`${e.index+1}번 ${e.state}`);
   await createPageDraft(e,identity);
  }
  if(e.original)await prepareTinyBalloons(e,e.original);
  if(!current())throw Error('원본 페이지가 바뀌었습니다. 편집기를 다시 여세요.');
  await rpc({type:'edit',id:e.job,key:e.key,coverMode,coverIdentity:identity,displayMode:lightweightDisplay?'auto':displayMode,outsideTextMode:lightweightDisplay?'tooltip':outsideTextMode,forceTooltipRestoration,lightweightDisplay,soundEffectRestoration});
 }catch(error){if(current()&&!e.result)e.state=priorState;throw error;}
 finally{editOpening=false;queueDisplay();}
}
let rebindTimer=0,rebindPending=false;
function rebindKnownImages(){
 if(running){rebindPending=true;return;}clearTimeout(rebindTimer);
 rebindTimer=setTimeout(()=>{rebindPending=false;scan({append:true,passive:true}).catch(()=>{});},150);
}
function isKnownImage(img){const url=urlOf(img);return entries.some(e=>!e.readerPage&&e.sourceURL===url)||(pageCache||[]).some(e=>e.sourceURL===url);}
const ownNode=node=>node instanceof Element&&!!node.closest('[data-manga-translator-overlay],[data-manga-capture]');
let readerPlacementFrame=0;
new MutationObserver(changes=>{
 const comici=reader?.kind==='comici'||reader?.kind==='younganimal'||reader?.kind==='bigcomics';
 if(comici||reader?.kind==='soraraw'||reader?.kind==='mangaone'&&reader.layout==='vertical'){
  // These viewers replace the artwork nodes on navigation or a layout change.
  const rootSelector=comici?'#xCVPages':reader.kind==='mangaone'?'[class*="_viewer_wrapper"]':'.swiper-horizontal-reader,#chapter-vertical-scroll';
  if(!readerPlacementFrame&&changes.some(c=>!ownNode(c.target)&&c.target instanceof Element&&
   (c.target.closest(rootSelector)||c.type==='childList'&&[...c.addedNodes].some(n=>n instanceof Element&&(n.matches(rootSelector)||n.querySelector(rootSelector))))&&
   (c.type!=='childList'||[...c.addedNodes,...c.removedNodes].some(n=>!ownNode(n))))){
   readerPlacementFrame=requestAnimationFrame(()=>{readerPlacementFrame=0;entries.forEach(place);});
  }
  return;
 }
 if(reader){
  const relevant=changes.some(c=>!ownNode(c.target)&&c.target instanceof Element&&(!!c.target.closest('.splide,.js-viewer,#book,#viewerContainer,.gtm-expand-full-size-illust,input.gtm-manga-viewer-change-page')||(c.type==='childList'&&[...c.addedNodes].some(n=>n instanceof Element&&!ownNode(n)&&(n.matches('.splide,.js-viewer,#book,#viewerContainer,.gtm-expand-full-size-illust,input.gtm-manga-viewer-change-page')||n.querySelector('[data-type=contents] canvas,.js-viewer,#book,#viewerContainer,.gtm-expand-full-size-illust,input.gtm-manga-viewer-change-page')))))&&(c.type!=='childList'||[...c.addedNodes,...c.removedNodes].some(n=>!ownNode(n))));
  if(relevant){entries.forEach(place);rebindKnownImages();}return;
 }
 for(const change of changes)for(const node of change.addedNodes){if(!(node instanceof Element)||ownNode(node))continue;const images=node instanceof HTMLImageElement?[node]:[...node.querySelectorAll('img')];if(images.some(isKnownImage)){rebindKnownImages();return;}}
}).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['no','src','width','height','class','style','data-will-load']});


// Keep references to at most three pending canvas exports. Never retain a bitmap,
// a second copy of the string, or bytes from a different chapter run.
function uploadWindow(){
 const pages=new Map(),limit=8*1024*1024;
 let used=0;
 return {
  available:()=>pages.size<3&&used<limit,
  put(id,data,info){
   if(!id||pages.has(id)||pages.size>=3||!info.opaque||!data.startsWith('data:image/png;base64,')||data.length>limit-used)return;
   pages.set(id,{data,width:info.width,height:info.height});used+=data.length;
  },
  take(id,result){
   const item=pages.get(id);
   if(!item)return;
   pages.delete(id);used-=item.data.length;
   if(result&&item.width===result.width&&item.height===result.height)return item.data;
  }
 };
}
// The server drops alpha. Only opaque, browser-generated sRGB PNGs can
// substitute for the native RGB PNG. Limit readback to small strips.
function inspectUpload(canvas,info){
 const {width,height}=canvas;
 if(!info||width*height>4000000||width>16384)return;
 try{
  const ctx=canvas.getContext('2d'),rows=Math.max(1,Math.floor(65536/width));
  for(let y=0;y<height;y+=rows){
   const pixels=ctx.getImageData(0,y,width,Math.min(rows,height-y)).data;
   for(let i=3;i<pixels.length;i+=4)if(pixels[i]!==255)return;
  }
  Object.assign(info,{width,height,opaque:true});
 }catch{} // Unsupported readback is a normal cache miss.
}
async function readImage(e,allowCapture=true,info){
 if(e.readerPage){const record=await reader.read(e.readerPage);e.readerPreview=record.preview;e.readerWidth=record.width;e.readerHeight=record.height;e.img=reader.element(e.readerPage);return record.data;}
 const img=e.img;
 if(e.sourceURL&&urlOf(img)!==e.sourceURL)return rpc({type:'fetchImage',url:e.sourceURL});
 img.loading='eager';
 if(!img.currentSrc && img.dataset.src)img.src=img.dataset.src;
 if(!img.complete||!img.naturalWidth){await Promise.race([new Promise((resolve,reject)=>{img.addEventListener('load',resolve,{once:true});img.addEventListener('error',()=>reject(Error('이미지 로드 실패')),{once:true});}),sleep(15000)]);}
 try{const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;if(!c.width)throw Error();c.getContext('2d',{willReadFrequently:!!info}).drawImage(img,0,0);
  const data=c.toDataURL('image/png');
  if(data.length<=8*1024*1024)inspectUpload(c,info);
  c.width=c.height=0;return data;}catch{}
 try{const response=await fetch(urlOf(img),{credentials:'include',signal:AbortSignal.timeout(15000)});if(response.ok){const blob=await response.blob();if(blob.type.startsWith('image/'))return await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(blob);});}}catch{}
 try{return await rpc({type:'fetchImage',url:urlOf(img)});}catch(error){
  if(!allowCapture||!(await rpc({type:'settings'})).captureFallback)throw error;
  e.state='화면 캡처';updateRow(e);return capture(img);
 }
}
async function capture(img){
 if(!img.naturalWidth)throw Error('아직 표시되지 않은 이미지입니다. 해당 위치까지 스크롤한 뒤 재시도하세요.');
 if(img.naturalHeight/img.naturalWidth>5)throw Error('긴 세로 이미지는 화면 캡처 해상도가 부족합니다. 원본 접근을 허용하거나 분할하세요.');
 // Clone only the already-rendered image, over a neutral background. The
 // original layout and scroll position are never changed by capture.
 const cover=document.createElement('div');cover.style.cssText='position:fixed;inset:0;background:white;z-index:2147483646;display:flex;align-items:center;justify-content:center';
 const clone=img.cloneNode();clone.removeAttribute('id');clone.style.cssText='display:block!important;position:static!important;max-width:100vw!important;max-height:100vh!important;width:auto!important;height:auto!important;object-fit:contain!important;margin:0!important;opacity:1!important;visibility:visible!important';cover.append(clone);document.documentElement.append(cover);
 try{await clone.decode();await sleep(200);const rect=clone.getBoundingClientRect();const shot=await MangaRender.image(await rpc({type:'capture'}));const ratio=shot.width/innerWidth;const c=document.createElement('canvas');c.width=Math.round(rect.width*ratio);c.height=Math.round(rect.height*ratio);c.getContext('2d').drawImage(shot,rect.x*ratio,rect.y*ratio,c.width,c.height,0,0,c.width,c.height);return c.toDataURL('image/png');}
 finally{cover.remove();}
}
const hasCover=e=>coverMode!=='off'&&e.result&&MangaRender.hasExposureCover(e.result,coverMode);
function place(e){
 if(!e.overlay)return;
 if(!e.readerPage&&!e.img){e.overlay.style.display='none';return;}
 if(e.readerPage){
  if(reader?.identity!==pageIdentity()){e.overlay.style.display='none';return;}
  const node=reader?.element(e.readerPage);if(e.img!==node){e.resizeObserver?.disconnect();e.img=node;if(node)e.resizeObserver?.observe(node);}
  if(!node?.isConnected){e.overlay.style.display='none';return;}
  const r=reader.bounds?.(e.readerPage)||node.getBoundingClientRect(),anchor=node.parentElement,ar=anchor.getBoundingClientRect();if(!r.width||!r.height||!ar.width||!ar.height){e.overlay.style.display='none';return;}
  if(getComputedStyle(anchor).position==='static')anchor.style.position='relative';if(e.overlay.parentElement!==anchor)anchor.append(e.overlay);
  const sx=ar.width/(anchor.offsetWidth||ar.width),sy=ar.height/(anchor.offsetHeight||ar.height);
  Object.assign(e.overlay.style,{left:(r.left-ar.left)/sx+'px',top:(r.top-ar.top)/sy+'px',width:r.width/sx+'px',height:r.height/sy+'px',display:showOriginal&&!hasCover(e)?'none':'block',pointerEvents:'none'});return;
 }
 const r=e.img.getBoundingClientRect();Object.assign(e.overlay.style,{left:`${r.left+scrollX}px`,top:`${r.top+scrollY}px`,width:`${r.width}px`,height:`${r.height}px`,display:showOriginal&&!hasCover(e)||r.width===0||(e.sourceURL&&urlOf(e.img)!==e.sourceURL)?'none':'block'});
}

async function overlay(e){
 const epoch=e.renderEpoch=(e.renderEpoch||0)+1,job=e.job,result=e.result,revision=displayRevision;
 const original=e.original||await rpc({type:'asset',id:job,name:'original.png'});
 if(e.renderEpoch!==epoch||e.job!==job||e.result!==result||displayRevision!==revision)return;
 await prepareTinyBalloons(e,original);
 if(e.renderEpoch!==epoch||e.job!==job||e.result!==result||displayRevision!==revision)return;
 const fontChanged=await globalThis.MangaFonts?.analyze(result,original,e.bubbles,lightweightDisplay,soundEffectRestoration?e.restoration:undefined);
 await globalThis.MangaFonts?.ensure(result,lightweightDisplay);
 if(e.renderEpoch!==epoch||e.job!==job||e.result!==result||displayRevision!==revision)return;
 if(fontChanged)e.presentationBase=null;
 let shown=presentation(e);
 const unavailable=e.applyingEdit?undefined:new Set();
 if(e.savedRestorationChecked)for(const row of result.regions){
  if(!hasSavedSharedRestoration(row)||matchesSavedMask(e.restoration,row))continue;
  if(!unavailable)throw Error('저장된 복원 이미지를 다시 불러온 뒤 편집을 적용하세요.');
  unavailable.add(row.id);
 }
 const cleaned=e.cleaned===undefined?deferredCleaned(job):e.cleaned;
 if(e.renderEpoch!==epoch||e.job!==job||e.result!==result||displayRevision!==revision)return;
 const canvas=document.createElement('canvas'),appearance=coverAppearance,coverImage=await currentCoverImage();
 try{if(showOriginal&&hasCover(e)){canvas.width=result.width;canvas.height=result.height;const ctx=canvas.getContext('2d');ctx.drawImage(await MangaRender.image(original),0,0);MangaRender.paintExposure(ctx,result,coverMode,appearance,coverImage);}
 else await MangaRender.render(canvas,shown,original,cleaned,e.restored,coverMode,unavailable,undefined,appearance,coverImage);
 if(e.renderEpoch!==epoch||e.job!==job||e.result!==result||displayRevision!==revision)return;
 e.original=original;e.cleaned=cleaned;
 e.unavailableRegions=unavailable;
 if(unavailable?.size)shown={...shown,regions:shown.regions.map(row=>unavailable.has(row.id)?{...row,mode:'tooltip'}:row)};
 if(fontChanged&&!e.pendingJob)remember(e);
 if(!e.overlay){e.overlay=document.createElement('div');e.overlay.dataset.mangaTranslatorOverlay=overlayInstance;e.overlay.style.cssText='position:absolute;z-index:999;pointer-events:auto;display:none';e.canvas=document.createElement('canvas');e.canvas.style.cssText='display:block;width:100%;height:100%';e.overlay.append(e.canvas);document.body.append(e.overlay);e.resizeObserver=new ResizeObserver(()=>place(e));if(e.img)e.resizeObserver.observe(e.img);}
 e.overlay.dataset.mangaSource=e.sourceURL||urlOf(e.img);
 e.canvas.width=canvas.width;e.canvas.height=canvas.height;e.canvas.getContext('2d',{willReadFrequently:true}).drawImage(canvas,0,0);
 }finally{canvas.width=0;canvas.height=0;}
 document.querySelectorAll('[data-manga-translator-overlay]').forEach(node=>{if(node.dataset.mangaTranslatorOverlay!==overlayInstance&&node.dataset.mangaSource===e.overlay.dataset.mangaSource)node.remove();});
 e.overlay.querySelectorAll('[data-tip],[data-manga-tooltip-geometry]').forEach(n=>n.remove());
 const svgNS='http://www.w3.org/2000/svg',tooltipGeometry=document.createElementNS(svgNS,'svg');
 tooltipGeometry.dataset.mangaTooltipGeometry='';tooltipGeometry.setAttribute('aria-hidden','true');tooltipGeometry.style.cssText='position:absolute;width:0;height:0;pointer-events:none';
 const tooltipRegions=showOriginal&&hasCover(e)?[]:MangaRender.tooltipRegions(shown);
 const tooltipArea=region=>(region.bbox[2]-region.bbox[0])*(region.bbox[3]-region.bbox[1]);
 tooltipRegions.sort((left,right)=>tooltipArea(right)-tooltipArea(left));
 for(const r of tooltipRegions){
  const tip=document.createElement('span');tip.dataset.tip='1';const [x1,y1,x2,y2]=r.bbox;
  tip.style.cssText=`position:absolute;left:${x1/e.result.width*100}%;top:${y1/e.result.height*100}%;width:${(x2-x1)/e.result.width*100}%;height:${(y2-y1)/e.result.height*100}%;border-bottom:1px dotted #078b9f;cursor:help`;
  const contours=MangaRender.tooltipContours(r,shown);
  if(contours!==null){
   const clip=document.createElementNS(svgNS,'clipPath'),path=document.createElementNS(svgNS,'path'),id=`manga-tip-${overlayInstance}-${++tooltipClipSequence}`;
   clip.id=id;clip.setAttribute('clipPathUnits','objectBoundingBox');path.setAttribute('clip-rule','evenodd');
   path.setAttribute('d',contours.filter(c=>c.length).map(c=>'M'+c.map(([x,y])=>`${x} ${y}`).join('L')+'Z').join(''));
   clip.append(path);tooltipGeometry.append(clip);tip.style.clipPath=`url("#${id}")`;
  }
  if(e.readerPage)tip.style.pointerEvents='auto';
  tip.title='원문 보존 · 번역: '+r.translation+'\n원문: '+r.text;e.overlay.append(tip);
 }
 if(tooltipGeometry.childElementCount)e.overlay.append(tooltipGeometry);
 place(e);
 if(revision===displayRevision&&(!needsGeometry(result)||geometryReady(e))&&restorationReady(e)&&(lightweightDisplay||displayMode!=='white'||e.whiteRevision===revision)&&(!forceTooltipRestoration||lightweightDisplay||e.forceRevision===revision&&e.forceResult===result)){e.displayRevision=revision;e.displayResult=result;}
}
const chapterStages={
 upload:'원본 전송 대기',queued:'서버 대기열',submitting:'작업 접수',loading_models:'모델 준비',
 detecting:'영역 탐지',detecting_dark_text:'검은 배경 글자 탐지',ocr:'글자 인식',translating:'번역',
 translated:'번역 완료',bubbles:'말풍선 경계 분석',reviewing:'대사 검토',context:'문맥 재번역',kinship:'회차 호칭 검사',restoring:'이미지 복원',saving:'저장 중'
};
const unfinishedChapters=new Map();
let activeChapter;
let reconnecting,chapterScanTimer;
const reconnectDeadlines=new Map();
function validSuggestions(e,changes){
 return changes?.filter(c=>!c.apply&&e.result?.regions?.some(r=>r.id===c.id&&r.text===c.text&&r.translation===c.before&&!r.manual&&!r.textEdited&&!r.manualRecognition));
}
function restoreChapterPages(settings){
 if(!chapterBatch&&!running){
  const identity=pageIdentity();
  contextSuggestions=contextSuggestions.filter(p=>p.identity===identity&&entries.some(e=>e.key===p.key&&e.job===p.job));
  for(const e of entries){
   if(!e.cachedRestore?.suggestions||e.suggestions!==undefined)continue;
   e.suggestions=validSuggestions(e,e.cachedRestore.suggestions);
   for(const change of e.suggestions)contextSuggestions.push({change,job:e.job,key:e.key,page:e.index+1,identity});
  }
 }
 const handles=settings?.chapters||[];
 if(!chapterBatch&&!running&&!reconnecting&&handles.length){
  const pending=handles.filter(h=>!unfinishedChapters.has(h.mode));
  const ready=pending.filter(h=>h.pages.every(n=>entries[n-1]));
  const waiting=pending.find(h=>!ready.includes(h));
  if(waiting){
   if(!reconnectDeadlines.has(waiting.id))reconnectDeadlines.set(waiting.id,Date.now()+20000);
   if(Date.now()<reconnectDeadlines.get(waiting.id)){
    const identity=pageIdentity();
    clearTimeout(chapterScanTimer);
    chapterScanTimer=setTimeout(()=>{
     if(identity===pageIdentity()&&!chapterBatch&&!running&&!reconnecting)scan({append:true}).catch(error=>status(error.message));
    },1000);
   }
  }
  if(ready.length){
   const held=new Set(ready.flatMap(h=>h.pages.map(n=>entries[n-1])));
   for(const e of held)e.reconnecting=true;
   const connection=reconnecting={identity:pageIdentity(),cancelled:false};
   reconnectChapter(ready,connection).catch(error=>status(error.message)).finally(()=>{
    reconnecting=null;
    for(const e of held){
     delete e.reconnecting;
     if(entries.includes(e)&&!e.pendingJob)restoreVisibleEntry(e);
    }
    queueDisplay();
   });
  }
 }
 for(const e of entries)restoreVisibleEntry(e);
}
async function reconnectChapter(handles,connection){
 for(const handle of handles){
  const selected=handle.pages.map(n=>entries[n-1]);
  if(selected.some(e=>!e||e.restoring))continue;
  const pages=selected.map(e=>({page:e.index+1,sourceURL:e.sourceURL||urlOf(e.img),job:e.job}));
  const snapshot=await rpc({type:'chapterAttach',id:handle.id,mode:handle.mode,pages});
  if(connection.cancelled){
   if(snapshot?.state==='running')await rpc({type:'chapterPause',id:handle.id,mode:handle.mode});
   return;
  }
  if(pageIdentity()!==connection.identity||running||chapterBatch||!selected.every(e=>entries.includes(e)))return;
  if(!snapshot)continue;
  const keys=selected.map(e=>e.key);
  if(handle.mode==='translate')await run(keys,null,snapshot.parallel,snapshot);
  else await reviewContext(keys,false,null,snapshot.parallel,snapshot);
  return;
 }
}
function pauseServerChapter(){
 clearTimeout(chapterScanTimer);
 if(reconnecting)reconnecting.cancelled=true;
 if(!activeChapter)return;
 const run=activeChapter;
 run.wake?.();
 run.pause??=run.send('chapterPause').catch(error=>{run.pauseError=error;});
}

function nextChapterUpdate(run){
 return new Promise(resolve=>{
  const wake=()=>{
   clearTimeout(timer);
   document.removeEventListener('visibilitychange',wake);
   run.wake=null;
   resolve();
  };
  const timer=setTimeout(wake,500);
  run.wake=wake;
  document.addEventListener('visibilitychange',wake);
 });
}

// Capture stays in the reader. Server slots continue to refill independently
// of polling, canvas work and the tab's visibility, even if the tab closes.
async function serverChapter(mode,selected,parallel,batch,active,callbacks){
 const byPage=new Map(selected.map(e=>[e.index+1,e]));
 const selection=(callbacks.requested||selected).map(e=>JSON.stringify([e.index+1,e.sourceURL||urlOf(e.img),mode==='context'?e.job:null]));
 const identity=pageIdentity();
 const saved=unfinishedChapters.get(mode);
 const resume=saved&&saved.identity===identity&&saved.batch===!!batch&&saved.selection.length===selection.length&&
  selection.every((source,i)=>saved.selection[i]===source);
 if(!resume&&saved?.identity===identity&&mode==='translate'){
  for(const e of entries)if(saved.reserved.has(e.pendingJob)&&e.job!==e.pendingJob)e.pendingJob=null;
 }
 const sources=selected.map(e=>({
  page:e.index+1,sourceURL:e.sourceURL||urlOf(e.img),
  job:mode==='context'||batch?.reviewOnly?.has(e.key)?e.job:e.pendingJob||undefined,
  reviewOnly:batch?.reviewOnly?.has(e.key),
  prior:mode==='translate'?e.job:undefined,previousPage:previousDialogue(e)
 }));
 const run={mode,batch:!!batch,id:resume?saved.id:undefined};
 run.send=(type,extra={})=>rpc({type,id:run.id,mode,batch:run.batch,...extra});
 let snapshot=callbacks.snapshot||await run.send(resume?'chapterResume':'chapterStart',{
  pages:sources,parallel:Math.min(10,Math.max(1,Math.floor(parallel)||1)),resumeID:batch?.resumeID,afterContext:batch?.afterContext
 });
 if(!snapshot?.id||snapshot.mode!==mode)throw Error('회차 작업을 접수하지 못했습니다.');
 run.id=snapshot.id;
 activeChapter=run;
 const receipt=resume&&saved.id===run.id?saved:{id:run.id,identity,batch:!!batch,selection,consumed:new Map(),reserved:new Set()};
 unfinishedChapters.set(mode,receipt);
 batch?.started?.(run.id);
 const finished=new Set(),previews=new Set(),drawing=new Map();
 for(const [page,prior] of receipt.consumed){
  const entry=byPage.get(page);
  if(!entry||entry.job!==prior.job)continue;
  callbacks.reuse(entry,prior);
  finished.add(page);
 }
 const windowed=callbacks.remoteUpload?uploadWindow():null;
 let uploadError,readFailures=0;
 const open=()=>active()&&!uploadError;
 async function upload(){
  for(const p of snapshot.pages){
   if(!open())return;
   const e=byPage.get(p.page);
   if(!e||p.stage!=='upload')continue;
   e.state='이미지 읽기';
   let data;
   const info=windowed?.available()&&!hasMaskEdits(e.result)?{}:null;
   try{data=await readImage(e,true,info);}
   catch(error){
    if(open())await run.send('chapterUpload',{page:p.page,error:error.message});
    continue;
   }
   if(!open())return;
   e.state='원본 전송 중';
   const accepted=await run.send('chapterUpload',{page:p.page,data});
   if(info&&accepted===true&&open())windowed.put(p.job,data,info);
   if(open()&&e.state==='원본 전송 중')e.state='서버 대기열';
  }
 }
 function deliver(e,p,preview){
  const task=(async()=>{
   try{
    if(preview){
     previews.add(p.page);
     await callbacks.preview(e,p.job,windowed);
     return;
    }
    if(p.stage==='error'){
     if(mode==='translate'&&!p.translated&&e.pendingJob===p.job)e.pendingJob=null;
     throw Error(p.error||'서버 처리 실패');
    }
    const data=await run.send('chapterResult',{page:p.page});
    if(!open())return;
    if(!data?.result||data.job!==p.job)throw Error('페이지 작업 결과가 일치하지 않습니다.');
    await callbacks.complete(e,data,windowed);
    if(open()){
     const {job,applied,conflicts,suggestions}=data;
     receipt.consumed.set(p.page,{job,applied,conflicts,suggestions});
    }
   }catch(error){
    if(!preview&&open()){
     if(p.stage!=='error')readFailures++;
     callbacks.fail(e,error);
    }
   }
  })().finally(()=>{
   if(!preview){finished.add(p.page);windowed?.take(p.job);}
   drawing.delete(p.page);
   run.wake?.();
  });
  drawing.set(p.page,task);
 }
 const uploads=upload().catch(error=>{uploadError=error;run.wake?.();});
 try{
  while(open()){
   if(snapshot.state==='paused'){stopped=true;break;}
   for(const p of snapshot.pages){
    const e=byPage.get(p.page);
    if(!e||finished.has(p.page)||drawing.has(p.page)||p.stage==='upload')continue;
    if(p.job&&mode==='translate'&&e.pendingJob!==p.job){
     e.pendingJob=p.job;
     receipt.reserved.add(p.job);
     batch?.pending(e);
    }
    if(p.stage==='done'||p.stage==='error'){
     if(drawing.size<snapshot.parallel)deliver(e,p,false);
     continue;
    }
    const stage=chapterStages[p.stage]||'서버 처리 중';
    callbacks.progress(e,stage);
    if(p.translated&&callbacks.preview&&!previews.has(p.page)&&drawing.size<snapshot.parallel)deliver(e,p,true);
   }
   callbacks.summary?.(snapshot.pages);
   if(snapshot.state==='done'||snapshot.state==='error'){
    if(!drawing.size){
     if(finished.size!==byPage.size)throw Error('서버에 저장된 회차와 현재 페이지 목록이 다릅니다.');
     break;
    }
    await Promise.race(drawing.values());
   }else{
    await nextChapterUpdate(run);
    if(open())snapshot=await run.send('chapterStatus');
   }
  }
  if(uploadError)throw uploadError;
  if(open()&&snapshot.state==='done'&&!readFailures){
   await run.send('chapterFinish');
   unfinishedChapters.delete(mode);
  }
 }finally{
  if(!open()&&pageIdentity()===identity)pauseServerChapter();
  await Promise.all([uploads,...drawing.values(),run.pause]);
  activeChapter=null;
  if(run.pauseError)throw run.pauseError;
 }
}

let contextSuggestions=[];
async function showContextResult(entry,changes,show=true){
 const response=await rpc({type:'contextApply',id:entry.job,changes});
 if(response.applied>0&&response.result){
  entry.result=response.result;entry.presentationBase=null;
  if(show)await overlay(entry).catch(()=>{entry.state='문맥 교정 저장됨 · 표시 다시 적용';});
 }
 return response;
}
async function reviewContext(keys,namesOnly=false,batch,parallel=1,attachment=null){
 if(running||exporting||displayBusy||displayTask)throw Error('진행 중인 작업을 끝낸 뒤 문맥 재번역을 실행하세요.');
 const available=entries.filter(e=>e.job&&e.result?.target==='Korean'&&!e.restoring&&(batch||attachment||!e.cachedRestore)&&!e.pendingJob&&!e.applyingEdit&&
  (!batch||e.result.regions.some(row=>row.text?.trim()&&row.translation?.trim())));
 if(batch&&!available.length&&!batch.skip.size&&!batch.skipEmpty)throw Error('문맥 재번역할 한국어 번역 결과가 없습니다.');
 const selected=available.filter(e=>batch?!batch.skip.has(batchPageKey(e)):namesOnly||keys.includes(e.key));
 if(!selected.length&&!batch)throw Error('한국어 번역 결과가 있는 페이지를 선택하세요.');
 const identity=pageIdentity();running=true;nameBusy=true;stopped=false;contextSuggestions=[];
 let applied=0,failed=0,conflicts=0,failureMessage='';
 try{
  const capacity=await rpc({type:'parallelCapacity'}).catch(()=>null);
  const width=Math.max(1,Math.min(10,Math.floor(parallel),selected.length,capacity?.available||1));
  const previous=width>1?selected.map(entry=>namesOnly?[]:previousDialogue(entry)):null;
  let next=0,halt=false;
  const current=()=>!stopped&&!halt&&pageIdentity()===identity;
  async function reviewPage(){
   while(current()&&next<selected.length){
    const index=next++,entry=selected[index];
    nameMessage=`문맥 재번역 중 · ${index+1}/${selected.length}장`;status(nameMessage);
    const before=entry.result,job=entry.job;
    try{
     const changes=await requestContextReview({type:'contextReview',id:job,result:before,namesOnly,parallel:width>1,
      previousPage:previous?.[index]??(namesOnly?[]:previousDialogue(entry))},current);
     if(!current())return;
     if(entry.result!==before||entry.job!==job){
      ++conflicts;
      if(batch){++failed;batch.failed(entry,'재번역 중 번역 결과가 바뀌었습니다.');}
      continue;
     }
     if(!Array.isArray(changes))throw Error('문맥 재번역 응답을 읽지 못했습니다.');
     const certain=changes.filter(change=>change.apply),pending=changes.filter(change=>!change.apply);
     let count=0;
     if(certain.length){const result=await showContextResult(entry,certain,!batch);count=result.applied||0;applied+=count;conflicts+=result.conflicts||0;}
     if(batch)batch.completed(entry,count,pending.length);
     else for(const change of pending)contextSuggestions.push({change,job,key:entry.key,page:entry.index+1,identity});
    }catch(error){
     ++failed;failureMessage=error.message;nameMessage=failureMessage;status(nameMessage);batch?.failed(entry,failureMessage);
     if(!batch&&/서버 (400|404|409):/.test(error.message))halt=true;
    }
   }
  }
  if(!namesOnly&&(attachment||capacity?.serverQueue===1)&&selected.length){
   const originals=new Map(selected.map(e=>[e,e.result]));
   let reviewed=0;
   const progress=(_entry,stage)=>{
    nameMessage=`${stage==='회차 호칭 검사'?stage:'문맥 재번역 중'} · ${reviewed}/${selected.length}장 완료`;
    status(nameMessage);
   };
   function record(entry,data){
    const count=data.applied||0,pending=data.suggestions||[];
    applied+=count;conflicts+=data.conflicts||0;
    if(batch)batch.completed(entry,count,pending.length);
    else for(const change of pending)contextSuggestions.push({change,job:data.job,key:entry.key,page:entry.index+1,identity});
    reviewed++;
    progress();
   }
   progress();
   await serverChapter('context',selected,parallel,batch,current,{
    snapshot:attachment,progress,reuse:record,
    async complete(entry,data){
     if(entry.result!==originals.get(entry)||entry.job!==data.job){
      conflicts++;
      if(batch)throw Error('재번역 중 번역 결과가 바뀌었습니다.');
      return;
     }
     if(data.applied){
      entry.result=data.result;entry.presentationBase=null;
      if(entry.cachedRestore)entry.cachedRestore.result=data.result;
      if(!batch&&!entry.cachedRestore)await overlay(entry).catch(()=>{entry.state='문맥 교정 저장됨 · 표시 다시 적용';});
      await remember(entry,false,true);
     }
     if(current())record(entry,data);
    },
    fail(entry,error){failed++;failureMessage=error.message;batch?.failed(entry,error.message);}
   });
  }else await Promise.all(Array.from({length:width},reviewPage));
  contextSuggestions.sort((a,b)=>a.page-b.page);
  nameMessage=`${stopped?'문맥 재번역 중지':'문맥 재번역 완료'} · ${applied}곳 적용 · ${contextSuggestions.length}곳 검토${failed?' · '+failed+'장 실패 · '+failureMessage:''}${conflicts?' · 바뀐 대사 '+conflicts+'곳 유지':''}`;
  status(nameMessage);
  return {failed,stopped,changedPage:pageIdentity()!==identity};
 }finally{running=false;nameBusy=false;queueDisplay();}
}
async function acceptContext(ids){
 if(running||exporting||displayBusy||displayTask)throw Error('진행 중인 표시 작업이 끝난 뒤 다시 시도하세요.');
 const selected=contextSuggestions.filter(p=>ids.includes(p.job+':'+p.change.id)&&p.identity===pageIdentity());
 const groups=new Map();let applied=0,conflicts=0;
 for(const pending of selected){
  const entry=entries.find(e=>e.key===pending.key&&e.job===pending.job&&e.result&&!e.applyingEdit);
  if(entry){if(!groups.has(entry))groups.set(entry,[]);groups.get(entry).push(pending.change);}
 }
 running=true;
 try{
  for(const [entry,changes]of groups){
   const response=await showContextResult(entry,changes);
   applied+=response.applied||0;conflicts+=response.conflicts||0;
   contextSuggestions=contextSuggestions.filter(p=>p.job!==entry.job||!changes.includes(p.change));
  }
  nameMessage=`문맥 교정 · ${applied}곳 적용${conflicts?' · 바뀐 대사 '+conflicts+'곳 유지':''}`;status(nameMessage);
 }finally{running=false;queueDisplay();}
}
async function correctNames(undo=false,scope='chapter'){
 if(running||exporting||displayBusy)return;
 const context=await rpc({type:'namesContext'}),work=context?.work;
 if(running||exporting||displayBusy)return;
 if(!undo&&!work?.entries?.some(entry=>entry.kind!=='honorific'))throw Error('현재 작품의 명칭 사전을 먼저 저장하세요.');
 const selected=entries.filter(entry=>entry.result&&(entry.result.target||'Korean')===(context.target||'Korean')&&!entry.pendingJob&&!entry.restoring&&!entry.cachedRestore);
 const cached=scope==='work'?await rpc({type:'namesTargets'}):[],other=(cached||[]).filter(target=>!(target.pageURL===pageIdentity()&&selected.some(entry=>entry.job===target.id&&entry.sourceURL===target.sourceURL)));
 if(running||exporting||displayBusy)return;
 if(!selected.length&&!other.length)throw Error('이전 번역 결과를 먼저 불러오세요.');
 const identity=pageIdentity();running=true;nameBusy=true;stopped=false;let changed=0,failed=0,done=0,interrupted='';
 try{
  for(const entry of selected){
   if(stopped||pageIdentity()!==identity)break;
   nameMessage=`${undo?'명칭 교정 되돌리는 중':'명칭 통일 중'} · ${++done}/${selected.length+other.length}장`;status(nameMessage);
   const before=entry.result,job=entry.job;
   try{
    const response=undo?MangaNames.undo(before,work?.id):await rpc({type:'namesCorrect',result:before,revision:work.revision});
    if(stopped||pageIdentity()!==identity)break;
    if(entry.result!==before||entry.job!==job){interrupted='작업 중 번역 결과가 바뀌어 새 편집을 유지했습니다.';break;}
    if(!response?.result||response.result.regions.length!==before.regions.length)throw Error('명칭 교정 응답이 올바르지 않습니다.');
    entry.result=response.result;
    try{await overlay(entry);}catch(error){entry.result=before;await overlay(entry).catch(()=>{});throw error;}
    remember(entry);changed+=response.changed||0;failed+=response.warnings?.length||0;
    entry.state=response.warnings?.length?'명칭 확인 필요 · 기존 대사 유지':undo?'명칭 교정 되돌림':'명칭 통일 완료';
   }catch(error){failed++;nameMessage='명칭 교정 대기 · '+error.message;entry.state='명칭 교정 실패 · 기존 결과 유지';if(/서버 409:|사전이 바뀌/.test(error.message)){interrupted=error.message;status(nameMessage);break;}}
  }
  for(const target of other){
   if(stopped||interrupted||pageIdentity()!==identity)break;
   nameMessage=`${undo?'명칭 교정 되돌리는 중':'명칭 통일 중'} · ${++done}/${selected.length+other.length}장 · 저장된 다른 페이지`;status(nameMessage);
   try{const response=undo?MangaNames.undo(target.result,work?.id):await rpc({type:'namesCorrect',result:target.result,revision:work.revision});if(stopped||pageIdentity()!==identity)break;if(await rpc({type:'namesRememberTarget',target,result:response.result})){const visible=entries.find(entry=>entry.job===target.id&&entry.sourceURL===target.sourceURL&&JSON.stringify(entry.result)===JSON.stringify(target.result));if(visible){const before=visible.result;visible.result=response.result;try{await overlay(visible);}catch(error){visible.result=before;await overlay(visible).catch(()=>{});throw error;}}changed+=response.changed||0;failed+=response.warnings?.length||0;}else failed++;}catch(error){failed++;if(/서버 409:|사전이 바뀌/.test(error.message)){interrupted=error.message;break;}}
  }
  nameMessage=`${stopped?'중지됨':interrupted?'명칭 교정 대기':undo?'되돌림 완료':'명칭 통일 완료'} · ${changed}곳 변경 · ${failed}곳 확인 필요${interrupted?' · '+interrupted:''}`;status(nameMessage);
 }finally{running=false;nameBusy=false;queueDisplay();}
}
const hasMaskEdits=result=>!!(result?.torsoMask||result?.exposure||result?.coverEdits);
async function receivePage(e,id,result,active,batch,windowed){
 const uploaded=!hasMaskEdits(e.result)&&windowed?.take(id,result);
 const original=uploaded||await rpc({type:'asset',id,name:'original.png'});
 const cleaned=deferredCleaned(id);
 if(!active())return;
 // Only load the old image when the selected page has edits to retain.
 let previousOriginal=e.original;
 if(e.cachedRestore?.id===id)previousOriginal=undefined;
 else if(e.cachedRestore&&(e.result?.torsoMask||batch&&(e.result?.exposure||e.result?.coverEdits))){
  previousOriginal=await rpc({type:'asset',id:e.cachedRestore.id,name:'original.png'}).catch(error=>{
   if(!/서버 404:/.test(error.message))throw error;
  });
  if(!active())return;
 }
 // Mask carry-over compares canonical PNG bytes, never the browser encoding.
 if(e.uploadSource===e.job&&e.job&&hasMaskEdits(e.result)&&previousOriginal===e.original&&previousOriginal){
  previousOriginal=await rpc({type:'asset',id:e.job,name:'original.png'});
  if(!active())return;
 }
 e.uploadSource=uploaded?id:null;
 if(previousOriginal===original&&e.result){
  if(e.result.exposure)result.exposure=e.result.exposure;
  if(e.result.coverEdits)result.coverEdits=e.result.coverEdits;
  if(e.result.torsoMask)result.torsoMask=e.result.torsoMask;
 }
 const geometry=result.displayGeometry;delete result.displayGeometry;
 const bubbles=geometry?.version>=3&&geometry.width===result.width&&geometry.height===result.height&&Array.isArray(geometry.bubbles)?geometry:undefined;
 Object.assign(e,{job:id,result,original,cleaned,pendingReview:id,cachedRestore:null,savedRestorationChecked:false,bubbles,restoration:undefined,restored:undefined,savedSoundPreview:false});
}
async function scheduleParallelPages(pages,width,active,processPage,fail){
 let next=0,submission=Promise.resolve();
 // Only capture and server acceptance (including busy retries) require page order.
 function inOrder(submit){
  const accepted=submission.then(submit);
  submission=accepted.catch(()=>{});
  return accepted;
 }
 async function slot(){
  while(active()&&next<pages.length){
   const page=pages[next++];
   // A lost status response may leave the server job running. Retire that slot.
   if(await processPage(page,inOrder)===false)return;
  }
 }
 await Promise.all(Array.from({length:width},slot));
 while(active()&&next<pages.length)fail(pages[next++],Error('병렬 슬롯 연결이 끊어졌습니다.'));
}
async function run(keys,batch,parallel=1,attachment=null){
 if(running||displayTask||exporting)return;
 const requested=entries.filter(e=>keys.includes(e.key)).sort((a,b)=>a.index-b.index);
 if(!requested.length){status(keys.length?'선택한 이미지를 찾지 못했습니다. 새로고침을 눌러주세요.':'번역할 이미지를 선택하세요.');return;}
 const paused=globalThis.__mangaPausedBatch;
 const sameBatch=paused&&paused.remaining.length>0&&paused.keys.length===keys.length&&paused.keys.every(key=>keys.includes(key));
 const selected=sameBatch?requested.filter(e=>paused.remaining.includes(e.key)):requested;
 globalThis.__mangaPausedBatch=null;running=true;stopped=false;displayPaused=false;clearTimeout(displayTimer);const batchIdentity=pageIdentity();
 const completed=new Set();let done=0,failed=0,interrupted='',displayEntry=null,displaying=0;
 const active=()=>!stopped&&!interrupted&&pageIdentity()===batchIdentity;
 let serverSummary='';
 const progress=(e,stage)=>{
  e.state=stage;
  if(!serverSummary)status(`${done}/${selected.length} 완료 · ${e.index+1}번 ${stage}`);
 };
 function summary(pages){
  const waiting=pages.filter(p=>p.stage==='upload').length;
  const saved=pages.filter(p=>p.stage==='done').length;
  const errors=pages.filter(p=>p.stage==='error').length;
  serverSummary=errors?`전송 대기 ${waiting}장 · 서버 저장 ${saved}/${pages.length}장`:
   `서버 접수 ${pages.length-waiting}/${pages.length}장 · 저장 ${saved}장`;
  if(errors)serverSummary+=` · 실패 ${errors}장`;
  const shown=pages.length-selected.length+done;
  if(saved>shown)serverSummary+=` · ${batch?'후처리':'화면 적용'} ${shown}장`;
  if(batch&&failed)serverSummary+=` · 재시도 ${failed}장`;
  status(serverSummary);
 }
 const fail=(e,error)=>{e.error=error.message;e.state='실패: '+error.message;failed++;batch?.failed(e,error.message);};
 async function submit(e,parallel){
  if(!active())return;
  const data=await readImage(e),deadline=Date.now()+900000;
  while(active()){
   try{
    e.pendingJob=(await rpc({type:'submit',...(parallel?{parallel:true}:{}),data,sourceURL:e.sourceURL||urlOf(e.img),page:e.index+1})).id;
    batch?.pending(e);
    return;
   }catch(error){
    if(!/서버 429:/.test(error.message)||Date.now()>deadline)throw error;
    e.state='서버 슬롯 대기';await sleep(parallel?500:1000);
   }
  }
 }
 async function finalize(e,parallel,version,prepareOnly=false){
  const completion=e.result.manualDraft?draftState(e.result):pendingTranslationState(e.result)||(e.result.ocrWarnings?.length?`완료 · 원문 확인 필요 ${e.result.ocrWarnings.length}곳`:e.result.nameWarnings?.length?'완료 · 명칭 확인 필요':e.result.regions.length?'완료':'글자 없음 · 원본 유지');
  const deadline=Date.now()+900000;
  displaying++;displayBusy=true;
  try{
   while(active()){
    const revision=displayRevision;
    try{
     if(!await applyEntryDisplay(e,active,stage=>progress(e,stage),parallel,prepareOnly)){
      if(Date.now()>deadline)throw Error('표시 적용 대기 시간 초과');
      continue;
     }
    }catch(error){
     if(!active())break;
     if(/서버 (409|429):/.test(error.message)&&Date.now()<deadline){
      progress(e,'번역 완료 · 서버 대기');displayMessage='현재 페이지 표시 적용을 위해 서버 작업이 끝나기를 기다립니다.';
      await sleep(1000);continue;
     }
     interrupted=error.message||'표시 적용 실패';displayEntry=e;e.state='번역 완료 · 표시 적용 대기';
     return;
    }
    if(!active())break;
    progress(e,'저장 중');
    const saved=await remember(e,!!batch,false,version);
    if(version&&typeof saved==='string')version=saved;
    if(!active())break;
    if(revision!==displayRevision)continue;
    e.state=completion;e.pendingJob=null;done++;completed.add(e.key);batch?.completed(e);
    return;
   }
   if(e.pendingJob)e.state='번역 완료 · 표시 적용 중지';
  }finally{
   displayBusy=--displaying>0;
   if(!displayBusy&&active())displayMessage=displaySummary();
  }
 }
 async function processPage(e,inOrder){
  const parallel=!!inOrder;
  let polling=false;
  try{
   e.error=null;
   if(!e.pendingJob&&!e.result&&e.job)e.pendingJob=e.job;
   if(!e.pendingJob){
    progress(e,e.result?'재번역 준비':'이미지 읽기');
    if(parallel)await inOrder(()=>submit(e,true));else await submit(e,false);
   }
   if(!active())return;
   // Resume translated pages in place, including a stop during preview or review.
   if(e.job!==e.pendingJob||!e.result||!hasPageImages(e)){
    const deadline=Date.now()+900000;
    polling=true;
    while(active()){
     const response=await rpc({type:'status',id:e.pendingJob});
     if(!active())return;
     if(response.status==='error'){polling=false;e.pendingJob=null;if(!e.result)e.job=null;throw Error(response.error);}
     if(response.status==='done'){
      polling=false;progress(e,'번역 완료 · 이미지 수신');
      await receivePage(e,e.pendingJob,response.result,active,batch);
      break;
     }
     const phases={queued:'대기열',loading_models:'모델 준비',detecting:'영역 탐지',detecting_dark_text:'검은 배경 글자 탐지',ocr:'글자 인식',translating:'번역'};
     progress(e,phases[response.status]||response.status);
     if(Date.now()>deadline)throw Error('처리 대기 시간 초과. 다시 실행하면 기존 작업을 확인합니다.');
     await sleep(parallel?500:1500);
    }
   }
   if(!active())return;
   if(e.pendingReview===e.pendingJob){
    if(parallel&&!batch){
     progress(e,'번역 미리보기');
     await overlay(e);
     if(!active())return;
    }
    await repairDialogue(e,true,parallel,active,stage=>progress(e,stage));
    if(!active())return;
    delete e.pendingReview;
    await remember(e);
   }
   if(active())await finalize(e,parallel);
  }catch(error){
   if(!active())return;
   fail(e,error);
   return !polling;
  }
 }
 async function preview(e,id,windowed){
  if(e.job===id&&hasPageImages(e))return;
  const response=await rpc({type:'status',id});
  if(!active()||response.status!=='done')return;
  await receivePage(e,id,response.result,active,batch,windowed);
  if(!active())return;
  delete e.pendingReview;
  await overlay(e);
 }
 async function complete(e,data,windowed){
  if(data.reviewOnly&&batch){
   e.result=data.result;
   if(e.cachedRestore)e.cachedRestore.result=data.result;
   await remember(e,false,true);
   if(!active())return;
   e.pendingJob=null;e.state='문맥 재번역 완료';
   done++;completed.add(e.key);batch.completed(e);
   batch.reviewed(e,data);
   return;
  }
  // On a background batch the controller has already saved the cleaned
  // page and restoration. Only the original is needed for typography and
  // extra masks. Load the other pixels on demand for preview or ZIP export.
  const prepareOnly=!!batch&&!batchPreviewVisible(e);
  if(prepareOnly){
   const uploaded=!hasMaskEdits(e.result)&&windowed?.take(data.job,data.result);
   const original=lightweightDisplay||!data.result.regions.length?undefined:
    uploaded||await rpc({type:'asset',id:data.job,name:'original.png'});
   if(!active())return;
   e.uploadSource=uploaded&&original?data.job:null;
   Object.assign(e,{job:data.job,result:data.result,original,cleaned:undefined,cachedRestore:null,
    presentationBase:null,savedRestorationChecked:false,bubbles:data.bubbles,restoration:undefined,
    restored:undefined,savedSoundPreview:false});
  }else if(e.job!==data.job||!hasPageImages(e)){
   await receivePage(e,data.job,data.result,active,batch,windowed);
   if(!active())return;
  }else{
   e.result=data.result;
   e.presentationBase=null;
  }
  delete e.pendingReview;
  if(data.bubbles)e.bubbles=data.bubbles;
  const mask=data.restoration;
  if(mask?.version===1&&mask.width===e.result.width&&mask.height===e.result.height&&
     Array.isArray(mask.regions)&&['restored-v1.png','restored-sfx-v1.png'].includes(mask.asset)){
   const restored=prepareOnly?undefined:await rpc({type:'asset',id:data.job,name:mask.asset});
   if(!active())return;
   e.restoration=mask;e.restored=restored;e.savedSoundPreview=false;
  }
  await finalize(e,true,data.version,prepareOnly);
  if(completed.has(e.key)){
   batch?.reviewed?.(e,data);
   if(prepareOnly){
    e.deferredPreview=true;
    if(!batch.afterZip&&!batchPreviewVisible(e)){
     tinyBalloonSources.delete(e.result);
     e.original=undefined;
    }
    showBatchPreviews();
   }
  }
 }
 try{
  const preferences=await rpc({type:'settings'}).catch(()=>null);
  if(active()&&preferences&&applyFontPreferences(preferences))setDisplayMode(displayMode,true);
  const capacity=batch?.capacity||await rpc({type:'parallelCapacity'}).catch(()=>null);
  const width=Math.max(1,Math.min(10,Math.floor(parallel),selected.length,Math.floor(capacity?.available)||1));
  if(active()&&(attachment||capacity?.serverQueue===1)){
   for(const e of selected)e.error=null;
   await serverChapter('translate',selected,parallel,batch,active,{
    remoteUpload:!!preferences?.server&&!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(preferences.server),
    snapshot:attachment,requested,progress,summary,fail,complete,preview:batch?null:preview,
    reuse(e){done++;completed.add(e.key);batch?.completed(e);}
   });
  }else if(width>1)await scheduleParallelPages(selected,width,active,processPage,fail);
  else for(const e of selected){if(!active())break;await processPage(e);}
  if(pageIdentity()!==batchIdentity)stopped=true;
  if(stopped||interrupted){
   const remaining=selected.filter(e=>!completed.has(e.key));
   displayEntry??=remaining.find(e=>e.pendingJob&&e.pendingJob===e.job&&e.result&&hasPageImages(e));
   if(interrupted){displayPaused=true;displayMessage='번역 결과 유지 · '+interrupted+' · 다시 적용으로 계속';}
   globalThis.__mangaPausedBatch={keys:[...keys],parallel,remaining:remaining.map(e=>e.key),phase:displayEntry?'display':'translation',reason:interrupted?'display-error':'stopped'};
  }
  status(`${stopped?'중지됨':interrupted?'표시 적용 대기':'처리 종료'} · ${done}장 완료 · ${failed}장 실패${interrupted?' · '+interrupted:''}`);
  return {stopped,interrupted,page:displayEntry?.index+1};
 }finally{displayBusy=false;running=false;queueDisplay();if(rebindPending)rebindKnownImages();}
}
const batchPageKey=e=>JSON.stringify([e.sourceURL,e.index]);

function batchPreviewVisible(e){
 if(!e.img?.isConnected||document.hidden||!document.hasFocus())return false;
 const box=e.img.getBoundingClientRect();
 return box.bottom>0&&box.top<innerHeight&&box.right>0&&box.left<innerWidth&&box.width>0&&box.height>0;
}
function showBatchPreviews(){
 if(!chapterBatch||chapterBatch.stop||exporting||document.hidden||!document.hasFocus())return;
 for(const entry of entries){
  if(!entry.deferredPreview||entry.previewing||entry.pendingJob||!batchPreviewVisible(entry))continue;
  entry.previewing=true;
  const job=entry.job;
  (async()=>{
   if(entry.restoration&&!entry.restored){
    const restored=await rpc({type:'asset',id:job,name:entry.restoration.asset});
    if(entry.job!==job||!entries.includes(entry))return;
    entry.restored=restored;
   }
   await overlay(entry);
   if(entry.job===job&&hasPageImages(entry))entry.deferredPreview=false;
  })().catch(error=>{entry.state='서버 저장 완료 · 미리보기 실패 · '+error.message;})
    .finally(()=>{entry.previewing=false;});
 }
}
addEventListener('focus',showBatchPreviews);
document.addEventListener('visibilitychange',showBatchPreviews);
document.addEventListener('scroll',showBatchPreviews,{passive:true,capture:true});

// Some readers omit failed or late images from the DOM. For a fully saved
// batch we can restore gaps by job ID, only when the visible sources still
// form an ordered subsequence. The worker also checks the saved signatures.
async function recoverBatchPages(batch,handle){
 if(!handle||reader||!handle.pages?.some(n=>n>entries.length))return;
 const saved=await rpc({type:'chapterStatus',mode:'translate',id:handle.id,batch:true});
 if(batch.stop||batch.identity!==pageIdentity())return;
 const pages=saved?.pages;
 const missing=()=>Error(`서버에 저장된 페이지와 현재 회차가 다릅니다. 서버 ${handle.pages.length}장 · 화면 ${entries.length}장. 원본을 다시 불러온 뒤 재시도하세요.`);
 if(saved?.id!==handle.id||saved.state!=='done'||pages?.length!==handle.pages.length||
    !pages.every((p,i)=>p.page===i+1&&p.stage==='done'&&p.page===handle.pages[i]))throw missing();
 const byJob=new Map((pageCache||[]).map(item=>[item.id,item]));
 const seen=new Set();
 let next=0;
 const aligned=pages.map(p=>{
  const item=byJob.get(p.job);
  if(!item?.sourceURL||!item.result||seen.has(item.sourceURL))throw missing();
  seen.add(item.sourceURL);
  const current=entries[next];
  if(current?.sourceURL===item.sourceURL){
   if(current.job&&current.job!==p.job)throw missing();
   next++;
   return current;
  }
  return {key:item.key||p.job,sourceURL:item.sourceURL,job:p.job,result:item.result,bubbles:item.bubbles,
   cachedRestore:item,state:'서버 저장본으로 이어서 처리'};
 });
 if(next!==entries.length)throw missing();
 entries=aligned;
 entries.forEach((e,i)=>{e.index=i;});
 batch.total=entries.length;
}
function chapterBatchStatus(batch){
 return {ok:true,runId:batch.id,serverRun:batch.serverRun,pageURL:batch.identity,phase:batch.phase,message:batch.message||message,total:batch.total,needsForeground:!!reader&&document.hidden,
  completed:batch.completed.size,contextCounts:batch.contextCounts,combinedReview:batch.combinedReview,skipped:batch.skipped,completedKeys:[...batch.completed],
  reviewOnlyKeys:batch.reviewOnlyKeys&&[...batch.reviewOnlyKeys],
  failures:[...batch.failures.values()],pages:batch.pages,pendingJobs:Object.fromEntries(batch.pendingJobs)};
}
function startChapterBatchTask(batch,task){
 task().catch(error=>{
  batch.phase=batch.stop?'paused':'error';
  batch.message=error.message;
 });
}
function chapterBatchCommand(m){
 if(m.action==='prepare'){
  if(running||displayTask||entries.some(e=>e.restoring)||exporting||editOpening||entries.some(e=>e.applyingEdit)||['preparing','translating','covering','reviewing'].includes(chapterBatch?.phase))
   throw Error('이 탭에서 진행 중인 작업이 있습니다.');
  const batch=chapterBatch={id:m.runId,identity:pageIdentity(),phase:'preparing',total:0,skipped:0,completed:new Set(),failures:new Map(),pendingJobs:new Map(),stop:false};
  startChapterBatchTask(batch,async()=>{
   running=true;stopped=false;
   try{
    const settings=await rpc({type:'settings',chapters:true,batch:true});
    batch.chapters=settings.chapters||[];
    batch.target=settings.target;
    const deadline=Date.now()+20000;
    while(!batch.stop&&batch.identity===pageIdentity()){
     await scan({loading:true,settings});
     if(entries.length||reader||Date.now()>=deadline)break;
     status('회차의 만화 이미지가 나타나기를 기다리는 중');
     await sleep(500);
    }
   }finally{running=false;}
   if(!batch.stop&&batch.identity===pageIdentity()){
    const failures=await preload(true);
    for(const failure of failures||[])batch.failures.set(failure.page,failure);
   }
   if(batch.stop){batch.phase='paused';return;}
   if(batch.identity!==pageIdentity())throw Error('페이지 수집 중 회차가 바뀌었습니다.');
   batch.total=entries.length;
   if(m.includePages)batch.pages=entries.map(e=>!e.readerPage&&/^https?:/.test(e.sourceURL||'')?e.sourceURL:null);
   if(!batch.total)throw Error('만화 페이지를 찾지 못했습니다. 회차 주소와 열람 상태를 확인하세요.');
   batch.phase='ready';
   batch.message=`${batch.total}장 수집 · ${batch.failures.size}장 읽기 실패`;
  });
  return chapterBatchStatus(batch);
 }
 const batch=chapterBatch;
 if(!batch||batch.id!==m.runId)throw Error('일괄 작업과 회차 탭의 연결이 끊겼습니다.');
 if(m.action==='stop'){
  batch.stop=true;
  pauseServerChapter();
  if(['preparing','translating','covering','reviewing'].includes(batch.phase)){stopped=true;clearTimeout(displayTimer);}
  if(batch.phase==='ready')batch.phase='paused';
 }
 if(m.action==='translate'){
  if(batch.phase!=='ready'||batch.identity!==pageIdentity())throw Error('번역할 회차 목록을 다시 수집하세요.');
  batch.phase='translating';batch.message='';batch.failures.clear();
  startChapterBatchTask(batch,async()=>{
   const skip=new Set(m.skipKeys||[]);
   const stored=batch.chapters.find(run=>run.mode==='translate'&&(!m.serverRun||m.serverRun===run.id));
   await recoverBatchPages(batch,stored);
   if(batch.stop){batch.phase='paused';return;}
   if(batch.identity!==pageIdentity())throw Error('이어서 처리할 회차가 바뀌었습니다.');
   const queued=new Set(stored?.pages);
   const capacity=await rpc({type:'parallelCapacity'}).catch(()=>null);
   batch.combinedReview=!!(m.afterContext&&batch.target==='Korean'&&capacity?.serverQueue===1);
   if(batch.combinedReview){
    batch.contextCounts={applied:0,pending:0};
    batch.reviewOnlyKeys=new Set();
   }
   const reviewOnly=new Set();
   const keys=[];
   for(const e of entries){
    const page=batchPageKey(e);
    if(skip.has(page))continue;
    const job=m.resumeJobs?.[page];
    if(typeof job==='string'&&/^[a-f0-9-]{36}$/i.test(job))e.pendingJob=job;
    if(batch.combinedReview&&stored?.reviewOnly?.includes(e.index+1)){
     reviewOnly.add(e.key);
    }else if(e.pendingJob){
     batch.pendingJobs.set(page,e.pendingJob);
    }else if(!queued.has(e.index+1)&&!m.overwrite&&e.result&&(e.result.manualDraft?e.result.regions.some(r=>r.translation?.trim()):!pendingTranslationState(e.result))){
     if(!batch.combinedReview||!e.job||!e.result.regions.some(r=>r.text?.trim()&&r.translation?.trim())){
      batch.skipped++;continue;
     }
     reviewOnly.add(e.key);
    }
    keys.push(e.key);
   }
   if(!keys.length){batch.phase='done';batch.message='번역할 새 페이지가 없습니다.';return;}
   const result=await run(keys,{
    capacity,reviewOnly,afterContext:batch.combinedReview,afterZip:m.afterZip,
    reviewed:(e,data)=>{
     if(!batch.combinedReview)return;
     if(data.reviewOnly)batch.reviewOnlyKeys.add(batchPageKey(e));
     batch.contextCounts.applied+=data.applied||0;
     batch.contextCounts.pending+=data.suggestions?.length||0;
    },
    resumeID:m.serverRun||stored?.id,started:id=>{batch.serverRun=id;},
    pending:e=>batch.pendingJobs.set(batchPageKey(e),e.pendingJob),
    completed:e=>{
     const key=batchPageKey(e);batch.pendingJobs.delete(key);
     const partial=pendingTranslationState(e.result);
     if(partial)batch.failures.set(e.index+1,{page:e.index+1,error:partial});
     else batch.completed.add(key);
    },
    failed:(e,error)=>{
     const key=batchPageKey(e);
     if(!e.pendingJob)batch.pendingJobs.delete(key);
     batch.failures.set(e.index+1,{page:e.index+1,error});
    },
   },m.parallel||1);
   if(!result)throw Error('페이지 번역을 시작하지 못했습니다.');
   if(result.interrupted){
    batch.failures.set(result.page,{page:result.page,error:result.interrupted});
    batch.message=result.interrupted;
   }else if(batch.failures.size){
    batch.message=`${batch.completed.size}장 처리 완료 · ${batch.failures.size}장 재시도 필요`;
   }
   batch.phase=batch.stop||result.stopped?'paused':result.interrupted||batch.failures.size?'error':'done';
  });
 }
 if(m.action==='context'){
  if(!['ready','done'].includes(batch.phase)||batch.identity!==pageIdentity())throw Error('재번역할 회차 목록을 다시 수집하세요.');
  batch.phase='reviewing';batch.serverRun=undefined;batch.message='';batch.contextCounts={applied:0,pending:0};batch.failures.clear();batch.completed.clear();
  startChapterBatchTask(batch,async()=>{
   const result=await reviewContext([],false,{
    resumeID:m.serverRun||batch.chapters.find(run=>run.mode==='context')?.id,started:id=>{batch.serverRun=id;},
    skip:new Set(m.skipKeys||[]),
    skipEmpty:m.skipEmpty===true,
    completed:(entry,applied,pending)=>{
     batch.completed.add(batchPageKey(entry));
     batch.contextCounts.applied+=applied;
     batch.contextCounts.pending+=pending;
    },
    failed:(entry,error)=>batch.failures.set(entry.index+1,{page:entry.index+1,error}),
   },m.parallel||1);
   if(result.changedPage)throw Error('문맥 재번역 중 회차가 바뀌었습니다.');
   batch.phase=batch.stop||result.stopped?'paused':result.failed?'error':'done';
  });
 }
 if(m.action==='cover'){
  if(!['ready','done','error'].includes(batch.phase)||!batch.total||batch.identity!==pageIdentity())throw Error('검사할 회차 목록을 다시 수집하세요.');
  if(!['chest','groin','intimate','body','torso'].includes(m.mode))throw Error('가림 범위를 다시 선택하세요.');
  const priorPhase=batch.phase;
  const appearance=MangaRender.coverAppearance({block:m.block});
  batch.phase='covering';batch.message='';
  status('모자이크 검사 준비 중');
  startChapterBatchTask(batch,async()=>{
   await chrome.storage.local.set({[coverKey(batch.identity)]:m.mode,[coverAppearanceKey(batch.identity)]:appearance});
   if(!batch.stop&&batch.identity===pageIdentity()){
    setCover(m.mode,appearance);
    await inspectChapter(batch);
   }
   if(batch.identity!==pageIdentity())throw Error('가림 검사 중 회차가 바뀌었습니다.');
   batch.phase=batch.stop?'paused':priorPhase==='error'?'error':'done';
  });
 }
 return chapterBatchStatus(batch);
}
new ResizeObserver(()=>entries.forEach(place)).observe(document.body);
document.addEventListener('load',ev=>{if(ev.target instanceof HTMLImageElement){entries.forEach(place);if(isKnownImage(ev.target)&&!entries.some(e=>e.img===ev.target&&e.sourceURL===urlOf(ev.target)))rebindKnownImages();}},true);
document.addEventListener('scroll',()=>{if(reader)entries.forEach(place);},{passive:true,capture:true});
addEventListener('resize',()=>entries.forEach(place));addEventListener('scroll',()=>entries.forEach(place),{passive:true});
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(m.type==='chapterBatch'){
  try{reply(chapterBatchCommand(m));}catch(error){reply({error:error.message});}
  return;
 }
 if(m.type==='jobsRemoved'){
  const ids=new Set(m.ids||[]);pageCache=(pageCache||[]).filter(x=>!m.all&&!ids.has(x.id));
  for(const e of entries)if(m.all||ids.has(e.job)||ids.has(e.pendingJob)){stopped=true;displayPaused=true;e.overlay?.remove();e.overlay=null;e.result=null;e.job=null;e.pendingJob=null;e.cachedRestore=null;e.restoration=null;e.savedSoundPreview=false;e.savedRestorationChecked=false;e.bubbles=null;e.original=null;e.cleaned=null;e.restored=null;e.baseResult=null;e.renderEpoch=(e.renderEpoch||0)+1;e.state='작업 데이터 삭제됨';}
  reply({ok:true});return false;
 }

 if(m.type==='control'){
  (async()=>{
   if(m.action==='readerMode'){
    if(!readerModes.includes(m.mode))throw Error('지원하지 않는 뷰어입니다.');
    if(readerChanging||running||exporting||displayBusy||displayTask||coverScanning||editOpening||reconnecting||entries.some(e=>e.applyingEdit||e.restoring)||['preparing','translating','covering','reviewing'].includes(chapterBatch?.phase))throw Error('진행 중인 작업이 끝난 뒤 뷰어를 변경하세요.');
    readerChanging=true;
    try{
     const key=readerStorageKey();
     if(m.mode==='auto')await chrome.storage.local.remove(key);
     else await chrome.storage.local.set({[key]:m.mode});
     return await scan();
    }finally{readerChanging=false;}
   }
   if(pageIdentity()!==scannedURL&&!running)await scan();
   if(m.action==='scan'||(m.action==='status'&&!running&&!readerChanging&&!readerError&&!entries.length))await scan();
   if(m.action==='status'&&!running)for(const e of entries)restoreVisibleEntry(e);
   if(m.action==='status')queueDisplay();
   if(m.action==='coverMode'){
    if(running||exporting)throw Error('진행 중인 작업이 끝난 뒤 바꾸세요.');
    const mode=normalizedCover(m.mode);await chrome.storage.local.set({[coverKey(pageIdentity())]:mode});setCover(mode);
   }
   if(m.action==='coverAppearance'){
    if(running||exporting)throw Error('진행 중인 작업이 끝난 뒤 바꾸세요.');
    const identity=pageIdentity();
    if(identity!==m.pageIdentity||identity!==coverIdentity)throw Error('회차가 바뀌었습니다. 다시 선택하세요.');
    const appearance=MangaRender.coverAppearance(m.appearance);
    if(!sameCoverAppearance(appearance,coverAppearance)){
     await chrome.storage.local.set({[coverAppearanceKey(identity)]:appearance});
     if(identity===pageIdentity())setCover(coverMode,appearance);
    }
   }
   if(m.action==='coverScan'&&!coverScanning){coverScanning=true;inspectChapter().catch(error=>status(error.message)).finally(()=>{coverScanning=false;queueDisplay();});}
   if(m.action==='displayMode'){
    if(exporting)throw Error('저장이 끝난 뒤 표시 방식을 바꾸세요.');
    const mode=await rpc({type:'displayMode',mode:m.mode});setDisplayMode(mode);queueDisplay();
   }
   if(m.action==='outsideTextMode'){
    if(exporting)throw Error('저장이 끝난 뒤 표시 방식을 바꾸세요.');
    const mode=await rpc({type:'outsideTextMode',mode:m.mode});setDisplayModes(displayMode,mode);queueDisplay();
   }
   if(m.action==='soundEffectRestoration'){
    if(exporting)throw Error('저장이 끝난 뒤 표시 방식을 바꾸세요.');
    const sounds=await rpc({type:'soundEffectRestoration',enabled:m.enabled});
    setDisplayModes(displayMode,outsideTextMode,false,lightweightDisplay,forceTooltipRestoration,sounds);
   }
   if(m.action==='forceTooltipRestoration'){
    if(exporting)throw Error('저장이 끝난 뒤 표시 방식을 바꾸세요.');
    const force=await rpc({type:'forceTooltipRestoration',enabled:m.enabled});setDisplayModes(displayMode,outsideTextMode,false,lightweightDisplay,force);queueDisplay();
   }
   if(m.action==='lightweightDisplay'){
    if(exporting)throw Error('저장이 끝난 뒤 표시 방식을 바꾸세요.');
    const light=await rpc({type:'lightweightDisplay',enabled:m.enabled});setDisplayModes(displayMode,outsideTextMode,false,light);queueDisplay();
   }
   if(m.action==='displayRetry')setDisplayMode(displayMode,true);
   if((editOpening||entries.some(e=>e.applyingEdit))&&['run','preload','edit','export','exportStart','namesCorrect','namesUndo','contextReview','contextAccept'].includes(m.action))throw Error('편집 화면을 준비하고 있습니다.');
   if(['run','preload','edit','export','exportStart','namesCorrect','namesUndo','contextReview','contextAccept'].includes(m.action)&&(displayBusy||displayTask))throw Error('표시 적용이 끝난 뒤 실행하세요.');
   if(m.action==='nameRegions')return {regions:entries.flatMap(entry=>entry.result?(entry.result.regions||[]).filter(region=>region.text?.trim()&&region.text.length<=100).map(region=>({id:entry.job,region:region.id,page:entry.index+1,text:region.text,type:region.type})):[])};
   if(m.action==='contextReview')reviewContext(m.keys||[],m.namesOnly===true,null,m.parallel).catch(error=>{nameMessage=error.message;status(error.message);});
   if(m.action==='contextSuggestions')return contextSuggestions.filter(p=>p.identity===pageIdentity()).map(p=>({id:p.job+':'+p.change.id,page:p.page,...p.change,key:p.job+':'+p.change.id}));
   if(m.action==='contextAccept')await acceptContext(m.keys||[]);
   if(m.action==='namesCorrect'||m.action==='namesUndo')correctNames(m.action==='namesUndo',m.scope).catch(error=>{nameMessage=error.message;status(error.message);});
   if(m.action==='preload'&&!readerError)preload().catch(e=>status(e.message));
   if(m.action==='run'){displayPaused=false;run(m.keys||[],undefined,m.parallel).catch(e=>status(e.message));}
   if(m.action==='stop'){stopped=true;pauseServerChapter();displayPaused=true;clearTimeout(displayTimer);displayMessage='표시 적용 중지 · 다시 적용으로 계속';status('중지 요청됨 · 현재 서버 작업은 보존합니다.');}
   if(m.action==='toggle'){showOriginal=!showOriginal;for(const e of entries){if(hasCover(e)&&hasPageImages(e))overlay(e).catch(error=>status(error.message));else place(e);}}
   if(m.action==='locate'){
    const e=entries.find(e=>e.key===m.key)||entries.find(e=>!e.readerPage&&m.sourceURL&&urlOf(e.img)===m.sourceURL);
    if(!e)throw Error('해당 이미지를 찾지 못했습니다. 새로고침을 눌러주세요.');
    if(e.readerPage){await reader.locate(e.readerPage);place(e);status(`${e.index+1}번 페이지로 이동했습니다.`);return snapshot();}
    if(!e.img.isConnected){const replacement=[...document.images].find(img=>urlOf(img)===urlOf(e.img));if(!replacement)throw Error('페이지에서 이미지가 변경되었습니다. 새로고침을 눌러주세요.');e.img=replacement;}
    e.img.loading='eager';const margin=e.img.style.scrollMarginTop;e.img.style.scrollMarginTop='80px';
    e.img.scrollIntoView({block:'start',behavior:'instant'});requestAnimationFrame(()=>{e.img.style.scrollMarginTop=margin;place(e);});
    const el=showOriginal?e.img:(e.overlay||e.img);const old=el.style.outline;el.style.outline='5px solid #f08a24';setTimeout(()=>el.style.outline=old,2200);
    status(`${e.index+1}번 이미지로 이동했습니다.`);
   }
   if(m.action==='exportStart'){
    if(running||exporting)throw Error('진행 중인 작업이 끝난 뒤 저장하세요.');
    const identity=pageIdentity();
    if(m.pageIdentity&&m.pageIdentity!==identity)throw Error('만화 페이지가 바뀌었습니다. 새로고침 후 다시 선택하세요.');
    const state=snapshot();
    exportPosition={reader,position:reader?.position(),identity,id:m.exportId,coverMode,coverAppearance,coverImageData};
    exporting=true;
    return state;
   }
   if(m.action==='exportEnd'){
    const saved=exportPosition;
    if(!saved||saved.id!==m.exportId)return snapshot();
    try{if(saved.reader&&saved.identity===pageIdentity())await saved.reader.restore(saved.position);}
    finally{
     exportPosition=null;exporting=false;
     if(pendingFontPreferences){const pending=pendingFontPreferences;pendingFontPreferences=undefined;if(applyFontPreferences(pending))setDisplayMode(displayMode,true);}
     if(pendingDisplayMode!==undefined){const pending=pendingDisplayMode;pendingDisplayMode=undefined;setDisplayModes(pending.mode,pending.outside,false,pending.light,pending.force,pending.sounds);}
     queueDisplay();
    }
    return snapshot();
   }
   if(m.action==='export'){
    if(running)throw Error('작업이 끝난 뒤 저장하세요.');
    const originalExport=()=>m.exportId&&exportPosition?.id===m.exportId&&exportPosition.identity===pageIdentity();
    if((m.originalOnly||m.exportId)&&!originalExport())throw Error('만화 페이지가 바뀌었습니다. 새로고침 후 다시 선택하세요.');
    const entry=entries.find(e=>e.key===m.key);if(!entry)throw Error('목록의 이미지를 찾지 못했습니다.');
    const batchExport=!!chapterBatch&&originalExport();
    // Load only the current page and keep the retained chapter metadata small.
    const e=batchExport?{...entry}:entry;
    const original=e.original||(batchExport&&e.result&&e.job?await rpc({type:'asset',id:e.job,name:'original.png'}):await readImage(e,false));let data=original,kind='original',warning='';
    if(m.originalOnly){
     if(!originalExport()||!entries.includes(e))throw Error('만화 페이지가 바뀌었습니다. 새로고침 후 다시 선택하세요.');
     return {data,kind};
    }
    const exportCover=exportPosition||{coverMode,coverAppearance,coverImageData};
    const hasExportCover=e.result&&MangaRender.hasExposureCover(e.result,exportCover.coverMode);
    if(exportCover.coverMode==='torso'&&(!e.result||!MangaRender.validTorsoMask(e.result.torsoMask,e.result)||e.result.torsoMask.review))warning='몸통 가림 확인 필요';
    const hasText=e.result?.regions.some(row=>!batchExport||row.translation?.trim());
    if(e.result&&(!e.error&&hasText||hasExportCover)){try{
     const cleaned=e.cleaned||deferredCleaned(e.job);
     if(batchExport&&!e.restored){
      const current=()=>originalExport()&&!chapterBatch.stop&&entries.includes(entry)&&entry.result===e.result;
      const background=await loadSavedBackground(e.job,e.result,current,!lightweightDisplay&&needsDialogueRestoration(e));
      if(!current())throw Error('회차 저장이 중단되었습니다.');
      e.savedRestorationChecked=e.result.regions.some(hasSavedSharedRestoration);
      if(background){e.restoration=background.mask;e.restored=background.restored;}
     }
     await prepareTinyBalloons(e,original);
     await globalThis.MangaFonts?.ensure(e.result,lightweightDisplay);
     const canvas=document.createElement('canvas');
     const image=coverUsesImage(exportCover.coverAppearance)?await MangaRender.loadCoverImage(exportCover.coverImageData):undefined;
     await MangaRender.render(canvas,presentation(e),original,cleaned,e.restored,exportCover.coverMode,undefined,undefined,exportCover.coverAppearance,image);
     data=canvas.toDataURL('image/png');kind='translated';
    }catch(error){if(hasExportCover)throw error;warning=[warning,'번역 이미지 렌더링 실패 · 원본 저장: '+error.message].filter(Boolean).join(' · ');}}
    return {data,kind,warning,state:e.state};
   }
   if(m.action==='edit')await openEditor(m.key);
   const state=snapshot();
   if(m.action==='status'&&m.followPage===true)state.currentPageKey=currentPageKey();
   return state;
  })().then(reply,e=>reply({error:e.message}));return true;
 }
 if(m.type==='getEditAsset'){
  // Only immutable inputs from this exact live page. Restoration can change under the same job ID.
  const e=entries.find(entry=>entry.key===m.key&&entry.job===m.id);
  const data=m.name==='original.png'?e?.original:m.name==='cleaned.png'?(e?.cleaned?.cached??e?.cleaned):null;
  if(e?.result&&!e.applyingEdit&&!e.pendingJob&&pageIdentity()===scannedURL&&
     typeof data==='string'&&data.length<=12*1024*1024&&(data.startsWith('data:image/png;base64,')||
      m.name==='cleaned.png'&&data.startsWith('data:application/vnd.manga.cleaned-delta;base64,')))reply({data});
  else reply(null);
  return;
 }
 if(m.type==='getEditState'){
  const e=entries.find(e=>e.key===m.key&&e.job===m.id);
  if(!e?.result||e.applyingEdit||pageIdentity()!==scannedURL){reply({error:'원본 페이지 연결이 변경되었거나 편집을 적용 중입니다.'});return;}
  reply({coverMode,coverIdentity,pageURL:location.href,result:presentation(e),baseResult:e.result,geometry:e.bubbles,restoration:e.restoration,displayMode:lightweightDisplay?'auto':displayMode,outsideTextMode:lightweightDisplay?'tooltip':outsideTextMode,forceTooltipRestoration,lightweightDisplay,soundEffectRestoration});return;
 }
 if(m.type==='applyEdited'){
  const e=entries.find(e=>e.key===m.key);
  if(!e){reply({error:'페이지를 다시 열어 원본 이미지 연결이 끊어졌습니다.'});return;}
  if(e.applyingEdit||pageIdentity()!==scannedURL){reply({error:'다른 편집을 적용 중이거나 원본 페이지가 바뀌었습니다. 잠시 후 다시 시도하세요.'});return;}
  if(m.id&&e.job!==m.id){reply({error:'편집을 연 뒤 페이지가 재번역되었습니다. 새 결과에서 편집을 다시 여세요.'});return;}
  const before={result:e.result,state:e.state,restoration:e.restoration,restored:e.restored,savedSoundPreview:e.savedSoundPreview};
  const job=e.job;
  e.applyingEdit=true;e.result=m.result;
  if(e.result.manualDraft){e.state=draftState(e.result);e.error=null;}
  (async()=>{
   try{
    const soundEdits=e.result.regions.filter(row=>hasSavedSharedRestoration(row)&&row.restorationMask?.scope==='sound-effect');
    if(soundEdits.some(row=>!e.restored||!matchesSavedMask(e.restoration,row))){
     const current=()=>entries.includes(e)&&e.job===job&&e.result===m.result&&pageIdentity()===scannedURL;
     const background=await loadSavedBackground(job,e.result,current);
     if(!current()||!background||soundEdits.some(row=>!matchesSavedMask(background.mask,row)))throw Error('저장된 효과음 복원 이미지를 불러오지 못했습니다.');
     e.restoration=background.mask;e.restored=background.restored;e.savedSoundPreview=background.soundPreview;
    }
    await overlay(e);
    await remember(e,true);
    const view={result:presentation(e),baseResult:e.result,geometry:e.bubbles,restoration:e.restoration,
     displayMode:lightweightDisplay?'auto':displayMode,outsideTextMode:lightweightDisplay?'tooltip':outsideTextMode,
     forceTooltipRestoration,lightweightDisplay,soundEffectRestoration};
    reply(view);
   }catch(error){
    if(e.job===job&&e.result===m.result){Object.assign(e,before);overlay(e).catch(()=>{});}
    reply({error:error.message});
   }finally{e.applyingEdit=false;queueDisplay();}
  })();return true;
 }
 if(m.type==='libraryNamesApplied'){
  const e=entries.find(entry=>entry.job===m.id);
  if(!e?.result||running||e.applyingEdit){reply({ok:false});return;}
  const result=structuredClone(e.result);
  let changed=false;
  for(const c of m.changes){
   const r=result.regions.find(row=>row.id===c.id);
   if(!r||r.text!==c.text||r.translation!==c.before||r.manual||r.textEdited||r.manualRecognition)continue;
   const before=r.nameEdit?.work===m.work&&r.nameEdit.after===c.before?r.nameEdit.before:c.before;
   r.translation=c.after;r.nameEdit={work:m.work,revision:m.revision,before,after:c.after};
   changed=true;
  }
  if(changed){e.result=result;overlay(e).then(()=>{e.state='명칭 통일 완료';reply({ok:true});}).catch(error=>reply({error:error.message}));return true;}
  reply({ok:false});return;
 }
 if(m.type==='namesApplied'){const entry=entries.find(entry=>entry.job===m.id&&entry.sourceURL===m.sourceURL);if(entry&&!running&&JSON.stringify(entry.result)===JSON.stringify(m.before)){const before=entry.result;entry.result=m.result;overlay(entry).then(()=>{entry.state='명칭 통일 완료';queueDisplay();reply({ok:true});}).catch(error=>{entry.result=before;overlay(entry).catch(()=>{});reply({error:error.message});});return true;}reply({ok:false});}
});
})();
