const embeddedPanel=globalThis.MangaPagePanel;
const $=id=>(embeddedPanel?.root||document).getElementById(id),selected=new Set();
let tabId,known=new Set(),busy=false,pageURL='',noticeUntil=0,autoSelectNew=true,saving=false,running=false,displayBusy=false,changingDisplay=false;
const thumbs=new Map(),thumbTasks=new Map(),rows=new Map();
let nameWork=null,namePageURL='',nameScope='chapter',nameScopeReady=false,changingNameScope=false;
const helpTopics={
 status:['진행 상태',[]],
 force:['대사·독백 툴팁 복원',['효과음을 제외한 대사·독백 툴팁에 원문 영역 제거와 배경 복원을 추가로 시도합니다. 말풍선 안팎 모두 포함합니다.','그림이 손상될 수 있습니다. 실패하거나 글자가 들어가지 않는 영역은 툴팁으로 유지합니다. 끄면 기존 표시로 돌아갑니다. 경량 처리에서는 실행하지 않습니다.']],
 lightweight:['경량 처리',['표시용 추가 말풍선 분석·흰 배경·이미지 복원·정밀 배치와 작품별 글꼴 분석을 생략합니다. OCR·중복 제거·툴팁 겹침 방지와 개별 편집은 유지합니다.','선택해 둔 표시 방식은 보존됩니다. 끄면 재번역 없이 해당 방식을 다시 적용합니다. 이미 실행 중인 서버 요청은 완료될 때까지 시간이 필요할 수 있습니다.']],
 sound:['효과음 이미지 복원',['대사·독백이 이미지 복원으로 설정되어 있고 효과음 글자 분리 모델이 설치되어 있으면 효과음도 자동으로 복원합니다. 끄면 효과음 원본과 번역 툴팁이 표시됩니다.','재번역 없이 전환하며, 대사·독백과 직접 편집한 효과음은 유지됩니다.']],
 reader:['패널 사용',[
  '상단에서 뷰어를 선택하면 이 사이트의 페이지를 다시 찾고 일괄 작업에도 같은 선택을 사용합니다. 자동 감지를 선택하면 저장한 선택이 해제됩니다.',
  '자동 감지는 사이트 전용 뷰어를 먼저 사용합니다. 다른 사이트는 만화 뷰어 구조를 확인한 뒤 일반 스크롤 이미지를 찾습니다. 자동 감지가 틀리면 목록에서 직접 선택하세요.',
  '뒤쪽 이미지가 목록에 없으면 새로고침을 누르세요. 스크롤하거나 지원 뷰어의 페이지를 넘겨 본문을 불러옵니다.',
  '이미지 슬라이드는 망가원·망가미(세로 웹툰 포함), Splide Canvas는 카도코미, C-Viewer는 매거진 포켓, Swiper는 영점프+·망가업에 해당합니다.',
  'GigaViewer는 새로고침으로 목록 미리보기를 만듭니다. 번역·편집·저장할 때 선택한 페이지를 원본 크기로 읽습니다.',
  '새로고침이나 번역이 끝나도 시작 위치로 돌아가지 않습니다. 토나리노 영점프처럼 화면을 읽는 뷰어는 만화 탭을 활성 상태로 유지하세요.',
  '전체 선택과 체크박스로 번역·저장할 페이지를 고릅니다. 이동은 해당 이미지를 보여주고, 편집에서는 번역문과 배치를 개별 수정할 수 있습니다.',
  '페이지 병렬은 기본 번역과 문맥 재번역에 함께 적용됩니다. 서버는 원본을 받은 순서대로 처리하고, 한 장의 작업을 마치면 빈자리에 다음 장을 넣습니다.',
  '회차 대기열을 지원하는 서버는 탭이 가려져도 접수한 페이지의 번역과 복원을 계속합니다. 목록의 완료는 화면 표시까지 끝났다는 뜻입니다. 표시 중 오류가 나면 다시 적용으로 이어갈 수 있습니다.']],
 names:['명칭 사전',[
  '작품과 번역 언어에 맞는 사전에 인물명·장소·용어·호칭을 등록하면 다음 번역부터 적용됩니다.',
  '현재 회차는 이 탭에 불러온 번역 이미지만 처리합니다. 작품 전체는 기존 방식대로 같은 작품·번역 언어의 확장 캐시에 남은 다른 회차까지 처리합니다. 전체 선택 체크박스와는 별개이며, 아직 번역하지 않은 이미지는 처리하지 않습니다. 명칭 되돌림에도 같은 범위를 적용합니다.']],
 display:['말풍선 표시',[
  '말풍선 흰 배경 자동은 확인된 말풍선의 툴팁을 흰 배경 번역문으로 바꿉니다. 기본 표시로 돌아가면 이전 표시를 복원합니다.',
  '선택 여부와 관계없이 모든 번역 페이지에 적용하고, 다음 번역에도 선택을 유지합니다. 개별 편집은 유지합니다.',
  '재번역 없이 표시만 바뀝니다. 경계가 확인되지 않은 페이지는 처음 적용할 때 분석 시간이 필요할 수 있습니다.']],
 outside:['대사·독백 표시',[
  '말풍선 밖 대사·독백을 툴팁, 흰 배경, 이미지 복원 중에서 선택합니다. 이미지 복원은 말풍선 안에서 툴팁으로 남은 대사에도 적용합니다. 효과음은 효과음 이미지 복원 옵션으로 제어합니다. 툴팁을 고르면 복원한 부분이 원문으로 돌아갑니다.',
  '이미 직접 표시된 대사와 개별 편집은 유지됩니다. 주변 글자를 가리거나 번역문이 들어가지 않는 영역은 툴팁으로 유지합니다.',
  '흰 배경은 그림을 가립니다. 이미지 복원은 원문을 지우고 가려진 그림을 추정하므로 선이나 무늬가 달라질 수 있습니다. 처음에는 복원 시간이 필요하고, 이후에는 재번역 없이 전환됩니다.']]
};
const follow=$('follow-page');
let currentRow=null,followTouched=false;
function followRow(key){
 const row=key?rows.get(key)?.node:null;
 if(currentRow===row)return;
 currentRow?.removeAttribute('aria-current');
 currentRow=row;
 if(!row)return;
 row.setAttribute('aria-current','page');
 const list=$('list-scroll'),bounds=list.getBoundingClientRect(),r=row.getBoundingClientRect();
 if(r.top<bounds.top)list.scrollTop+=r.top-bounds.top;
 else if(r.bottom>bounds.bottom)list.scrollTop+=r.bottom-bounds.bottom;
}
function setFollow(enabled){
 follow.checked=enabled;
 if(!enabled)followRow(null);
 else if(Number.isInteger(tabId))control('status');
}
follow.onchange=()=>{
 followTouched=true;setFollow(follow.checked);
 chrome.storage.local.set({followCurrentPage:follow.checked}).catch(error=>{noticeUntil=Date.now()+6000;$('status').textContent=error.message;});
};
chrome.storage?.local?.get?.('followCurrentPage').then(saved=>{if(!followTouched)setFollow(saved?.followCurrentPage===true);}).catch(()=>{});
chrome.storage?.onChanged?.addListener((changes,area)=>{
 if(area==='local'&&changes.followCurrentPage){
  followTouched=true;
  const enabled=changes.followCurrentPage.newValue===true;
  if(follow.checked!==enabled)setFollow(enabled);
 }
});
let helpButton=null,helpTopic='';
const helpOpen=()=>$('panel-help').matches(':popover-open');
function helpStatus(){
 const current=$('help-current');
 current.textContent=helpTopic==='status'?[...new Set(['status','display-status','name-status'].map(id=>$(id)?.textContent).filter(Boolean))].join('\n\n'):helpTopic==='names'?(nameWork?'현재 사전: '+nameWork.title+' · '+nameWork.entries.length+'개':'현재 작품과 번역 언어에 등록된 명칭 사전이 없습니다.'):['display','outside'].includes(helpTopic)?$('display-status').textContent:'';
 current.hidden=!current.textContent;
}
function positionHelp(){
 if(!helpOpen()||!helpButton?.isConnected)return;
 const help=$('panel-help'),main=help.closest('main').getBoundingClientRect(),anchor=helpButton.getBoundingClientRect();
 const width=Math.max(0,Math.min(340,main.width-16,innerWidth-16));
 help.style.width=width+'px';help.style.maxHeight=Math.max(0,innerHeight-16)+'px';
 const height=help.getBoundingClientRect().height;
 help.style.left=Math.max(8,Math.min(main.right-width-8,innerWidth-width-8))+'px';
 help.style.top=Math.max(8,Math.min(anchor.bottom+6,innerHeight-height-8))+'px';
}
function closeHelp(restore=false){
 const previous=helpButton;if(helpOpen())$('panel-help').hidePopover();
 previous?.setAttribute('aria-expanded','false');helpButton=null;helpTopic='';
 if(restore&&previous?.isConnected)previous.focus();
}
for(const button of (embeddedPanel?.root||document).querySelectorAll('[data-help]')){
 let pressedOpen=false;
 button.onpointerdown=()=>{pressedOpen=helpOpen()&&helpButton===button;};
 button.onclick=event=>{
 const wasOpen=event.detail>0&&pressedOpen;pressedOpen=false;
 if(wasOpen||helpOpen()&&helpButton===button){closeHelp();return;}
 closeHelp();helpButton=button;helpTopic=button.dataset.help;
 const [title,paragraphs]=helpTopics[helpTopic];$('help-title').textContent=title;
 $('help-body').replaceChildren(...paragraphs.map(text=>{const paragraph=document.createElement('p');paragraph.textContent=text;return paragraph;}));
 helpStatus();button.setAttribute('aria-expanded','true');$('panel-help').showPopover();positionHelp();$('help-close').focus({preventScroll:true});
 };
}
$('help-close').onclick=()=>closeHelp(true);
$('panel-help').addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeHelp(true);}});
$('panel-help').addEventListener('toggle',()=>{if(!helpOpen())closeHelp();});
addEventListener('resize',positionHelp);
new ResizeObserver(positionHelp).observe($('panel-header'));
$('panel-header').addEventListener('scroll',positionHelp,{passive:true});
new MutationObserver(()=>{$('status').title=$('status').textContent;if(helpOpen()&&helpTopic==='status'){helpStatus();positionHelp();}}).observe($('status'),{childList:true,characterData:true,subtree:true});
const rpc=async msg=>{const r=await chrome.runtime.sendMessage(msg);if(!r?.ok)throw Error(r?.error||'확장 오류');if(r.value?.error)throw Error(r.value.error);return r.value;};
function thumbnail(record,e){
 const local=e.readerPagePreview?globalThis.mangaPanelThumbnail?.(e.key):null;
 if(record.preview===e.preview&&record.local===local)return;
 if(record.local&&record.local!==local)record.local.remove();
 record.local=local;record.thumb.hidden=!!local;
 if(local){
  record.observer?.disconnect();record.preview=e.preview;
  local.style.cssText='width:54px;height:76px;object-fit:contain';local.setAttribute('aria-label',e.title);
  record.thumb.after(local);return;
 }
 record.preview=e.preview;record.observer?.disconnect();
 const img=record.thumb;img.alt=e.title||`이미지 ${e.index+1}`;
 img.src=thumbs.get(e.preview)||'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="54" height="76"><rect width="54" height="76" fill="%23e3e9ed"/></svg>';
 if(thumbs.has(e.preview))return;
 if(e.preview?.startsWith('data:image/')){img.src=e.preview;return;}
 const source=e.preview;
 record.observer=new IntersectionObserver(async entries=>{
  if(!entries.some(r=>r.isIntersecting))return;record.observer.disconnect();
  try{
   if(!thumbTasks.has(source))thumbTasks.set(source,rpc({type:'thumbnail',url:source,referrer:pageURL}));
   const data=await thumbTasks.get(source);thumbs.set(source,data);
   if(record.preview===source){img.src=data;img.style.opacity='1';}
  }catch{thumbTasks.delete(source);}
 });record.observer.observe(img);
}
const defaultSaveOptions=()=>({mode:'single',direction:'rtl',firstSingle:false,pairs:[]});
let saveOptions=defaultSaveOptions(),saveIdentity='',saveReady=false,saveLoad=Promise.resolve(),saveWrite=Promise.resolve();
function saveEntries(){return [...rows.values()].map(r=>r.entry).sort((a,b)=>a.index-b.index);}
function savePlan(){return MangaZip.plan(saveEntries(),selected,saveOptions);}
const hasCoverSelection=()=>selected.size===1||selected.size===2;
function positionSaveOptions(){
 const popup=$('save-options');if(!popup.matches(':popover-open'))return;
 const main=popup.closest('main').getBoundingClientRect(),button=$('save-options-toggle').getBoundingClientRect(),width=Math.min(310,main.width-16,innerWidth-16);
 popup.style.width=Math.max(0,width)+'px';popup.style.maxHeight=Math.max(0,innerHeight-16)+'px';
 popup.style.left=Math.max(8,Math.min(main.right-width-8,innerWidth-width-8))+'px';popup.style.top=Math.max(8,Math.min(button.bottom+6,innerHeight-popup.getBoundingClientRect().height-8))+'px';
}
function syncSaveOptions(){
 $('save-group-mode').value=saveOptions.mode;$('save-first-single').checked=saveOptions.firstSingle;$('save-direction').value=saveOptions.direction;
 $('save-group-mode').disabled=!saveReady||saving;$('save-first-single').disabled=!saveReady||saving||saveOptions.mode!=='pairs';$('save-direction').disabled=!saveReady||saving;
 $('save-group-note').textContent=saveOptions.mode==='manual'?'목록의 ‘다음과 묶기’로 인접한 두 페이지를 지정하세요. 두 장 모두 선택한 경우 가로 PNG 한 장으로 저장합니다.':'묶은 두 페이지는 가로 PNG 한 장으로 저장합니다. 한쪽만 선택하면 그 페이지만 개별 저장합니다.';
 const groups=savePlan(),labels=new Map();for(const group of groups)if(group.length===2)for(const entry of group)labels.set(entry.key,`${group[0].index+1}–${group[1].index+1}`);
 const all=saveEntries();for(let i=0;i<all.length;i++){
  const e=all[i],row=rows.get(e.key),next=all[i+1];if(!row)continue;
  const group=labels.get(e.key);row.node.classList.toggle('paired',!!group);row.label.textContent=`${e.index+1}. ${e.state}${group?' · '+group+' 묶음':''}`;
  row.pair.hidden=saveOptions.mode!=='manual';row.pair.disabled=saving||!saveReady||!next||next.index!==e.index+1||!selected.has(e.key)||!selected.has(next.key);
  const joined=saveOptions.pairs.some(pair=>pair[0]===MangaZip.identity(e)&&pair[1]===MangaZip.identity(next||{}));row.pair.textContent=joined?'묶음 해제':'다음과 묶기';row.pair.setAttribute('aria-pressed',String(joined));
 }
 positionSaveOptions();return groups;
}
function loadSaveOptions(identity){
 if(identity===saveIdentity)return;saveIdentity=identity;saveReady=false;saveOptions=defaultSaveOptions();
 const key='export-groups:'+identity;
 saveLoad=(async()=>{try{const saved=(await chrome.storage.local.get(key))[key];if(saveIdentity!==identity)return;
  if(saved){saveOptions={mode:['single','pairs','manual'].includes(saved.mode)?saved.mode:'single',direction:saved.direction==='ltr'?'ltr':'rtl',firstSingle:saved.firstSingle===true,pairs:Array.isArray(saved.pairs)?saved.pairs.filter(p=>Array.isArray(p)&&p.length===2&&p.every(x=>typeof x==='string'&&x.length<=8192)).slice(0,2000):[]};}
 }catch(error){if(saveIdentity===identity){$('status').textContent='저장 묶음 설정 읽기 실패: '+error.message;noticeUntil=Date.now()+6000;}}
 finally{if(saveIdentity===identity){saveReady=true;selectionState();}}})();
}
function rememberSaveOptions(){
 const identity=saveIdentity,value=structuredClone(saveOptions);if(!identity)return;
 saveWrite=saveWrite.catch(()=>{}).then(async()=>{await chrome.storage.local.set({['export-groups:'+identity]:value});}).catch(error=>{$('status').textContent='저장 묶음 설정 저장 실패: '+error.message;noticeUntil=Date.now()+6000;});
}
for(const id of ['save-group-mode','save-first-single','save-direction'])$(id).onchange=()=>{
 if(saving||!saveReady)return;saveOptions.mode=$('save-group-mode').value;saveOptions.firstSingle=$('save-first-single').checked;saveOptions.direction=$('save-direction').value;rememberSaveOptions();selectionState();
};
$('save-options').addEventListener('toggle',positionSaveOptions);addEventListener('resize',positionSaveOptions);$('panel-header').addEventListener('scroll',positionSaveOptions,{passive:true});
function togglePair(key){
 if(saving||!saveReady)return;const all=saveEntries(),i=all.findIndex(e=>e.key===key),a=all[i],b=all[i+1];if(!a||!b||b.index!==a.index+1||!selected.has(a.key)||!selected.has(b.key))return;
 const left=MangaZip.identity(a),right=MangaZip.identity(b),remove=saveOptions.pairs.some(p=>p[0]===left&&p[1]===right);
 saveOptions.pairs=saveOptions.pairs.filter(p=>!p.includes(left)&&!p.includes(right));if(!remove)saveOptions.pairs.push([left,right]);rememberSaveOptions();selectionState();
}
let coverPage,coverPointer,coverVersion=0,hasCoverImage=false,changingCoverImage=false;
const coverBlock=$('cover-block'),coverBlockPreview=$('cover-block-preview');
const coverBlockSample=document.createElement('canvas'),coverBlockTiles=document.createElement('canvas');
{
 const {width,height}=coverBlockPreview;
 coverBlockSample.width=width;
 coverBlockSample.height=height;
 const sample=coverBlockSample.getContext('2d');
 const background=sample.createLinearGradient(0,0,width,height);
 background.addColorStop(0,'#185fbe');
 background.addColorStop(1,'#a22fa0');
 sample.fillStyle=background;
 sample.fillRect(0,0,width,height);
 sample.fillStyle='#ffcb58';
 sample.beginPath();
 sample.arc(68,48,34,0,2*Math.PI);
 sample.fill();
 sample.fillStyle='#2bd4ad';
 sample.beginPath();
 sample.moveTo(44,height);
 sample.lineTo(150,34);
 sample.lineTo(222,height);
 sample.fill();
 sample.fillStyle='#ff7182';
 sample.fillRect(198,22,36,46);
}

