(() => {
const $=id=>document.getElementById(id),params=new URLSearchParams(location.search),tabId=Number(params.get('tab')),pageURL=params.get('page')||'';
const rpc=async message=>{const response=await chrome.runtime.sendMessage(message);if(!response?.ok)throw Error(response?.error||'확장에 연결하지 못했습니다.');return response.value;};
let works=[],selectedId='',scopes=[],busy=false,readingItems=[],page=0,currentTarget='Korean';
const drafts=new Map(),pageSize=25,notice=message=>$('status').textContent=message;
const options=values=>Object.entries(values).map(([value,label])=>'<option value="'+value+'">'+label+'</option>').join('');
function fields(node){return Object.fromEntries([...node.querySelectorAll('[data-field]')].map(input=>[input.dataset.field,input.type==='checkbox'?input.checked:input.value]));}
function readEntry(node){const entry={...fields(node),id:node.dataset.id,...(node.dataset.reference?{reference:node.dataset.reference}:{}),...(node.dataset.contextual==='1'?{contextual:true}:{})};entry.aliases=entry.aliases.split('\n').filter(line=>line.trim()).map(line=>{const split=line.indexOf('=');if(split<1)throw Error('별칭은 원문 = 번역명 형식으로 입력하세요.');return{source:line.slice(0,split).trim(),translation:line.slice(split+1).trim()};});return entry;}
function filterEntries(){
 const query=$('search').value.trim().toLocaleLowerCase(),kind=$('filter').value,all=[...$('entries').children];
 const matches=all.filter(node=>{const entry=fields(node);return(!kind||entry.kind===kind)&&(!query||['source','translation','reading','aliases'].some(key=>entry[key].toLocaleLowerCase().includes(query)));});
 page=Math.min(page,Math.max(0,Math.ceil(matches.length/pageSize)-1));const visible=new Set(matches.slice(page*pageSize,(page+1)*pageSize));for(const node of all)node.hidden=!visible.has(node);
 $('empty').hidden=matches.length>0;$('count').textContent=matches.length+' / '+all.length+'개';$('page-number').textContent=(page+1)+' / '+Math.max(1,Math.ceil(matches.length/pageSize));$('previous').disabled=page===0;$('next').disabled=(page+1)*pageSize>=matches.length;
}
function entryRow(entry={kind:'term'},open=false){
 const node=document.createElement('section');node.className='entry';node.dataset.id=entry.id||crypto.randomUUID();if(entry.reference)node.dataset.reference=entry.reference;if(entry.contextual)node.dataset.contextual='1';
 node.innerHTML='<div class="entry-line"><button class="expand" aria-label="상세 편집" aria-expanded="false">▸</button><select data-field="kind" aria-label="명칭 종류">'+options(MangaNames.kinds)+'</select><input data-field="source" aria-label="원문" placeholder="원문"><span class="arrow">→</span><input data-field="translation" aria-label="확정 번역" placeholder="확정 번역"></div><div class="entry-details" hidden><div class="general"><label>확인한 읽기·후리가나<input data-field="reading" placeholder="한자 표기와 다른 읽기 등을 기록"></label><label class="check"><input type="checkbox" data-field="matchReading">이 읽기 자체가 원문에 나와도 같은 번역 적용</label><p class="note">예: 戦乙女 → 발큐리아, 읽기 ヴァルキュリア. 읽기는 확인 후 등록하며, 매칭을 켜면 동일한 읽기에도 적용됩니다.</p><label>별칭·다른 원문 표기<textarea data-field="aliases" placeholder="원문 = 번역명 (한 줄에 하나)"></textarea></label></div><div class="personal"><div class="row"><label>원문 이름 부분<input data-field="givenSource"></label><label>이름 번역<input data-field="givenTranslation"></label><label>원문 성 부분<input data-field="familySource"></label><label>성 번역<input data-field="familyTranslation"></label></div><button class="suggest">성·이름 구분 제안</button><span class="note"> 제안은 확인한 뒤 저장하세요.</span></div><div class="honorific"><p class="note">등록된 인물명과 결합할 때 적용합니다. 번역을 비우면 호칭을 생략합니다.</p><div class="row"><label>원문 호칭 위치<select data-field="sourcePosition"><option value="suffix">이름 뒤 (ちゃん 등)</option><option value="prefix">이름 앞 (Mr. 등)</option></select></label><label class="check"><input type="checkbox" data-field="sourceGap">원문 이름과 한 칸 띄움</label><label>번역 호칭 위치<select data-field="position"><option value="suffix">이름 뒤</option><option value="prefix">이름 앞</option></select></label><label class="check"><input type="checkbox" data-field="gap">번역 이름과 한 칸 띄움</label></div></div><p class="entry-status note" role="status"></p><button class="remove danger">항목 삭제</button></div>';
 for(const input of node.querySelectorAll('[data-field]')){const key=input.dataset.field;if(input.type==='checkbox')input.checked=!!entry[key];else input.value=key==='aliases'?(entry.aliases||[]).map(alias=>alias.source+' = '+alias.translation).join('\n'):entry[key]||(key==='kind'?'person':['position','sourcePosition'].includes(key)?'suffix':'');}
 function kindChanged(){const kind=fields(node).kind;node.querySelector('.personal').hidden=kind!=='person';node.querySelector('.general').hidden=kind==='honorific'||MangaNames.dialogueKind(kind);node.querySelector('.honorific').hidden=kind!=='honorific';node.querySelector('[data-field="translation"]').placeholder=kind==='honorific'?'번역 (비우면 생략)':'확정 번역';}
 function expand(value){node.querySelector('.entry-details').hidden=!value;node.querySelector('.expand').setAttribute('aria-expanded',String(value));node.querySelector('.expand').textContent=value?'▾':'▸';}
 node.querySelector('.expand').onclick=()=>{const opening=node.querySelector('.entry-details').hidden;for(const other of $('entries').children){other.querySelector('.entry-details').hidden=true;other.querySelector('.expand').setAttribute('aria-expanded','false');other.querySelector('.expand').textContent='▸';}expand(opening);};
 node.querySelector('[data-field="kind"]').onchange=kindChanged;
 if(entry.reference){const source=document.createElement('a');source.href=entry.reference;source.target='_blank';source.rel='noopener noreferrer';source.textContent='확인한 출처';node.querySelector('.entry-details').append(source);}
 node.querySelector('.remove').onclick=()=>{node.remove();filterEntries();notice('사전 저장을 누르면 삭제 내용이 반영됩니다.');};
 node.querySelector('.suggest').onclick=async()=>{const button=node.querySelector('.suggest'),status=node.querySelector('.entry-status'),before=fields(node);if(!before.source||!before.translation){status.textContent='원문 풀네임과 확정 번역명을 먼저 입력하세요.';return;}button.disabled=true;status.textContent='성·이름 구분을 제안하는 중…';try{const result=await rpc({type:'namesSuggest',source:before.source,translation:before.translation});if(!node.isConnected||JSON.stringify(fields(node))!==JSON.stringify(before)){status.textContent='입력 내용이 바뀌었습니다. 다시 요청하세요.';return;}for(const key of ['givenSource','givenTranslation','familySource','familyTranslation'])node.querySelector('[data-field="'+key+'"]').value=result[key]||'';status.textContent='제안을 확인한 뒤 저장하세요.';}catch(error){status.textContent=error.message;}finally{button.disabled=false;}};
 kindChanged();expand(open);$('entries').append(node);return node;
}
const dialectFields=new Map();
for(const [source,label] of Object.entries(MangaNames.dialectSources)){
 const field=document.createElement('label'),select=document.createElement('select');
 field.append(label,select);select.add(new Option(source==='any'?'사용 안 함':'기본값 따름',''));
 if(source==='any')select.add(new Option('자동','auto'));
 else select.add(new Option('표준어','standard'));
 for(const [value,name] of Object.entries(MangaNames.dialectTargets))select.add(new Option(name,value));
 $('dialect-fields').append(field);dialectFields.set(source,select);
}
function readDialects(){
 return Object.fromEntries([...dialectFields].filter(([,select])=>select.value).map(([source,select])=>[source,select.value]));
}
function collect(validate=true){const work={version:2,interjectionDefaults:MangaNames.interjectionDefaultsVersion,id:selectedId||(validate?crypto.randomUUID():''),title:$('title').value,target:currentTarget,dialects:readDialects(),revision:crypto.randomUUID(),scopes:[...scopes,...(pageURL&&$('bind').checked?[pageURL]:[])],entries:[...$('entries').children].map(readEntry)};return validate?MangaNames.validate(work):work;}
let initialTitle='',workTitles={},titleSyncBusy=false,editorReady=false;
function currentTitle(work=works.find(w=>w.id===selectedId)){
 return MangaNames.sharedTitle(work?.scopes?.length?work.scopes:pageURL?[pageURL]:[],workTitles);
}
async function refreshTitles(register=false){
 if(titleSyncBusy||busy)return;
 titleSyncBusy=true;
 try{
  const response=await rpc({type:'namesWorkTitles',register});
  if(busy)return;
  workTitles=response.titles;works=response.works;choices();
  const title=currentTitle();
  if(title&&$('title').value===initialTitle){$('title').value=initialTitle=title;}
 }catch{/* Local dictionaries remain readable while the manager is offline. */}
 finally{titleSyncBusy=false;}
}
function show(work,target=currentTarget){$('name-proposals').replaceChildren();$('auto-status').textContent='';$('auto-names').hidden=!pageURL||tabId<=0||(work?.target||target)!=='Korean';selectedId=work?.id||'';currentTarget=work?.target||target;$('target').value=currentTarget;$('dialect-tools').hidden=currentTarget!=='Korean';
 for(const [source,select] of dialectFields)select.value=work?.dialects?.[source]||'';
 scopes=[...(work?.scopes||[])];$('title').value=work?.title||currentTitle(work)||'';initialTitle=work?.titleBeforeEditing??$('title').value;$('entries').replaceChildren();for(const entry of MangaNames.entries(work||{target:currentTarget}))entryRow(entry);$('scope-list').replaceChildren(...scopes.map(scope=>{const line=document.createElement('div');line.textContent=scope;return line;}));$('bind').checked=!!pageURL;page=0;$('search').value='';$('filter').value='';$('work').value=selectedId;filterEntries();notice('');}
function choices(){$('work').replaceChildren(new Option('새 사전',''),...works.map(work=>new Option(work.title+' · '+MangaNames.languages[work.target||'Korean'],work.id)));$('work').value=selectedId;}
function knownSources(){
 return new Set([...$('entries').children].flatMap(node=>{
  const entry=fields(node);
  return [entry.source,entry.familySource,entry.givenSource,entry.matchReading?entry.reading:'',...entry.aliases.split('\n').map(s=>s.split('=')[0])].map(s=>s.trim());
 }));
}
async function findLibraryNames(){
 await protect(async()=>{
  const status=$('auto-status'),list=$('name-proposals');
  list.replaceChildren();
  if(selectedId&&!scopes.map(MangaNames.identity).includes(MangaNames.identity(pageURL))){
   status.textContent='현재 작품에 연결된 사전에서 실행하세요.';return;
  }
  status.textContent='같은 작품의 저장된 회차를 대조하는 중…';
  const found=await rpc({type:'namesLibrary',tabId,pageURL}),known=knownSources();
  const candidates=found.filter(c=>!known.has(c.source));
  showNameProposals(candidates);
 });
}
function showNameProposals(candidates){
  const status=$('auto-status'),list=$('name-proposals');
  list.replaceChildren();
  if(!candidates.length){status.textContent='서재에서 새 명칭 후보를 찾지 못했습니다.';return;}
  status.textContent='서재의 번역 표기입니다. 사전에 넣을 표기를 고른 뒤 저장하세요.';
  const proposals=new Map();
  const actions=document.createElement('div'),selected=document.createElement('button'),bulk=document.createElement('button');
  actions.className='actions proposal-actions';
  actions.append(selected,bulk);list.append(actions);
  const repeated=c=>c.pages>=2&&c.variants.length===1;
  function updateActions(){
   const remaining=[...proposals.values()],checked=remaining.filter(item=>item.check.checked);
   selected.textContent=checked.length?'선택 '+checked.length+'개 추가':'선택 추가';
   selected.disabled=!checked.length||checked.some(item=>!item.variant);
   const count=remaining.filter(item=>repeated(item.c)).length;
   bulk.hidden=count===0;bulk.textContent='반복된 단일 표기 '+count+'개 추가';
   actions.hidden=!remaining.length;
  }
  function add(items){
   if(busy)return;
   const known=knownSources(),fresh=items.filter(item=>!known.has(item.c.source));
   if($('entries').childElementCount+fresh.length>500){
    status.textContent='사전에는 500개까지 저장할 수 있습니다. 선택한 항목 수를 줄이세요.';return;
   }
   for(const {c,variant} of fresh){
    entryRow({kind:c.kind||(variant.reading?'term':'person'),source:c.source,translation:variant.translation,reading:variant.reading||'',contextual:true});
   }
   for(const {c,row} of items){row.remove();proposals.delete(c.source);}
   updateActions();filterEntries();
   status.textContent=fresh.length?fresh.length+'개를 추가했습니다. 사전 저장을 누르면 반영됩니다.':'이미 사전에 있는 명칭입니다.';
  }
  selected.onclick=()=>add([...proposals.values()].filter(item=>item.check.checked));
  bulk.onclick=()=>add([...proposals.values()].filter(item=>repeated(item.c)));
  for(const c of candidates){
   const row=document.createElement('div'),check=document.createElement('input'),label=document.createElement('label');
   row.className='proposal-row';check.type='checkbox';check.setAttribute('aria-label',c.source+' 선택');
   label.className='proposal-choice';
   label.append(check,c.source+' → '+c.variants.map(v=>v.translation).join(' / ')+' · '+c.chapters+'회차 '+c.pages+'페이지');
   const toggle=document.createElement('button'),examples=document.createElement('div');
   toggle.type='button';toggle.className='expand';toggle.textContent='용례';toggle.setAttribute('aria-label',c.source+' 용례');
   examples.className='proposal-examples';examples.hidden=true;examples.id='proposal-examples-'+proposals.size;
   toggle.setAttribute('aria-controls',examples.id);toggle.setAttribute('aria-expanded','false');
   toggle.onclick=()=>{examples.hidden=!examples.hidden;toggle.setAttribute('aria-expanded',String(!examples.hidden));};
   row.append(label,toggle);
   const item={c,row,check,variant:c.variants.length===1?c.variants[0]:null};
   proposals.set(c.source,item);
   if(c.variants.length>1){
    const choice=document.createElement('select');
    choice.setAttribute('aria-label',c.source+' 추가할 표기');choice.add(new Option('추가할 표기 선택',''));
    c.variants.forEach((v,i)=>choice.add(new Option(v.translation+(v.reading?' · '+v.reading:''),String(i))));
    choice.hidden=true;row.append(choice);
    check.onchange=()=>{choice.hidden=!check.checked;updateActions();};
    choice.onchange=()=>{item.variant=c.variants[choice.value]||null;updateActions();};
   }else check.onchange=updateActions;
   for(const v of c.variants){
    const example=document.createElement('p'),button=document.createElement('button');
    example.textContent=v.original+' → '+v.rendered+(v.reading?' · 읽기 '+v.reading:'')+' ';
    button.textContent='이 표기 추가';button.onclick=()=>add([{...item,variant:v}]);
    const link=document.createElement('a');link.href=v.chapter;link.target='_blank';link.rel='noopener noreferrer';link.textContent='회차 보기';
    example.append(link,' ',button);examples.append(example);
   }
   row.append(examples);list.append(row);
  }
  updateActions();
}
$('library-names').onclick=findLibraryNames;
let chapterSelection,chaptersLoaded=false;
$('chapter-picker').addEventListener('toggle',async()=>{
 if(!$('chapter-picker').open||chaptersLoaded)return;
 chaptersLoaded=true;
 const list=$('chapter-list');
 try{
  const rows=await rpc({type:'namesChapters',tabId,pageURL});
  if(!Array.isArray(rows))throw Error('회차 목록을 읽지 못했습니다.');
  if(!rows.length){list.textContent='이 작품에 저장된 번역 회차가 없습니다. 공식 소개로 검색합니다.';return;}
  list.replaceChildren();rows.sort((a,b)=>Number(b.current)-Number(a.current)||(a.title||a.url).localeCompare(b.title||b.url,undefined,{numeric:true}));
  for(const row of rows){
   const label=document.createElement('label'),box=document.createElement('input');
   box.type='checkbox';box.checked=chapterSelection===undefined||chapterSelection.includes(row.url);box.value=row.url;
   const title=row.title?.trim(),fallback=decodeURI(new URL(row.url).pathname.split('/').filter(Boolean).at(-1)||row.url);
   label.append(box,(row.current?'현재 · ':'')+(title||fallback));label.title=row.url;list.append(label);
  }
 }catch(error){chaptersLoaded=false;list.textContent=error.message;}
});
$('chapter-list').onchange=()=>{
 chapterSelection=[...$('chapter-list').querySelectorAll('input:checked')].map(box=>box.value);
 $('chapter-summary').textContent=chapterSelection.length?chapterSelection.length+'개 선택':'공식 자료만';
};
async function nameInference(message,state){
 for(;;){
  try{return await rpc(message);}catch(error){
   if(!error.message.includes('서버 409:'))throw error;
   state.textContent='진행 중인 번역이 끝나면 명칭 작업을 이어갑니다.';
   await new Promise(resolve=>setTimeout(resolve,2500));
  }
 }
}
async function discover(){
 const button=$('discover'),state=$('auto-status'),title=$('title').value.trim();
 if(busy||button.disabled)return;
 if(!title){state.textContent='검색할 작품명을 입력하세요.';return;}
 button.disabled=true;state.textContent='같은 작품의 서재 표기와 공식 출처를 확인하는 중…';
 try{
  await protect(async()=>{
   if(selectedId&&!scopes.map(MangaNames.identity).includes(MangaNames.identity(pageURL))){
    state.textContent='현재 작품에 연결된 사전에서 실행하세요.';return;
   }
   const source=$('official-source').value.trim();
   const plan=await rpc({type:'namesPlan',tabId,pageURL,chapters:chapterSelection,dialogue:true});
   const known=knownSources(),pages=plan.pages;
   let analysis={entries:[],conflicts:[],revision:plan.revision},review=[];
   if(pages.length){
    const evidence=MangaGlossary.workEvidence(pages,title,pageURL,plan.names).filter(e=>!known.has(e.source));
    const entries=[];
    for(let i=0;i<evidence.length;i+=5){
     const batch=evidence.slice(i,i+5);
     state.textContent='서재 '+pages.length+'페이지 · 명칭 확인 '+(i+1)+'–'+(i+batch.length)+' / '+evidence.length;
     const verdicts=await nameInference({type:'namesVerifyWork',tabId,pageURL,title,rows:batch.map(MangaGlossary.workVerificationRow)},state);
     for(const [k,proof] of batch.entries()){
      const verdict=verdicts[String(k)],entry=MangaGlossary.workVerdict(proof,verdict);
      if(entry)entries.push(entry);
      else if(proof.role==='title'||proof.role==='named'&&proof.variants.length>1||verdict?.status==='confirmed'&&['person','place','organization'].includes(verdict.kind)){
       const candidate=MangaGlossary.workReview(proof);
       if(candidate){candidate.kind=proof.role==='title'?'term':verdict?.kind||'term';review.push(candidate);}
      }
     }
    }
    const aligned=MangaGlossary.alignWorkEntries(entries,evidence,works.find(w=>w.id===selectedId)?.entries||[]);
    analysis={entries:aligned,observed:evidence.map(p=>p.source),conflicts:[],fromDialogue:true,revision:plan.revision};
   }
   const response=await rpc({type:'namesDiscover',tabId,pageURL,title,source,analysis,reserved:[...known]});
   if(response.works){
    works=response.works;selectedId=response.work.id;scopes=response.work.scopes;choices();queueMicrotask(()=>setTimeout(()=>refreshTitles(true),0));
    for(const entry of response.entries)entryRow(entry);
    filterEntries();
   }
   let applied=0,conflicts=0,failed=0,lastError='';
   if(pages.length&&response.work){
    const words=response.work.entries.filter(e=>['person','place','organization','term'].includes(e.kind)).flatMap(e=>[e.source,e.givenSource,e.familySource,...(e.aliases||[]).map(a=>a.source)]).filter(Boolean);
    const relevant=pages.filter(p=>(p.lines||[]).some(l=>words.some(term=>l.text.includes(term))));
    for(const [i,p] of relevant.entries()){
     state.textContent='저장된 명칭 적용 '+(i+1)+' / '+relevant.length+'페이지 · '+applied+'곳 변경';
     try{
      const r=await nameInference({type:'namesApplyWorkPage',tabId,pageURL,id:p.id,chapter:p.chapter,lines:p.lines,revision:response.work.revision},state);
      applied+=r.applied;conflicts+=r.conflicts;
     }catch(e){
      if(/사전이 바뀌|작품 연결|탭이 바뀌|서버 40[139]|인증/u.test(e.message))throw e;
      failed++;lastError=e.message;
     }
    }
   }
   if(review.length)showNameProposals(review);else $('name-proposals').replaceChildren();
   state.textContent=[pages.length?'서재 '+new Set(pages.map(p=>p.chapter)).size+'회차 '+pages.length+'페이지':'', '새 명칭 '+(response.added||0)+'개',pages.length?'기존 번역 '+applied+'곳 변경':'',review.length?'표기 선택 '+review.length+'개':'',conflicts?'기존 대사 유지 '+conflicts+'곳':'',failed?'실패 '+failed+'페이지 · '+lastError:'',response.warning].filter(Boolean).join(' · ');
  });
 }finally{button.disabled=false;}
}
$('discover').onclick=()=>discover();
async function protect(operation){if(busy)return;busy=true;$('save').disabled=true;$('work').disabled=true;$('target').disabled=true;try{await operation();}catch(error){notice(error.message);}finally{busy=false;$('save').disabled=false;$('work').disabled=false;$('target').disabled=false;}}
function rememberDraft(){drafts.set(selectedId||'new:'+currentTarget,{...collect(false),titleBeforeEditing:initialTitle});}
for(const [value,label]of Object.entries(MangaNames.kinds))$('filter').add(new Option(label,value));
$('search').oninput=$('filter').onchange=()=>{page=0;filterEntries();};$('previous').onclick=()=>{page--;filterEntries();};$('next').onclick=()=>{page++;filterEntries();};
$('add').onclick=()=>{const kind=$('filter').value||'term';$('search').value='';const node=entryRow({kind},true);page=Math.floor(([...$('entries').children].filter(entry=>!$('filter').value||fields(entry).kind===kind).length-1)/pageSize);filterEntries();node.querySelector('[data-field="source"]').focus();};
$('work').onchange=()=>protect(async()=>{const next=$('work').value;rememberDraft();show(drafts.get(next||'new:'+currentTarget)||works.find(work=>work.id===next));});
$('target').onchange=()=>protect(async()=>{const target=$('target').value;rememberDraft();const current=collect(false),same=works.find(work=>(work.target||'Korean')===target&&((current.scopes.length&&work.scopes?.some(scope=>current.scopes.map(MangaNames.identity).includes(scope)))||(!current.scopes.length&&work.title===current.title)));show(drafts.get(same?.id||'new:'+target)||same||{version:2,title:current.title,target,scopes:current.scopes,entries:[]},target);notice('번역 언어별로 사전이 분리됩니다. 다른 언어의 표기는 유지됩니다.');});
$('save').onclick=()=>protect(async()=>{const work=collect(),titleEdit=work.title!==initialTitle?{previous:initialTitle}:{};
 let saved;try{saved=await rpc({type:'namesSave',work,titleEdit});}catch(error){
  if(typeof titleEdit.previous==='string'){try{const r=await rpc({type:'namesWorkTitles'});workTitles=r.titles;const latest=currentTitle(work);if(latest&&latest!==initialTitle){initialTitle=latest;throw Error('현재 공유된 작품 이름은 ‘'+latest+'’입니다. 입력한 이름으로 바꾸려면 다시 저장하세요.');}}catch(e){if(e.message.startsWith('현재 공유된'))throw e;}}
  throw error;
 }
 drafts.delete(selectedId||'new:'+currentTarget);works=saved.works;selectedId=work.id;choices();show(saved.work);notice(saved.warning||'사전을 저장했습니다. 새 번역에 적용됩니다. 기존 결과는 패널의 명칭 통일을 누르세요.');});
$('export').onclick=()=>protect(async()=>{const work=collect(),url=URL.createObjectURL(new Blob([JSON.stringify({version:2,work},null,2)],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download=work.title.replace(/[\\/:*?"<>|]/g,'_')+'-'+work.target+'-명칭사전.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
$('import').onclick=()=>$('import-file').click();$('import-file').onchange=()=>protect(async()=>{const file=$('import-file').files[0];if(!file)return;if(file.size>262144)throw Error('사전 파일이 너무 큽니다.');const data=JSON.parse(await file.text()),work=MangaNames.validate(data.work||data);rememberDraft();show({...work,id:'',scopes:[]});notice('가져온 명칭을 확인하고 현재 작품에 저장하세요.');$('import-file').value='';});
$('current-page').textContent=pageURL?'현재 만화: '+pageURL:'만화 패널의 명칭 사전 버튼으로 열면 현재 작품에 연결할 수 있습니다.';
(async()=>{const context=await rpc({type:'namesContext',pageURL});works=context.works||[];currentTarget=context.target||'Korean';selectedId=context.work?.id||'';choices();show(context.work);
 if(!context.work&&params.get('title'))$('title').value=initialTitle=params.get('title');
 await refreshTitles(true);editorReady=true;
 if(pageURL&&Number.isInteger(tabId)&&tabId>0&&currentTarget==='Korean'){$('auto-names').hidden=false;if(params.get('auto')==='1'){params.delete('auto');history.replaceState(null,'','?'+params);queueMicrotask(discover);}}
 if(Number.isInteger(tabId)&&tabId>0){try{const saved=await rpc({type:'control',tabId,action:'nameRegions'});readingItems=saved?.regions||[];$('reading-tools').hidden=!readingItems.length;for(const [index,item]of readingItems.entries())$('reading-region').add(new Option(item.page+'p · '+item.text.slice(0,50),String(index)));}catch{}}})().catch(error=>notice(error.message));
function refreshVisibleTitles(){if(editorReady&&!document.hidden)refreshTitles();}
window.addEventListener('focus',refreshVisibleTitles);
document.addEventListener('visibilitychange',refreshVisibleTitles);
setInterval(refreshVisibleTitles,2500);
$('reading-view').onclick=()=>protect(async()=>{const item=readingItems[Number($('reading-region').value)];if(!item)return;const response=await rpc({type:'nameReading',id:item.id,region:item.region,preview:true});$('reading-preview').src=response.preview;$('reading-status').textContent='원문과 작은 읽기 표기를 확인하세요. 확정 번역은 자동으로 변경되지 않습니다.';});
$('reading-run').onclick=()=>protect(async()=>{const item=readingItems[Number($('reading-region').value)];if(!item)return;$('reading-status').textContent='후리가나 영역을 분리해 읽는 중…';const response=await rpc({type:'nameReading',id:item.id,region:item.region});$('reading-preview').src=response.preview;$('reading-result').textContent=(response.candidates||[]).map(candidate=>candidate.text).join('\n')||'후리가나 읽기를 찾지 못했습니다.';$('reading-status').textContent='원본과 비교해 확인한 읽기를 항목에 등록하세요. 제안만으로 확정 표기를 바꾸지 않습니다.';});
})();
