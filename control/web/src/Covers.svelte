<script>
 import {onMount, tick} from 'svelte';
 import ActionDialog from './ActionDialog.svelte';
 import CoverGeometry from './CoverGeometry.svelte';
 import Icon from './Icon.svelte';
 import {anchorNames, centerAnchorNames, defaultEllipseRatio, insideCover, isArc, regionArc} from './cover-arc.js';

 let {initialId='', onselect, local=false} = $props();
 const scopes = {title:'제목만', subtitle:'제목과 부제', poster:'포스터 전체'};
 const roles = {title:'제목', subtitle:'부제', copy:'홍보 문구', credit:'작가·제작진'};
 const statuses = {queued:'대기 중', running:'처리 중', review:'검토 대기', done:'완료', error:'오류', canceled:'취소됨'};
 const layouts = {horizontal:'가로', vertical:'세로', curve:'자유 곡선', arc:'3점 원호', ellipse:'타원호'};
 const colorFields = [
  {key:'ink', label:'글자색', fallback:'#111111', empty:'자동', clear:'자동'},
  {key:'outline', label:'외곽선', fallback:'#ffffff', empty:'없음', clear:'끄기'},
  {key:'glow', label:'광채', fallback:'#ffcc66', empty:'없음', clear:'끄기'}
 ];
 const isHexColor = value => /^#[0-9a-f]{6}$/i.test(value);
 const phases = {queued:'대기', working:'처리 중', running:'처리 중', done:'완료', error:'오류', skipped:'건너뜀'};
 const activeJob = job => job?.status === 'queued' || job?.status === 'running';
 const jobPath = id => '/' + encodeURIComponent(id);
 const nameOf = job => job.title || job.pages?.[0]?.name || job.id;
 const models = [
  ['제목 분석','Qwen3VL-8B-Instruct-Q4_K_M.gguf','Qwen/Qwen3-VL-8B-Instruct-GGUF/blob/f982a07559d4a2f6c8744d840bf6fccab30eea96/Qwen3VL-8B-Instruct-Q4_K_M.gguf'],
  ['이미지 인식','mmproj-Qwen3VL-8B-Instruct-F16.gguf','Qwen/Qwen3-VL-8B-Instruct-GGUF/blob/f982a07559d4a2f6c8744d840bf6fccab30eea96/mmproj-Qwen3VL-8B-Instruct-F16.gguf'],
  ['Turbo 로고','qwen-image-2.1-turbo-Q4_K_M.gguf','unsloth/Qwen-Image-2.1-Turbo-GGUF/blob/bd53e520a64472adaff780da0b2f2d7eb1605e30/qwen-image-2.1-turbo-Q4_K_M.gguf'],
  ['Turbo 이미지 복원','qwen_image_2.1_vae_bf16.safetensors','Comfy-Org/Qwen-Image-2.1/blob/aacf31a6d48e707f352ecba714cee0680da3479b/vae/qwen_image_2.1_vae_bf16.safetensors']
 ];

 let jobs = $state([]), detail = $state(null), selectedId = $state(''), engine = $state(null);
 let fonts = $state([]), fontError = $state(''), loaded = $state(false), loading = $state(false);
 let busy = $state(false), error = $state(''), notice = $state('');
 let pages = $state([]), title = $state(''), scope = $state('title'), direction = $state('rtl'), method = $state('auto');
 let analysisTitle = $state(''), analysisScope = $state('title'), analysisEngine = $state('auto');
 let retention = $state(0), savedRetention = $state(null), checked = $state([]), deleteIds = $state([]);
 let regions = $state([]), selectedRegion = $state(0), savedRegions = $state('[]');
 let asset = $state(''), imageURL = $state(''), imageError = $state(''), placement = $state('');
 let previewFamily = $state(''), previewFontFailed = $state(false);
 const faceLoads = new Map(), visibleOptions = new Set(), fontLifetime = new AbortController();
 let optionObserver, loadingOptions = 0;
 let refreshVersion = 0, focusSelected = false;
 let detailHeading = $state();
 const dirty = $derived(JSON.stringify(regions) !== savedRegions);
 const region = $derived(regions[selectedRegion]);
 const editable = $derived(detail?.width > 0 && detail?.height > 0 && !activeJob(detail));
 // Match the renderer's automatic typeset face for each role.
 const defaultFont = $derived(region?.role === 'title' ? 'straighttitle-bold' : 'dialogue');
 const previewFont = $derived(editable && region ? (region.font && region.font !== 'auto' ? region.font : defaultFont) : '');
 const allowedRoles = $derived(detail?.scope === 'poster' ? Object.keys(roles) : detail?.scope === 'subtitle' ? ['title','subtitle'] : ['title']);
 const previewAsset = $derived(asset || (detail?.status === 'done' && !detail.pendingEdits ? 'cover.png' : 'original.png'));
 const imagePath = $derived(detail?.width && detail?.height
  ? jobPath(detail.id)+'/image/'+previewAsset+'?v='+encodeURIComponent(detail.revision || 0) : '');
 const assets = $derived.by(() => {
  if (!detail) return [];
  const list = [['original.png','원본 전체']];
  const hasOutput = detail.status === 'done' || detail.revision > 0;
  const previous = detail.pendingEdits ? '이전 ' : '';
  if (hasOutput) list.push(['cover.png',previous+'완성 표지'],['logo.png',previous+'투명 로고']);
  for (const [i, page] of (detail.pages || []).entries()) {
   const label = (i+1) + '쪽' + (page.name ? ' · ' + page.name : '');
   list.push(['page-'+(i+1)+'.png', '원본 '+label]);
   if (hasOutput) list.push(['cover-'+(i+1)+'.png', previous+'완성 '+label]);
  }
  return list;
 });

 async function coverFetch(path = '', body, signal) {
  const headers = {'X-Manga-Control':'1'};
  let payload = body;
  if (body !== undefined && !(body instanceof FormData)) {
   headers['Content-Type'] = 'application/json';
   payload = JSON.stringify(body);
  }
  const response = await fetch('/api/covers'+path, {
   method:body === undefined ? 'GET' : 'POST', headers, body:payload,
   signal:signal || AbortSignal.timeout(body === undefined ? 30000 : 120000)
  });
  if (!response.ok) {
   const message = await response.json().catch(() => ({}));
   throw Error(message?.error || '표지 작업 요청 실패 (HTTP '+response.status+')');
  }
  return response;
 }
 async function read(path, body) {
  const response = await coverFetch(path, body);
  const text = await response.text();
  return text ? JSON.parse(text) : null;
 }

 function select(id) {
  selectedId = id; detail = null; regions = []; savedRegions = '[]'; selectedRegion = 0; asset = ''; placement = '';
 }
 async function refresh() {
  const version = ++refreshVersion;
  loading = true;
  try {
   const list = await read('');
   if (version !== refreshVersion) return;
   jobs = list.jobs || []; engine = list.engine; loaded = true;
   if (savedRetention === null || retention === savedRetention) retention = list.retentionDays;
   savedRetention = list.retentionDays;
   checked = checked.filter(id => jobs.some(j => j.id === id && !activeJob(j)));
   if (!selectedId) select(jobs[0]?.id || '');
   if (!selectedId) return;
   const next = await read(jobPath(selectedId));
   if (version !== refreshVersion || next.id !== selectedId) return;
   if (!detail || detail.id !== next.id) {
    analysisTitle = next.title || ''; analysisScope = next.scope; analysisEngine = next.engine || 'auto';
   }
   if (!dirty) loadRegions(next);
   detail = next;
   if (focusSelected) {
    focusSelected = false; await tick();
    if (version===refreshVersion) detailHeading?.focus();
   }
  } catch (e) {
   if (version === refreshVersion) throw e;
  } finally {
   if (version === refreshVersion) loading = false;
  }
 }
 async function reload() {
  error = '';
  try { await refresh(); } catch (e) { error = e.message; }
 }
 async function loadFonts() {
  try { fonts = await read('/fonts') || []; fontError = ''; }
  catch (e) { fontError = '글꼴 목록을 불러오지 못했습니다. '+e.message; }
 }
 function loadFace(id) {
  if (!faceLoads.has(id)) {
   const load = coverFetch('/fonts/'+encodeURIComponent(id), undefined, fontLifetime.signal)
    .then(response => response.arrayBuffer())
    .then(bytes => new FontFace('CoverPreview_'+id, bytes).load())
    .then(face => { if (!fontLifetime.signal.aborted) document.fonts.add(face); return face; })
    .catch(e => { faceLoads.delete(id); throw e; });
   faceLoads.set(id,load);
  }
  return faceLoads.get(id);
 }
 $effect(() => {
  const id = previewFont;
  let current = true;
  previewFamily = ''; previewFontFailed = false;
  if (id) loadFace(id).then(face => {
   if (current) previewFamily = face.family;
  }).catch(() => { if (current) previewFontFailed = true; });
  return () => { current = false; };
 });

 function previewVisibleOptions() {
  for (const option of visibleOptions) {
   if (loadingOptions >= 2) break;
   if (!option.closest('select')?.matches(':open')) continue;
   visibleOptions.delete(option);
   optionObserver.unobserve(option);
   loadingOptions++;
   loadFace(option.value).then(face => { option.style.fontFamily = face.family; })
    .catch(() => {}).finally(() => { loadingOptions--; previewVisibleOptions(); });
  }
 }
 function observeOption(option) {
  if (!window.IntersectionObserver || !CSS.supports('appearance: base-select') || !CSS.supports('selector(:open)')) return;
  optionObserver ??= new IntersectionObserver(entries => {
   for (const entry of entries) {
    if (entry.isIntersecting) visibleOptions.add(entry.target);
    else visibleOptions.delete(entry.target);
   }
   previewVisibleOptions();
  });
  optionObserver.observe(option);
  return {destroy() { optionObserver.unobserve(option); visibleOptions.delete(option); }};
 }
 onMount(() => {
  if (initialId) { select(initialId); focusSelected = true; }
  reload(); loadFonts();
  const timer = setInterval(() => {
   if (!busy && !loading && (jobs.some(activeJob) || activeJob(detail))) reload();
  }, 2000);
  return () => {
   clearInterval(timer); ++refreshVersion;
   optionObserver?.disconnect(); visibleOptions.clear(); fontLifetime.abort();
   for (const load of faceLoads.values()) load.then(face=>document.fonts.delete(face),()=>{});
  };
 });

 $effect(() => {
  const path = imagePath;
  imageURL = ''; imageError = '';
  if (!path) return;
  const controller = new AbortController();
  let url;
  coverFetch(path, undefined, controller.signal)
   .then(response => response.blob()).then(blob => {
    if (!controller.signal.aborted) { url = URL.createObjectURL(blob); imageURL = url; }
   }).catch(e => { if (!controller.signal.aborted) imageError = e.message; });
  return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
 });

 async function change(action) {
  if (busy) return;
  ++refreshVersion; loading = false; busy = true; error = notice = '';
  try { await action(); await refresh(); }
  catch (e) { error = e.message; }
  finally { busy = false; }
 }
 function discardOK() {
  return !dirty || window.confirm('저장하지 않은 편집을 버릴까요?');
 }
 function openJob(id) {
  if (id === selectedId || busy || !discardOK()) return;
  select(id); onselect(id); focusSelected = true; notice = ''; reload();
 }
 function pickFiles(event) {
  const picked = Array.from(event.currentTarget.files);
  event.currentTarget.value = ''; error = '';
  if (!picked.length) return;
  if (picked.length + pages.length > 2) { error = '표지는 한 작업에 최대 두 장까지 추가할 수 있습니다.'; return; }
  if (picked.some(f => !['image/png','image/jpeg'].includes(f.type) && (f.type || !/\.(png|jpe?g)$/i.test(f.name)))) {
   error = 'PNG 또는 JPG 이미지를 선택하세요.'; return;
  }
  if (picked.some(f => f.size > 12*1024*1024)) { error = '이미지 한 장은 12 MiB 이하여야 합니다.'; return; }
  pages = [...pages,...picked];
 }
 function start() {
  if (!pages.length || busy || !discardOK()) return;
  change(async () => {
   const data = new FormData();
   for (const page of pages) data.append('pages',page);
   data.set('scope',scope); data.set('direction',direction); data.set('engine',method);
   if (title.trim()) data.set('title',title.trim());
   const created = await read('',data);
   select(created.id); onselect(created.id); focusSelected = true;
   pages = []; title = ''; notice = '표지 작업을 추가했습니다.';
  });
 }
 function loadRegions(job) {
  regions = (job.regions || []).map(r => ({font:'',ink:'',outline:'',glow:'',rotation:0, ...r,
   layout:r.layout || 'horizontal', box:[...r.box], maskBox:[...(r.maskBox || r.box)], curve:(r.curve || []).map(p=>[...p])}));
  savedRegions = JSON.stringify(regions);
  selectedRegion = Math.min(selectedRegion, Math.max(0,regions.length-1));
 }
 function addRegion(box) {
  const w = detail.width, h = detail.height;
  const inset = Math.floor(w * 0.1), top = Math.floor(h * 0.1);
  box ??= [inset,top,w-inset,Math.min(h,top+Math.max(4,Math.round(h*0.2)))];
  let n = regions.length+1;
  while (regions.some(r=>r.id==='manual-'+n)) n++;
  const id = 'manual-'+n;
  regions = [...regions,{id,role:'title',source:'',translation:'',box,maskBox:[...box],layout:'horizontal',curve:[],rotation:0,
   ink:'#111111',outline:'#ffffff',glow:'',font:'',enabled:true}];
  selectedRegion = regions.length-1;
  asset = 'original.png';
 }
 function addPoint() {
  const [x,y,right,bottom] = region.box;
  const points = region.curve || [];
  region.curve = [...points,[points.length ? right : x,Math.round((y+bottom)/2)]];
 }
 function changeLayout(select) {
  const next=select.value;
  if (next==='arc') {
   asset='original.png'; placement='arc'; select.value=region.layout;
   return;
  }
  if (region.arcFromCenter) {
   region.curve=[];
   region.arcFromCenter=false;
   region.arcReverse=false;
  }
  if (next==='ellipse') {
   if (region.curve.length!==3) region.curve=[];
   region.rotation=0;
   region.ellipseRatio ||= defaultEllipseRatio;
  }
  region.layout=next;
 }
 function commitEdits(rendering) {
  change(async () => {
   const validBox=([l,t,r,b])=>[l,t,r,b].every(Number.isInteger) && l>=0 && t>=0 && r<=detail.width && b<=detail.height && r-l>=4 && b-t>=4;
   for (const r of regions) {
    const [x,y,right,bottom] = r.box;
    if (!validBox(r.box)) throw Error('글상자는 표지 이미지 안에서 가로·세로 각각 4px 이상이어야 합니다.');
    if (!validBox(r.maskBox)) throw Error('마스킹 영역은 표지 이미지 안에서 가로·세로 각각 4px 이상이어야 합니다.');
    if (rendering && r.enabled && r.layout === 'curve' && r.curve.length < 2)
     throw Error('곡선 배치에는 점이 두 개 이상 필요합니다.');
    const centered=r.layout==='arc' && r.arcFromCenter;
    if (centered) {
     if (r.curve.some(p=>!insideCover(p,detail.width,detail.height))) throw Error('호의 점은 표지 이미지 안에 배치하세요.');
    } else if (r.curve.some(([cx,cy])=>!Number.isInteger(cx) || !Number.isInteger(cy) || cx<x || cx>right || cy<y || cy>bottom)) {
     throw Error('곡선 점은 글자 영역 안의 정수 좌표로 입력하세요.');
    }
    if (rendering && isArc(r.layout)) {
     if (r.layout==='ellipse' && (!Number.isInteger(r.ellipseRatio) || r.ellipseRatio<25 || r.ellipseRatio>400))
      throw Error('타원호 세로 비율은 25~400% 사이로 입력하세요.');
     const arc=regionArc(r,detail.width,detail.height);
     if (!arc) throw Error(centered?'중심에서 떨어진 시작점과 다른 방향의 끝점을 지정하세요.':'호에는 일직선에 있지 않은 서로 다른 세 점이 필요합니다.');
     if (!arc.fits) throw Error('호 전체가 표지 이미지 안에 오도록 점을 옮기세요.');
    }
    if (!Number.isFinite(r.rotation) || Math.abs(r.rotation)>180) throw Error('회전은 -180°부터 180°까지 입력하세요.');
    if (colorFields.some(({key})=>r[key] && !isHexColor(r[key]))) throw Error('색상은 #RRGGBB 형식으로 입력하거나 비워 두세요.');
   }
   const next = await read(jobPath(detail.id)+(rendering?'/render':'/edits'),{regions});
   loadRegions(next);
   detail = next;
   if (rendering || activeJob(next)) asset = '';
  });
 }
 function keep() {
  const kept = !detail.kept;
  change(async () => { await read(jobPath(detail.id)+'/keep',{keep:kept}); notice = kept?'작업을 보관했습니다.':'작업 보관을 해제했습니다.'; });
 }
 function reanalyze() {
  if (busy || activeJob(detail) || !discardOK()) return;
  change(async () => {
   await read(jobPath(detail.id)+'/reanalyze',{scope:analysisScope,title:analysisTitle.trim(),engine:analysisEngine});
   savedRegions = JSON.stringify(regions); asset = '';
   notice = '저장된 원본으로 다시 분석을 요청했습니다.';
  });
 }
 function cancel() {
  change(async () => { await read(jobPath(detail.id)+'/cancel',{}); notice = '작업 취소를 요청했습니다.'; });
 }
 function removeJobs() {
  const ids = [...deleteIds];
  change(async () => {
   await read('/delete',{ids}); deleteIds = [];
   if (ids.includes(selectedId)) { select(''); onselect(''); }
   notice = ids.length+'개 작업을 삭제했습니다.';
  });
 }
 function savePolicy() {
  change(async () => { await read('/policy',{retentionDays:retention}); notice = '자동 정리 설정을 저장했습니다.'; });
 }
