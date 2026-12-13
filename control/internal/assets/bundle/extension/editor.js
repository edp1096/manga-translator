let forceTooltipRestoration=false;
const $=id=>document.getElementById(id),job=new URLSearchParams(location.search).get('job');
const rpc=async msg=>{const r=await chrome.runtime.sendMessage(msg);if(!r?.ok)throw Error(r?.error||'확장 오류');return r.value;};
MangaRender.setAssetLoader((id,name)=>rpc({type:'asset',id,name}));
globalThis.MangaFonts?.setLoader((id,weight)=>rpc({type:'font',id,weight}));
let result,baseResult,original,cleaned,restored,restoration,selected=0,showOriginal=false,drawSeq=0;
let lightweightDisplay=false,coverMode='off',soundEffectRestoration=true;
const {coverAppearanceKey,coverImageKey,coverUsesImage}=MangaRender;
let coverChapterKey,coverAppearance=MangaRender.coverAppearance(),coverImageData;
const currentCoverImage=()=>coverUsesImage(coverAppearance)?MangaRender.loadCoverImage(coverImageData):undefined;
async function loadCoverAppearance(saved){
 const identity=saved.coverIdentity;
 coverChapterKey=identity?coverAppearanceKey(identity):undefined;
 const values=await chrome.storage?.local?.get?.(coverChapterKey?[coverChapterKey,coverImageKey]:[coverImageKey])||{};
 coverAppearance=MangaRender.coverAppearance(values[coverChapterKey]);coverImageData=values[coverImageKey];
}
chrome.storage?.onChanged?.addListener((changes,area)=>{
 if(area!=='local')return;
 const appearance=changes[coverChapterKey],image=changes[coverImageKey];
 if(image)coverImageData=image.newValue;
 if(appearance)coverAppearance=MangaRender.coverAppearance(appearance.newValue);
 if(!appearance&&!(image&&coverUsesImage(coverAppearance)))return;
 if(original&&cleaned!==undefined)draw().catch(error=>tell(error.message));
});
const selectedIds=new Set();let selectionAnchor=null;
let recognitionPending=null;
let busy=false,bubbleGeometry,displayGeometry,displayMode,outsideTextMode;
let paintedStyles=new Map();
let maskPreviewShowing=false;
let maskEditing=false,maskTarget,maskPriorOriginal=false;
const maskDrawing=()=>maskEditing&&!maskPreviewShowing;
const tell=t=>{$('status').textContent=t;$('status').title=t;};
const fontPreview=MangaFontPreview.attach($('font-family'),()=>({region:MangaFonts.withPage(result?.regions[selected]||{},result||{}),target:result?.target||'Korean',fontDefaults:result?.fontDefaults,light:lightweightDisplay}));
async function draw(){
 const seq=++drawSeq;await globalThis.MangaFonts?.analyze(result,original,displayGeometry,lightweightDisplay,soundEffectRestoration?restoration:undefined);await globalThis.MangaFonts?.ensure(result,lightweightDisplay);if(seq!==drawSeq)return;
 const shown=MangaRender.presentation(MangaRender.editedBase(result,baseResult),displayMode,displayGeometry,outsideTextMode,restoration,lightweightDisplay,forceTooltipRestoration,soundEffectRestoration);
 const canvas=document.createElement('canvas'),styles=new Map(),appearance=coverAppearance,coverImage=await currentCoverImage();
 if(showOriginal){canvas.width=shown.width;canvas.height=shown.height;const ctx=canvas.getContext('2d');ctx.drawImage(await MangaRender.image(original),0,0);MangaRender.paintExposure(ctx,shown,coverMode,appearance,coverImage);}else await MangaRender.render(canvas,shown,original,cleaned,restored,coverMode,undefined,styles,appearance,coverImage);
 if(seq!==drawSeq)return;result=shown;if(!showOriginal){paintedStyles=styles;syncPaint(result.regions[selected]);}fontPreview.update();syncEditMode(result.regions[selected]);$('canvas').width=canvas.width;$('canvas').height=canvas.height;$('canvas').getContext('2d',{willReadFrequently:true}).drawImage(canvas,0,0);if(document.activeElement!==$('rotation'))$('rotation').value=result.regions[selected]?MangaRotation.angle(result.regions[selected]):0;handles();
}
function refreshRegions(){
 $('regions').replaceChildren();for(const [i,r]of result.regions.entries())$('regions').append(new Option(`${i+1}. ${r.text.slice(0,24)||'새 글상자'}`,String(i)));
 $('add').disabled=result.regions.length>=150;select(selected);
}
function selectedRegions(){return result?.regions.filter(r=>selectedIds.has(r.id))||[];}
function selectedFont(region){
 const id=region?.fontChoice;
 return id==='friendly'?'dialogue':id==='default'||Object.hasOwn(MangaFonts.catalog,id)?id:'auto';
}
function syncSelection(){
 const rows=selectedRegions(),locked=busy||maskDrawing();
 $('selection-count').textContent=`${rows.length}개 선택`;
 $('selection-count').title=rows.length>1?'글꼴·굵기는 선택한 모든 글상자에 적용됩니다. 나머지 항목은 현재 글상자만 편집합니다.':'';
 syncOverlapPicker();
 for(const id of ['select-all','select-single','page-font-family','page-font-weight'])$(id).disabled=locked||!result?.regions.length;
 $('select-single').disabled=locked||!rows.length;
 const defaults=MangaFonts.pageDefaults(result?.fontDefaults);$('page-font-family').value=defaults.font;$('page-font-weight').value=String(defaults.weight);
 if(rows.length>1){const families=new Set(rows.map(selectedFont)),weights=new Set(rows.map(r=>r.fontWeight||'auto'));$('font-family').value=families.size===1?[...families][0]:'mixed';$('font-weight').value=weights.size===1?String([...weights][0]):'mixed';}
}
function select(i){selected=Number.isInteger(i)&&i>=0&&i<result.regions.length?i:-1;const r=result.regions[selected];
 if(!r){selectedIds.clear();selectionAnchor=null;}
 if(maskEditing&&maskTarget!==r?.id){maskEditing=false;maskTarget=undefined;setMaskPreview(false);$('erase-mask').hidden=true;$('mask-controls').hidden=true;}
 if(recognitionPending&&recognitionPending.snapshot.id!==r?.id)clearRecognition();
 for(const id of selectedIds)if(!result.regions.some(r=>r.id===id))selectedIds.delete(id);
 if(r&&!selectedIds.has(r.id)){selectedIds.clear();selectedIds.add(r.id);selectionAnchor=r.id;}

 for(const id of ['recognize-region','source','translation','mode','white-area','font','font-family','font-weight','text-outline','paint-preset','text-color','text-hex','stroke-color','stroke-hex','stroke-width','rotation','rotation-auto','reset','delete'])$(id).disabled=!r||busy||maskDrawing();
 for(const id of ['apply','png','project','toggle'])$(id).disabled=busy||maskDrawing();
 $('regions').disabled=busy||maskDrawing()||!result.regions.length;
 $('add').disabled=busy||maskDrawing()||result.regions.length>=150;
 $('restore-again').disabled=!r||busy||maskDrawing()||!savedRestorationMask(r);
 $('regions').value=r?String(i):'';$('source').value=r?.text||'';$('translation').value=r?.translation||'';$('mode').value=maskDrawing()?'restore':r?.mode||'replace';$('white-area').value=r?.whiteScope||r?.whiteBackground?.kind||'bubble';$('font-family').value=selectedFont(r);$('font-weight').value=r?.fontWeight===400||r?.fontWeight===700?String(r.fontWeight):'auto';$('font-note').textContent=lightweightDisplay?'경량 모드에서는 기본 글꼴로 표시합니다. 선택은 저장됩니다.':'자동은 설정과 원문 형태를 따릅니다. 직접 고르면 이 영역에 우선 적용됩니다.';$('font').value=r?.fontSize||24;syncPaint(r);$('rotation').value=r?MangaRotation.angle(r):0;handles();syncEditMode(r);$('mask-edit').disabled=!r||busy||maskDrawing();for(const id of ['mask-tool','mask-size','mask-layout-box','mask-box','mask-clear','mask-preview','mask-cancel'])$(id).disabled=busy;syncSelection();fontPreview.update();
}
async function changeDisplay(){
 const region=result?.regions[selected];if(!region||busy)return;
 const mode=$('mode').value;let scope=$('white-area').value,fallback=false;
 if(mode==='restore'){if(region.manualRestoration||(region.restorationMask&&restored)){delete region.automaticForced;region.mode='restore';region.displayOverride=true;await draw();}else beginManualMask();return;}
 if(mode!=='white'){delete region.automaticForced;region.displayOverride=true;region.whiteScope=scope;region.mode=mode;await draw();return;}
 busy=true;select(selected);tell('흰 배경을 준비하는 중…');
 try{
  let background={kind:'box'};
  if(scope==='bubble'){try{
   if(region.whiteBackground?.kind==='bubble')background=MangaRender.whiteBackground(result,region,{width:result.width,height:result.height,bubbles:[region.whiteBackground]});
   else{
    bubbleGeometry ||= rpc({type:'bubbles',id:job}).catch(error=>{bubbleGeometry=null;throw error;});
    background=MangaRender.whiteBackground(result,region,await bubbleGeometry);
   }
  }catch(error){
   if(error.code!=='NO_SAFE_BUBBLE')throw error;
   if(region.type==='text'){background=await MangaRender.sourceWhiteBackground(result,region,await bubbleGeometry,original);if(!background)throw error;region.box=background.box;region.layoutOverride=true;delete region.automaticForced;}
   else if(region.type==='effect'){background={kind:'box'};scope='box';fallback=true;$('white-area').value='box';}else throw error;
  }}
  delete region.automaticForced;region.displayOverride=true;region.whiteBackground=background;region.whiteScope=scope;region.mode='white';showOriginal=false;$('toggle').textContent='원본 보기';
  await draw();tell(background.kind==='source-ink'?'말풍선 테두리를 보존하고 원문 획 주변만 흰색으로 교정했습니다.':fallback?'안전한 말풍선 경계가 없어 글상자 흰 배경으로 전환했습니다. 주변 대사를 보호한 미리보기를 확인하세요.':scope==='bubble'?'말풍선 내부를 흰색으로 표시합니다. 미리보기를 확인하고 페이지에 적용하세요.':'원문과 번역 글상자 범위를 흰색으로 표시합니다.');
 }catch(error){tell(/서버 409:/.test(error.message)?'번역 작업이 끝난 뒤 흰 배경 번역을 다시 선택하세요.':/서버 404:/.test(error.message)?'말풍선 경계를 불러오지 못했습니다. 관리 앱을 최신 버전으로 실행하고 기존 결과가 남아 있는지 확인하세요.':error.message);}
 finally{busy=false;select(selected);}
}
$('add').onclick=()=>{
 if(!result||result.regions.length>=150)return;
 const w=Math.min(result.width,Math.max(24,result.width*.25)),h=Math.min(result.height,Math.max(24,result.height*.12));
 const x=(result.width-w)/2,y=(result.height-h)/2,box=[x,y,x+w,y+h];
 result.regions.push({id:crypto.randomUUID(),manual:true,bbox:[...box],box,text:'',translation:'',mode:'replace',fontSize:24,color:'#111'});
 selected=result.regions.length-1;showOriginal=false;$('toggle').textContent='원본 보기';refreshRegions();draw();$('translation').focus();tell('글상자를 추가했습니다. 원문에 맞춰 위치와 크기를 조정한 뒤 영역 재인식·번역을 누르세요.');
};
$('delete').onclick=()=>{const removed=result?.regions[selected];if(!removed)return;if(!removed.manual){result.preservedRegions||=[];result.preservedRegions.push({bbox:removed.bbox,text:removed.text});}result.regions.splice(selected,1);selected=Math.max(0,Math.min(selected,result.regions.length-1));refreshRegions();draw();tell('선택한 글상자를 삭제했습니다. 페이지에 적용하면 저장됩니다.');};
document.addEventListener('keydown',e=>{if($('cover-layer').hidden&&!maskDrawing()&&!busy&&e.key==='Delete'&&!e.target.closest('input,textarea,select,[contenteditable],#overlap-picker')){e.preventDefault();$('delete').click();}});
function handles(){
 $('handles').replaceChildren();if(showOriginal||maskDrawing())return;
 result.regions.forEach((r,i)=>{
  const node=document.createElement('div');node.className='box'+(selectedIds.has(r.id)?' selected':'')+(i===selected?' primary':'');node.dataset.region=String(i);
  const place=()=>{const [x1,y1,x2,y2]=r.box;Object.assign(node.style,{left:x1/result.width*100+'%',top:y1/result.height*100+'%',width:(x2-x1)/result.width*100+'%',height:(y2-y1)/result.height*100+'%',transform:`rotate(${MangaRotation.angle(r)}deg)`});};place();
  for(const direction of ['nw','n','ne','e','se','s','sw','w']){const h=document.createElement('span');h.className='resize';h.dataset.handle=direction;h.title='글상자 크기 조절';node.append(h);}
  const turn=document.createElement('span');turn.className='rotate-handle';turn.dataset.handle='rotate';turn.title='글상자 회전';node.append(turn);
  node.onpointerdown=e=>{
   if(e.button!==0||busy||maskDrawing())return;e.preventDefault();
   if(e.ctrlKey||e.metaKey||e.shiftKey){
    if(e.shiftKey){const anchor=result.regions.findIndex(r=>r.id===selectionAnchor),start=anchor<0?(selected>=0?selected:i):anchor;if(!e.ctrlKey&&!e.metaKey)selectedIds.clear();for(let n=Math.min(start,i);n<=Math.max(start,i);n++)selectedIds.add(result.regions[n].id);}
    else{if(selectedIds.has(r.id))selectedIds.delete(r.id);else selectedIds.add(r.id);selectionAnchor=r.id;}
    select(selectedIds.has(r.id)?i:result.regions.findIndex(r=>selectedIds.has(r.id)));return;
   }
   drawSeq++;selected=i;selectedIds.clear();selectedIds.add(r.id);selectionAnchor=r.id;
   for(const el of $('handles').children){el.classList.toggle('selected',el===node);el.classList.toggle('primary',el===node);}
   $('regions').value=String(i);$('source').value=r.text;$('translation').value=r.translation;$('mode').value=r.mode;$('white-area').value=r.whiteScope||r.whiteBackground?.kind||'bubble';$('font').value=r.fontSize;$('font-family').value=selectedFont(r);$('font-weight').value=r.fontWeight===400||r.fontWeight===700?String(r.fontWeight):'auto';syncPaint(r);$('rotation').value=MangaRotation.angle(r);syncSelection();fontPreview.update();
   const start=[e.clientX,e.clientY],old=[...r.box],oldAngle=MangaRotation.angle(r),oldRotation=r.rotation,scale=result.width/$('canvas').getBoundingClientRect().width,handle=e.target.dataset.handle;
   const bounds=$('canvas').getBoundingClientRect(),center=[(old[0]+old[2])/2/scale+bounds.left,(old[1]+old[3])/2/scale+bounds.top],startAngle=Math.atan2(e.clientY-center[1],e.clientX-center[0]);let changed=false;
   node.setPointerCapture(e.pointerId);
   node.onpointermove=ev=>{
    const dx=(ev.clientX-start[0])*scale,dy=(ev.clientY-start[1])*scale;let box,angle=oldAngle;
    if(handle==='rotate'){angle=MangaRotation.normalize(oldAngle+(Math.atan2(ev.clientY-center[1],ev.clientX-center[0])-startAngle)*180/Math.PI);angle=ev.shiftKey?Math.round(angle/15)*15:Math.round(angle);box=old;}
    else if(handle)box=MangaRotation.resize(old,oldAngle,handle,dx,dy);
    else box=[old[0]+dx,old[1]+dy,old[2]+dx,old[3]+dy];
    if(!box.every(Number.isFinite)||box[2]<=box[0]||box[3]<=box[1])return;
    r.box=[...box];r.rotation=angle;changed=true;place();$('rotation').value=angle;
   };
   const finish=()=>{node.onpointermove=null;node.onpointerup=null;node.onpointercancel=null;if(changed){delete r.automaticForced;r.layoutOverride=true;r.displayOverride=true;}select(selected);draw();};node.onpointerup=finish;
   node.onpointercancel=()=>{r.box=old;if(oldRotation===undefined)delete r.rotation;else r.rotation=oldRotation;changed=false;finish();};
  };$('handles').append(node);
 });
}
$('rotation').onchange=()=>{const r=result?.regions[selected],angle=Number($('rotation').value);if(!r||busy||!Number.isFinite(angle))return;const value=MangaRotation.normalize(angle);delete r.automaticForced;r.rotation=value;r.layoutOverride=true;r.displayOverride=true;draw();};
$('rotation-auto').onclick=()=>{const r=result?.regions[selected];if(!r||busy)return;delete r.rotation;draw();};
// Keep the verified source patch when the user edits its translated lettering.
function keepSoundRestoration(region){
 if(region.mode!=='restore'||region.restorationScope!=='sound-effect'||region.manualRestoration)return false;
 region.displayOverride=true;
 region.layoutOverride=true;
 region.rotation=MangaRotation.angle(region);
 return true;
}
for(const [id,prop]of [['source','text'],['translation','translation'],['font','fontSize']])$(id).oninput=()=>{
 const region=result?.regions[selected];if(!region)return;
 const value=id==='font'?Math.max(8,Math.min(200,Number($(id).value)||24)):$(id).value;
 if(region[prop]===value)return;
 if(keepSoundRestoration(region)&&id!=='font')region.textEdited=true;
 if(id==='font'){delete region.automaticForced;region.layoutOverride=true;}
 region[prop]=value;
 draw();
};
$('font-family').onchange=()=>{if(busy||maskDrawing())return;const choice=$('font-family').value;if(choice!=='auto'&&choice!=='default'&&!Object.hasOwn(MangaFonts.catalog,choice))return;for(const r of selectedRegions())if(choice==='auto')delete r.fontChoice;else r.fontChoice=choice;draw();};
$('mode').onchange=changeDisplay;
$('white-area').onchange=changeDisplay;
$('regions').onchange=()=>{selectedIds.clear();select(Number($('regions').value));};
$('select-all').onclick=()=>{if(busy||maskDrawing())return;for(const r of result.regions)selectedIds.add(r.id);select(selected>=0?selected:0);};
$('select-single').onclick=()=>{selectedIds.clear();select(selected);};
$('reset').onclick=()=>{if(result.regions[selected]){delete result.regions[selected].automaticForced;result.regions[selected].layoutOverride=true;result.regions[selected].box=[...result.regions[selected].bbox];draw();}};
$('toggle').onclick=()=>{showOriginal=!showOriginal;$('toggle').textContent=showOriginal?'번역 보기':'원본 보기';draw();};
$('apply').onclick=async()=>{if(busy)return;busy=true;select(selected);tell('페이지에 적용하는 중…');try{const applied=await rpc({type:'apply',id:job,result:MangaRender.editedBase(result,baseResult)});if(applied?.result){soundEffectRestoration=applied.soundEffectRestoration!==false;forceTooltipRestoration=applied.forceTooltipRestoration===true;lightweightDisplay=applied.lightweightDisplay===true;result=MangaRender.prepare(applied.result);baseResult=applied.baseResult;displayGeometry=applied.geometry;displayMode=applied.displayMode;outsideTextMode=applied.outsideTextMode;const priorAsset=restoration?.asset;restoration=applied.restoration;if(restoration?.version===1&&(!restored||priorAsset!==restoration.asset))restored=await rpc({type:'asset',id:job,name:restoration.asset||'restored-v1.png'});refreshRegions();await draw();}tell('원본 페이지에 적용했습니다.');}catch(e){tell(e.message);}finally{busy=false;select(selected);}};
function download(url,name){const a=document.createElement('a');a.href=url;a.download=name;a.click();}
$('png').onclick=async()=>{try{const c=document.createElement('canvas');await MangaRender.render(c,result,original,cleaned,restored,coverMode,undefined,undefined,coverAppearance,await currentCoverImage());download(c.toDataURL('image/png'),`translated-${job}.png`);}catch(e){tell(e.message);}};
$('project').onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}));download(url,`translation-${job}.json`);setTimeout(()=>URL.revokeObjectURL(url),10000);};
let fontScope;
async function updateEditorFonts(){
 const preferences=await rpc({type:'settings',...fontScope});
 const added=MangaFonts.registerAdded(preferences.addedFonts);
 if(added){
  MangaFonts.populate($('font-family'));
  MangaFonts.populate($('page-font-family'));
 }
 const changed=MangaFonts.configure(preferences.fontPolicy,preferences.workFontPolicy);
 return added||changed;
}
chrome.storage?.onChanged?.addListener((changes,area)=>{
 if(area==='local'&&changes.soundEffectRestoration){
  soundEffectRestoration=changes.soundEffectRestoration.newValue!==false;
  if(result&&original&&cleaned&&!busy)draw().catch(error=>tell(error.message));
 }
 if(area==='local'&&result&&(changes.fontPolicy||changes.workFontPolicies))updateEditorFonts().then(changed=>{if(changed)draw();}).catch(()=>{});
});
async function loadEditorAssets(saved){
 const {tabId,key}=saved;
 // Release the snapshot before retaining the deferred loader.
 saved=null;
 async function load(name){
  if(Number.isInteger(tabId)&&tabId>=0&&key&&chrome.tabs?.sendMessage){
   try{
    const reply=await chrome.tabs.sendMessage(tabId,{type:'getEditAsset',id:job,key,name});
    if(typeof reply?.data==='string'&&reply.data)return reply.data;
   }catch{} // The original tab may have navigated or closed.
  }
  return rpc({type:'asset',id:job,name});
 }
 let cleanedPromise;
 function loadCleaned(){
  return cleanedPromise??=load('cleaned.png').then(data=>
   data?.startsWith?.('data:application/vnd.manga.cleaned-delta;')?
    {delta:data,fallback:()=>rpc({type:'asset',id:job,name:'cleaned.png',full:true})}:data
  ).catch(error=>{
   cleanedPromise=undefined;
   throw error;
  });
 }
 return [await load('original.png'),loadCleaned];
}
(async()=>{try{let saved;try{saved=await rpc({type:'loadEdit',id:job});}catch(error){saved=(await chrome.storage.local.get('edit:'+job))['edit:'+job];if(!saved)throw error;}if(!saved)throw Error('페이지의 편집 버튼으로 열어주세요.');fontScope={pageURL:saved.pageURL,tabId:saved.tabId};const [assets]=await Promise.all([loadEditorAssets(saved),updateEditorFonts().catch(()=>{})]);[original,cleaned]=assets;coverMode=saved.coverMode||'off';await loadCoverAppearance(saved);soundEffectRestoration=saved.soundEffectRestoration!==false;forceTooltipRestoration=saved.forceTooltipRestoration===true;lightweightDisplay=saved.lightweightDisplay===true;result=MangaRender.prepare(saved.result);baseResult=saved.baseResult;displayGeometry=saved.geometry;displayMode=saved.displayMode;outsideTextMode=saved.outsideTextMode;restoration=saved.restoration;if(restoration?.version===1)restored=await rpc({type:'asset',id:job,name:restoration.asset||'restored-v1.png'});refreshRegions();await draw();tell(`${result.regions.length}개 영역`);}catch(e){tell(e.message);}})();

