<script>
 import {onMount} from 'svelte';
 import ActionDialog from './ActionDialog.svelte';
 import InfoPopover from './InfoPopover.svelte';
 let {request}=$props();
 let doc=$state(null), works=$state([]), scope=$state(''), dialog=$state(''), active=$state(null);
 let form=$state(''),note=$state(''),exact=$state(false),busy=$state(false),error=$state(''),notice=$state('');
 const counts=$derived.by(()=>{const totals=new Map();for(const r of doc?.settings.rules??[])totals.set(r.scope,(totals.get(r.scope)??0)+1);return totals});
 const rows=$derived(doc?.settings.rules.filter(r=>r.scope===scope)??[]);
 async function load(){
  const [settings,library]=await Promise.all([request('dialogue-styles'),request('library',undefined,120000)]);
  const titles=new Map();
  for(const c of library.chapters){
   if(c.target!=='Korean')continue;
   const id=c.groupID?'group:'+c.groupID:c.work;
   if(!titles.has(id))titles.set(id,c.groupTitle||c.title||c.work);
  }
  for(const id of [...settings.settings.rules.map(r=>r.scope),...Object.keys(settings.settings.muted)])if(id&&!titles.has(id))titles.set(id,id);
  works=Array.from(titles,([id,title])=>({id,title})).sort((a,b)=>a.title.localeCompare(b.title));
  doc=settings;
 }
 async function run(fn){
  if(busy)return;
  busy=true;error=notice='';
  try{await fn()}catch(e){error=e.message}finally{busy=false}
 }
 onMount(()=>{run(load)});
 async function persist(settings){
  await request('dialogue-styles',{settings,revision:doc.revision});
  doc=await request('dialogue-styles');
 }
 function toggle(all){
  run(async()=>{
   const s=doc.settings, muted={...s.muted};
   if(!all){if(muted[scope])delete muted[scope];else muted[scope]=true}
   await persist({...s,enabled:all?!s.enabled:s.enabled,muted});
  });
 }
 function edit(mode,row=null){
  error=notice='';active=row;dialog=mode;form=row?.form??'';note=row?.note??'';exact=row?.exact??false;
 }
 function save(){
  run(async()=>{
   const s=doc.settings,rules=s.rules.slice();
   if(dialog==='delete')rules.splice(rules.findIndex(r=>r.id===active.id),1);
   else{
    if(!note.trim())throw Error('말투 지침을 입력하세요.');
    const id=active?.id??Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
    const v={id,scope,form:form.trim(),note:note.trim(),exact:!!form.trim()&&exact,origin:''};
    if(active)rules[rules.findIndex(r=>r.id===id)]=v;else rules.unshift(v);
   }
   await persist({...s,rules});dialog='';notice='저장했습니다.';
  });
 }
 function collect(){run(async()=>{
  const r=await request('dialogue-styles/collect',{},600000);
  await load();notice=`서재 ${r.chapters}회차 · ${r.pages}페이지에서 지침 ${r.added}개 추가 · ${r.updated}개 갱신`;
 })}
</script>

<section class="page-heading">
 <div class="heading-title"><h1>작품 말투</h1><InfoPopover title="작품 말투"><p>일반 처리의 한국어 Gemma 번역에 적용합니다. 원문의 의미와 발언 강도를 유지하면서 작품과 장면에 맞는 어조를 고릅니다.</p><p>서재 분석은 한국어로 저장한 모든 회차에서 반복되는 표현을 찾습니다. 작품마다 최대 12개 후보를 골라 추가하며, 직접 고치거나 삭제한 지침을 복원하지 않습니다.</p></InfoPopover></div>
 <button class="button secondary" disabled={busy||!doc} onclick={collect}>서재에서 지침 찾기</button>