</script>

{#snippet scopeOptions()}
 {#each Object.entries(scopes) as [value,label]}<option {value}>{label}</option>{/each}
{/snippet}
{#snippet engineOptions()}
 <option value="auto">자동</option><option value="font">글꼴 합성</option><option value="turbo" disabled={!engine?.turbo}>Turbo</option>
{/snippet}

<section class="page-heading">
 <div><h1>표지·타이틀</h1><p>표지 한 장이나 양면 이미지를 올려 제목을 번역하고, 글자 배치를 편집하세요.</p></div>
 <button class="button secondary" onclick={reload} disabled={busy || loading}><Icon name="refresh" size={15}/> 새로고침</button>
</section>
{#if error}<p class="feedback problem" role="alert">{error}</p>{/if}
{#if notice}<p class="feedback" role="status">{notice}</p>{/if}

<section class="card cover-card" aria-label="새 표지 작업">
 <h2>새 표지 작업</h2>
 <form onsubmit={e => { e.preventDefault(); start(); }}>
  <fieldset disabled={busy} class="fields">
   <label class="wide">표지 이미지 <input type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" multiple onchange={pickFiles} disabled={pages.length===2}/><small>PNG · JPG, 최대 2장</small></label>
   {#if pages.length}
    <ol class="files wide">{#each pages as page,i}<li><span>{page.name}</span> <button type="button" class="text-button" onclick={()=>pages=pages.filter((_,index)=>index!==i)}>빼기</button></li>{/each}</ol>
    {#if pages.length===2}<button class="text-button" type="button" onclick={()=>pages=[pages[1],pages[0]]}>두 장 순서 바꾸기</button>{/if}
   {/if}
   <label class="wide">번역 제목 <input bind:value={title} maxlength="120" placeholder="선택 입력 · 비워 두면 자동 번역"/></label>
   <label>번역 범위 <select bind:value={scope}>{@render scopeOptions()}</select></label>
   <label>처리 방식 <select bind:value={method}>{@render engineOptions()}</select></label>
   {#if pages.length===2}<label>읽기 방향 <select bind:value={direction}><option value="rtl">오른쪽에서 왼쪽</option><option value="ltr">왼쪽에서 오른쪽</option></select></label>{/if}
  </fieldset>
  {#if engine?.message}<p class="hint">{engine.message}</p>{/if}
  {#if engine && !engine.available}<p class="hint">작업을 연 뒤 제목 영역과 번역문을 직접 추가할 수 있습니다.</p>{/if}
  <button class="button primary" disabled={busy || !pages.length || (method==='turbo' && !engine?.turbo)}>작업 시작</button>
 </form>
 <details class="model-info"><summary>선택 모델 설치 안내</summary>
  {#if engine}<p>제목 분석 · {engine.available?'사용 가능':'준비 필요'}　/　Turbo 로고 · {engine.turbo?'사용 가능':'준비 필요'}</p>{/if}
  <p>관리 서버의 <code>models/cover</code> 폴더에 사용할 모델을 넣으세요. 파일 이름을 누르면 Hugging Face의 파일 정보를 볼 수 있습니다.</p>
  <ul>{#each models as [purpose,file,source]}<li>{purpose} · <a href={'https://huggingface.co/'+source} target="_blank" rel="noreferrer">{file}</a></li>{/each}</ul>
  {#if local}<button class="button secondary" disabled={busy} onclick={()=>change(async()=>{await read('/open-models',{});notice='표지 모델 폴더를 열었습니다.';})}>모델 폴더 열기</button>{/if}
 </details>
</section>

<section class="card cover-card">
 <div class="row heading"><h2>표지 작업 <small>{jobs.length}개</small></h2>
  <button class="button secondary" disabled={busy || !checked.length} onclick={()=>deleteIds=[...checked]}>선택 삭제{checked.length?' ('+checked.length+')':''}</button>
 </div>
 {#if jobs.length}
  <ul class="jobs">{#each jobs as job (job.id)}
   <li class:current={selectedId===job.id}>
    <input type="checkbox" value={job.id} bind:group={checked} aria-label={nameOf(job)+' 삭제 대상 선택'} disabled={busy || activeJob(job)}/>
    <a class="job" href={'/?view=covers&cover='+encodeURIComponent(job.id)} aria-current={selectedId===job.id?'true':undefined}
     onclick={e=>{
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault(); openJob(job.id);
     }}>
     <strong>{nameOf(job)}</strong><span>{scopes[job.scope] || job.scope} · {statuses[job.status] || job.status}{job.kept?' · 보관됨':''}</span>
    </a>
   </li>{/each}</ul>
 {:else}<p class="hint">{loaded?'저장된 표지 작업이 없습니다.':loading?'작업을 불러오는 중…':'작업 목록을 불러오지 못했습니다.'}</p>{/if}
 <div class="row policy">
  <label>미보관 작업 자동 정리 <input type="number" min="0" max="365" step="1" bind:value={retention} disabled={busy || !loaded}/>일</label>
  <button class="button secondary" onclick={savePolicy} disabled={busy || !loaded || !Number.isInteger(retention) || retention<0 || retention>365 || retention===savedRetention}>설정 저장</button><small>0일이면 자동 삭제하지 않습니다.</small>
 </div>
</section>

{#if detail}
 <section class="card cover-card" aria-label="선택한 표지 작업">
  <div class="row heading"><div><h2 bind:this={detailHeading} tabindex="-1">{nameOf(detail)}</h2><p class="hint">{scopes[detail.scope]} · {statuses[detail.status] || detail.status}{detail.width?' · '+detail.width+' × '+detail.height+' px':''}</p></div>
   <div class="row"><button class="button secondary" onclick={keep} disabled={busy}>{detail.kept?'보관 해제':'작업 보관'}</button>
    {#if activeJob(detail)}<button class="button secondary interrupt" onclick={cancel} disabled={busy}>작업 취소</button>{/if}
   </div>
  </div>
  {#if detail.progress?.length}
   {@const latest = detail.progress.at(-1)}
   <details class="progress-log"><summary>처리 기록 · {latest.model || ''} {latest.action} · {phases[latest.phase] || latest.phase}</summary>
    <ol class="progress">{#each detail.progress as step}<li><strong>{step.model || ''}</strong> {step.action} <span>{phases[step.phase] || step.phase}</span></li>{/each}</ol>
   </details>
  {/if}
  {#if detail.error}<p class="feedback" class:problem={detail.status!=='review'} role={detail.status==='review'?'status':'alert'}>{detail.error}</p>{/if}
  {#if !activeJob(detail)}
   <form class="analyze" onsubmit={e=>{e.preventDefault();reanalyze();}}>
    <h3>저장된 원본 다시 분석</h3>
    <fieldset class="fields" disabled={busy}>
     <label class="wide">재분석 제목 <input bind:value={analysisTitle} maxlength="120" placeholder="선택 입력 · 비워 두면 자동 번역"/></label>
     <label>재분석 범위 <select bind:value={analysisScope}>{@render scopeOptions()}</select></label>
     <label>재분석 방식 <select bind:value={analysisEngine}>{@render engineOptions()}</select></label>
    </fieldset>
    <button class="button secondary" disabled={busy || (analysisEngine==='turbo' && !engine?.turbo)}>다시 분석</button>
   </form>
  {/if}
  {#if detail.width && detail.height}
   <div class="cover-editor">
    <section class="preview" aria-label="표지 미리보기">
     <div class="row heading"><label>이미지 <select value={previewAsset} onchange={e=>asset=e.currentTarget.value}>{#each assets as [value,label]}<option {value}>{label}</option>{/each}</select></label>
      {#if editable && previewAsset!=='original.png'}<button type="button" class="button secondary" disabled={busy} onclick={()=>asset='original.png'}>이미지에서 편집</button>{/if}
      {#if imageURL}<a class="button secondary" href={imageURL} download={nameOf(detail)+'-'+previewAsset}><Icon name="download" size={14}/> PNG 저장</a>{/if}
     </div>
     {#if imageURL}
      <CoverGeometry src={imageURL} alt={nameOf(detail)+' '+(assets.find(a=>a[0]===previewAsset)?.[1] || '')}
       width={detail.width} height={detail.height} active={previewAsset==='original.png' && editable} disabled={busy}
       {regions} {placement} onplacement={()=>placement=''} selected={selectedRegion} onselect={i=>selectedRegion=i} oncreate={addRegion}
       onchange={(i,patch)=>Object.assign(regions[i],patch)}/>
     {:else if imageError}<p class="feedback problem" role="alert">{imageError}</p>{:else}<p class="hint" role="status">이미지를 불러오는 중…</p>{/if}
    </section>

    {#if editable}
     <section class="edit" aria-label="글자 영역 편집">
      <div class="row heading"><h3>글자 영역</h3><button class="button secondary" onclick={()=>addRegion()} disabled={busy || regions.length>=64}>영역 추가</button></div>
      <div class="row edit-actions">
       <button class="button primary" disabled={busy || !dirty} onclick={()=>commitEdits(false)}>편집 저장</button>
       <button class="button secondary" disabled={busy || (!regions.length && !dirty && !detail.pendingEdits)} onclick={()=>commitEdits(true)}>렌더링</button>
       {#if !dirty && detail.pendingEdits}<small role="status">편집 저장됨 · 이미지에 반영하려면 렌더링</small>{/if}
      </div>
      {#if regions.length}
       <label>편집할 영역 <select bind:value={selectedRegion} disabled={busy}>{#each regions as r,i}<option value={i}>{i+1}. {roles[r.role]} · {r.translation || r.source || '새 영역'}{r.enabled===false?' (제외)':''}</option>{/each}</select></label>
      {:else}<p class="hint">영역을 추가하고 원본 이미지에서 글자가 들어갈 위치를 지정하세요.</p>{/if}
      {#if region}
       <fieldset class="fields" disabled={busy}>
        <label class="check wide"><input type="checkbox" bind:checked={region.enabled}/> 이 영역을 결과에 포함</label>
        <label>종류 <select bind:value={region.role}>{#each allowedRoles as value}<option {value}>{roles[value]}</option>{/each}</select></label>
        <label>배치 <select value={region.layout} onchange={e=>changeLayout(e.currentTarget)}>{#each Object.entries(layouts) as [value,label]}<option {value}>{label}</option>{/each}</select></label>
        <label class="wide">원문 <textarea rows="2" bind:value={region.source}></textarea></label>
        <label class="wide">번역문 <textarea rows="2" bind:value={region.translation}></textarea></label>
        <label>글꼴 <select class="font-picker" bind:value={region.font} style:font-family={previewFamily || null}>
         <option value={region.font==='auto'?'auto':''} style:font-family={previewFont===defaultFont ? previewFamily : null}>기본 글꼴 · {fonts.find(f=>f.id===defaultFont)?.label || (region.role==='title'?'곧은제목 굵게':'바른돋움')}</option>
         {#if region.font && region.font!=='auto' && !fonts.some(f=>f.id===region.font)}<option value={region.font}>{region.font}</option>{/if}
         {#each fonts as font (font.id)}<option value={font.id} use:observeOption>{font.label}</option>{/each}
        </select></label>
        {#if region.layout==='ellipse'}
         <label>타원호 세로 비율 (%) <input type="number" min="25" max="400" step="1" bind:value={region.ellipseRatio}/></label>
        {:else if region.layout!=='arc'}
         <label>회전 (°) <input type="number" min="-180" max="180" step="any" bind:value={region.rotation}/></label>
        {/if}
        {#if previewFontFailed}<small class="wide" role="status">선택한 글꼴의 미리보기를 불러오지 못했습니다.</small>
        {:else if previewFamily}<p class="font-sample wide" aria-label="표지 글꼴 미리보기" style:font-family={previewFamily}>{region.translation?.trim() || detail.title || '표지 제목 미리보기'}</p>{/if}
        {#if fontError}<small class="wide">{fontError} <button class="text-button" onclick={loadFonts}>다시 시도</button></small>{/if}
        <details class="wide coordinates">
         <summary>좌표 직접 입력</summary>
         <div class="bounds" role="group" aria-label="글상자 좌표">{#each ['왼쪽','위','오른쪽','아래'] as label,i}<label>{label} (px)<input type="number" min="0" max={i%2?detail.height:detail.width} bind:value={region.box[i]}/></label>{/each}</div>
         <div class="bounds" role="group" aria-label="마스킹 영역 좌표">{#each ['왼쪽','위','오른쪽','아래'] as label,i}<label>마스킹 {label} (px)<input type="number" min="0" max={i%2?detail.height:detail.width} bind:value={region.maskBox[i]}/></label>{/each}</div>
         {#if region.layout==='curve'}
          <div class="row"><strong>곡선 좌표 (px)</strong><button type="button" class="text-button" disabled={region.curve.length>=24} onclick={addPoint}>점 추가</button></div>
          {#each region.curve || [] as point,i}<div class="point"><label>X <input type="number" bind:value={point[0]}/></label><label>Y <input type="number" bind:value={point[1]}/></label><button type="button" class="text-button" aria-label={(i+1)+'번 점 삭제'} onclick={()=>region.curve=region.curve.filter((_,j)=>j!==i)}>삭제</button></div>{/each}
         {/if}
         {#if isArc(region.layout)}
          {#each region.curve as point,i}
           {@const name=(region.layout==='arc' && region.arcFromCenter ? centerAnchorNames : anchorNames)[i]}
           <div class="point"><label>{name} X <input type="number" bind:value={point[0]}/></label><label>{name} Y <input type="number" bind:value={point[1]}/></label></div>
          {/each}
         {/if}
        </details>
        {#each colorFields as {key,label,fallback,empty,clear}}
         <div class="color-field">
          <div class="color-heading">
           <label for={'cover-hex-'+key}>{label}</label>
           {#if region[key]}
            <button class="text-button color-clear" type="button" aria-label={label+' '+clear}
             onclick={()=>region[key]=''}>{clear}</button>
           {/if}
          </div>
          <div class="color-inputs">
           <input type="color" aria-label={label+' 선택'} class:unset={!isHexColor(region[key])}
            value={isHexColor(region[key]) ? region[key] : fallback} oninput={event=>region[key]=event.currentTarget.value}/>
           <input id={'cover-hex-'+key} aria-label={label+' HEX'} bind:value={region[key]} placeholder={empty}
            maxlength="7" spellcheck="false" autocomplete="off"/>
          </div>
         </div>
        {/each}
       </fieldset>
      {/if}
      <div class="row">
       {#if region}<button class="text-button" disabled={busy} onclick={()=>{
        regions=regions.filter((_,i)=>i!==selectedRegion); selectedRegion=Math.max(0,selectedRegion-1);
       }}>영역 삭제</button>{/if}
       {#if dirty}<button class="text-button" disabled={busy} onclick={()=>loadRegions(detail)}>변경 취소</button>{/if}
      </div>
     </section>
    {/if}
   </div>
  {/if}
 </section>
{:else if selectedId && loading}<p class="hint" role="status">선택한 작업을 불러오는 중…</p>{/if}

{#if deleteIds.length}
 <ActionDialog title="표지 작업 삭제" {busy} oncancel={()=>deleteIds=[]}>
  <p>선택한 작업 {deleteIds.length}개와 해당 이미지 파일을 삭제할까요?</p>
  {#if error}<p role="alert">{error}</p>{/if}
  <div class="dialog-actions"><button class="button secondary" data-initial-focus disabled={busy} onclick={()=>deleteIds=[]}>취소</button>
 <button class="button destructive" disabled={busy} onclick={removeJobs}>삭제 확인</button></div>
 </ActionDialog>
{/if}

<style>
 .cover-card{padding:20px;margin-bottom:16px;min-width:0}
 .row,.check,.policy label{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
 .heading{justify-content:space-between;margin-bottom:12px}
 .edit-actions{margin-bottom:10px}
 .fields,.bounds,.point{display:grid;gap:12px}
 .fields{border:0;padding:0;margin:12px 0 16px;grid-template-columns:repeat(2,minmax(0,1fr))}
 .wide{grid-column:1/-1}
 label{display:grid;gap:5px;min-width:0;font-size:12px}
 input:not([type=checkbox]),select,textarea{box-sizing:border-box;width:100%;min-width:0;padding:8px;border-radius:6px;border:1px solid var(--border);font:inherit;color:inherit;background:light-dark(white,var(--night-surface))}
 textarea{resize:vertical}
 .font-sample{font-size:1.6rem;line-height:1.45;margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
 @supports (appearance:base-select){
  .font-picker,.font-picker::picker(select){appearance:base-select}
  .font-picker::picker(select){max-height:min(15rem,42vh);overflow:auto;border:1px solid var(--border);border-radius:6px;background:light-dark(white,var(--night-surface));color:var(--ink)}
  .font-picker option{font-family:system-ui,sans-serif;padding:5px 8px;min-height:30px}
 }
 small,.hint,.job span,.progress span{color:var(--muted);font-size:12px}
 .hint,.feedback{margin:8px 0 12px;overflow-wrap:anywhere}
 .model-info,.analyze{border-top:1px solid var(--border);margin-top:16px;padding-top:12px}
 .model-info summary{cursor:pointer}.model-info p,.model-info li{margin:7px 0;overflow-wrap:anywhere}
 .model-info ul{padding-left:20px}
 .feedback{padding:10px;background:light-dark(#eaf6f2,var(--night-surface));border-radius:6px}
 .problem{color:light-dark(#9a352f,#ffa99d)}
 .files,.progress{padding-left:20px;margin:0}.files li,.progress li{padding:3px 0;overflow-wrap:anywhere}
 .jobs{list-style:none;padding:0;margin:0 0 12px;max-height:22rem;overflow:auto}
 .jobs li{display:flex;align-items:center;gap:10px;padding:1px 8px;border-bottom:1px solid var(--border)}
 .jobs .current{background:light-dark(#eaf5f2,var(--night-selected))}
 .job{padding:10px 0;display:flex;justify-content:space-between;align-items:center;gap:10px;flex:1;min-width:0;text-decoration:none;color:inherit}
 .job strong,h2{overflow-wrap:anywhere}.job span{flex-shrink:0}
 .policy{padding-top:8px}.policy input[type=number]{width:5rem}
 .progress-log{margin:12px 0}.progress-log summary{cursor:pointer}.progress{margin-top:8px;max-height:12rem;overflow:auto}
 .cover-editor{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(245px,1fr);gap:20px;align-items:start;margin-top:16px}
 .preview:only-child{grid-column:1/-1}.preview .heading label{flex:1}
 .preview,.edit{min-width:0}.edit{border-left:1px solid var(--border);padding-left:16px}
 .coordinates summary{cursor:pointer;font-size:12px}
 .coordinates .bounds,.coordinates .row{margin-top:8px}
 .bounds{grid-template-columns:repeat(4,minmax(0,1fr));gap:5px}
 .point{grid-template-columns:1fr 1fr auto;align-items:end;margin-top:5px}
 .color-field{display:grid;gap:5px;min-width:0}
 .color-heading{display:flex;align-items:center;justify-content:space-between;gap:5px;min-height:22px}
 .color-clear{padding:0 2px;font-size:12px}
 .color-inputs{display:grid;grid-template-columns:34px minmax(0,1fr);gap:5px}
 .color-inputs input[type=color]{padding:4px;cursor:pointer}
 .color-inputs input[type=color]::-webkit-color-swatch-wrapper{padding:0}
 .color-inputs input[type=color]::-webkit-color-swatch{border:1px solid var(--border);border-radius:3px}
 .color-inputs input[type=color]::-moz-color-swatch{border:1px solid var(--border);border-radius:3px}
 .color-inputs input.unset::-webkit-color-swatch{background:linear-gradient(135deg,transparent 46%,var(--muted) 47%,var(--muted) 53%,transparent 54%) !important}
 .color-inputs input.unset::-moz-color-swatch{background:linear-gradient(135deg,transparent 46%,var(--muted) 47%,var(--muted) 53%,transparent 54%) !important}
 a.button{text-decoration:none}
 @media(max-width:960px){.cover-editor{grid-template-columns:1fr}.edit{border-left:0;padding-left:0;border-top:1px solid var(--border);padding-top:16px}}
 @media(max-width:520px){.cover-card{padding:14px}.job{display:grid}.fields{grid-template-columns:minmax(0,1fr)}.bounds{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
