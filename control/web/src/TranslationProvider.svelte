<script>
 import InfoPopover from './InfoPopover.svelte';
 import Icon from './Icon.svelte';
 import {translationProviderNames} from './translationProviders.js';

 let {translation, live=false, locked, request, refresh, onselect} = $props();
 const id = $props.id();
 const draft = () => ({key:'', model:null, models:[], manual:false});
 let drafts = $state(Object.fromEntries(Object.keys(translationProviderNames).filter(name=>name!=='local').map(name=>[name,draft()])));
 let confirming = $state(false);
 let selection = $state(null), visible = $state(false);
 let busy = $state(''), message = $state(''), error = $state(false);
 let saved = $derived(translation?.provider || 'local');
 let provider = $derived(selection ?? saved);
 let current = $derived(drafts[provider]);
 let custom = $derived(provider==='oai');
 let serverChoice = $state(null);
 let servers = $derived(translation?.servers ?? {});
 let serverID = $derived(serverChoice ?? translation?.selected ?? '');
 let profile = $derived(custom ? servers[serverID] : translation?.profiles?.[provider]);
 let baseURL = $derived(current?.baseURL ?? profile?.baseURL ?? '');
 let serverName = $derived(current?.name ?? profile?.name ?? '');
 let format = $derived(current?.format ?? profile?.format ?? 'json');
 let changedAddress = $derived(custom && profile && baseURL.trim().replace(/\/+$/,'')!==profile.baseURL);
 function chooseServer(value){
  serverChoice=value;
  drafts.oai=draft();
  visible=confirming=error=false;
  message='';
 }
 let model = $derived(current?.model ?? profile?.model ?? '');
 let disabled = $derived(locked || !!busy);
 const effortLabels = {none:'끄기',minimal:'최소',low:'낮음',medium:'중간',high:'높음',xhigh:'매우 높음',max:'최대'};
 let localEffort = $state(null);
 let effortModel = $derived((current ? model : translation?.localModel || '').trim().toLowerCase().replace(/^models\//,''));
 let levels = $derived(translation?.effortRules?.[provider]?.find(rule=>rule.prefixes.some(prefix=>effortModel.startsWith(prefix)))?.levels ?? []);
 let selectedEffort = $derived(current ? current.reasoning ?? profile?.reasoning : localEffort ?? translation?.localReasoning);
 let effort = $derived(selectedEffort==='default' || levels.includes(selectedEffort) ? selectedEffort : (levels[0]==='none' || provider==='gemini' ? levels[0] : 'default'));
 let activeProfile = $derived(provider===saved && (!current || (model.trim()===profile?.model && !current.key && (!custom || (serverID===translation?.selected && !changedAddress && format===profile?.format)))));
 let savingEffort = $state(null);
 let effortLocked = $derived(!!busy || (locked && !(live && activeProfile)));
 async function changeEffort(e){
  const value=e.currentTarget.value;
  message=''; error=false;
  if(!activeProfile){
   if(current) current.reasoning=value;
   else localEffort=value;
   return;
  }
  const previous=effort;
  const select=e.currentTarget;
  busy='reasoning'; savingEffort=value;
  try {
   await request('translation/reasoning',{provider,model:current ? model.trim() : translation.localModel,serverID:custom ? serverID : '',reasoning:value});
   if(current) current.reasoning=null;
   else localEffort=null;
   await refresh();
   message='다음 번역 요청부터 적용됩니다.';
  } catch(err){
   select.value=previous;
   error=true;
   message=err?.message || '리즈닝 설정을 저장하지 못했습니다.';
  } finally {
   savingEffort=null; busy='';
  }
 }
 let canRequest = $derived(custom ? !!baseURL.trim() : !!current?.key.trim() || !!profile?.hasKey);

 async function run(action, clearKey = false, deleteServer = false){
  if(disabled) return;
  confirming = false;
  const key = clearKey || deleteServer ? '' : current?.key.trim() || '';
  const body = {provider, model:clearKey ? profile.model : current ? model.trim() : '', key, clearKey};
  if(levels.length && !clearKey && !deleteServer && action!=='models') body.reasoning=effort;
  busy = action;
  visible = error = false;
  message = '';
  let persisted = false;
  try {
   if(custom) Object.assign(body,{serverID, name:serverName.trim(), baseURL:baseURL.trim(), format, deleteServer});
   const result = await request('translation/' + action, body);
   if(action === 'models'){
    current.models = result.models; current.manual=false;
    message = result.models.length ? `모델 ${result.models.length}개를 불러왔습니다.` : '목록이 비어 있습니다. 모델 ID를 직접 입력하세요.';
   } else if(action === 'check'){
    message = '연결을 확인했습니다.';
   } else {
    persisted = true;
    if(current){
     current.key = '';
     if(!clearKey) current.model = null;
     if(clearKey) current.models = [];
    }
    await refresh();
    if(current) current.reasoning=null;
    else localEffort=null;
    if(custom) chooseServer(null);
    selection = null; onselect(null);
    message = deleteServer ? '서버를 삭제했습니다.' : clearKey ? '저장된 키를 삭제했습니다.' : '번역 설정을 저장했습니다.';
   }
  } catch(e){
   error = true;
   const detail = e?.message || '요청에 실패했습니다.';
   message = persisted ? '저장했지만 설정을 다시 불러오지 못했습니다.' : key ? detail.replaceAll(key,'••••') : detail;
   if(action === 'models') message += ' 모델 ID를 직접 입력할 수 있습니다.';
  } finally {
   busy = '';
  }
 }
</script>

{#snippet effortSelect()}
 <label for={id+'-reasoning'}>리즈닝</label>
 <select class="effort" id={id+'-reasoning'} value={savingEffort ?? effort} disabled={effortLocked} onchange={changeEffort}>
  <option value="default">기본</option>
  {#each levels as value}<option {value}>{effortLabels[value]}</option>{/each}
 </select>
{/snippet}

<div class="provider card">
 <div class="row">
  <label for={id}>번역 서비스</label>
  <InfoPopover title="번역 서비스">
   <p>저장하면 선택한 서비스가 적용됩니다. 외부 서비스는 로컬 번역 모델을 다운로드하거나 실행하지 않습니다. 이미지 인식은 계속 로컬에서 처리합니다.</p>
   {#if levels.length}
    <p>사용 중인 모델의 리즈닝은 변경 즉시 저장되고 다음 요청부터 적용됩니다. ‘기본’으로 두면 서버나 모델이 추론 방식을 결정합니다. 강도를 높이면 번역 시간과 토큰 사용량이 늘어날 수 있습니다.</p>
    {#if custom}<p>서버가 지원하는 단계를 선택하세요. ‘기본’은 추론 옵션을 보내지 않고, ‘끄기’는 none을 보냅니다.</p>{/if}
   {/if}
   <p>번역할 텍스트는 선택한 서비스로 전송되며 연결 확인과 번역에 비용이 발생할 수 있습니다. 키를 비워 두면 해당 서비스에 저장된 키를 사용합니다.</p>
   {#if custom}
    <p>관리 앱에서 접속할 API 기본 주소를 입력하세요. 서버에서 인증을 요구할 때만 키가 필요합니다. HTTP는 신뢰하는 내부망에서만 사용하세요.</p>
    <p>JSON은 JSON 객체를 요청합니다. 스키마는 항목별 구조를 지정합니다. 두 방식이 모두 실패하면 프롬프트를 선택하세요. 모델은 JSON으로 답해야 합니다.</p>
   {/if}
  </InfoPopover>
  <select {id} value={provider} disabled={disabled} onchange={e => {
   selection = e.currentTarget.value; confirming=false; onselect(selection);
   visible = false;
   message = '';
  }}>
   {#each Object.entries(translationProviderNames) as [value, name]}
    <option {value}>{name}</option>
   {/each}
  </select>
  {#if live && activeProfile && levels.length}<span>리즈닝 즉시 저장</span>{:else if locked}<span>API 중지 후 변경 가능</span>{/if}
  {#if !current}
   {#if levels.length}<div class="row">{@render effortSelect()}</div>{/if}
   <button type="button" class="button primary" disabled={disabled || (saved === provider && (!levels.length || effort===(translation?.localReasoning || levels[0])))} onclick={() => run('save')}>{busy ? '저장 중…' : '저장'}</button>
  {/if}
 </div>
 {#if current}
  {#if custom}
   {#if Object.keys(servers).length}
    <div class="row">
     <label for={id+'-server'}>서버</label>
     <select id={id+'-server'} value={serverID} disabled={disabled} onchange={e=>chooseServer(e.currentTarget.value)}>
      {#each Object.entries(servers) as [sid,entry]}
       <option value={sid}>{entry.name}</option>
      {/each}
      <option value="">+ 새 서버</option>
     </select>
     {#if serverID}<button type="button" class="remove" disabled={disabled} onclick={()=>confirming=confirming==='server'?false:'server'}>{confirming==='server'?'취소':'서버 삭제'}</button>{/if}
    </div>
   {/if}
   <div class="fields endpoint">
    <div>
     <label for={id+'-name'}>서버 이름</label>
     <input id={id+'-name'} class="wide" value={serverName} disabled={disabled} maxlength="50" placeholder="기본값은 호스트명" oninput={e=>{current.name=e.currentTarget.value;message='';}}/>
    </div>
    <div>
     <label for={id+'-base'}>API 기본 주소</label>
     <input id={id+'-base'} class="wide" value={baseURL} disabled={disabled} type="url" autocomplete="off" spellcheck="false" placeholder="http://127.0.0.1:8080/v1"
      oninput={e=>{current.baseURL=e.currentTarget.value;current.models=[];current.key='';current.manual=false;message='';confirming=false;visible=false;}}/>
    </div>
    <div>
     <label for={id+'-format'}>응답 형식</label>
     <select class="wide" id={id+'-format'} value={format} disabled={disabled} onchange={e=>{current.format=e.currentTarget.value;message='';}}>
      <option value="json">JSON</option><option value="schema">스키마</option><option value="prompt">프롬프트</option>
     </select>
    </div>
   </div>
   {#if changedAddress && profile?.hasKey}<span>주소 변경 시 기존 키가 삭제됩니다. 인증이 필요하면 새 키를 입력하세요.</span>{/if}
  {/if}
  <div class="fields" class:withEffort={levels.length>0}>
   <div>
    <div class="row">
     <label for={id+'-key'}>API 키</label>
     {#if profile?.hasKey && !changedAddress}
      <button type="button" class="remove" disabled={disabled} onclick={() => confirming=confirming==='key'?false:'key'}>{confirming==='key'?'취소':'저장된 키 삭제'}</button>
     {/if}
    </div>
    <div class="row">
     <input id={id+'-key'} type={visible ? 'text' : 'password'} autocomplete="off" spellcheck="false"
      disabled={disabled} placeholder={profile?.hasKey && !changedAddress ? '••••••••  저장됨' : custom ? '선택 사항' : 'API 키 입력'}
      value={current.key} oninput={e => {current.key = e.currentTarget.value; current.models = []; current.manual=false; message = '';}} />
     <button type="button" class="button secondary square" aria-label={visible ? '키 숨기기' : '입력한 키 보기'}
      disabled={disabled || !current.key} onclick={() => visible = !visible}>
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
       <path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>
       {#if visible}<path d="M3 3L21 21"/>{/if}
      </svg>
     </button>
    </div>
   </div>
   <div>
    <label for={id+'-model'}>번역 모델</label>
    <div class="row">
     {#if current.models.length && !current.manual}
      <select class="model" id={id+'-model'} disabled={disabled} value={model} onchange={e=>{
       const value=e.currentTarget.value;
       current.manual=value==='@manual';
       if(!current.manual)current.model=value;
       message='';
      }}>
       {#if !model}<option disabled value="">모델 선택</option>
       {:else if !current.models.includes(model)}<option value={model}>{model} (현재)</option>{/if}
       <option value="@manual">직접 입력</option>
       {#each current.models as name}<option value={name}>{name}</option>{/each}
      </select>
     {:else}
      <input id={id+'-model'} autocomplete="off" spellcheck="false" disabled={disabled}
       placeholder="모델 ID 입력 또는 목록 조회" value={model} oninput={e => {current.model = e.currentTarget.value; message = '';}} />
     {/if}
     <button type="button" class="button secondary square" title="모델 목록 새로고침" aria-label="모델 목록 새로고침"
      disabled={disabled || !canRequest} onclick={() => run('models')}><Icon name="refresh" size={17}/></button>
    </div>
   </div>
   {#if levels.length}<div>{@render effortSelect()}</div>{/if}
  </div>
 {/if}
 {#if confirming}
  <div class="row actions"><span>{confirming==='server'?'이 서버와 저장된 키를 삭제할까요?':'저장된 키를 삭제할까요?'} {provider===saved&&(!custom||confirming==='server'&&serverID===translation.selected)?'로컬 번역으로 돌아갑니다.':''}</span>
   <button type="button" class="button danger" disabled={disabled} onclick={()=>run('save',confirming==='key',confirming==='server')}>삭제</button></div>
 {:else if current || message || savingEffort}
  <div class="row actions">
   <span role="status" class:error>{savingEffort ? '리즈닝 저장 중…' : busy === 'models' ? '모델 목록을 불러오는 중…' : message}</span>
   {#if current}
    <button type="button" class="button secondary" disabled={disabled || !canRequest || !model.trim()} onclick={() => run('check')}>{busy === 'check' ? '확인 중…' : '연결 확인'}</button>
    <button type="button" class="button primary" disabled={disabled || !canRequest || !model.trim()} onclick={() => run('save')}>{busy === 'save' ? '저장 중…' : '저장'}</button>
   {/if}
  </div>
 {/if}
</div>

<style>
 .provider{display:grid;gap:12px;padding:14px 16px;margin-bottom:12px;font-size:12px;color:var(--ink)}
 .row{display:flex;align-items:center;gap:7px;min-width:0}
 label{font-weight:650;white-space:nowrap}
 .fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:12px}
 .fields>div{display:grid;grid-template-rows:22px auto;align-items:center;gap:4px;min-width:0}
 input,select{flex:1;min-width:0;width:0;height:34px;padding:0 9px;border:1px solid var(--border);border-radius:7px;background:var(--panel-inset);color:var(--ink);font-size:12px}
 .endpoint{grid-template-columns:minmax(0,1fr) minmax(0,2fr) minmax(96px,.7fr)}
 .wide{width:100%;max-width:none;box-sizing:border-box}
 .provider>.row:first-child{flex-wrap:wrap}
 .provider>.row:first-child>select{min-width:125px}
 .fields.withEffort{grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(108px,.35fr)}
 .fields select.effort{width:100%;max-width:none}
 .row select.effort{width:105px;min-width:0;flex:none}
 @media(max-width:760px){.endpoint,.fields.withEffort{grid-template-columns:1fr}}
 select.model{max-width:none;min-width:0}
 select{margin-right:auto;max-width:280px}
 .provider .button{height:34px;padding:0 13px}
 .provider .square{width:34px;padding:0;flex:none}
 .remove{margin-left:auto;font-size:11px;padding:2px}
 .remove,.error{color:var(--danger-ink)}
 .actions{flex-wrap:wrap;justify-content:flex-end}
 span{flex:1 1 120px;overflow-wrap:anywhere;color:var(--teal-ink);line-height:1.6}
 @media(max-width:480px){.provider{padding:12px}.provider>.row:first-child{flex-wrap:wrap}select{min-width:125px}}
</style>
