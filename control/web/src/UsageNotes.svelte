<script>
 import {onMount} from 'svelte';
 import ActionDialog from './ActionDialog.svelte';

 let {request}=$props();
 let prefs=$state(null);
 let doc=$state(null), busy=$state(false), error=$state(''), notice=$state('');
 let dialog=$state(''), index=$state(-1), forms=$state(''), note=$state('');

 async function load(){
  busy=true; error=notice='';
  try { [doc,prefs]=await Promise.all([request('usage-notes'),request('dialogue-styles')]); }
  catch(e){ error=e.message; }
  finally { busy=false; }
 }
 onMount(()=>{load();});

 async function toggleUsage(){
  busy=true;error=notice='';
  try{
   await request('dialogue-styles',{settings:{...prefs.settings,usageEnabled:!prefs.settings.usageEnabled},revision:prefs.revision});
   prefs=await request('dialogue-styles');
  }catch(e){error=e.message;}finally{busy=false;}
 }
 function open(mode, i=-1){
  index=i;
  forms=doc.rules[i]?.forms.join('\n') ?? '';
  note=doc.rules[i]?.note ?? '';
  error=notice=''; dialog=mode;
 }
 function close(){
  dialog=''; error='';
 }
 async function save(){
  if(busy)return;
  error=''; busy=true;
  try {
   const rules=doc.rules.slice();
   if(dialog==='delete')rules.splice(index,1);
   else {
    const entry={forms:forms.split('\n').map(s=>s.trim()).filter(Boolean),note:note.trim()};
    if(!entry.forms.length||!entry.note)throw Error('원문 표현과 뜻풀이를 입력하세요.');
    if(index<0)rules.push(entry);
    else rules[index]=entry;
   }
   doc=await request('usage-notes',{rules,revision:doc.revision});
   notice=dialog==='delete'?'메모를 삭제했습니다.':'메모를 저장했습니다.';
   close();
  }catch(e){error=e.message;}
  finally{busy=false;}
 }
</script>

<section class="page-heading">
 <div><h1>용법 메모</h1><p>Gemma가 일본어 대사를 한국어로 번역할 때 원문과 일치하는 표현의 뜻풀이를 참고합니다. 경량 처리에서는 이 단계를 건너뜁니다.</p></div>
 <div class="actions">
  {#if prefs}<label><input type="checkbox" checked={prefs.settings.usageEnabled} disabled={busy} onchange={toggleUsage}> 용법 메모 사용</label>{/if}
  <button class="button secondary" disabled={busy} onclick={load}>목록 새로고침</button>
  <button class="button primary" disabled={busy||!doc} onclick={()=>open('edit')}>메모 추가</button>
 </div>
</section>
{#if error && !dialog}<p role="alert">{error}</p>{/if}
{#if notice}<p role="status">{notice}</p>{/if}
{#if doc}
 <ul class="card notes">
  {#each doc.rules as rule,i}
   <li>
    <div><strong lang="ja">{rule.forms[0]}</strong>
     {#if rule.forms.length>1}<span lang="ja" class="aliases">{rule.forms.slice(1).join(' · ')}</span>{/if}
     <p>{rule.note}</p>
    </div>
    <div class="actions">
     <button class="button secondary" aria-label={rule.forms[0]+' 수정'} onclick={()=>open('edit',i)}>수정</button>
     <button class="button secondary" aria-label={rule.forms[0]+' 삭제'} onclick={()=>open('delete',i)}>삭제</button>
    </div>
   </li>
  {:else}<li>등록된 용법 메모가 없습니다.</li>{/each}
 </ul>
{/if}

{#if dialog}
 <ActionDialog title={dialog==='delete'?'용법 메모 삭제':index<0?'용법 메모 추가':'용법 메모 수정'} oncancel={close} {busy}>
  <form onsubmit={e=>{e.preventDefault();save();}}>
   {#if dialog==='delete'}<p>‘{doc.rules[index].forms[0]}’의 표기와 뜻풀이를 삭제할까요?</p>
   {:else}
    <label>원문 표현 <small>표기 변형은 한 줄에 하나씩 입력하세요.</small>
     <textarea rows="3" lang="ja" bind:value={forms} required data-initial-focus></textarea></label>
    <label>뜻풀이<textarea rows="4" bind:value={note} required></textarea></label>
   {/if}
   {#if error}<p role="alert">{error}</p>{/if}
   <div class:actions={dialog!=='delete'} class:dialog-actions={dialog==='delete'}>
    <button type="button" class="button secondary" disabled={busy} data-initial-focus={dialog==='delete'?true:undefined} onclick={close}>취소</button>
    <button class="button" class:primary={dialog!=='delete'} class:destructive={dialog==='delete'} disabled={busy}>{dialog==='delete'?'삭제 확인':'저장'}</button>
   </div>
  </form>
 </ActionDialog>
{/if}

<style>
 .actions{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap}
 .notes{padding:0 1rem;list-style:none}
 .notes li{display:flex;align-items:start;justify-content:space-between;flex-wrap:wrap;gap:.6rem 1rem;padding:1rem 0}
 .notes li+li{border-top:1px solid light-dark(#dee2e6,var(--night-control-line))}
 .notes li>div:first-child{flex:1 1 18rem;overflow-wrap:anywhere}
 .notes p{margin:.3rem 0 0;white-space:pre-line}
 .aliases,small{font-weight:normal;opacity:.8}
 .aliases{margin-inline-start:.6rem}
 form,label{display:grid;gap:.5rem}
 form{gap:1rem}
 textarea{width:100%;box-sizing:border-box;resize:vertical;padding:.5rem;color:inherit;background:light-dark(white,var(--night-surface));border:1px solid light-dark(#9aa5b1,var(--night-control-line));border-radius:.4rem;font:inherit}
 form .actions{justify-content:flex-end}
</style>
