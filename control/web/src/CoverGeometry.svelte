<script>
 import {anchorNames, centerAnchorNames, centerArc, defaultEllipseRatio, insideCover, isArc, regionArc, threePointArc} from './cover-arc.js';
 let {src, alt, width, height, active, disabled, regions, selected, placement, onplacement, onselect, oncreate, onchange} = $props();

 const handles = [
  ['nw',0,0,'왼쪽 위'], ['n',.5,0,'위쪽'], ['ne',1,0,'오른쪽 위'], ['e',1,.5,'오른쪽'],
  ['se',1,1,'오른쪽 아래'], ['s',.5,1,'아래쪽'], ['sw',0,1,'왼쪽 아래'], ['w',0,.5,'왼쪽']
 ];
 const hints = {
  box:'번역 글상자를 끌어 이동하세요. 원문을 지우는 영역은 고정됩니다.',
  mask:'파란 영역이 원문을 지울 범위입니다. 영역을 끌거나 바깥에서 새로 그리세요.',
  draw:'이미지에서 글상자가 들어갈 범위를 드래그하세요.',
  curve:'글상자 안을 클릭해 점을 추가하고 점을 끌어 곡선을 맞추세요.'
 };
 const arcSteps = ['원의 중심점을 클릭하세요.','반지름과 시작점을 클릭하세요.','호가 끝날 방향을 클릭하세요.'];
 const ellipseSteps = ['시작점을 클릭하세요.','호가 지나갈 점을 클릭하세요.','끝점을 클릭하세요.'];
 const clamp = (v,lo,hi) => Math.max(lo,Math.min(hi,v));
 const copyCurve = curve => curve.map(p=>[...p]);
 const imagePoint = (event, el) => {
  const rect = el.getBoundingClientRect();
  return [Math.round((event.clientX-rect.left)*width/rect.width),Math.round((event.clientY-rect.top)*height/rect.height)];
 };
 const inBox = ([x,y],[l,t,r,b]) => x>=l && x<=r && y>=t && y<=b;
 const withinBox = ([x,y],[l,t,r,b]) => [clamp(x,l,r),clamp(y,t,b)];
 const rectangle = ([x,y],[u,v]) => [Math.min(x,u),Math.min(y,v),Math.max(x,u),Math.max(y,v)];
 const boxStyle = ([l,t,r,b]) => `left:${l/width*100}%;top:${t/height*100}%;width:${(r-l)/width*100}%;height:${(b-t)/height*100}%`;
 const pointStyle = ([x,y]) => `left:${x/width*100}%;top:${y/height*100}%`;
 const lineStyle = (a,b) => {
  const dx=b[0]-a[0], dy=b[1]-a[1];
  return pointStyle(a)+`;width:${Math.hypot(dx,dy)/width*100}%;transform:rotate(${Math.atan2(dy,dx)}rad)`;
 };

 let mode = $state('box'), selectedPoint = $state(-1), gesture = $state.raw(null), arc = $state.raw([]), hover = $state.raw(null);
 let arcError = $state(''), reverse = $state(false);
 const region = $derived(regions[selected]);
 const box = $derived(!gesture?.mask && gesture?.box || region?.box);
 const maskBox = $derived(gesture?.mask && gesture.box || region?.maskBox);
 const showMask = $derived(maskBox && (mode==='mask' || maskBox.some((v,i)=>v!==region.box[i])));
 const curve = $derived(gesture?.curve || region?.curve || []);
 const fixedArc = $derived(isArc(region?.layout));
 const fromCenter = $derived(region?.layout==='arc' && region.arcFromCenter);
 const ratio = $derived(region?.ellipseRatio || defaultEllipseRatio);

 $effect(() => {
  const id = region?.id;
  if (!id && (mode === 'mask' || mode === 'curve' || isArc(mode))) mode = 'box';
  selectedPoint = -1;
  arc = [];
  hover = null;
  reverse = false;
  arcError = '';
 });

 $effect(() => {
  if (!active) {
   gesture=null;
   chooseMode('box');
  }
 });

 $effect(() => {
  if (active && placement) {
   chooseMode(placement);
   onplacement();
  }
 });

 function chooseMode(next) {
  mode = next;
  selectedPoint = -1;
  arc = [];
  hover = null;
  reverse = false;
  arcError = '';
 }

 function begin(event) {
  if (disabled || gesture || event.button!==0) return;
  const el = event.currentTarget;
  const pos = imagePoint(event,el);
  const target = event.target.closest('button');
  const imageBox = [0,0,width,height];
  const editingMask = mode === 'mask';
  if (mode === 'draw' || (editingMask && target?.dataset.mask===undefined && !target?.dataset.handle)) {
   const start = withinBox(pos,imageBox);
   gesture = {kind:'draw', mask:editingMask, index:selected, start, box:rectangle(start,start), id:event.pointerId};
  } else if (mode === 'curve' || isArc(mode)) {
   if (!region) return;
   const point = target?.dataset.point;
   if (isArc(mode)) {
    if (mode==='arc' ? !insideCover(pos,width,height) : !inBox(pos,region.box)) return;
    gesture = {kind:'arc', index:selected, originalBox:[...region.box], id:event.pointerId};
   } else if (point !== undefined) {
    selectedPoint = Number(point);
    gesture = {kind:'point', index:selected, point:selectedPoint, original:copyCurve(region.curve),
     curve:copyCurve(region.curve), originalBox:fromCenter?imageBox:[...region.box],
     control:[...controlPoints[selectedPoint]], start:pos, id:event.pointerId};
   } else if (!fixedArc && inBox(pos,region.box) && region.curve.length<24) {
    gesture = {kind:'insert', index:selected, original:copyCurve(region.curve),
     originalBox:[...region.box], start:pos, id:event.pointerId};
   } else return;
  } else {
   const handle = target?.dataset.handle;
   const hit = editingMask ? target?.dataset.mask : target?.dataset.region;
   if (!handle && hit === undefined) return;
   const index = handle ? selected : Number(hit);
   const picked = regions[index];
   const originalBox = [...(editingMask?picked.maskBox:picked.box)];
   onselect(index);
   gesture = {kind:handle?'resize':'move', mask:editingMask, handle, index, start:pos, originalBox,
    original:copyCurve(picked.curve), box:originalBox, keepAnchors:picked.layout==='arc' && picked.arcFromCenter, id:event.pointerId};
  }
  target?.focus({preventScroll:true});
  arcError = '';
  event.preventDefault();
  el.setPointerCapture(event.pointerId);
 }

 function drag(event) {
  if ((mode==='arc' && arc.length || mode==='ellipse' && arc.length===2) && region && !disabled) {
   const pos=imagePoint(event,event.currentTarget);
   const inside=mode==='arc' ? insideCover(pos,width,height) : inBox(pos,region.box);
   hover=inside && arc.every(([x,y])=>x!==pos[0] || y!==pos[1]) ? pos : null;
  }
  if (!gesture || event.pointerId!==gesture.id) return;
  const g = gesture;
  const pos = imagePoint(event,event.currentTarget);
  if (g.kind === 'insert' || g.kind === 'arc') return;
  if (g.kind === 'draw') {
   gesture = {...g,box:rectangle(g.start,withinBox(pos,[0,0,width,height]))};
   return;
  }
  const dx = pos[0]-g.start[0], dy = pos[1]-g.start[1];
  if (g.kind === 'point') {
   const [x,y] = g.control;
   let curve = copyCurve(g.original);
   if (fromCenter && g.point===0) {
    const [l,t,r,b]=curve.reduce(([l,t,r,b],[x,y])=>[Math.min(l,x),Math.min(t,y),Math.max(r,x),Math.max(b,y)], [width,height,0,0]);
    curve=curve.map(([x,y])=>[x+clamp(dx,-l,width-r),y+clamp(dy,-t,height-b)]);
   } else if (dx || dy) {
    curve[g.point] = withinBox([Math.round(x+dx),Math.round(y+dy)],g.originalBox);
   }
   gesture = {...g,curve};
   return;
  }
  let [l,t,r,b] = g.originalBox;
  if (g.kind === 'move') {
   const x = clamp(dx,-l,width-r), y = clamp(dy,-t,height-b);
   l+=x; r+=x; t+=y; b+=y;
  } else {
   if (g.handle.includes('w')) l=clamp(l+dx,0,r-4);
   if (g.handle.includes('e')) r=clamp(r+dx,l+4,width);
   if (g.handle.includes('n')) t=clamp(t+dy,0,b-4);
   if (g.handle.includes('s')) b=clamp(b+dy,t+4,height);
  }
  const [oldL,oldT,oldR,oldB] = g.originalBox;
  const curve = g.mask || (g.keepAnchors && g.kind==='resize') ? g.original : g.original.map(([x,y])=>[
   l+Math.round((r-l)*(x-oldL)/Math.max(1,oldR-oldL)),
   t+Math.round((b-t)*(y-oldT)/Math.max(1,oldB-oldT))
  ]);
  gesture = {...g,box:[l,t,r,b],curve};
 }

 function insertionIndex(curve,[x,y]) {
  let index=curve.length, nearest=Infinity;
  for (let i=1;i<curve.length;i++) {
   const [ax,ay]=curve[i-1], [bx,by]=curve[i];
   const dx=bx-ax, dy=by-ay, length=dx*dx+dy*dy;
   if (!length) continue;
   const u=((x-ax)*dx+(y-ay)*dy)/length, ratio=clamp(u,0,1);
   const distance=(x-ax-ratio*dx)**2+(y-ay-ratio*dy)**2;
   if (distance<nearest) {
    nearest=distance;
    index=i===1 && u<0 ? 0 : i===curve.length-1 && u>1 ? curve.length : i;
   }
  }
  return index;
 }

 function acceptArc(points,layout,centered,reverse) {
  const shape = layout==='arc' && centered ? centerArc(points,reverse,width,height) : threePointArc(points,layout,ratio,width,height);
  if (!shape) arcError=centered ? '중심에서 떨어진 시작점과 다른 방향의 끝점을 지정하세요.' : '일직선에 있지 않은 서로 다른 세 점을 지정하세요.';
  else if (!shape.fits) arcError='호가 이미지 밖으로 나갑니다. 점을 옮겨 주세요.';
  else arcError='';
  return shape?.fits;
 }

 function finish(event) {
  if (!gesture || event.pointerId!==gesture.id) return;
  drag(event);
  const g=gesture;
  gesture=null;
  if (g.kind === 'draw') {
   const [l,t,r,b]=g.box;
   if (r-l>=4 && b-t>=4) {
    if (g.mask) onchange(g.index,{maskBox:g.box});
    else {
     oncreate(g.box);
     chooseMode('box');
    }
   }
  } else if (g.kind === 'arc') {
   const pos=imagePoint(event,event.currentTarget);
   if (mode==='arc' ? !insideCover(pos,width,height) : !inBox(pos,g.originalBox)) return;
   if (arc.some(([x,y])=>x===pos[0] && y===pos[1])) {
    if (mode==='arc') arcError='앞서 지정한 점과 다른 위치를 클릭하세요.';
    return;
   }
   const picked=[...arc,pos];
   if (picked.length===3) {
    if (acceptArc(picked,mode,mode==='arc',reverse)) {
     onchange(g.index,{layout:mode,curve:picked,rotation:0,ellipseRatio:mode==='ellipse'?ratio:0,
      arcFromCenter:mode==='arc',arcReverse:mode==='arc' && reverse});
     chooseMode('curve');
    }
   } else arc=picked;
   hover=null;
  } else if (g.kind === 'insert') {
   const pos=imagePoint(event,event.currentTarget);
   if (!inBox(pos,g.originalBox) || g.original.some(([x,y])=>x===pos[0] && y===pos[1])) return;
   const i=insertionIndex(g.original,pos);
   g.original.splice(i,0,pos);
   onchange(g.index,{curve:g.original});
   selectedPoint=i;
  } else if (g.kind === 'point') {
   if (g.curve[g.point].some((v,i)=>v!==g.original[g.point][i]) && (!fixedArc || acceptArc(g.curve,region.layout,fromCenter,region.arcReverse))) {
    onchange(g.index,{curve:g.curve});
   }
  } else if (g.box.some((v,i)=>v!==g.originalBox[i])) {
   if (g.mask) onchange(g.index,{maskBox:g.box});
   else if (!fixedArc || !g.curve.length || acceptArc(g.curve,region.layout,fromCenter,region.arcReverse)) onchange(g.index,{box:g.box,curve:g.curve});
  }
 }

 function cancel(event) {
  if (gesture?.id===event.pointerId) gesture=null;
 }

 function removePoint(index) {
  if (disabled || !region || fixedArc || !region.curve[index]) return;
  onchange(selected,{curve:region.curve.filter((_,i)=>i!==index)});
  selectedPoint=-1;
 }

 function keys(event) {
  if (event.key==='Escape' && (gesture || (active && isArc(mode)))) {
   gesture=null;
   if (isArc(mode)) chooseMode(region?.layout==='curve' || fixedArc ? 'curve' : 'box');
   event.preventDefault();
  }
 }
 const arcGuide = $derived(isArc(mode)
  ? hover && arc.length===2 && (mode==='arc' ? centerArc([...arc,hover],reverse,width,height) : threePointArc([...arc,hover],mode,ratio,width,height))
  : fixedArc && regionArc({...region,curve},width,height));
 const controlPoints = $derived(fromCenter && arcGuide && !isArc(mode) ? [...curve.slice(0,2),arcGuide.end] : curve);
 const radiusPoints = $derived(mode==='arc' ? [arc[0],arc[1] || hover] : fromCenter && !isArc(mode) && mode==='curve' ? curve : []);

 function reverseArc() {
  if (mode==='arc') {
   reverse=!reverse;
   arcError='';
  } else if (acceptArc(curve,region.layout,true,!region.arcReverse)) {
   onchange(selected,{arcReverse:!region.arcReverse});
  }
 }

