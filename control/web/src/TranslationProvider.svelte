<script>
 import InfoPopover from './InfoPopover.svelte';
 import Icon from './Icon.svelte';
 import {translationProviderNames} from './translationProviders.js';

 let {translation, locked, request, refresh, onselect} = $props();
 const id = $props.id();
 const draft = () => ({key:'', model:null, models:[], manual:false});
 let drafts = $state(Object.fromEntries(Object.keys(translationProviderNames).filter(name=>name!=='local').map(name=>[name,draft()])));
 let confirming = $state(false);
 let selection = $state(null), visible = $state(false);
 let busy = $state(''), message = $state(''), error = $state(false);
 let saved = $derived(translation?.provider || 'local');
 let provider = $derived(selection ?? saved);
 let current = $derived(drafts[provider]);
 let profile = $derived(translation?.profiles?.[provider]);
 let model = $derived(current?.model ?? profile?.model ?? '');
 let disabled = $derived(locked || !!busy);
 let hasKey = $derived(!!current?.key.trim() || !!profile?.hasKey);

 async function run(action, clearKey = false){
  if(disabled) return;
  confirming = false;
  const key = clearKey ? '' : current?.key.trim() || '';
  const body = {provider, model:clearKey ? profile.model : current ? model.trim() : '', key, clearKey};
  busy = action;
  visible = error = false;
  message = '';
  let persisted = false;
  try {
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
    selection = null; onselect(null);
    message = clearKey ? '저장된 키를 삭제했습니다.' : '번역 설정을 저장했습니다.';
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

<div class="provider card">
 <div class="row">
  <label for={id}>번역 서비스</label>
  <InfoPopover title="번역 서비스">
   <p>저장하면 선택한 서비스가 적용됩니다. 외부 서비스는 로컬 번역 모델을 다운로드하거나 실행하지 않습니다. 이미지 인식은 계속 로컬에서 처리합니다.</p>
   <p>번역할 텍스트는 선택한 서비스로 전송되며 연결 확인과 번역에 비용이 발생할 수 있습니다. 키를 비워 두면 해당 서비스에 저장된 키를 사용합니다.</p>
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
  {#if locked}<span>API 중지 후 변경 가능</span>{/if}
  {#if !current}
   <button type="button" class="button primary" disabled={disabled || saved === provider} onclick={() => run('save')}>{busy ? '저장 중…' : '저장'}</button>
  {/if}
 </div>
 {#if current}
  <div class="fields">
   <div>
    <div class="row">
     <label for={id+'-key'}>API 키</label>
     {#if profile?.hasKey}
      <button type="button" class="remove" disabled={disabled} onclick={() => confirming=!confirming}>{confirming?'취소':'저장된 키 삭제'}</button>
     {/if}
    </div>
    <div class="row">
     <input id={id+'-key'} type={visible ? 'text' : 'password'} autocomplete="off" spellcheck="false"
      disabled={disabled} placeholder={profile?.hasKey ? '••••••••  저장됨' : 'API 키 입력'}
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
      disabled={disabled || !hasKey} onclick={() => run('models')}><Icon name="refresh" size={17}/></button>
    </div>
   </div>
  </div>
 {/if}
 {#if confirming}
  <div class="row actions"><span>저장된 키를 삭제할까요? {provider===saved?'로컬 번역으로 돌아갑니다.':''}</span>
   <button type="button" class="button danger" disabled={disabled} onclick={()=>run('save',true)}>삭제</button></div>
 {:else if current || message}
  <div class="row actions">
   <span role="status" class:error>{busy === 'models' ? '모델 목록을 불러오는 중…' : message}</span>
   {#if current}
    <button type="button" class="button secondary" disabled={disabled || !hasKey || !model.trim()} onclick={() => run('check')}>{busy === 'check' ? '확인 중…' : '연결 확인'}</button>
    <button type="button" class="button primary" disabled={disabled || !hasKey || !model.trim()} onclick={() => run('save')}>{busy === 'save' ? '저장 중…' : '저장'}</button>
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