let previewedCoverBlock;
const readCoverBlock=()=>coverBlock.value===coverBlock.min?null:coverBlock.valueAsNumber;
function redrawCoverBlockPreview(){
 const size=readCoverBlock(),text=size===null?'자동':size+' px';
 $('cover-block-value').textContent=text;
 coverBlock.setAttribute('aria-valuetext',text);
 const {width,height}=coverBlockSample;
 const block=size??Math.max(9,Math.ceil(Math.min(width,height)/5));
 if(block===previewedCoverBlock)return;
 coverBlockTiles.width=Math.ceil(width/block);
 coverBlockTiles.height=Math.ceil(height/block);
 const tiles=coverBlockTiles.getContext('2d');
 tiles.drawImage(coverBlockSample,0,0,coverBlockTiles.width,coverBlockTiles.height);
 const preview=coverBlockPreview.getContext('2d');
 preview.imageSmoothingEnabled=false;
 preview.drawImage(coverBlockTiles,0,0,width,height);
 previewedCoverBlock=block;
}
const embeddedURL=()=>embeddedPanel?location.href:undefined;
const isCurrentCoverPage=page=>page?.identity&&page===coverPage&&page.tabId===tabId&&page.location===embeddedURL();
const sameCoverPage=(page,state)=>page.identity===state.pageIdentity&&page.url===state.pageURL;
const coverParts=['chest','groin','body','torso'];
let torsoCapability=null, checkingTorso=false, torsoCheckedAt=0;
let parallelAvailable=0;
async function refreshParallel(){
 const option=$('parallel-pages');if(!option)return;
 let capacity;try{capacity=await rpc({type:'parallelCapacity'});}catch{}
 parallelAvailable=capacity?.available||0;
 option.disabled=running||parallelAvailable<2;
 option.title=parallelAvailable<2?'64GB급 CUDA 서버와 두 페이지 이상의 여유 슬롯이 필요합니다.':'기본 번역과 문맥 재번역에 적용합니다.';
 $('parallel-count').disabled=option.disabled||!option.checked;
}
async function checkTorso(){
 if(checkingTorso)return;
 checkingTorso=true;void refreshParallel();
 try{torsoCapability=await rpc({type:'torsoCapability'});
  if(torsoCapability?.eligible&&!torsoCapability.ready&&torsoCapability.reason?.includes('다운로드'))torsoCapability.reason='관리 페이지 → 설치 관리 → CUDA · Gemma 12B QAT + 몸통 가림 → 선택한 조합 다운로드·복구';}
 catch(error){torsoCapability={ready:false,reason:error.message};}
 finally{torsoCheckedAt=Date.now();checkingTorso=false;selectionState();}
}
const coverStyleInput=part=>$('cover-style-'+part);
const savedCoverAppearance=state=>({style:state.coverAppearance?.style||'mosaic',block:state.coverAppearance?.block??null,styles:state.coverAppearance?.styles||{}});
const sameCoverAppearance=(a,b)=>a.block===b.block&&coverParts.every(part=>a.styles[part]===b.styles[part]);
function showCoverAppearance(page){
 const {styles,block}=page.requested||page.appearance;
 for(const part of coverParts)coverStyleInput(part).value=styles[part]||'mosaic';
 if(!page.draft){
  coverBlock.value=block??coverBlock.min;
  redrawCoverBlockPreview();
 }
}
function syncCoverAppearance(state,version){
 if(version!==coverVersion)return;
 if(!coverPage||coverPage.tabId!==tabId||coverPage.location!==embeddedURL()||!sameCoverPage(coverPage,state)){
  coverPage={tabId,identity:state.pageIdentity,url:state.pageURL,location:embeddedURL()};
  coverVersion++;
 }else if(changingDisplay||coverPage.requested)return;
 coverPage.appearance=savedCoverAppearance(state);
 showCoverAppearance(coverPage);
}
const coverImageKey='chapter-cover-image';
let changingReader=false;
function selectionState(){
 $('viewer-mode').disabled=changingReader||running||saving||displayBusy||changingDisplay;
 $('run').disabled=changingReader||running||saving||displayBusy;$('preload').disabled=changingReader||running||saving||displayBusy;
 $('import-cover-pages').disabled=running||saving||displayBusy||!saveReady||!hasCoverSelection();
 $('cover-selection-note').hidden=hasCoverSelection();
 const groups=syncSaveOptions();$('zip').disabled=running||saving||displayBusy||!selected.size||!saveReady;$('save-options-toggle').disabled=saving;$('zip').textContent=`선택 저장 (${groups.length<selected.size?selected.size+'→'+groups.length:selected.size})`;
 $('cover-mode').disabled=saving||changingDisplay||running;
 const coverMode=$('cover-mode').value,coverDisabled=saving||changingDisplay||running||!isCurrentCoverPage(coverPage);
 const torsoOption=$('cover-mode').querySelector('option[value="torso"]');
 const torsoEligible=torsoCapability?.eligible??torsoCapability?.ready??false;
 if(torsoOption){
  torsoOption.disabled=!torsoEligible;
  torsoOption.title=torsoCapability?.reason||'';
  torsoOption.textContent=torsoCapability&&!torsoEligible?'몸통 (사용 불가)':'몸통';
 }
 const activeParts=coverMode==='intimate'?['chest','groin']:coverParts.filter(part=>part===coverMode);
 const activeStyles=activeParts.map(part=>coverStyleInput(part).value);
 for(const part of coverParts){
  $('cover-choice-'+part).hidden=!activeParts.includes(part);
  coverStyleInput(part).disabled=coverDisabled;
 }
 $('cover-shapes').hidden=!activeParts.length;
 coverBlock.disabled=coverDisabled;
 $('cover-mosaic-options').hidden=coverMode!=='manual'&&!activeStyles.includes('mosaic');
 $('cover-image-options').hidden=!activeStyles.includes('custom');
 $('cover-image').disabled=coverDisabled||changingCoverImage;
 $('cover-image-remove').disabled=$('cover-image').disabled||!hasCoverImage;
 $('cover-image-status').textContent=hasCoverImage?'이미지 저장됨 · 다른 회차에서도 사용':'저장된 이미지가 없어 검은색으로 가립니다.';
 $('cover-scan').hidden=!activeParts.length;
 $('cover-scan').disabled=coverDisabled||displayBusy||(coverMode==='torso'&&!torsoCapability?.ready);
 const torsoStatus=$('cover-torso-status');
 torsoStatus.hidden=coverMode!=='torso'||torsoCapability?.ready===true;
 torsoStatus.textContent=coverMode==='torso'?(torsoCapability?.reason||'몸통 마스크에 사용할 GPU를 확인 중입니다.'):'';
 if(!torsoCapability||Date.now()-torsoCheckedAt>10000)void checkTorso();
 $('force-tooltip-restoration').disabled=saving||changingDisplay||$('lightweight-display').checked;
 $('sound-effect-restoration').disabled=saving||changingDisplay||$('lightweight-display').checked;
 $('lightweight-display').disabled=saving||changingDisplay;$('display-mode').disabled=saving||changingDisplay||$('lightweight-display').checked;$('outside-text-mode').disabled=saving||changingDisplay||$('lightweight-display').checked;$('display-retry').disabled=saving||changingDisplay||running||displayBusy;
 if($('name-scope'))$('name-scope').disabled=running||saving||displayBusy||!nameScopeReady||changingNameScope;
 if($('names-correct'))$('names-correct').disabled=running||saving||displayBusy||!nameScopeReady||changingNameScope||!nameWork?.entries?.some(entry=>entry.kind!=='honorific');
 for(const id of ['context-review','context-check'])if($(id))$(id).disabled=running||saving||displayBusy;
 if($('names-undo'))$('names-undo').disabled=running||saving||displayBusy||!nameScopeReady||changingNameScope;
 const all=$('all').querySelector('input');all.checked=known.size>0&&selected.size===known.size;all.indeterminate=selected.size>0&&selected.size<known.size;
}
function display(s,coverVersionAtRequest){
 const displaySummary=$('display-tools').querySelector('summary'),namesSummary=$('name-tools').querySelector('summary');
 displaySummary.textContent='표시 옵션 · '+(s.lightweightDisplay?'경량':(s.displayMode==='white'?'흰 배경':'기본')+' / '+({tooltip:'툴팁',white:'흰 배경',restore:'복원'}[s.outsideTextMode]||'툴팁'));
 if($('context-check')){$('context-check').hidden=!s.contextCount;$('context-check').textContent='교정 검토 ('+(s.contextCount||0)+')';}
 namesSummary.textContent='명칭 도구'+(s.nameBusy?' · 적용 중':'');namesSummary.title=s.nameMessage||'';
 const selector=$('viewer-mode');
 if(s.readerChoices?.length&&!selector.dataset.ready){
  selector.replaceChildren(...s.readerChoices.map(({id,label})=>new Option(label,id)));
  selector.dataset.ready='1';
 }
 if(!changingReader)selector.value=s.readerMode||'auto';
 const engine=s.readerEngine||s.reader||'일반 스크롤';
 const autoLabel=(!s.readerMode||s.readerMode==='auto')?'자동 · '+(s.readerError?'인식 실패':engine):'자동 감지';
 if($('viewer-mode').options[0].textContent!==autoLabel)$('viewer-mode').options[0].textContent=autoLabel;
 $('viewer-mode').title=(s.readerError||engine)+' · 사이트별 저장 및 일괄 작업 적용 · 자동 감지 선택 시 초기화';
 const wasRunning=running;
 running=!!s.running||!!s.editing;
 if(wasRunning&&!running)void refreshParallel();
 displayBusy=!!s.displayBusy;
 hasCoverImage=!!s.hasCoverImage;
 syncCoverAppearance(s,coverVersionAtRequest);
 if(!changingDisplay){$('cover-mode').value=s.coverMode||'off';$('force-tooltip-restoration').checked=!!s.forceTooltipRestoration;$('sound-effect-restoration').checked=s.soundEffectRestoration!==false;$('lightweight-display').checked=!!s.lightweightDisplay;$('display-mode').value=s.displayMode||'auto';$('outside-text-mode').value=s.outsideTextMode||'tooltip';}
 $('display-status').textContent=s.displayMessage||'';$('display-status').hidden=!s.displayMessage||!s.displayBusy&&!s.displayPaused&&!s.forceFailures;$('display-retry').hidden=!s.displayPaused&&!s.forceFailures;
 if(s.pageURL){loadSaveOptions(s.pageIdentity||s.pageURL);pageURL=s.pageURL;$('page').textContent=new URL(pageURL).hostname;}
 if($('name-status')){
  $('name-status').textContent=s.nameMessage||'';$('name-status').hidden=!s.nameMessage;
  if(namePageURL!==pageURL){namePageURL=pageURL;rpc({type:'namesContext',pageURL}).then(context=>{nameWork=context.work;helpStatus();positionHelp();selectionState();}).catch(()=>{});}
 }
 if(helpOpen()){helpStatus();positionHelp();}
 if(!saving&&Date.now()>noticeUntil)$('status').textContent=s.message;
 $('run').disabled=running;$('preload').disabled=running;
 const active=new Set(s.items.map(e=>e.key));
 for(const [key,row]of rows)if(!active.has(key)){row.observer?.disconnect();row.node.remove();rows.delete(key);known.delete(key);selected.delete(key);}
 let previous=null;
 for(const e of s.items){
  if(!known.has(e.key)){known.add(e.key);if(autoSelectNew)selected.add(e.key);}
  let r=rows.get(e.key);
  if(!r){
   const node=document.createElement('div');node.className='item';node.dataset.key=e.key;
   const check=document.createElement('input');check.type='checkbox';
   check.onchange=()=>{check.checked?selected.add(e.key):selected.delete(e.key);selectionState();};
   const thumb=document.createElement('img');thumb.loading='lazy';thumb.onerror=()=>{thumb.style.opacity='0.3';};
   const label=document.createElement('span');
   const locate=document.createElement('button');locate.textContent='이동';locate.title='만화 페이지의 해당 이미지로 스크롤합니다';
   const edit=document.createElement('button');edit.textContent='편집';
   const choice=document.createElement('label');choice.className='item-choice';choice.append(check,thumb,label);
   const pair=document.createElement('button');pair.type='button';pair.className='pair-toggle';pair.title='다음 페이지와 가로 이미지 한 장으로 저장합니다';pair.hidden=true;
   node.append(choice,locate,edit,pair);r={node,check,thumb,label,locate,edit,pair,entry:e};pair.onclick=()=>togglePair(r.entry.key);rows.set(e.key,r);
   locate.onclick=()=>control('locate',{key:r.entry.key,sourceURL:r.entry.preview});
   edit.onclick=()=>control('edit',{key:r.entry.key});
  }
  r.entry=e;r.check.checked=selected.has(e.key);r.edit.hidden=false;r.edit.title=e.done?'번역 결과 편집':'원본에서 글상자 추가·영역 재인식·번역';r.edit.disabled=running||displayBusy||saving;
  const label=`${e.index+1}. ${e.state}`;
  r.node.title=`${e.title||'이미지'} · ${e.width||'?'}×${e.height||'?'}`+(e.sourceWarnings?.length?'\n'+e.sourceWarnings.map(w=>`${w.region}번 영역: ${w.message}`).join('\n'):'');
  if(r.label.textContent!==label)r.label.textContent=label;
  // Keep the same button node between pointerdown and pointerup, even while polling.
  const expected=previous?previous.nextSibling:$('items').firstChild;
  if(expected!==r.node)$('items').insertBefore(r.node,expected);
  previous=r.node;thumbnail(r,e);
 }
 if(follow.checked&&Object.hasOwn(s,'currentPageKey'))followRow(s.currentPageKey);
 selectionState();
}
let connection=null;
async function connect(){
 if(connection)return connection;
 connection=(async()=>{
  const forced=Number(new URLSearchParams(location.search).get('tab'));
  let tab=embeddedPanel?{id:embeddedPanel.tabId,url:location.href}:undefined;
  if(!embeddedPanel&&Number.isInteger(forced)&&forced>0){try{tab=await chrome.tabs.get(forced);}catch{}}
  if(!tab||!/^https?:/.test(tab.url||'')){
   const tabs=await chrome.tabs.query({active:true,lastFocusedWindow:true});
   tab=tabs.find(t=>/^https?:/.test(t.url||''));
  }
  if(!Number.isInteger(tab?.id)||tab.id<0||!/^https?:/.test(tab.url||'')){
   tabId=undefined;throw Error('만화 페이지를 선택한 뒤 새로고침을 눌러주세요.');
  }
  if(tabId!==tab.id){known.clear();selected.clear();pageURL='';coverVersion++;}
  tabId=tab.id;pageURL=tab.url;$('page').textContent=new URL(tab.url).hostname;
  const version=coverVersion;
  display(await rpc({type:'connect',tabId}),version);
 })();
 try{await connection;}finally{connection=null;}
}
async function control(action,extra={}){
 try{
  if(!Number.isInteger(tabId)||action==='preload')await connect();
  const target=tabId,version=coverVersion;
  const state=await rpc({type:'control',tabId:target,action,followPage:action==='status'&&follow.checked,...extra});
  if(tabId===target){display(state,version);return state;}
 }catch(e){noticeUntil=Date.now()+6000;$('status').textContent=e.message;}
}
$('viewer-mode').onchange=async()=>{
 const mode=$('viewer-mode').value;
 changingReader=true;selectionState();$('status').textContent='뷰어로 페이지를 다시 찾는 중…';
 try{await control('readerMode',{mode});}
 finally{changingReader=false;selectionState();await control('status');}
};
$('preload').onclick=()=>control('preload');
$('batch-link').onclick=()=>rpc({type:'openBatch'}).catch(error=>{noticeUntil=Date.now()+6000;$('status').textContent=error.message;});
$('cover-mode').onchange=async()=>{if($('cover-mode').value==='torso')void checkTorso();changingDisplay=true;try{await control('coverMode',{mode:$('cover-mode').value});}finally{changingDisplay=false;await control('status');}};
async function changeCoverAppearance(page,appearance){
 // Keep only the latest committed choice while a save is in flight.
 const savingAppearance=!!page.requested;
 page.requested=appearance;
 if(savingAppearance)return;
 let refresh=false;
 try{
  while(isCurrentCoverPage(page)){
   const requested=page.requested;
   if(sameCoverAppearance(requested,page.appearance))break;
   const state=await rpc({type:'control',tabId:page.tabId,action:'coverAppearance',pageIdentity:page.identity,appearance:requested});
   if(!isCurrentCoverPage(page)){refresh=coverPage===page;break;}
   if(!sameCoverPage(page,state)){refresh=true;break;}
   // A status request already in progress may still carry the previous value.
   coverVersion++;
   page.appearance=savedCoverAppearance(state);
   if(page.requested===requested)break;
  }
 }catch(error){
  if(isCurrentCoverPage(page)){noticeUntil=Date.now()+6000;$('status').textContent=error.message;}
  refresh=true;
 }finally{
  page.requested=null;
  if(isCurrentCoverPage(page)){showCoverAppearance(page);selectionState();}
  if(refresh&&tabId===page.tabId)void control('status');
 }
}
for(const part of coverParts)coverStyleInput(part).onchange=()=>{
 const page=coverPage;
 if(!isCurrentCoverPage(page))return;
 const appearance=page.requested||page.appearance;
 selectionState();
 changeCoverAppearance(page,{...appearance,styles:{...appearance.styles,[part]:coverStyleInput(part).value}});
};
coverBlock.onpointerdown=event=>{
 if(event.isPrimary&&event.button===0)coverPointer={id:event.pointerId,page:coverPage};
};
function finishCoverPointer(event){
 const pointer=coverPointer;
 if(pointer?.id!==event.pointerId)return;
 // The native change for a drag can follow pointerup.
 setTimeout(()=>{
  if(coverPointer!==pointer)return;
  coverPointer=null;
  const page=pointer.page;
  if(page===coverPage&&page?.draft){page.draft=false;showCoverAppearance(page);}
 },0);
}
addEventListener('pointerup',finishCoverPointer,true);
addEventListener('pointercancel',finishCoverPointer,true);
function sliderCoverPage(){
 const page=coverPage;
 if(isCurrentCoverPage(page)&&(!coverPointer||coverPointer.page===page))return page;
 if(page)showCoverAppearance(page);
}
coverBlock.oninput=()=>{
 const page=sliderCoverPage();
 if(page){page.draft=true;redrawCoverBlockPreview();}
};
coverBlock.onchange=()=>{
 const page=sliderCoverPage();
 if(!page)return;
 page.draft=false;redrawCoverBlockPreview();
 changeCoverAppearance(page,{...(page.requested||page.appearance),block:readCoverBlock()});
};
redrawCoverBlockPreview();
async function storeCoverImage(file){
 changingCoverImage=true;selectionState();
 try{
  if(!file){await chrome.storage.local.remove(coverImageKey);return;}
  if(!['image/png','image/jpeg','image/webp','image/gif','image/avif'].includes(file.type)||file.size>8*1024*1024)throw Error('8 MiB 이하의 PNG, JPEG, WebP, GIF 또는 AVIF 이미지를 선택하세요.');
  const bitmap=await createImageBitmap(file);
  try{
   if(bitmap.width>8192||bitmap.height>8192||bitmap.width*bitmap.height>16000000)throw Error('이미지는 한 변 8192 px, 전체 1600만 픽셀 이하여야 합니다.');
   const scale=Math.min(1,384/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');
   canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
   const ctx=canvas.getContext('2d',{alpha:false});
   ctx.fillStyle='#000';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
   const data=canvas.toDataURL('image/jpeg',0.85);
   if(!data.startsWith('data:image/jpeg;base64,')||data.length>350000)throw Error('가림 이미지의 저장 크기를 초과했습니다.');
   await chrome.storage.local.set({[coverImageKey]:data});
  }finally{bitmap.close();}
 }catch(error){noticeUntil=Date.now()+6000;$('status').textContent=error.message;}
 finally{changingCoverImage=false;selectionState();await control('status');}
}
$('cover-image').onchange=event=>{
 const file=event.target.files[0];event.target.value='';
 if(file)storeCoverImage(file);
};
$('cover-image-remove').onclick=()=>storeCoverImage();
$('cover-scan').onclick=()=>control('coverScan');
$('display-mode').onchange=async()=>{const mode=$('display-mode').value;changingDisplay=true;selectionState();try{await control('displayMode',{mode});}finally{changingDisplay=false;await control('status');}};
$('outside-text-mode').onchange=async()=>{const mode=$('outside-text-mode').value;changingDisplay=true;selectionState();try{await control('outsideTextMode',{mode});}finally{changingDisplay=false;await control('status');}};
$('sound-effect-restoration').onchange=async()=>{
 const enabled=$('sound-effect-restoration').checked;
 changingDisplay=true;selectionState();
 try{await control('soundEffectRestoration',{enabled});}
 finally{changingDisplay=false;await control('status');}
};
$('display-retry').onclick=()=>control('displayRetry');
if($('work-fonts'))$('work-fonts').onclick=()=>rpc({type:'openWorkFonts',tabId}).catch(error=>{noticeUntil=Date.now()+6000;$('status').textContent=error.message;});
if($('names-settings'))$('names-settings').onclick=()=>rpc({type:'openNames',tabId}).catch(error=>{$('name-status').textContent=error.message;$('name-status').hidden=false;});
function requestedParallelPages(){return $('parallel-pages').checked&&!$('parallel-pages').disabled?Math.min(10,Math.max(1,Number($('parallel-count').value)||1)):1;}
if($('context-review'))$('context-review').onclick=()=>control('contextReview',{keys:[...selected],parallel:requestedParallelPages()});
if($('context-check')){
 $('context-check').onclick=async()=>{
  try{
   const items=await rpc({type:'control',tabId,action:'contextSuggestions'}),list=$('context-list');
   list.replaceChildren(...items.map(item=>{
    const label=document.createElement('label'),box=document.createElement('input'),page=document.createElement('small'),source=document.createElement('span'),before=document.createElement('s'),after=document.createElement('strong');
    box.type='checkbox';box.value=item.key;page.textContent=item.page+'페이지';source.textContent=item.text;before.textContent=item.before;after.textContent=item.translation;
    label.append(box,page,source,before,after);return label;
   }));
   if(items.length)$('context-dialog').showModal();
  }catch(error){$('status').textContent=error.message;}
 };
 $('context-close').onclick=()=>$('context-dialog').close();
 $('context-apply').onclick=async()=>{
  const keys=[...$('context-list').querySelectorAll('input:checked')].map(input=>input.value);
  if(!keys.length)return;
  $('context-dialog').close();await control('contextAccept',{keys});
 };
}
if($('names-correct'))$('names-correct').onclick=()=>control('namesCorrect',{scope:nameScope});
if($('names-undo'))$('names-undo').onclick=()=>control('namesUndo',{scope:nameScope});
if($('name-scope')){
 rpc({type:'settings'}).then(value=>{nameScope=value.nameCorrectionScope==='work'?'work':'chapter';$('name-scope').value=nameScope;}).catch(()=>{}).finally(()=>{nameScopeReady=true;selectionState();});
 $('name-scope').onchange=async()=>{const next=$('name-scope').value;changingNameScope=true;selectionState();try{nameScope=await rpc({type:'nameCorrectionScope',scope:next});}catch(error){$('name-status').textContent=error.message;$('name-status').hidden=false;}finally{$('name-scope').value=nameScope;changingNameScope=false;selectionState();}};
}
chrome.storage?.onChanged?.addListener((changes,area)=>{if(area==='local'&&changes.nameCorrectionScope&&!changingNameScope){nameScope=changes.nameCorrectionScope.newValue==='work'?'work':'chapter';if($('name-scope'))$('name-scope').value=nameScope;}});
chrome.storage?.onChanged?.addListener((changes,area)=>{if(area==='local'&&(changes.nameWorks||changes.target)){namePageURL='';nameWork=null;control('status');}});
$('parallel-pages').onchange=()=>void refreshParallel();
$('run').onclick=()=>control('run',{keys:[...selected],parallel:requestedParallelPages()});$('stop').onclick=()=>control('stop');$('toggle').onclick=()=>control('toggle');$('settings').onclick=()=>embeddedPanel?rpc({type:'openOptions'}):chrome.runtime.openOptionsPage();
$('all').querySelector('input').onchange=e=>{
 autoSelectNew=e.target.checked;selected.clear();
 if(autoSelectNew)for(const key of known)selected.add(key);
 // Selection belongs to this panel. A slow or disconnected page must not
 // delay its checkboxes until a status RPC completes.
 for(const [key,row]of rows)row.check.checked=selected.has(key);
 selectionState();
};
(async()=>{try{await connect();}catch(e){$('status').textContent=e.message;}})();
setInterval(async()=>{if(changingReader||busy||!Number.isInteger(tabId)||embeddedPanel&&(!embeddedPanel.isOpen()||document.hidden))return;busy=true;try{await control('status');}finally{busy=false;}},1500);
// The default side panel can open before Chrome supplies a tab-specific path.
chrome.tabs?.onActivated?.addListener(()=>{
 if(new URLSearchParams(location.search).has('tab'))return;
 connect().catch(e=>{$('status').textContent=e.message;});
});

$('import-cover-pages').onclick=async()=>{
 if(saving||running||displayBusy||!saveReady||!hasCoverSelection()||!Number.isInteger(tabId))return;
 const keys=[...selected];
 $('save-options').hidePopover();
 saving=true;selectionState();
 try{
  $('status').textContent=`원본 ${keys.length}장 포스터로 보내는 중…`;
  await rpc({type:'importCoverPages',tabId,pageIdentity:saveIdentity,keys,direction:saveOptions.direction});
  $('status').textContent='관리 앱에서 포스터 초안을 열었습니다.';
 }catch(error){$('status').textContent=error.message;}
 finally{noticeUntil=Date.now()+6000;saving=false;selectionState();}
};

$('zip').onclick=async()=>{
 if(saving||running||displayBusy||!selected.size||!saveReady)return;
 const target=tabId,groups=savePlan(),direction=saveOptions.direction,files=[],manifest=[];let read=0,started=false;saving=true;selectionState();
 const filename=e=>String(e.index+1).padStart(4,'0');
 async function single(e,item,warning=''){
  const name=filename(e);
  if(item.error){files.push({name:name+'-error.txt',data:new TextEncoder().encode(item.error)});manifest.push({index:e.index+1,error:item.error});return;}
  const file=await MangaZip.imageFile(name,item.data);
  files.push(file);manifest.push({index:e.index+1,file:file.name,state:item.state,kind:item.kind,warning:[item.warning,warning].filter(Boolean).join(' · ')});
 }
 try{
  await rpc({type:'control',tabId:target,action:'exportStart'});started=true;
  for(const group of groups){
   const items=[];for(const e of group){$('status').textContent=`ZIP 준비 ${++read}/${selected.size}`;try{const item=await rpc({type:'control',tabId:target,action:'export',key:e.key});if(!item?.data?.startsWith('data:image/'))throw Error('이미지 데이터를 받지 못했습니다.');items.push(item);}catch(error){items.push({error:error.message});}}
   let warning='';
   if(group.length===2&&!items.some(x=>x.error)){
    try{const merged=await MangaZip.merge(items.map(x=>x.data),direction),name=group.map(filename).join('-')+'.png';files.push({name,data:merged.data});manifest.push({indices:group.map(e=>e.index+1),file:name,direction,width:merged.width,height:merged.height,pages:group.map((e,i)=>({index:e.index+1,position:direction==='ltr'?(i?'right':'left'):(i?'left':'right'),state:items[i].state,kind:items[i].kind,warning:items[i].warning})),warning:items.map(x=>x.warning).filter(Boolean).join(' · ')});continue;}catch(error){warning='묶음 저장 실패 · 개별 저장: '+error.message;}
   }else if(group.length===2)warning='짝 페이지를 읽지 못해 개별 저장했습니다.';
   for(let i=0;i<group.length;i++)try{await single(group[i],items[i],warning);}catch(error){await single(group[i],{error:error.message});}
  }
  files.push({name:'manifest.json',data:new TextEncoder().encode(JSON.stringify(manifest,null,2))});
  const url=URL.createObjectURL(MangaZip.create(files)),a=document.createElement('a');a.href=url;a.download='manga-selected.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
  const failures=manifest.filter(x=>x.error||x.warning).length,images=manifest.filter(x=>x.file).length;$('status').textContent=`${selected.size}페이지 → ${images}개 이미지 ZIP 저장${failures?` · ${failures}건은 manifest.json 확인`:''}`;noticeUntil=Date.now()+10000;
 }catch(error){$('status').textContent=error.message;noticeUntil=Date.now()+6000;}finally{if(started)try{await rpc({type:'control',tabId:target,action:'exportEnd'});}catch{}saving=false;selectionState();}
};

$('lightweight-display').onchange=async()=>{const enabled=$('lightweight-display').checked;changingDisplay=true;selectionState();try{await control('lightweightDisplay',{enabled});}finally{changingDisplay=false;await control('status');}};

$('force-tooltip-restoration').onchange=async()=>{const enabled=$('force-tooltip-restoration').checked;changingDisplay=true;selectionState();try{await control('forceTooltipRestoration',{enabled});}finally{changingDisplay=false;await control('status');}};