</script>

<svelte:window onkeydown={keys}/>

{#if active}
 <div class="geometry-tools" role="group" aria-label="이미지 편집 도구">
  <button type="button" aria-pressed={mode==='box'} onclick={()=>chooseMode('box')} {disabled}>글상자 조정</button>
  <button type="button" aria-pressed={mode==='mask'} onclick={()=>chooseMode('mask')} disabled={disabled || !region}>마스킹 영역</button>
  <button type="button" aria-pressed={mode==='draw'} onclick={()=>chooseMode('draw')} disabled={disabled || regions.length>=64}>영역 그리기</button>
  <button type="button" aria-pressed={mode==='curve'}
   disabled={disabled || !region} onclick={()=>{
    if (region.layout!=='curve' && !fixedArc) onchange(selected,{layout:'curve'});
    chooseMode(fixedArc && region.curve.length!==3 ? region.layout : 'curve');
   }}>곡선 편집</button>
  <button type="button" aria-pressed={mode==='arc'} disabled={disabled || !region}
   onclick={()=>chooseMode('arc')}>3점 원호</button>
  <button type="button" aria-pressed={mode==='ellipse'} disabled={disabled || !region}
   onclick={()=>chooseMode('ellipse')}>타원호</button>
  {#if (mode==='arc' && arc.length===2) || (mode==='curve' && fromCenter)}
   <button type="button" aria-pressed={mode==='arc'?reverse:!!region.arcReverse} onclick={reverseArc} {disabled}>반대쪽 호</button>
  {/if}
  {#if mode==='curve' && !fixedArc && selectedPoint>=0 && curve[selectedPoint]}
   <button class="text-button" type="button" onclick={()=>removePoint(selectedPoint)} {disabled}>선택한 점 삭제</button>
  {/if}
 </div>
 <p class="geometry-hint" aria-live="polite">
  {arcError || (mode==='arc' ? `(${arc.length+1}/3) ${arcSteps[arc.length]}` : mode==='ellipse' ? ellipseSteps[arc.length]
   : mode==='curve' && fixedArc ? (fromCenter ? '중심점·시작점·끝점을 끌어 조절하세요.' : '시작점·통과점·끝점을 끌어 조절하세요.') : hints[mode])}
 </p>
{/if}
<div class="image-frame" class:active>
 <div class="sheet">
  <img {src} {alt} draggable="false"/>
  {#if active}
   <div class="geometry" class:drawing={mode==='draw'} class:masking={mode==='mask'} class:curving={mode==='curve' || isArc(mode)} role="group" aria-label="표지 위 영역 편집"
    onpointerdown={begin} onpointermove={drag} onpointerup={finish} onpointercancel={cancel}
    onpointerleave={()=>hover=null} onlostpointercapture={cancel}>
    {#each regions as r,i (r.id)}
     <button type="button" class="region-box" class:selected={i===selected} class:excluded={!r.enabled} data-region={i}
      style={boxStyle(i===selected && gesture?.kind!=='draw' ? box : r.box)}
      aria-label={(i+1)+'번 글상자'} aria-pressed={i===selected} title={r.source || r.translation}
      disabled={disabled || mode!=='box'} onclick={event=>{if (event.detail===0) onselect(i);}}></button>
    {/each}
    {#if mode==='mask' && maskBox}
     <button type="button" class="mask-box" data-mask={selected} style={boxStyle(maskBox)} aria-label="원문 마스킹 영역" {disabled}></button>
    {:else if showMask && mode==='box'}
     <span class="mask-box guide" style={boxStyle(maskBox)} aria-hidden="true"></span>
    {/if}
    {#if ((mode==='box' && box) || (mode==='mask' && maskBox)) && gesture?.kind!=='draw'}
     {@const area=mode==='mask'?maskBox:box}
     {#each handles as [name,x,y,label]}
      <button type="button" class="handle" data-handle={name}
       style={pointStyle([area[0]+(area[2]-area[0])*x,area[1]+(area[3]-area[1])*y])}
       aria-label={(mode==='mask'?'마스킹 ':'')+label+' 크기 조절'} tabindex="-1" {disabled}></button>
     {/each}
    {/if}
    {#if gesture?.kind==='draw' && !gesture.mask}
     <span class="drawing-box" style={boxStyle(gesture.box)}></span>
    {/if}
    {#if (arcGuide || (radiusPoints[0] && radiusPoints[1])) && mode!=='draw' && mode!=='mask'}
     <svg class="arc-line" aria-hidden="true" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      {#if radiusPoints[0] && radiusPoints[1]}
       <line x1={radiusPoints[0][0]} y1={radiusPoints[0][1]} x2={radiusPoints[1][0]} y2={radiusPoints[1][1]}
        stroke="#45bdb3" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>
      {/if}
      {#if arcGuide}
       <path d={arcGuide.path} stroke="#171717bb" stroke-width="4" vector-effect="non-scaling-stroke"/>
       <path d={arcGuide.path} stroke={arcGuide.fits?'#46e7db':'#ff897a'} stroke-width="2" vector-effect="non-scaling-stroke"/>
      {/if}
     </svg>
    {/if}
    {#if isArc(mode)}
     {#each arc as p,i}
      <span class="arc-point" style={pointStyle(p)}>{i+1}</span>
     {/each}
    {:else if (region?.layout==='curve' || fixedArc) && mode!=='draw' && mode!=='mask'}
     {#if !fixedArc}
      {#each curve.slice(1) as p,i}
       <span class="curve-line" style={lineStyle(curve[i],p)}></span>
      {/each}
     {/if}
     {#if mode==='curve'}
      {#each controlPoints as p,i}
       <button type="button" class="curve-point" class:current={selectedPoint===i} data-point={i} style={pointStyle(p)}
        aria-label={fromCenter ? (i===2?'끝점':centerAnchorNames[i]) : fixedArc ? anchorNames[i] : (i+1)+'번 곡선 점'} aria-pressed={selectedPoint===i} {disabled}
        onclick={()=>selectedPoint=i} onkeydown={event=>{
         if (event.key==='Delete' && !fixedArc) {event.preventDefault();removePoint(i);}
        }}></button>
      {/each}
     {/if}
    {/if}
   </div>
  {/if}
 </div>
</div>

<style>
 .geometry-tools{display:flex;gap:6px;flex-wrap:wrap}
 .geometry-tools button{padding:5px 8px;border:1px solid var(--border);font-size:12px}
 .geometry-tools button[aria-pressed=true]{color:var(--ink);background:light-dark(#d7f1ec,var(--night-selected));border-color:var(--muted)}
 .geometry-hint{margin:6px 0 9px;color:var(--muted);font-size:12px}
 .image-frame{background:light-dark(#eff1f3,var(--night-page));text-align:center;line-height:0;overflow:hidden;border-radius:6px}
 .image-frame.active{padding:9px}
 .sheet{position:relative;display:inline-block;max-width:100%}
 img{display:block;width:auto;max-width:100%;max-height:72vh}
 .geometry{position:absolute;inset:0;touch-action:none;user-select:none}
 .region-box,.drawing-box,.mask-box{position:absolute;box-sizing:border-box;border:1px dashed #45bdb3;box-shadow:0 0 0 1px #17171799;background:transparent;padding:0;min-width:0;border-radius:0}
 .region-box{cursor:grab}
 .region-box.selected,.drawing-box{border:1px solid #ffad56;background:#f28b221a}
 .region-box.excluded{border-style:dashed}
 .drawing,.curving,.masking{cursor:crosshair}
 .drawing .region-box,.curving .region-box,.masking .region-box,.drawing-box,.curve-line,.mask-box.guide{pointer-events:none}
 .drawing .region-box:disabled,.curving .region-box:disabled{opacity:.8}
 .handle,.curve-point{position:absolute;transform:translate(-50%,-50%);width:16px;height:16px;padding:0;min-width:0;z-index:1}
 .handle{background:#ffad56;border:2px solid #242424;border-radius:3px}
 .mask-box{cursor:grab;border:2px dashed #6cbfff;background:#3399ff22}
 .mask-box.guide{background:transparent}
 .masking .handle{background:#6cbfff}
 .handle[data-handle=n],.handle[data-handle=s]{cursor:ns-resize}
 .handle[data-handle=e],.handle[data-handle=w]{cursor:ew-resize}
 .handle[data-handle=nw],.handle[data-handle=se]{cursor:nwse-resize}
 .handle[data-handle=ne],.handle[data-handle=sw]{cursor:nesw-resize}
 .curve-line{position:absolute;height:2px;transform-origin:0 center;background:#46e7db;box-shadow:0 0 0 1px #171717bb}
 .arc-line{position:absolute;inset:0;width:100%;height:100%;fill:none;pointer-events:none}
 .curve-point{cursor:grab;border:2px solid #181818;border-radius:50%;background:#46e7db}
 .curve-point.current{box-shadow:0 0 0 2px white}
 .arc-point{position:absolute;transform:translate(-50%,-50%);display:grid;place-items:center;width:18px;height:18px;pointer-events:none;
  border:1px solid #171717;border-radius:50%;background:#46e7db;color:#171717;font-size:11px;line-height:1}
 .region-box:active,.curve-point:active{cursor:grabbing}
 .region-box:focus-visible,.curve-point:focus-visible{outline:2px solid white;outline-offset:2px}
</style>