setupCoverEditor();
setupManualMask();
setupMarqueeSelection();
setupOverlapSelection();

$('font-weight').onchange=()=>{if(busy||maskDrawing())return;const value=$('font-weight').value;if(!['auto','400','700'].includes(value))return;for(const r of selectedRegions())if(value==='auto')delete r.fontWeight;else r.fontWeight=Number(value);draw();};

const paintPresets={black:{fill:'#111111',stroke:null,width:3},'black-white':{fill:'#111111',stroke:'#ffffff',width:3},'white-black':{fill:'#ffffff',stroke:'#111111',width:3},'yellow-black':{fill:'#ffdf00',stroke:'#111111',width:3}};
function syncPaint(r){
 const p=r&&MangaRender.paintOverride(r),paint=r&&paintedStyles.get(r.id);
 const fallback=paint||(r?MangaRender.resolvePaint(r,null,lightweightDisplay):{fill:'#111111',stroke:null});
 $('paint-preset').value=p?(Object.keys(paintPresets).find(k=>JSON.stringify(paintPresets[k])===JSON.stringify(p))||'custom'):'auto';
 $('text-color').value=$('text-hex').value=p?.fill||fallback.fill;
 $('stroke-color').value=$('stroke-hex').value=p?.stroke||fallback.stroke||'#ffffff';
 const width=p?.stroke?p.width:paint?.width;
 $('stroke-width').value=width===undefined?'':Number(width.toFixed(1));
 $('stroke-width').max=String(Math.max(12,Number($('stroke-width').value)));
 $('text-outline').value=p?(p.stroke?'white':'none'):r?.outlineChoice||'auto';
}
function setPaint(p){const r=result?.regions[selected];if(!r||busy||maskDrawing())return;if(p){keepSoundRestoration(r);r.textPaint={...p};}else delete r.textPaint;delete r.outlineChoice;syncPaint(r);draw();}
function customPaint(){return {fill:$('text-color').value,stroke:$('text-outline').value==='none'?null:$('stroke-color').value,width:$('stroke-width').value===''?3:Math.min(12,Number($('stroke-width').value))};}
$('paint-preset').onchange=()=>{const key=$('paint-preset').value;setPaint(key==='auto'?null:paintPresets[key]||customPaint());};
for(const [color,hex]of [['text-color','text-hex'],['stroke-color','stroke-hex']]){
 $(color).oninput=()=>{$(hex).value=$(color).value;setPaint(customPaint());};
 $(hex).onchange=()=>{if(!/^#[0-9a-f]{6}$/i.test($(hex).value)){tell('색상은 #RRGGBB 형식으로 입력하세요.');syncPaint(result.regions[selected]);return;}$(color).value=$(hex).value;setPaint(customPaint());};
}
$('stroke-width').onchange=()=>{const width=Number($('stroke-width').value);if(!Number.isFinite(width)||width<0||width>12){tell('테두리 두께는 0~12px입니다.');syncPaint(result.regions[selected]);return;}setPaint(customPaint());};
$('text-outline').onchange=()=>{
 if($('text-outline').value==='auto'){setPaint(null);return;}
 const paint=customPaint();
 if(paint.stroke&&!paint.width)paint.width=3;
 setPaint(paint);
};

function syncEditMode(r){
 $('text-tools').hidden=maskDrawing();$('manual-tools').hidden=!maskEditing;
 $('layout-mode').disabled=busy;$('layout-mode').setAttribute('aria-pressed',String(!maskDrawing()));$('mask-edit').setAttribute('aria-pressed',String(maskDrawing()));
 $('edit-mode-note').textContent=maskEditing?(maskPreviewShowing?'복원 완료 · 편집 및 페이지 적용 가능':'빨간 영역을 선택하고 복원 미리보기를 누르세요.'):'드래그로 이동 · 손잡이로 크기·각도 조절';
 $('edit-mode-note').title=$('edit-mode-note').textContent;
 $('restoration-compare').hidden=!r?.manualRestoration;
 for(const id of ['compare-before','compare-after'])$(id).disabled=busy;
 $('compare-before').setAttribute('aria-pressed',String(showOriginal));$('compare-after').setAttribute('aria-pressed',String(!showOriginal));
}
$('layout-mode').onclick=()=>{if(maskEditing)$('mask-cancel').click();};
$('compare-before').onclick=()=>{showOriginal=true;$('toggle').textContent='번역 보기';draw();};
$('compare-after').onclick=()=>{showOriginal=false;$('toggle').textContent='원본 보기';draw();};

MangaFonts.populate($('page-font-family'));
for(const id of ['page-font-family','page-font-weight'])$(id).onchange=()=>{
 if(!result||busy||maskDrawing())return;
 const defaults=MangaFonts.pageDefaults({font:$('page-font-family').value,weight:$('page-font-weight').value==='auto'?'auto':Number($('page-font-weight').value)});
 if(defaults.font==='auto'&&defaults.weight==='auto')delete result.fontDefaults;else result.fontDefaults=defaults;
 draw();
};

function clearRecognition(){recognitionPending=null;$('recognition-preview').hidden=true;$('recognition-image').removeAttribute('src');}
$('recognition-cancel').onclick=clearRecognition;
$('recognize-region').onclick=async()=>{
 const region=result?.regions[selected];if(!region||busy||maskDrawing())return;
 clearRecognition();const snapshot=MangaRecognition.snapshot(region,MangaRotation.angle(region));
 busy=true;select(selected);tell('선택한 원본 영역을 재인식하고 번역하는 중…');
 try{
  const response=await rpc({type:'recognizeRegion',id:job,box:snapshot.box,rotation:snapshot.rotation,regionType:region.type==='effect'?'effect':'text'});
  MangaRecognition.validate(response);
  recognitionPending={snapshot,response};$('recognition-source').value=response.text;$('recognition-translation').value=response.translation;
  $('recognition-image').src=response.preview;$('recognition-note').textContent=(response.warnings||[]).map(w=>typeof w==='string'?w:JSON.stringify(w)).join(' · ');
  $('recognition-preview').hidden=false;tell('인식 원문과 번역을 확인하고 반영하세요. 기존 편집 내용은 아직 바뀌지 않았습니다.');
 }catch(e){tell(e.message);}finally{busy=false;select(selected);}
};
$('recognition-accept').onclick=async()=>{
 if(!recognitionPending||busy||maskDrawing())return;
 try{
  const {snapshot,response}=recognitionPending;const index=result.regions.findIndex(r=>r.id===snapshot.id);
  if(index<0)throw Error('대상 글상자가 삭제되었습니다. 다시 인식하세요.');
  result.regions[index]=MangaRecognition.accept(result.regions[index],snapshot,response,MangaRotation.angle(result.regions[index]));
  selected=index;clearRecognition();refreshRegions();await draw();tell('글상자에 반영했습니다. 이미지 복원은 별도로 실행하고, 페이지에 적용하여 저장하세요.');
 }catch(e){tell(e.message);}
};

for(const button of document.querySelectorAll('[data-panel-fold]'))button.onclick=()=>{
 const open=button.dataset.panelFold==='expand',panel=button.closest('aside');
 for(const section of panel.querySelectorAll('details:not(.editor-help)'))section.open=open;
 if(!open)panel.scrollTop=0;
 else if(button.closest('.panel-fold').dataset.position==='bottom')button.scrollIntoView({block:'nearest'});
};

function positionEditorHelp(){
 const popup=$('editor-help-popup'),button=$('editor-help-toggle'),b=button.getBoundingClientRect(),margin=8;
 const width=Math.min(300,innerWidth-margin*2),availableBelow=innerHeight-b.bottom-6-margin,availableAbove=b.top-6-margin;
 const below=availableBelow>=Math.min(240,availableAbove),height=Math.max(40,Math.min(360,below?availableBelow:availableAbove));
 popup.style.width=width+'px';popup.style.maxHeight=height+'px';popup.style.left=Math.max(margin,Math.min(innerWidth-width-margin,b.right-width))+'px';
 popup.style.top=below?b.bottom+6+'px':'auto';popup.style.bottom=below?'auto':innerHeight-b.top+6+'px';
}
$('editor-help-popup').addEventListener('beforetoggle',event=>{if(event.newState==='open')positionEditorHelp();});
window.addEventListener('resize',()=>{if($('editor-help-popup').matches(':popover-open'))positionEditorHelp();});
document.addEventListener('scroll',event=>{const popup=$('editor-help-popup');if(popup.matches(':popover-open')&&!popup.contains(event.target))popup.hidePopover();},true);

let editorSideChanged=false;
function setEditorPanelSide(side){
 const left=side==='left',button=$('editor-panel-side');if($('overlap-picker').matches(':popover-open'))$('overlap-picker').hidePopover();$('layout').classList.toggle('panel-left',left);
 const label=left?'패널을 오른쪽으로 이동':'패널을 왼쪽으로 이동';button.title=label;button.setAttribute('aria-label',label);
 if($('editor-help-popup').matches(':popover-open'))requestAnimationFrame(positionEditorHelp);
}
$('editor-panel-side').onclick=()=>{
 editorSideChanged=true;const side=$('layout').classList.contains('panel-left')?'right':'left';setEditorPanelSide(side);
 Promise.resolve(chrome.storage.local.set?.({editorPanelSide:side})).catch(()=>{});
};
chrome.storage.local.get('editorPanelSide').then(saved=>{if(!editorSideChanged)setEditorPanelSide(saved.editorPanelSide);}).catch(()=>{});
