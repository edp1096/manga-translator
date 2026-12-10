function setupCoverEditor(){
 const layer=$('cover-layer'),button=$('cover-edit'),tool=$('cover-tool'),hint=$('cover-hint');
 const fields=$('cover-geometry'),style=$('cover-shape'),reset=$('cover-reset'),width=$('cover-width'),height=$('cover-height'),angle=$('cover-angle');
 const drawingTools=new Set(['mosaic','solid']);
 const clamp=(v,lo,hi)=>Math.max(lo,Math.min(v,hi));
 const boxes=()=>MangaRender.exposureBoxes(result,coverMode);
 let selectedId=null,drag=null;
 const selected=()=>boxes().find(row=>row.id===selectedId);
 function point(e){
  const r=layer.getBoundingClientRect();
  return [(e.clientX-r.left)*layer.width/r.width,(e.clientY-r.top)*layer.height/r.height];
 }
 function fitted(cx,cy,w,h){
  w=clamp(Math.round(w),1,result.width);h=clamp(Math.round(h),1,result.height);
  const x=clamp(Math.round(cx-w/2),0,result.width-w),y=clamp(Math.round(cy-h/2),0,result.height-h);
  return [x,y,x+w,y+h];
 }
 function shape(row){
  const [x,y,r,b]=row.box,w=r-x,h=b-y,cx=x+w/2,cy=y+h/2;
  const a=(row.rotation||0)*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  const corners=MangaRotation.corners(row.box,row.rotation||0);
  const scale=layer.width/layer.getBoundingClientRect().width;
  const top=[cx+s*h/2,cy-c*h/2],turn=[top[0]+s*24*scale,top[1]-c*24*scale];
  return {cx,cy,w,h,c,s,corners,top,turn,scale};
 }
 function contains(row,p){
  const {cx,cy,w,h,c,s}=shape(row),dx=p[0]-cx,dy=p[1]-cy;
  return Math.abs(c*dx+s*dy)<=w/2&&Math.abs(c*dy-s*dx)<=h/2;
 }
 function outline(preview=null){
  const ctx=layer.getContext('2d');ctx.clearRect(0,0,layer.width,layer.height);
  function paint(row,active){
   const {corners,top,turn,scale}=shape(row);
   ctx.lineWidth=2*scale;ctx.strokeStyle=active?'#ec8d13':'#1674c5';
   ctx.beginPath();corners.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.closePath();ctx.stroke();
   if(!active||tool.value!=='adjust')return;
   ctx.beginPath();ctx.moveTo(...top);ctx.lineTo(...turn);ctx.stroke();ctx.fillStyle='#fff';
   for(const [x,y] of corners){ctx.fillRect(x-4*scale,y-4*scale,8*scale,8*scale);ctx.strokeRect(x-4*scale,y-4*scale,8*scale,8*scale);}
   ctx.beginPath();ctx.arc(...turn,5*scale,0,2*Math.PI);ctx.fill();ctx.stroke();
  }
  const rows=boxes(),active=preview||rows.find(r=>r.id===selectedId);
  for(const r of rows)if(r.id!==active?.id)paint(r,false);
  if(active)paint(active,true);
 }
 function sync(){
  const row=!layer.hidden&&tool.value==='adjust'&&selected();
  fields.hidden=!row;
  reset.hidden=!row||!result.coverEdits?.adjust?.[row.id];
  if(row){width.max=result.width;height.max=result.height;width.value=row.box[2]-row.box[0];height.value=row.box[3]-row.box[1];angle.value=row.rotation||0;
   const manual=result.coverEdits?.add?.some(r=>r.id===row.id);
   style.options[0].disabled=manual===true;
   style.value=row.style||(manual?'mosaic':'');}
  hint.textContent=layer.hidden?'':tool.value==='adjust'?'영역을 드래그해 이동하고, 네모 손잡이로 크기, 둥근 손잡이로 각도를 조절하세요.':tool.value==='remove'?'삭제할 가림 영역을 클릭하세요.':'가릴 범위를 드래그하세요.';
  if(!layer.hidden)outline();
 }
 function storeGeometry(row){
  const edits=result.coverEdits||{},add=edits.add||[];
  const geometry={box:row.box,rotation:row.rotation||0,style:row.style||undefined};
  if(add.some(r=>r.id===row.id)){
   result.coverEdits={...edits,add:add.map(r=>r.id===row.id?{...r,...geometry}:r)};
  }else{
   const [part,index]=row.id.split('-');
   const sourceBox=result.exposure?.[part]?.[Number(index)];
   if(!sourceBox)return;
   result.coverEdits={...edits,adjust:{...edits.adjust,[row.id]:{...edits.adjust?.[row.id],...geometry,sourceBox:[...sourceBox]}}};
  }
 }
 function remove(row){
  const edits=result.coverEdits||{},add=edits.add||[];
  if(add.some(r=>r.id===row.id))result.coverEdits={...edits,add:add.filter(r=>r.id!==row.id)};
  else{
   const adjust={...edits.adjust};delete adjust[row.id];
   result.coverEdits={...edits,adjust,hidden:[...new Set([...(edits.hidden||[]),row.id])]};
  }
  selectedId=null;sync();draw();
 }
 for(const input of [width,height,angle])input.onchange=()=>{
  const row=selected(),value=input.valueAsNumber;
  if(!row||busy||!Number.isFinite(value)){sync();return;}
  const {cx,cy,w,h}=shape(row);
  if(input===angle)row.rotation=clamp(Math.round(value),-180,180);
  else row.box=fitted(cx,cy,input===width?value:w,input===height?value:h);
  storeGeometry(row);sync();draw();
 };
 style.onchange=()=>{
  const row=selected();
  if(!row||busy){sync();return;}
  storeGeometry({...row,style:style.value});sync();draw();
 };
 reset.onclick=async()=>{
  const row=selected(),previous=result,edit=previous.coverEdits?.adjust?.[row?.id];
  if(!edit||busy||reset.disabled)return;
  reset.disabled=true;
  try{
   const fresh=await rpc({type:'exposure',id:job,waitWhenBusy:true});
   if(result!==previous||selectedId!==row.id||previous.coverEdits?.adjust?.[row.id]!==edit)return;
   if(fresh?.waiting){tell('다른 작업이 끝난 뒤 자동 영역을 다시 불러오세요.');return;}
   const [part,number]=row.id.split('-'),index=Number(number);
   const source=edit.sourceBox;
   if(fresh?.width!==result.width||fresh.height!==result.height||!Array.isArray(source)||!Array.isArray(fresh[part]))throw Error('저장된 자동 가림 영역을 확인할 수 없습니다.');
   const area=([l,t,r,b])=>Math.max(0,r-l)*Math.max(0,b-t);
   let replacement,best=.24;
   for(const box of fresh[part]){
    if(!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite)||!area(box))continue;
    const shared=area([Math.max(box[0],source[0]),Math.max(box[1],source[1]),Math.min(box[2],source[2]),Math.min(box[3],source[3])]);
    const score=shared/(area(box)+area(source)-shared);
    if(score>best){replacement=box;best=score;}
   }
   if(!replacement)throw Error('이 가림에 대응하는 자동 검출 영역을 찾지 못했습니다.');
   const boxes=[...result.exposure[part]];boxes[index]=replacement;
   result.exposure={...result.exposure,[part]:boxes,...(part==='chest'?{faceGuards:fresh.faceGuards}:{} )};
   const adjust={...result.coverEdits.adjust};delete adjust[row.id];
   result.coverEdits={...result.coverEdits,adjust};
   sync();await draw();tell('자동 검출 영역으로 되돌렸습니다. 페이지 적용을 누르면 저장됩니다.');
  }catch(error){tell(error.message);}
  finally{reset.disabled=false;}
 };
 function cancel(){const id=drag?.pointer;drag=null;if(id!=null&&layer.hasPointerCapture(id))layer.releasePointerCapture(id);}
 function close(){cancel();selectedId=null;layer.hidden=true;button.setAttribute('aria-pressed','false');button.textContent='이미지에서 편집';sync();}
 button.onclick=()=>{
  if(!layer.hidden){close();return;}
  if(!result||busy||maskDrawing())return;
  if(coverMode==='off'){tell('만화 패널에서 이 회차 가림을 켜세요. 수동 영역만 선택해도 됩니다.');return;}
  showOriginal=false;$('toggle').textContent='원본 보기';draw();
  layer.width=result.width;layer.height=result.height;layer.hidden=false;button.setAttribute('aria-pressed','true');button.textContent='가림 편집 마침';
  if(tool.value==='adjust'&&!boxes().length)tool.value='mosaic';
  sync();
 };
 tool.onchange=()=>{cancel();sync();};
 layer.onpointerdown=e=>{
  if(busy||drag||e.button!==0)return;
  e.stopPropagation();e.preventDefault();
  const p=point(e),rows=boxes(),hit=()=>rows.slice().reverse().find(r=>contains(r,p));
  let row=selected(),action=tool.value,corner=-1;
  if(action==='adjust'){
   if(row){
    const {corners,turn,scale}=shape(row),near=q=>Math.hypot(p[0]-q[0],p[1]-q[1])<=8*scale;
    corner=corners.findIndex(near);
    if(corner>=0)action='resize';else if(near(turn))action='rotate';
   }
   if(action==='adjust'){row=hit();selectedId=row?.id??null;action='move';sync();if(!row)return;}
  }else if(action==='remove'){row=hit();if(!row)return;}
  drag={pointer:e.pointerId,start:p,row,action,corner};layer.setPointerCapture(e.pointerId);
 };
 function transform(p){
  const {start,row,action,corner}=drag,dx=p[0]-start[0],dy=p[1]-start[1];
  if(drawingTools.has(action)){
   const x=clamp(Math.round(start[0]),0,result.width),y=clamp(Math.round(start[1]),0,result.height);
   const r=clamp(Math.round(p[0]),0,result.width),b=clamp(Math.round(p[1]),0,result.height);
   return {style:action,box:[Math.min(x,r),Math.min(y,b),Math.max(x,r),Math.max(y,b)]};
  }
  const {cx,cy,w,h,c,s,corners}=shape(row);
  if(action==='move')return {...row,box:fitted(cx+dx,cy+dy,w,h)};
  if(action==='rotate'){
   const delta=Math.atan2(p[1]-cy,p[0]-cx)-Math.atan2(start[1]-cy,start[0]-cx);
   const rotation=Math.round((row.rotation||0)+delta*180/Math.PI);
   return {...row,rotation:((rotation+540)%360)-180};
  }
  const [ax,ay]=corners[(corner+2)%4],sx=corner===0||corner===3?-1:1,sy=corner<2?-1:1;
  const newW=clamp(w+sx*(dx*c+dy*s),1,result.width),newH=clamp(h+sy*(dy*c-dx*s),1,result.height);
  return {...row,box:fitted(ax+(sx*newW*c-sy*newH*s)/2,ay+(sx*newW*s+sy*newH*c)/2,newW,newH)};
 }
 layer.onpointermove=e=>{if(drag?.pointer===e.pointerId&&drag.action!=='remove')outline(transform(point(e)));};
 layer.onpointerup=e=>{
  if(drag?.pointer!==e.pointerId)return;
  const p=point(e),{action,row,start}=drag;
  if(action==='remove'){cancel();if(!busy&&contains(row,p))remove(row);else sync();return;}
  const next=transform(p);cancel();
  if(busy||Math.hypot(p[0]-start[0],p[1]-start[1])<1){sync();return;}
  if(drawingTools.has(action)){
   if(next.box[2]-next.box[0]<3||next.box[3]-next.box[1]<3){sync();return;}
   const edits=result.coverEdits||{};selectedId=crypto.randomUUID();
   result.coverEdits={...edits,add:[...(edits.add||[]),{...next,id:selectedId}]};
  }else storeGeometry(next);
  sync();draw();
 };
 layer.onlostpointercapture=layer.onpointercancel=e=>{if(drag?.pointer===e.pointerId){cancel();sync();}};
 $('cover-tools').addEventListener('toggle',()=>{if(!$('cover-tools').open)close();});
}