</section>
{#if busy && !dialog}<p role="status">처리 중…</p>{/if}
{#if error&&!dialog}<p role="alert">{error} <button class="button secondary" onclick={()=>run(load)}>다시 불러오기</button></p>{/if}
{#if notice}<p role="status">{notice}</p>{/if}
{#if doc}
 <section class="card controls">
  <label><input type="checkbox" checked={doc.settings.enabled} disabled={busy} onchange={()=>toggle(true)}> 작품 말투 사용</label>
  <div class="work"><label>적용 범위 <select bind:value={scope} disabled={busy}><option value="">모든 작품 공통</option>{#each works as w}<option value={w.id}>{w.title} ({counts.get(w.id)??0})</option>{/each}</select></label>
  {#if scope}<label><input type="checkbox" checked={!doc.settings.muted[scope]} disabled={busy||!doc.settings.enabled} onchange={()=>toggle(false)}> 이 작품에 적용</label>{/if}
  <button class="button secondary" disabled={busy} onclick={()=>edit('edit')}>지침 추가</button></div>
 </section>
 <ul class="card rules">
 {#each rows as r (r.id)}
  <li><div><strong>{r.form||'작품 기본 말투'}</strong><p>{r.note}</p>{#if r.origin}<small>{r.origin}</small>{/if}</div>
   <div class="actions"><button class="button secondary" disabled={busy} aria-label={(r.form||'기본 말투')+' 수정'} onclick={()=>edit('edit',r)}>수정</button>
   <button class="button secondary" disabled={busy} aria-label={(r.form||'기본 말투')+' 삭제'} onclick={()=>edit('delete',r)}>삭제</button></div></li>
 {:else}<li>이 범위에 등록된 지침이 없습니다.</li>{/each}
 </ul>
{/if}
{#if dialog}
 <ActionDialog title={dialog==='delete'?'말투 지침 삭제':active?'말투 지침 수정':'말투 지침 추가'} {busy} oncancel={()=>{dialog='';error=''}}>
 <form onsubmit={e=>{e.preventDefault();save()}}>
 {#if dialog==='delete'}<p>‘{active.form||active.note}’ 지침을 삭제할까요?</p>
 {:else}
 <label>원문 표현 <input bind:value={form} maxlength="80" placeholder="비워두면 이 범위의 모든 대사에 적용" data-initial-focus></label>
 {#if form.trim()}<label><input type="checkbox" bind:checked={exact}> 대사 전체가 일치할 때만</label>{/if}
 <label>말투 지침 <textarea bind:value={note} rows="3" maxlength="120" required placeholder="예: 선생님에게는 평소 존댓말을 쓰되, 혼잣말은 반말로 옮긴다."></textarea></label>
 {/if}
 {#if error}<p role="alert">{error}</p>{/if}
 <div class:actions={dialog!=='delete'} class:dialog-actions={dialog==='delete'}><button type="button" class="button secondary" disabled={busy} data-initial-focus={dialog==='delete'?true:undefined} onclick={()=>{dialog='';error=''}}>취소</button><button class="button" class:primary={dialog!=='delete'} class:destructive={dialog==='delete'} disabled={busy}>{dialog==='delete'?'삭제 확인':'저장'}</button></div>
 </form></ActionDialog>
{/if}

<style>
 .controls,.work,.actions{display:flex;gap:.7rem;align-items:center;flex-wrap:wrap}
 .controls{justify-content:space-between;padding:1rem}
 .work label{max-width:100%}
 select{max-width:min(29rem,65vw)}
 .rules{list-style:none;padding:0 1rem}
 li{display:flex;gap:1rem;justify-content:space-between;align-items:start;padding:.9rem 0;flex-wrap:wrap}
 li+li{border-top:1px solid light-dark(#dee2e6,var(--night-control-line))}
 li>div:first-child{flex:1 1 18rem;overflow-wrap:anywhere}
 p{margin:.3rem 0}small{opacity:.75}
 form{display:grid;gap:1rem}
 form input:not([type=checkbox]),textarea{display:block;box-sizing:border-box;width:100%;padding:.5rem;margin-top:.3rem;color:inherit;background:light-dark(white,var(--night-surface));border:1px solid light-dark(#9aa5b1,var(--night-control-line));border-radius:.4rem;font:inherit}
 form .actions{justify-content:flex-end}
</style>
