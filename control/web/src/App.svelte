<script>
 import ActionDialog from "./ActionDialog.svelte";
 import {onMount} from 'svelte';
 import DialogueStyles from './DialogueStyles.svelte';
 import UsageNotes from './UsageNotes.svelte';
 import Fonts from './Fonts.svelte';
 import TranslationProvider from './TranslationProvider.svelte';
 import {translationProviderNames} from './translationProviders.js';
 import Icon from './Icon.svelte';
 import InfoPopover from './InfoPopover.svelte';
 import Library from './Library.svelte';
 import OverviewHardware from './OverviewHardware.svelte';
 import Covers from './Covers.svelte';
 import Devices from './Devices.svelte';
 import {updateLabel} from './update-label.js';
 const startQuery=new URLSearchParams(location.search);
 let state=$state(null),view=$state(startQuery.get('view')==='covers'?'covers':'overview'),error=$state(''),notice=$state(''),offline=$state(false),quitting=$state(false);
 let linkedCover=$state(startQuery.get('cover')||'');
 let mobileMenuOpen=$state(false),sidebar,mobileMenuButton;
 function coverAddress(id=''){
  const url=new URL(location.href);
  if(view==='covers')url.searchParams.set('view','covers');else url.searchParams.delete('view');
  if(view==='covers'&&id)url.searchParams.set('cover',id);else url.searchParams.delete('cover');
  history.replaceState(history.state,'',url);
 }
 function dismissMobileMenu(event){
  if(mobileMenuOpen&&!sidebar?.contains(event.target))mobileMenuOpen=false;
 }
 function closeMobileMenuOnEscape(event){
  if(!mobileMenuOpen||event.key!=='Escape'||!sidebar?.contains(event.target))return;
  mobileMenuOpen=false;
  mobileMenuButton?.focus();
 }
 function showView(next){if(next!==view)providerDraft=null;
  if(mobileMenuOpen){
   mobileMenuOpen=false;
   if(view!==next)window.scrollTo(0,0);
   mobileMenuButton?.focus({preventScroll:true});
  }
  if(view==='covers'&&next==='covers')return;
  const coversChanged=view==='covers'||next==='covers';
  view=next;error='';notice='';
  if(coversChanged){linkedCover='';coverAddress();}
  if(next==='jobs')loadJobs(0);
 }
 let extension=$state({installed:false,connected:false}),probing=$state(false),acting=$state(false),logTab=$state('control'),logText=$state('기록을 불러오는 중…');
 let draftRestoration=$state('onnx'),draftLLM=$state('cpu'),draftLayout=$state('cpu'),draftOCR=$state('cpu'),draftGPU=$state('');
 let importSource=$state(''),importJobs=$state('all'),importPreview=$state(null);
 let jobList=$state(null),jobLoading=$state(false),jobQuery=$state(''),jobFilter=$state(''),jobOffset=$state(0),jobSelection=$state([]),jobConfirm=$state(''),jobDays=$state(0),cacheStats=$state(null);
 let appUpdate=$state(null),updateResult=$state(null),restartExpected=$state(false);
 let draftThreads=$state(0),draftAuto=$state(false),draftLoaded=false,lastSettings='',deleteID=$state('');
 const modelGroups=[['layout','말풍선·글자 탐지'],['ocr','글자 인식 (OCR)'],['translation','대사 번역 (언어모델)'],['restoration','배경 이미지 복원'],['exposure','노출 가림']];
 const isBaberu=model=>model?.backend?.startsWith('baberu-');
 const incompatible=model=>model.group==='ocr'&&((model.backend==='litert'&&state?.settings.ocrExecution&&state.settings.ocrExecution!=='cpu')||(isBaberu(model)&&state?.settings.ocrExecution==='directml'));
 const engineLabel=model=>model.selected&&model.group==='ocr'&&state?.settings?.pageOCR==='tensorrt'?'TensorRT FP32 · 페이지 및 편집 OCR':model.backend==='libtorch'?'LibTorch · CUDA':isBaberu(model)?`ONNX Runtime · ${model.backend==='baberu-int4'?'INT4':'FP16'} 인코더 / INT8 디코더`:['onnx-v2-kv','onnx-v27-kv'].includes(model.backend)?'ONNX Runtime · FP32 + KV 캐시':'LiteRT · KV 캐시';
 const tensorRTProvider=$derived(state?.runtimes?.some(r=>r.id==='ort-directml')?'directml':'cuda');
 const canUseTensorRT=$derived((external||draftLLM==='cuda')&&!!state?.tensorRTOCRGPUs?.includes(draftGPU));
 function saveExecution(){
  const pageOCR=draftOCR==='tensorrt'?'tensorrt':'';
  const settings={...state.settings,restorationBackend:draftRestoration,llmExecution:draftLLM,layoutExecution:draftLayout,ocrExecution:pageOCR?tensorRTProvider:draftOCR,pageOCR,gpu:draftGPU,autoStart:draftAuto,threads:Number(draftThreads),threadsAuto:Number(draftThreads)===0};
  const executionKeys=['restorationBackend','llmExecution','layoutExecution','ocrExecution','pageOCR','gpu'];
  if(executionKeys.some(key=>(settings[key]||'')!==(state.settings[key]||(key==='restorationBackend'?'onnx':''))))settings.profile='custom';
  return act('settings',settings);
 }
 let providerDraft=$state(null);
 const provider=$derived(state?.translation?.provider||'local');
 const external=$derived(provider!=='local'&&Object.hasOwn(translationProviderNames,provider));
 const profileUsage=$derived(state?.translation?.profiles?.[provider]);
 const providerName=$derived(profileUsage?.name || translationProviderNames[provider]);
 const count=value=>(value??0).toLocaleString('ko-KR');
 const usage=$derived(`요청 ${count(profileUsage?.requests)}회 · 입력 ${count(profileUsage?.inputTokens)} / 출력 ${count(profileUsage?.outputTokens)} 토큰`);
 const chosen=()=>Boolean(state?.settings.layout&&state?.settings.ocr&&(external?profileUsage?.model:state.settings.model));
 const dataLocked=()=>acting||state?.busy||quitting||['starting','stopping'].includes(state?.phase);
 const locked=()=>acting||state?.busy||running()||quitting;
 const selectedName=group=>group==='translation'&&external?`${providerName} · ${profileUsage?.model||'모델 미선택'}`:
  group==='exposure'?(state?.models?.some(m=>m.group===group&&m.installed)?'설치됨':'선택 다운로드'):group==='restoration'?(state?.settings?.restorationBackend==='libtorch'?'LibTorch CUDA · API 시작 시 상주 로딩':state?.models?.some(m=>m.id==='manga-lama'&&m.installed)?'설치됨 · 복원 사용 가능':'선택 기능 · 복원하려면 다운로드하세요'):state?.models?.find(m=>m.group===group&&m.selected)?.name||'모델을 선택하세요';
 const remoteServer=!['localhost','127.0.0.1','[::1]'].includes(location.hostname);
 const menuGroups=[
  ['개요','blue',[['overview','grid','개요']]],
  ['번역 작업','violet',[
   ['library','library','번역 서재'],
   ['covers','image','표지·타이틀'],
   ['speech','bubble','작품 말투'],
   ['usage','book','용법 메모'],
  ]],
  ['설치·연결','teal',[
   ['setup','download','설치 관리'],
   ['extension','chrome','크롬 확장'],
   ['devices','link','기기 연결'],
  ]],
  ['데이터·기록','amber',[
   ['jobs','database','작업 데이터'],
   ['logs','activity','실행 기록'],
  ]],
 ];
 const menus=menuGroups.flatMap(([, ,items])=>items);
 const groupIcons={application:'server',runtime:'cpu',layout:'bubble',ocr:'text',translation:'translate'};
 const descriptions={application:'페이지 분석부터 번역 결과까지 처리합니다.',runtime:'이 기기에 맞는 네이티브 실행 환경입니다.',layout:'Koharu 768 · 말풍선과 글자 영역을 찾습니다.',ocr:'Hayai v2 INT8 · 원문을 읽습니다.',translation:'선택한 언어모델로 대사를 옮깁니다.'};
 const stages={verifying:'파일 확인 중',downloading:'다운로드 중',installing:'설치 중',prerequisites:'실행 환경 확인',done:'준비 완료',paused:'일시 정지',error:'준비 실패'};
 const bytes=n=>n>=1024**3?(n/1024**3).toFixed(1)+' GiB':n>=1024**2?(n/1024**2).toFixed(0)+' MiB':(n/1024).toFixed(0)+' KiB';
 let confirmForceStop=$state(false);
 const canForceStop=$derived(!!state&&!quitting&&!offline&&(state.phase==='stopping'||(!state.busy&&!['starting','running'].includes(state.phase))));
 async function forceStopModels(){
  if(acting||!canForceStop)return;
  acting=true;error='';notice='';
  try{
   const result=await request('models/force-stop',{});
   notice=result.stopped?('모델 프로세스 '+result.stopped+'개 종료를 확인했습니다.'):'이 관리 앱이 실행한 모델 프로세스가 남아 있지 않습니다.';
  }catch(e){error=e.message;}
  finally{confirmForceStop=false;acting=false;await refresh();}
 }
 const running=()=>state?.phase==='running';
 const platform=()=>state?.platform==='windows-amd64'?'Windows x64':state?.platform==='linux-arm64'?'Linux ARM64':state?.platform||'환경 확인 중';
 const percent=()=>Math.min(100,Math.round((state?.progress.bytes||0)/Math.max(1,state?.progress.total||1)*100));
 const title=()=>state?.remainingModels&&state.phase!=='stopping'?'모델 종료 확인 필요':running()?'번역 API 실행 중':state?.phase==='starting'?'번역 API 시작 중':state?.phase==='stopping'?'번역 API 중지 중':state?.phase==='preparing'?'번역 환경 준비 중':state?.phase==='paused'?'다운로드 일시 정지':state?.ready?'번역 API 실행 대기':chosen()?'번역에 필요한 파일 준비':'번역 환경 설정 필요';
 async function request(path,body,timeout=12000){const options=body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-Manga-Control':'1'},body:JSON.stringify(body)};const response=await fetch('/api/'+path,{...options,signal:AbortSignal.timeout(timeout)});const value=await response.json();if(!response.ok)throw Error(value.error||'요청을 처리하지 못했습니다.');return value;}
 async function refresh(){if(quitting)return;try{const priorPhase=state?.phase;const next=await request('state');if(state?.version&&next.version!==state.version){location.reload();return;}state=next;offline=false;if(priorPhase!==next.phase&&['importing','imported'].includes(next.phase))migrationOpen=true;const u=await request('update/state');appUpdate=u.update;updateResult=u.result||null;if(['downloading','restarting'].includes(appUpdate?.status))restartExpected=true;else restartExpected=false;if(state.phase==='imported'&&priorPhase!=='imported')draftLoaded=false;const saved=JSON.stringify(state.settings);if(!draftLoaded||saved!==lastSettings){lastSettings=saved;draftThreads=state.settings.threadsAuto?0:state.settings.threads;draftAuto=state.settings.autoStart;draftRestoration=state.settings.restorationBackend||'onnx';draftLLM=state.settings.llmExecution||'cpu';draftLayout=state.settings.layoutExecution||'cpu';draftOCR=state.settings.pageOCR||state.settings.ocrExecution||'cpu';draftGPU=state.settings.gpu||'';draftLoaded=true;}}catch(e){offline=true;}}
 async function applyProfile(profile){draftLoaded=false;await act('settings',{...profile.settings,provider:state.settings.provider,restorationBackend:profile.settings.restorationBackend||'onnx',autoStart:state.settings.autoStart});}
 async function act(path,body={}){if(acting)return;acting=true;error='';notice='';try{await request(path,body);if(['settings','models/select','models/clear'].includes(path))draftLoaded=false;await refresh();}catch(e){error=e.message;}finally{acting=false;}}
 function extensionMessage(message){return new Promise((resolve,reject)=>{if(!globalThis.chrome?.runtime?.sendMessage||!state?.extensionId){reject(Error('확장을 설치한 뒤 이 화면을 새로고침하세요.'));return;}chrome.runtime.sendMessage(state.extensionId,message,response=>{if(chrome.runtime.lastError){reject(Error('확장이 아직 연결되지 않았습니다. 설치 후 이 화면을 새로고침하세요.'));return;}if(!response?.ok){reject(Error(response?.error||'확장 응답을 받지 못했습니다.'));return;}resolve(response.value);});});}
 async function probe(){if(probing)return;probing=true;try{extension=await extensionMessage({type:'control-status'});}catch{extension={installed:false,connected:false};}finally{probing=false;}}
 async function pair(){error='';notice='';acting=true;try{const {code}=await request('pair-code',{});extension=await extensionMessage({type:'control-pair',code});notice=extension.pending?'열린 확장 화면에서 서버 주소를 확인하고 연결하세요.':extension.connected?'크롬 확장이 처리 서버에 연결됐습니다.':'연결 설정을 저장했습니다. API가 시작되면 번역할 수 있습니다.';}catch(e){error=e.message;}finally{acting=false;}}
 async function copy(text){try{await navigator.clipboard.writeText(text);notice='클립보드에 복사했습니다.';}catch{error='복사하지 못했습니다. 표시된 경로를 직접 선택해 복사하세요.';}}

 async function loadJobs(offset=jobOffset){jobLoading=true;error='';try{jobOffset=offset;jobList=await request('jobs/data?offset='+offset+'&q='+encodeURIComponent(jobQuery)+'&filter='+encodeURIComponent(jobFilter),undefined,120000);jobDays=jobList.policy.retentionDays;jobSelection=[];jobConfirm='';try{cacheStats=await extensionMessage({type:'control-cache-stats'});}catch{cacheStats=null;}}catch(e){error=e.message;}finally{jobLoading=false;}}
 async function keepJobs(keep){acting=true;error='';try{await request('jobs/keep',{ids:jobSelection,keep});await loadJobs();}catch(e){error=e.message;}finally{acting=false;}}
 async function removeJobs(){acting=true;error='';notice='';try{
  if(jobConfirm==='cache'){cacheStats=await extensionMessage({type:'control-cache-prune',all:true});notice='브라우저 결과·편집 캐시를 정리했습니다. 명칭 사전과 설정은 유지됩니다.';jobConfirm='';return;}
  const response=await fetch('/api/jobs/delete',{method:'POST',headers:{'Content-Type':'application/json','X-Manga-Control':'1'},body:JSON.stringify({ids:jobSelection,allUnkept:jobConfirm==='unkept'}),signal:AbortSignal.timeout(120000)}),result=await response.json();
  if(result.deleted?.length){notice=result.deleted.length+'개 작업을 삭제했습니다.';try{cacheStats=await extensionMessage({type:'control-cache-prune',ids:result.deleted});}catch{notice+=' 확장 캐시는 확장을 새로고침한 뒤 별도로 정리하세요.';}}
  await loadJobs(0);if(!response.ok)throw Error(result.error||'삭제 실패');
 }catch(e){error=e.message;}finally{acting=false;}}
 const jobStatus=s=>({done:'완료',error:'실패',queued:'대기',layout:'영역 탐지',ocr:'글자 인식',translation:'번역',unknown:'상태 없음'}[s]||s);
 const jobURL=u=>/^https?:\/\//i.test(u||'')?u:null;
 async function previewImport(){acting=true;error='';try{importPreview=await request('import/preview',{source:importSource,jobs:importJobs},120000);}catch(e){error=e.message;}finally{acting=false;}}
 async function logs(){try{logText=(await request('logs?name='+logTab)).text;}catch(e){logText=e.message;}}
 async function quit(){error='';mobileMenuOpen=false;try{await request('quit',{});quitting=true;}catch(e){error=e.message;}}
 onMount(()=>{let stopped=false,timer,iteration=0;async function poll(){await refresh();if(state&&iteration++%5===0)probe();if(!stopped&&!quitting)timer=setTimeout(poll,1000);}poll();return()=>{stopped=true;clearTimeout(timer);};});
 $effect(()=>{if(view==='logs'){logTab;logs();}});
 const activeProfile=$derived(state?.profiles?.find(profile=>profile.id===state.settings.profile));
 const canOfferImport=$derived(!!state&&!state.settings.layout&&!state.settings.ocr&&!state.settings.model);
 const setupStatus=$derived.by(()=>{
  if(!state)return '설치 상태 확인 중';
  if(running())return '실행 설정이나 설치를 변경하려면 API를 중지하세요.';
  if(state.phase==='preparing')return '필요한 파일을 확인하고 있습니다.';
  if(state.phase==='paused')return '다운로드가 일시 정지됐습니다.';
  if(state.phase==='importing')return '이전 버전 데이터를 가져오고 있습니다.';
  if(state.ready)return '필수 구성 준비 완료';
  return chosen()?'다운로드 또는 확인이 필요한 구성이 있습니다.':'프리셋을 적용하거나 영역 탐지·글자 인식 모델과 번역 방식을 선택하세요.';
 });
 let migrationPanel=$state(),migrationOpen=$state(false),setupOptions=$state();
 function setSetupSectionsOpen(open){
  for(const section of setupOptions.querySelectorAll(':scope > details'))section.open=open;
 }
 function showMigration(){
  if(!migrationPanel)return;
  migrationOpen=true;
  migrationPanel.querySelector('summary')?.focus();
 }
</script>

{#snippet setupSummary(label, detail='')}
 <summary class="setup-summary">
  <span class="setup-summary-title">{label}</span>
  {#if detail}<span class="setup-summary-detail">{detail}</span>{/if}
 </summary>
{/snippet}

{#snippet appUpdatePanel()}
   <section class="card app-update" aria-label="앱 업데이트">
    <div class="update-heading"><h3>앱 업데이트</h3><InfoPopover title="앱 업데이트">{#if appUpdate?.error}<p role="alert">현재 오류: {appUpdate.error}</p>{/if}{#if updateResult}<p>지난 설치 결과: {updateResult.message}</p>{/if}<p>API를 중지한 뒤 업데이트를 설치하세요. 앱이 재시작되면 브라우저 확장 관리 화면에서 확장을 새로고침하세요.</p></InfoPopover></div>
    <div class="update-body">
     <span role="status" data-update-status={appUpdate?.status}>{updateLabel(appUpdate,updateResult,state?.version)}</span>
     <div class="update-actions">
      <button class="button secondary" onclick={()=>act('update/check')} disabled={acting||quitting||['checking','downloading','restarting'].includes(appUpdate?.status)}>업데이트 확인</button>
      {#if appUpdate?.status==='available'}<button class="button primary" onclick={()=>act('update/install')} disabled={acting||quitting||Boolean(appUpdate.disabledReason)}>업데이트 설치·재시작</button>{/if}
     </div>
    </div>
    {#if appUpdate?.status==='available'&&appUpdate.disabledReason}<p>{appUpdate.disabledReason}</p>{/if}
    {#if appUpdate?.status==='available'&&appUpdate.notes}<details><summary>변경 내용</summary><pre class="update-notes">{appUpdate.notes}</pre></details>{/if}
   </section>
{/snippet}

<svelte:head><title>Manga Translator · 관리</title></svelte:head>
<svelte:window onclick={dismissMobileMenu} onkeydown={closeMobileMenuOnEscape}/>
<div class="app-shell">
 <aside class="sidebar" bind:this={sidebar}>
  <div class="sidebar-header">
   <a class="brand" href="#overview" onclick={(e)=>{e.preventDefault();showView('overview');}}><span class="brand-icon"><Icon name="bubble" size={24}/></span><span>Manga Translator<small>LOCAL WORKSPACE</small></span></a>
   <button type="button" class="button secondary mobile-menu-toggle" bind:this={mobileMenuButton} aria-controls="management-navigation" aria-expanded={mobileMenuOpen} onclick={()=>mobileMenuOpen=!mobileMenuOpen}>
    <Icon name={mobileMenuOpen?'close':'menu'} size={17}/>메뉴
   </button>
  </div>
  <div id="management-navigation" class="sidebar-menu" class:open={mobileMenuOpen}>
   <nav aria-label="관리 메뉴">
    {#each menuGroups as [group,accent,items] (group)}
     <div class="nav-group" role="group" aria-label={group} data-accent={accent}>
      {#each items as [id,icon,label] (id)}
       <button class:chosen={view===id} aria-current={view===id?'page':undefined} onclick={()=>showView(id)}><Icon name={icon}/><span>{label}</span>{#if id==='extension'&&extension.connected}<span class="nav-dot"></span>{/if}</button>
      {/each}
     </div>
    {/each}
   </nav>
   <div class="sidebar-bottom">
    <button class="button secondary interrupt app-exit" onclick={quit} disabled={quitting}><Icon name="power" size={16}/>API를 중지하고 앱 종료</button>
    <a class="version" href="https://github.com/edp1096/manga-translator" target="_blank" rel="noopener noreferrer" title="GitHub 저장소 열기 (새 탭)">v{state?.version||'…'}</a>
   </div>
  </div>
 </aside>
 <div class="workspace">
  <header class="topbar"><span class="breadcrumb">워크스페이스 <span>/</span> <strong>{menus.find(m=>m[0]===view)?.[2]}</strong></span><div class="top-actions"><appearance-picker></appearance-picker><span class="platform"><Icon name="cpu" size={15}/>{platform()}</span><button class="icon-button" aria-label="상태 새로고침" onclick={()=>{refresh();probe();}} disabled={quitting}><Icon name="refresh" size={17}/></button></div></header>
  <main>
   {#if quitting}<div class="banner neutral" role="status"><Icon name="check"/>관리 앱과 API가 종료되었습니다. 이 탭을 닫아도 됩니다.</div>
   {:else if offline}<div class="banner danger" role="alert"><Icon name="warning"/>{restartExpected?'업데이트 적용 후 앱을 다시 시작하고 있습니다. 잠시 기다리세요.':'관리 앱에 연결할 수 없습니다. Manga Translator를 다시 실행하세요.'}</div>{/if}
   {#if error||state?.error}<div class="banner danger" role="alert"><Icon name="warning"/><span>{error||state.error}</span><button aria-label="메시지 닫기" onclick={()=>{error='';if(state)state={...state,error:''};}}>×</button></div>{/if}
   {#if notice}<div class="banner success" role="status"><Icon name="check"/>{notice}<button aria-label="알림 닫기" onclick={()=>notice=''}>×</button></div>{/if}
   {#if state&&!state.supported}<div class="banner danger"><Icon name="warning"/>현재 배포판은 Windows x64, Linux ARM64와 x64를 지원합니다.</div>{/if}
   {#if view==='overview'}
    <div class="page-heading overview-heading">
     <h1>번역 준비 현황</h1>
     <button class="button secondary" onclick={()=>showView('setup')}><Icon name="download" size={17}/>설치 관리</button>
    </div>
    <section class="card api-overview" aria-labelledby="api-overview-title">
     <div class="api-overview-header">
      <div>
       <h2 id="api-overview-title">{state ? title() : '번역 상태 확인 중'}</h2>
       {#if state}<p>준비된 구성 <strong>{state.components.filter(component=>component.ready).length} / {state.components.length}</strong></p>{/if}
       {#if external}<p class="translation-overview"><strong>{selectedName('translation')}</strong><br/>{usage}</p>{/if}
      </div>
      <div class="overview-actions">
       {#if state?.phase==='preparing'}
        <button class="button secondary interrupt" onclick={()=>act('pause')} disabled={acting||quitting}><Icon name="pause" size={16}/>일시 정지</button>
       {:else if running()||state?.phase==='starting'}
        <button class="button secondary interrupt" onclick={()=>act('stop')} disabled={acting||quitting}><Icon name="stop" size={16}/>API 중지</button>
        {#if running()&&!extension.connected}<button class="button primary" onclick={()=>showView('extension')}>확장 연결 확인<Icon name="arrow" size={16}/></button>{/if}
       {:else if state?.ready&&state.phase!=='paused'&&state.phase!=='stopping'}
        <button class="button primary" onclick={()=>act('start')} disabled={acting||state.busy||quitting||!!state.remainingModels}><Icon name="play" size={16}/>API 시작</button>
       {:else if state&&state.phase!=='stopping'}
        {#if chosen()}
         <button class="button primary" onclick={()=>act('setup')} disabled={locked()}><Icon name="download" size={17}/>{state.phase==='paused'?'선택한 조합 이어받기':'선택한 조합 다운로드·복구'}</button>
        {:else}
         <button class="button primary" onclick={()=>showView('setup')} disabled={quitting}><Icon name="download" size={17}/>모델 선택</button>
        {/if}
       {/if}
       {#if canForceStop}
        <button class="button destructive" disabled={acting} onclick={()=>confirmForceStop=true}><Icon name="stop" size={16}/>모델 강제 종료</button>
       {/if}
       {#if confirmForceStop}
        <ActionDialog title="모델 강제 종료" busy={acting} oncancel={()=>confirmForceStop=false}>
         <p>이 관리 앱이 실행한 번역·이미지 API의 남은 프로세스를 종료합니다. 진행 중인 작업은 중단되며 모델 파일과 저장된 번역은 유지됩니다.</p>
         <div class="dialog-actions">
          <button data-initial-focus class="button secondary" disabled={acting} onclick={()=>confirmForceStop=false}>취소</button>
          <button class="button destructive" disabled={acting||!canForceStop} onclick={forceStopModels}>{acting?'종료 확인 중…':'강제 종료'}</button>
         </div>
        </ActionDialog>
       {/if}
      </div>
     </div>
     {#if state?.phase==='preparing'||state?.phase==='paused'}
      {@const showBytes=state.progress.total>0&&(state.progress.stage==='downloading'||(state.progress.stage==='paused'&&state.progress.bytes>0))}
      <div class="transfer-card overview-transfer">
       <div class="transfer-heading"><span><Icon name="download" size={18}/><strong>{stages[state.progress.stage]||'준비 중'}</strong></span><span>{state.progress.completed} / {state.progress.count} 단계</span></div>
       <div class="transfer-name">{state.progress.name||'환경을 확인하고 있습니다.'}</div>
       <div class="progress-track" role="progressbar" aria-label="현재 파일 다운로드" aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent()}><div style:width={percent()+'%'}></div></div>
       <div class="transfer-footer"><span>{showBytes?bytes(state.progress.bytes)+' / '+bytes(state.progress.total):state.phase==='paused'?'다운로드를 이어받을 수 있습니다.':'기존 파일과 체크섬을 확인합니다.'}</span><span>{showBytes?percent()+'%':''}</span></div>
      </div>
     {/if}
     {#if state?.services?.length}
      <div class="api-status">
       <h3>API 상태</h3>
       <ul>
        {#each state.services as service (service.name)}
         {@const starting=state.phase==='starting'&&!service.ready}
         {@const statusText=service.ready?(service.active?service.active+'개 작업 중':'정상'):starting?'시작 중':state.phase==='stopping'?'중지 중':'중지됨'}
         <li data-accent={service.name==='llm'?'blue':'violet'}>
          <span class="service-icon"><Icon name={service.name==='llm'?'translate':'bubble'} size={16}/></span>
          <div class="api-service-name"><strong>{service.name==='llm'?'대사 번역':'이미지 처리'}</strong>{#if service.url}<small>{service.url}</small>{/if}</div>
          <span class="service-status" class:online={service.ready}><span class="dot" class:pulse={starting} aria-hidden="true"></span>{statusText}</span>
         </li>
        {/each}
       </ul>
      </div>
     {/if}
    </section>
    {#if state&&(!state.ready||!extension.installed||(running()&&!extension.connected))}
     <section class="card setup-checklist" aria-labelledby="setup-checklist-title">
      <h2 id="setup-checklist-title">처음 설정</h2>
      <ol>
       {#each [{label:'모델 설치', done:state.ready},{label:'API 실행', done:running()},{label:'확장 연결', done:extension.connected}] as step}
        <li class:done={step.done}><span class="setup-step-icon">{#if step.done}<Icon name="check" size={15}/>{:else}<span class="dot"></span>{/if}</span><span>{step.label}<span class="setup-step-status"> · {step.done?'완료':'대기'}</span></span></li>
       {/each}
      </ol>
     </section>
    {/if}
    <OverviewHardware {state} {bytes} showStorageAction={!remoteServer} openStorage={()=>act('open/root')}/>
    {@render appUpdatePanel()}
   {:else if view==='setup'}
    <div class="page-heading setup-heading">
     <div class="heading-title"><h1>모델 선택과 설치</h1><InfoPopover title="설치 관리"><p>세부 구성의 대사 번역에서 로컬 모델이나 외부 API를 선택하세요. 외부 API를 사용해도 영역 탐지와 글자 인식은 이 기기에서 처리합니다.</p></InfoPopover></div>
    </div>
    <section class="card setup-plan" aria-labelledby="setup-plan-title">
     <div class="setup-plan-header">
      <div><h2 id="setup-plan-title">선택한 조합</h2><p>{setupStatus}</p></div>
      <button class="button primary" onclick={()=>act('setup')} disabled={locked()||!chosen()}><Icon name="download" size={17}/>{state?.phase==='paused'?'선택한 조합 이어받기':'선택한 조합 다운로드·복구'}</button>
     </div>
     <dl class="setup-selection">
      {#each [['layout','영역 탐지','blue'],['ocr','글자 인식','violet'],['translation','대사 번역','teal']] as [group,label,accent]}
       <div data-accent={accent}><dt>{label}</dt><dd>{selectedName(group)}{#if group==='translation'&&external}<small>{usage}</small>{/if}</dd></div>
      {/each}
      {#if state?.settings?.profile==='cuda-12b-qat-torso'}<div data-accent="teal"><dt>노출 가림</dt><dd>기본 검출 + 몸통 가림 · SAM 2.1 Tiny</dd></div>{/if}
     </dl>
     {#if canOfferImport}<button class="text-button setup-import-link" onclick={showMigration}>이전 데이터 가져오기<Icon name="arrow" size={15}/></button>{/if}
     {#if state?.phase==='preparing'||state?.phase==='paused'}
      <div class="transfer-card setup-transfer">
       <div class="transfer-heading"><strong>{stages[state.progress.stage]||'준비 중'}</strong>
        {#if state.phase==='preparing'}<button class="button secondary interrupt" onclick={()=>act('pause')} disabled={acting}><Icon name="pause" size={15}/>일시 정지</button>{/if}
       </div>
       <p>{state.progress.name||'필요한 파일 확인 중'}</p>
       <div class="progress-track" role="progressbar" aria-label="설치 진행률" aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent()}><div style:width={percent()+'%'}></div></div>
       <div class="transfer-footer"><span>{state.progress.total>0?bytes(state.progress.bytes)+' / '+bytes(state.progress.total):''}</span><span>{state.progress.completed} / {state.progress.count} 단계</span></div>
      </div>
     {/if}
    </section>
    <section class="setup-presets" aria-labelledby="setup-presets-title">
     <h2 id="setup-presets-title">실행 프리셋</h2>
     <div class="preset-grid">
      {#each state?.profiles||[] as profile (profile.id)}
       <article class="card preset-card" class:selected={activeProfile?.id===profile.id}>
        <div>
         <div class="setup-inline-heading"><h3>{profile.name}</h3><InfoPopover title={profile.name}><p>{profile.note}</p>{#if !profile.available}<p>{profile.unavailableReason||'지원 GPU가 필요합니다.'}</p>{/if}</InfoPopover></div>
         {#if activeProfile?.id===profile.id}<p class="preset-current">선택됨</p>
         {:else if !profile.available}<p>{profile.unavailableReason||'지원 GPU 필요'}</p>
         {:else if profile.recommended}<p>이 기기에 권장</p>{/if}
        </div>
        <button class="button secondary" disabled={locked()||!profile.available} onclick={()=>applyProfile(profile)}>프리셋 적용</button>
       </article>
      {/each}
     </div>
    </section>
    <section class="setup-options" aria-labelledby="setup-options-title" bind:this={setupOptions}>
     <div class="setup-options-heading">
      <h2 id="setup-options-title">세부 구성</h2>
      <div class="setup-disclosure-actions">
       <button type="button" class="text-button" onclick={()=>setSetupSectionsOpen(true)}>모두 펼치기</button>
       <button type="button" class="text-button" onclick={()=>setSetupSectionsOpen(false)}>모두 접기</button>
      </div>
     </div>
    {#each modelGroups as [group,label]}
     <details class="card setup-disclosure setup-model-group" data-group={group}>
      {@render setupSummary(label,selectedName(group))}
      {#if group==='translation'&&state?.translation}
       <div class="setup-disclosure-body">
        <TranslationProvider onselect={value=>providerDraft=value} translation={state.translation} live={running()&&!state.busy&&!acting&&!quitting} locked={locked()} request={async(path,body)=>request(path.replace(/^\/?api\//,''),body,60000)} {refresh}/>
       </div>
      {/if}
      {#if group!=='translation'||(!external&&(!providerDraft||providerDraft==='local'))}
      <div class="model-grid setup-disclosure-body">{#each state?.models?.filter(m=>m.group===group)||[] as model}
       <article class="card model-card" class:selected={model.selected} class:incompatible={incompatible(model)}>
        <div class="setup-inline-heading"><h3>{model.name}</h3><InfoPopover title={model.name}><p>모델 {bytes(model.size)}</p>
         <p>{model.note}</p>{#if model.llm?.cpuOnly}<p>선택하면 대사 번역 실행 방식이 CPU로 바뀝니다.</p>{/if}{#if incompatible(model)}<p class="incompatible-note">{#if isBaberu(model)}CPU·CUDA 지원 · DirectML 미지원<br/>설정에서 글자 인식을 CPU로 바꾸면 선택할 수 있습니다.{:else}CPU 전용 · GPU OCR 미지원<br/>CPU 또는 CPU/GPU 병행 프리셋에서 선택할 수 있습니다.{/if}</p>{/if}
         {#if model.backend}<p>실행 엔진: {engineLabel(model)}</p>{/if}<p>{model.memoryGiB} GiB {group==='translation'?'시스템 RAM 권장':'여유 메모리 권장 (추정)'}</p><p>필요한 다운로드 {bytes(model.downloadSize)} · 런타임 포함, 이어받기 전 전체 파일 기준</p>{#if model.unavailableReason}<p>{model.unavailableReason}</p>{/if}
        </InfoPopover></div>
        <p class="setup-model-status">{model.selected?'선택됨 · ':''}{model.installed?'설치됨':model.present?'파일 있음':'미설치'}{incompatible(model)?' · 현재 실행 방식에서 선택 불가':''}</p>

        <div class="inline-actions">{#if group!=='restoration'&&group!=='exposure'}<button class="button secondary" disabled={locked()||incompatible(model)} onclick={()=>act(model.selected?'models/clear':'models/select',{id:model.id})}>{incompatible(model)?'선택 불가':model.selected?'선택 해제':'이 모델 선택'}</button>{/if}<button class="button secondary" disabled={locked()||!!model.unavailableReason} onclick={()=>act('models/download',{id:model.id})}>{model.installed?'파일 확인·복구':'다운로드·이어받기'}</button>
        {#if model.present&&!model.selected}<button class="text-button" disabled={locked()} onclick={()=>deleteID=model.id}>삭제</button>{/if}</div>
        {#if deleteID===model.id}<ActionDialog title={model.name+' 삭제'} busy={acting} oncancel={()=>deleteID=''}><p>이 모델 파일과 미완료 다운로드를 삭제합니다. 다른 모델이 사용하는 공유 파일, 공용 런타임과 번역 결과는 보존됩니다.</p><div class="dialog-actions"><button data-initial-focus class="button secondary" disabled={acting} onclick={()=>deleteID=''}>취소</button>
 <button class="button destructive" disabled={locked()} onclick={async()=>{await act('models/delete',{id:model.id});deleteID='';}}>삭제 확인</button></div></ActionDialog>{/if}
       </article>
      {/each}</div>
      {/if}
     </details>
    {/each}

     <details class="card setup-disclosure">
      {@render setupSummary('실행 설정')}
      <div class="settings-card setup-disclosure-body"><div class="settings-fields"><label class="toggle-label"><input type="checkbox" bind:checked={draftAuto} disabled={running()||state?.busy}/><span>설치가 완료된 선택 모델로 API 자동 실행</span></label><label class="threads-label"><span>사용할 CPU 스레드</span><select bind:value={draftThreads} disabled={!state||running()||state?.busy}><option value={0}>자동 · {state?.hardware?.cpu?.recommendedThreads||'—'}개 권장</option>{#each Array.from({length:state?.system.cpus||1},(_,i)=>i+1) as count}<option value={count}>{count}개</option>{/each}</select></label>{#if !external}<label class="threads-label"><span>대사 번역</span><select bind:value={draftLLM} disabled={locked()||state?.models?.find(m=>m.selected&&m.group==='translation')?.llm?.cpuOnly}><option value="cpu">CPU</option>{#if state?.runtimes?.some(r=>r.id==='llama-vulkan')}<option value="vulkan">GPU · Vulkan</option>{/if}{#if state?.runtimes?.some(r=>r.id==='llama-cuda')}<option value="cuda">GPU · CUDA (NVIDIA)</option>{/if}</select></label>{/if}
<label class="threads-label"><span>영역 탐지</span><select bind:value={draftLayout} disabled={locked()}><option value="cpu">CPU</option>{#if state?.runtimes?.some(r=>r.id==='ort-cuda')}<option value="cuda">GPU · CUDA</option>{/if}{#if state?.runtimes?.some(r=>r.id==='ort-directml')}<option value="directml">GPU · DirectML</option>{/if}</select></label>
<div class="threads-label">
 <div class="setting-heading"><label for="execution-page-ocr">글자 인식</label>{#if draftOCR==='tensorrt'}<InfoPopover title="글자 인식"><p>페이지의 글자와 편집에서 직접 지정한 범위의 글자를 모두 TensorRT로 읽습니다.</p></InfoPopover>{/if}</div>
 <select id="execution-page-ocr" bind:value={draftOCR} disabled={locked()}><option value="cpu">CPU</option>{#if state?.models?.find(m=>m.id===state.settings.ocr)?.backend!=='litert'}{#if state?.runtimes?.some(r=>r.id==='ort-cuda')}<option value="cuda">GPU · CUDA</option>{/if}{#if state?.runtimes?.some(r=>r.id==='ort-directml')&&!isBaberu(state?.models?.find(m=>m.id===state.settings.ocr))}<option value="directml">GPU · DirectML</option>{/if}{/if}{#if canUseTensorRT||draftOCR==='tensorrt'}<option value="tensorrt" disabled={!canUseTensorRT}>GPU · TensorRT FP32</option>{/if}</select>
</div>
<label class="threads-label"><span>사용할 GPU</span><select bind:value={draftGPU} disabled={locked()}><option value="">자동 · 실행 방식에 맞는 GPU</option>{#each state?.hardware?.gpus||[] as gpu}<option value={gpu.id}>{gpu.name}</option>{/each}</select></label>
<div class="threads-label">
 <div class="setting-heading"><label for="execution-restoration">이미지 복원</label><InfoPopover title="이미지 복원"><p>LibTorch CUDA는 체크포인트 기반 복원 모델을 API 시작 시 로드하고 계속 재사용합니다. 모델과 런타임을 다운로드해야 하며 상주 GPU 메모리가 필요합니다.</p></InfoPopover></div>
 <select id="execution-restoration" bind:value={draftRestoration} disabled={locked()}><option value="onnx">ONNX · 영역 탐지와 같은 실행 방식</option>{#if state?.runtimes?.some(r=>r.id==='torch-cuda')}<option value="libtorch">LibTorch · CUDA (NVIDIA)</option>{/if}</select>
</div>
{#if draftOCR==='tensorrt'&&!canUseTensorRT&&state?.hardware?.gpuStatus==='ready'}<p class="settings-warning">현재 GPU와 번역 실행 방식에서 사용할 페이지 글자 인식을 선택하세요.</p>{/if}
<button class="button secondary" onclick={saveExecution} disabled={running()||state?.busy||acting||(draftOCR==='tensorrt'&&!canUseTensorRT)}>설정 저장</button></div></div>
     </details>
     <details class="card setup-disclosure">
      {@render setupSummary('구성 요소 및 상태')}
      <div class="component-list setup-disclosure-body"><div class="list-heading"><span>구성 요소</span><span>다운로드 크기 / 상태</span></div>{#each state?.components||[] as component}<div class="component-row"><span class="component-icon"><Icon name={groupIcons[component.id]} size={23}/></span><div class="component-info"><h3>{component.name}</h3><p>{['layout','ocr','translation'].includes(component.id)?selectedName(component.id):descriptions[component.id]}</p></div><span class="component-size">{bytes(component.size)}</span><span class="component-state" class:installed={component.ready}><Icon name={component.ready?'check':'download'} size={14}/>{component.ready?'준비됨':'준비 필요'}</span></div>{/each}</div>
     </details>
     <details class="card setup-disclosure">
      {@render setupSummary('실행 런타임', state?.runtimes?.length?state.runtimes.filter(runtime=>runtime.installed).length+'개 설치됨':'')}
      <div class="model-grid setup-disclosure-body">
     {#each state?.runtimes||[] as runtime}<article class="card model-card"><div class="setup-inline-heading"><h3>{runtime.name}</h3><InfoPopover title={runtime.name}><p>{runtime.version||'이전 버전'} · {runtime.backend||'CPU'} · {bytes(runtime.diskBytes)}</p></InfoPopover></div>
      <p class="setup-model-status">{runtime.required?'현재 선택에 필요 · ':''}{runtime.installed?'설치됨':runtime.present?'일부 파일 있음':'미설치'}</p>
      <div class="inline-actions">{#if !runtime.legacyRoot}<button class="button secondary" disabled={locked()} onclick={()=>act('runtimes/download',{id:runtime.id})}>{runtime.installed?'확인·복구':'다운로드'}</button>{/if}{#if runtime.removable}<button class="text-button" disabled={locked()} onclick={()=>deleteID='runtime:'+runtime.id}>삭제</button>{/if}</div>
      {#if deleteID==='runtime:'+runtime.id}<ActionDialog title={runtime.name+' 삭제'} busy={acting} oncancel={()=>deleteID=''}><p>이 런타임의 사용하지 않는 파일을 삭제합니다. 모델과 번역 결과는 보존됩니다.</p><div class="dialog-actions"><button data-initial-focus class="button secondary" disabled={acting} onclick={()=>deleteID=''}>취소</button>
 <button class="button destructive" disabled={locked()} onclick={async()=>{await act('runtimes/delete',{id:runtime.id});deleteID='';}}>삭제 확인</button></div></ActionDialog>{/if}
     </article>{/each}</div></details>
     <details class="card setup-disclosure" bind:this={migrationPanel} bind:open={migrationOpen}>
      {@render setupSummary('이전 버전 데이터 가져오기', state?.phase==='importing'?'복사·검증 중':state?.phase==='imported'?'완료':'')}
      <div class="migration-card setup-disclosure-body">
     <div class="setup-inline-heading"><span>이전 앱 폴더</span><InfoPopover title="새 버전으로 데이터 이전"><p>이전 앱과 API를 종료한 뒤, 새 배포본을 별도 폴더에 풀어 실행하세요. 이전 폴더의 모델·런타임·설정·인증키·번역 결과·이어받기 파일을 복사하며 원본은 보존합니다.</p><p>새 실행 파일과 확장 코드는 유지합니다. 복사가 끝나면 선택한 조합 다운로드·복구로 새 버전에 필요한 구성만 준비하세요.</p><p>브라우저 안의 명칭 사전과 편집 기록은 같은 확장 프로필에 남습니다. 새 확장 폴더를 등록할 때 기존 확장을 삭제하면 브라우저 데이터가 지워질 수 있습니다.</p></InfoPopover></div>
     <label for="import-source">전체 경로</label>
     <input id="import-source" bind:value={importSource} oninput={()=>importPreview=null} disabled={locked()} placeholder="이전 실행 파일이 있는 폴더"/>
     <label>이전 작업 결과 <select bind:value={importJobs} onchange={()=>importPreview=null} disabled={locked()}><option value="all">전체 작업 가져오기</option><option value="kept">보관한 작업만 가져오기</option><option value="none">작업 결과 제외</option></select></label>
     <div class="inline-actions"><button class="button secondary" onclick={previewImport} disabled={locked()||!importSource.trim()}>가져올 용량 확인</button>
     <button class="button secondary" onclick={()=>act('import',{source:importSource,jobs:importJobs})} disabled={locked()||!importSource.trim()||chosen()||Boolean(state?.settings.model||state?.settings.layout||state?.settings.ocr)}>데이터 가져오기</button></div>
     {#if importPreview}<p role="status">작업 {importPreview.jobs}개 · 전체 {importPreview.files}개 파일 · {bytes(importPreview.bytes)}</p>{/if}
     {#if state?.phase==='importing'}
      <div class="migration-progress">
       <div><p role="status">복사·검증 중 · {state.progress.completed} / {state.progress.count} 파일 · {bytes(state.progress.bytes)} / {bytes(state.progress.total)}</p><p class="path-label">{state.progress.name}</p></div>
       <button class="button secondary interrupt" onclick={()=>act('pause')} disabled={acting}>가져오기 취소</button>
      </div>
     {:else if state?.phase==='imported'}<p role="status">가져오기가 완료됐습니다. 선택한 조합 다운로드·복구를 눌러 새 버전에 필요한 파일을 확인하세요.</p>
     {:else}<p>모델을 선택하거나 데이터를 저장하기 전의 새 폴더에서 사용하세요.</p>{/if}
      </div>
     </details>
     <details class="card setup-disclosure">
      {@render setupSummary('라이선스 및 출처')}
      <div class="sources setup-disclosure-body"><div>{#each state?.licenses||[] as license}<a href={license.url} target="_blank" rel="noreferrer">{license.name}<span>{license.license}</span><Icon name="external" size={13}/></a>{/each}</div></div>
     </details>

    </section>

   {:else if view==='speech'}
    <DialogueStyles {request}/>
   {:else if view==='usage'}
    <UsageNotes {request}/>
   {:else if view==='library'}
    <Library {request} {extensionMessage} locked={dataLocked}/>
   {:else if view==='covers'}
    <Covers initialId={linkedCover} onselect={coverAddress} local={!remoteServer}/>
   {:else if view==='jobs'}
    <section class="page-heading"><div class="heading-title"><h1>작업 데이터</h1><InfoPopover title="작업 데이터 관리"><p>원본·번역 결과·복원 이미지를 작업별로 관리합니다. 기존 작업에는 작품 제목·주소가 없을 수 있습니다.</p><p>API 실행 중에도 사용하지 않는 작업은 삭제·보관할 수 있습니다. 번역·복원·저장 중인 작업은 보호됩니다. 자동 정리 설정 변경은 API를 중지한 뒤 가능합니다. 보관 작업은 자동 정리와 전체 미보관 정리에서 제외됩니다.</p><p>삭제한 작업은 되돌릴 수 없습니다. 명칭 사전과 모델·설정은 삭제하지 않습니다.</p></InfoPopover></div><button class="button secondary" onclick={()=>loadJobs()} disabled={jobLoading||acting}>목록 새로고침</button></section>
    <section class="card jobs-summary"><strong>{jobList?.total||0}개 작업 · {bytes(jobList?.bytes||0)}</strong><span>보관 {jobList?.kept||0}개 · 미보관 {bytes(jobList?.unkeptBytes||0)}</span>
     <label class="job-retention">미보관 작업 자동 정리 <input aria-label="자동 정리 일수" type="number" min="0" max="365" step="1" bind:value={jobDays} disabled={locked()}/>일</label><button class="button secondary" disabled={locked()||!jobList||!Number.isInteger(jobDays)||jobDays<0||jobDays>365} onclick={async()=>{await act('jobs/policy',{retentionDays:jobDays});await loadJobs();}}>정리 설정 저장</button>
     <small>0일은 자동 삭제 안 함 · 1~365일을 직접 지정하고 저장하세요. 기간이 지난 미보관 작업은 API 시작 시와 작업 처리 후 정리됩니다. 보관 작업은 제외됩니다.</small>
    </section>
    <div class="jobs-toolbar"><input aria-label="작업 검색" placeholder="작품 제목·주소·작업 ID 검색" bind:value={jobQuery}/><select aria-label="작업 필터" bind:value={jobFilter}><option value="">전체</option><option value="kept">보관</option><option value="unkept">미보관</option><option value="error">실패</option></select><button class="button secondary" onclick={()=>loadJobs(0)} disabled={jobLoading}>검색</button></div>
    <div class="jobs-toolbar"><label><input type="checkbox" aria-label="현재 목록 전체 선택" checked={Boolean(jobList?.items.length)&&jobList.items.every(j=>jobSelection.includes(j.id))} onchange={e=>jobSelection=e.currentTarget.checked?jobList.items.map(j=>j.id):[]}/> 현재 목록 선택 ({jobSelection.length})</label><button class="button secondary" onclick={()=>keepJobs(true)} disabled={dataLocked()||!jobSelection.length}>선택 보관</button><button class="button secondary" onclick={()=>keepJobs(false)} disabled={dataLocked()||!jobSelection.length}>보관 해제</button><button class="button secondary" onclick={()=>jobConfirm='selected'} disabled={dataLocked()||!jobSelection.length}>선택 삭제</button><button class="button secondary" onclick={()=>jobConfirm='unkept'} disabled={dataLocked()||!jobList||jobList.total===jobList.kept}>미보관 전체 정리</button></div>
    {#if jobConfirm}<ActionDialog title={jobConfirm==='cache'?'브라우저 캐시 정리':'작업 삭제 확인'} busy={acting} oncancel={()=>jobConfirm=''}><p>{jobConfirm==='cache'?'브라우저의 결과·편집 캐시를 모두 삭제합니다. 서버의 보관 작업, 명칭 사전과 설정은 유지됩니다.':jobConfirm==='unkept'?'모든 미보관 작업을 영구 삭제합니다. 보관 작업은 유지됩니다.':'선택한 '+jobSelection.length+'개 작업을 영구 삭제합니다. 보관 작업은 먼저 보관을 해제해야 합니다.'}</p><div class="dialog-actions"><button data-initial-focus class="button secondary" onclick={()=>jobConfirm=''} disabled={acting}>취소</button>
 <button class="button destructive" onclick={removeJobs} disabled={dataLocked()}>{jobConfirm==='cache'?'캐시 정리 확인':'삭제 확인'}</button></div></ActionDialog>{/if}
    {#if jobLoading}<p role="status">작업 파일과 용량 확인 중…</p>{/if}
    {#if jobList?.skipped}<p>형식이 다르거나 링크가 포함된 {jobList.skipped}개 항목은 안전을 위해 관리 대상에서 제외했습니다.</p>{/if}
    <section class="job-rows" aria-label="저장된 작업 목록">{#each jobList?.items||[] as j (j.id)}<article class="card job-row"><input type="checkbox" aria-label={'작업 선택 '+j.id} checked={jobSelection.includes(j.id)} onchange={e=>jobSelection=e.currentTarget.checked?[...jobSelection,j.id]:jobSelection.filter(id=>id!==j.id)}/>
     {#if j.hasImage}<a href={'/api/jobs/image/'+j.id} target="_blank" rel="noreferrer" aria-label="원본 이미지 보기"><img loading="lazy" src={'/api/jobs/image/'+j.id} alt="작업 원본"/></a>{/if}
     <div class="job-description"><strong>{j.title||'이전 작업'}{j.page?' · '+j.page+'페이지':''} {j.kept?' · 보관':''}</strong>{#if jobURL(j.pageURL)}<a href={j.pageURL} target="_blank" rel="noreferrer">{j.pageURL}</a>{/if}<small>{j.id}</small><span>{jobStatus(j.status)} · {j.target||'언어 정보 없음'} · {bytes(j.bytes)} · {new Date(j.updated).toLocaleString()}</span>{#if j.error}<small>{j.error}</small>{/if}</div>{#if !remoteServer}<button class="text-button" onclick={()=>act('jobs/open',{id:j.id})}>파일 폴더</button>{/if}</article>{/each}
     {#if jobList&&!jobList.matched&&!jobLoading}<p>조건에 맞는 작업이 없습니다.</p>{/if}
    </section>
    <div class="jobs-toolbar"><button class="button secondary" onclick={()=>loadJobs(Math.max(0,jobOffset-50))} disabled={jobLoading||jobOffset===0}>이전</button><span>{jobList?.matched||0}개 중 {jobList?.items.length?jobOffset+1:0}–{jobOffset+(jobList?.items.length||0)}</span><button class="button secondary" onclick={()=>loadJobs(jobOffset+50)} disabled={jobLoading||jobOffset+50>=(jobList?.matched||0)}>다음</button></div>
    <section class="card jobs-summary"><h3>브라우저 결과 캐시</h3>{#if cacheStats}<span>만화 탭 {cacheStats.pages}개 · 편집 {cacheStats.edits}개 · {bytes(cacheStats.bytes)}</span><button class="button secondary" onclick={()=>jobConfirm='cache'} disabled={locked()||(!cacheStats.pages&&!cacheStats.edits)}>브라우저 캐시 정리</button>{:else}<p>확장을 등록·새로고침하면 용량 확인과 캐시 정리가 가능합니다.</p>{/if}<small>서버 작업과 별도입니다. 명칭 사전과 확장 설정은 유지됩니다.</small></section>
   {:else if view==='extension'}
    <section class="page-heading"><div><div class="eyebrow">CHROME EXTENSION</div><div class="heading-title"><h1>만화 페이지와 연결하기</h1><InfoPopover title="확장 연결"><p>확장을 한 번 설치하면 번역 API에 연결할 수 있습니다.</p><p>확장 설치 단계는 브라우저에서 직접 진행해야 합니다. 설치 후 툴바에서 Manga Translator를 고정할 수 있습니다.</p></InfoPopover></div></div><span class="connection-badge" class:connected={extension.connected}><span class="dot"></span>{extension.connected?'연결 완료':extension.installed?'확장 설치됨':'확장 설치 필요'}</span></section>
    {#if extension.connected}<section class="connected-card"><span class="connected-icon"><Icon name="check" size={27}/></span><div><h2>이제 만화 페이지에서 번역하세요.</h2><p>Manga Translator {extension.version} · 로컬 API에 연결됐습니다.</p></div><button class="button secondary" onclick={probe} disabled={probing}><Icon name="refresh" size={16}/>다시 확인</button></section>{/if}
    <section class="card extension-guide"><article><span class="guide-number">1</span><div><h3>확장 폴더를 확인하세요.</h3><p>{remoteServer?'확장 ZIP을 Windows PC에 다운로드하고 압축을 풀어 등록하세요.':'아래 폴더는 관리 앱이 준비한 크롬 확장입니다.'}</p><div class="copy-path"><code>{state?.extensionPath||'확인 중'}</code><button class="icon-button" aria-label="확장 폴더 경로 복사" onclick={()=>copy(state.extensionPath)}><Icon name="copy" size={17}/></button></div><div class="inline-actions">{#if !remoteServer}<button class="button secondary" onclick={()=>act('open/extension')}><Icon name="folder" size={17}/>폴더 열기</button>{/if}<a class="text-button" href="/extension.zip" download>확장 ZIP 받기<Icon name="download" size={15}/></a><a class="text-button" href="/extension_nofont.zip" download>확장 ZIP (font 없음) 받기<Icon name="download" size={15}/></a></div></div></article><article><span class="guide-number">2</span><div><h3>크롬에 확장을 추가하세요.</h3><p>확장 관리 화면에서 <strong>개발자 모드</strong>를 켜고, <strong>압축해제된 확장 프로그램을 로드</strong>를 눌러 위 폴더를 선택하세요.</p>{#if !remoteServer}<button class="button secondary" onclick={()=>act('open/chrome')}><Icon name="chrome" size={17}/>크롬 확장 관리 열기<Icon name="external" size={14}/></button>{/if}<small class="guide-note">자동으로 열리지 않으면 크롬 주소창에 chrome://extensions 를 입력하세요.</small></div></article><article><span class="guide-number">3</span><div><h3>처리 서버와 연결하세요.</h3><p>{remoteServer?'확장 연결하기를 누르고 열린 확장 화면에서 서버를 확인하세요. 주소와 인증 정보는 자동으로 설정됩니다.':'관리 앱에서 연결 설정과 접근 키를 자동으로 전달합니다.'}</p><div class="inline-actions">{#if extension.installed}<button class="button primary" onclick={pair} disabled={acting||quitting}><Icon name="link" size={17}/>{extension.connected?'연결 설정 다시 적용':'확장 연결하기'}</button>{:else}<button class="button primary" onclick={()=>location.reload()}><Icon name="refresh" size={17}/>설치 후 다시 확인</button>{/if}<span class="subtle">{extension.installed?'설치 확인 · v'+extension.version:'확장 설치 후 이 화면을 새로고침합니다.'}</span></div></div></article></section>

    <Fonts {request} locked={dataLocked} remote={remoteServer}/>
   {:else if view==='devices'}
 <Devices {request}/>
   {:else if view==='logs'}
    <section class="page-heading"><div><div class="eyebrow">ACTIVITY</div><h1>실행 기록</h1><p>다운로드와 API 실행 상태를 확인하세요.</p></div><button class="button secondary" onclick={logs}><Icon name="refresh" size={17}/>새로고침</button></section>
    <section class="card log-card"><div class="log-toolbar"><div class="log-tabs">{#each [['control','관리 앱'],['llm','대사 번역'],['vision','이미지 처리']] as [id,label]}<button class:active={logTab===id} onclick={()=>logTab=id}>{label}</button>{/each}</div><button class="icon-button" aria-label="실행 기록 복사" onclick={()=>copy(logText)}><Icon name="copy" size={17}/></button></div><pre>{logText}</pre><div class="log-footer"><span>최근 300줄 · 서버 기기에 저장됩니다.</span><span>{logTab}.log</span></div></section>
   {/if}
  </main>
 </div>
</div>

<style>
 .heading-title{display:flex;align-items:center;gap:10px}.heading-title h1{margin:0}
 .overview-heading{margin-bottom:16px}
 .api-overview{margin-bottom:16px;padding:16px 20px;border-color:var(--blue-edge);background:var(--panel)}
 .api-overview-header,.overview-actions{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
 .api-overview-header{justify-content:space-between}
 .api-overview-header h2{font-size:17px;line-height:1.4}
 .api-overview-header p{margin-top:4px;font-size:12px;color:var(--overview-muted)}
 .api-overview,.setup-checklist,.app-update{--overview-muted:light-dark(#576773,var(--night-secondary))}
 .api-status{border-top:1px solid var(--border);margin-top:14px;padding-top:12px}
 .api-status h3,.setup-checklist h2{font-size:13px}
 .api-status ul,.setup-checklist ol{list-style:none;padding:0;margin:8px 0 0}
 .api-status ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,238px),1fr));gap:8px}
 .api-status li{display:flex;align-items:center;gap:9px;padding:8px 10px;border:1px solid var(--border);border-radius:7px;min-width:0}
 .api-status li{background:var(--panel-inset)}
 .api-status .service-icon{color:var(--accent-ink);background:var(--accent-tint);border-color:var(--accent-edge)}
 .api-service-name{min-width:0;overflow-wrap:anywhere}
 .api-service-name strong{display:block;font-size:12px}
 .api-service-name small{display:block;font-size:11px;color:var(--overview-muted)}
 .api-status .service-status{font-size:11px;color:var(--overview-muted);flex:none}
 .api-status .service-status.online{color:light-dark(#166549,var(--night-accent))}
 .overview-transfer{margin:14px 0 0;padding:12px}
 .setup-checklist{display:flex;flex-wrap:wrap;align-items:center;gap:8px 18px;margin-bottom:16px;padding:12px 20px}
 .setup-checklist ol{display:flex;flex-wrap:wrap;gap:6px 20px;margin:0}
 .setup-checklist li{display:flex;align-items:center;gap:5px;font-size:12px;color:var(--overview-muted)}
 .setup-checklist li.done .setup-step-icon{color:light-dark(#166549,var(--night-accent))}
 .setup-step-icon{display:grid;place-items:center;width:16px;height:16px}
 .setup-step-status{font-size:11px}

 .setup-heading{margin-bottom:16px}
 .setup-plan,.setup-presets{margin-bottom:20px}
 .setup-plan,.preset-card,.setup-disclosure{--setup-muted:light-dark(#576773,var(--night-secondary))}
 .setup-plan{padding:16px 20px;border-color:var(--teal-edge);background:var(--panel)}
 .setup-plan-header{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px}
 .setup-plan-header h2,.setup-presets h2,.setup-options h2{font-size:15px}
 .setup-plan-header p{margin-top:5px;font-size:12px;line-height:1.5;color:var(--setup-muted)}
 .setup-selection{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr));gap:8px;margin:14px 0 0}
 .setup-selection>div{padding:9px 11px;min-width:0;border:1px solid var(--border);border-radius:7px;overflow-wrap:anywhere;background:var(--panel-inset)}
 .setup-selection dt{font-size:11px;color:var(--accent-ink)}
 .translation-overview,.setup-selection dd{overflow-wrap:anywhere}
 .setup-selection dd small{display:block;margin-top:4px;color:var(--setup-muted);font-size:11px;font-weight:400}
 .setup-selection dd{margin:4px 0 0;font-size:13px;font-weight:650}
 .setup-import-link{margin-top:12px}
 .setup-transfer{margin:12px 0 0;padding:12px}
 .setup-presets h2{margin-bottom:9px}
 .setup-options-heading,.setup-disclosure-actions{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}
 .setup-options-heading{justify-content:space-between;margin-bottom:9px}
 .setup-disclosure-actions .text-button{min-height:36px;padding:5px 7px}
 .setup-options{margin-bottom:16px}
 .preset-grid,.model-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,255px),1fr));gap:8px}
 .preset-card,.model-card{padding:12px 14px;min-width:0}
 .preset-card{display:flex;justify-content:space-between;align-items:center;gap:9px 12px;flex-wrap:wrap}
 .preset-card>div{flex:1 1 150px;min-width:0}
 .preset-card .button{flex:none}
 .preset-card p,.setup-model-status{margin-top:4px;font-size:12px;line-height:1.5;color:var(--setup-muted);overflow-wrap:anywhere}
 .preset-card p.preset-current{color:light-dark(#176658,var(--night-accent));font-weight:650}
 .setup-inline-heading{display:flex;align-items:center;gap:8px}
 .setup-inline-heading h3,.setup-inline-heading>span{font-size:13px;line-height:1.5;overflow-wrap:anywhere}
 .preset-card.selected,.model-card.selected{border-color:var(--teal-edge);box-shadow:inset 2px 0 var(--teal-ink)}
 .model-card.incompatible{background:light-dark(#f4f6f5,var(--night-raised));border-style:dashed}
 .model-card .incompatible-note{color:light-dark(#735c2c,var(--night-warning));font-weight:600}
 .model-card .inline-actions,.migration-card .inline-actions{margin-top:8px;flex-wrap:wrap;gap:8px}
 .setup-disclosure+.setup-disclosure{margin-top:7px}
 .setup-summary{display:flex;align-items:center;gap:8px 14px;min-height:46px;padding:10px 16px;cursor:pointer;list-style:none;flex-wrap:wrap}
 .setup-summary::-webkit-details-marker{display:none}
 .setup-summary::after{content:'';width:7px;height:7px;border:solid var(--setup-muted);border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:-4px 2px 0 auto;flex:none}
 .setup-disclosure[open]>.setup-summary,.setup-summary:hover{background:var(--panel-inset);color:var(--blue-ink);border-radius:8px}
 .setup-disclosure[open]>.setup-summary::after{transform:rotate(225deg);margin-top:4px}
 .setup-summary:focus-visible{outline:2px solid var(--teal);outline-offset:2px;border-radius:8px}
 .setup-summary-title{font-size:13px;font-weight:650}
 .setup-summary-detail{font-size:12px;color:var(--setup-muted);min-width:0;flex:1 1 120px;overflow-wrap:anywhere}
 .setup-disclosure-body{border-top:1px solid var(--border);padding:12px 16px 16px}
 .setup-disclosure-body.component-list{border-radius:0}
 .setup-disclosure-body.settings-card,.setup-disclosure-body.migration-card,.setup-disclosure-body.sources{margin:0}
 .settings-card.setup-disclosure-body .settings-fields,.sources.setup-disclosure-body>div{margin:0}
 .migration-card.setup-disclosure-body p{margin-top:8px;color:var(--setup-muted)}
 .migration-progress{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-top:8px}
 .migration-progress>div{min-width:0}
 .setup-options .button,.setup-plan .button{white-space:normal}

.app-update{margin-bottom:16px;padding:16px 20px;background:var(--panel)}
 .update-heading{display:flex;align-items:center;gap:8px}
 .update-heading h3{font-size:14px}
 .update-body{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px 16px;margin-top:12px}
 .update-body>span{min-width:0;overflow-wrap:anywhere;font-size:12px;color:var(--overview-muted)}
 .update-body>span:is([data-update-status="available"],[data-update-status="downloading"],[data-update-status="restarting"]){color:var(--blue-ink);font-weight:650}
 .update-body>span[data-update-status="error"]{color:light-dark(#99452e,var(--night-danger));font-weight:650}
 .update-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
 .update-actions .button{white-space:normal}
 .update-notes{white-space:pre-wrap;font-family:inherit;max-height:240px;overflow:auto}
 .app-update p,.app-update details{margin-top:12px}
.jobs-summary{padding:18px;margin-bottom:16px;display:flex;gap:14px;align-items:center;flex-wrap:wrap}.jobs-summary small{flex-basis:100%}.job-retention{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.job-retention input{width:88px;padding:8px 10px;border:1px solid light-dark(#d5dde5,var(--night-line));border-radius:8px;font:inherit;background:light-dark(#fff,var(--night-surface));color:inherit}.job-retention input:focus-visible{outline:2px solid light-dark(#0b8274,var(--night-accent));outline-offset:2px}.jobs-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:14px 0}.jobs-toolbar input:not([type=checkbox]){flex:1;min-width:180px;padding:10px 12px;border:1px solid light-dark(#d5dde5,var(--night-line));border-radius:8px;font:inherit;background:light-dark(#fff,var(--night-surface));color:inherit}.jobs-toolbar input:not([type=checkbox]):focus-visible{outline:2px solid light-dark(#0b8274,var(--night-accent));outline-offset:2px}.job-rows{display:grid;gap:8px}.job-row{display:flex;align-items:center;gap:14px;padding:12px}.job-row img{width:54px;height:72px;object-fit:contain}.job-description{display:grid;gap:4px;min-width:0;flex:1}.job-description a,.job-description small{overflow-wrap:anywhere}.job-description small{color:var(--muted,light-dark(#667,var(--night-secondary)))}
</style>
