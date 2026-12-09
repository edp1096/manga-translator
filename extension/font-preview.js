/* Shared font specimens for settings and editor; no OS font installation. */
(() => {
const sample='오늘은 어떤 이야기가 펼쳐질까?';
const effectSample='쾅! 우르르 쿵 탁! 휘리릭';
const specimens=new Map();
function specimenFamily(id){
 if(!id?.startsWith('clova-')&&!id?.startsWith('nanum-'))return '';
 if(!Object.hasOwn(MangaFonts.catalog,id))return '';
 if(!specimens.has(id)){
  const face=new FontFace('MTSpecimen_'+id,'url("fonts/specimens/'+id+'.woff2")');
  document.fonts.add(face);specimens.set(id,face);
 }
 return '"'+specimens.get(id).family+'", sans-serif';
}
function family(id){
 if(!Object.hasOwn(MangaFonts.catalog,id))return '';
 const specimen=specimenFamily(id);
 if(specimen)return specimen;
 MangaFonts.declarePickerFace(id);
 return '"MangaSchool_'+id+'", sans-serif';
}
function warmPicker(){
 const regions=Object.keys(MangaFonts.catalog)
  .filter(id=>!specimenFamily(id)&&!MangaFonts.declarePickerFace(id))
  .map(fontChoice=>({fontChoice}));
 return MangaFonts.ensure({target:'Korean',regions});
}
function bindPicker(select){
 if(select.classList.contains('font-face-picker'))return;
 select.classList.add('font-face-picker');
 select.addEventListener('pointerdown',warmPicker);
 select.addEventListener('keydown',event=>{if(['ArrowDown','ArrowUp','Enter',' '].includes(event.key))warmPicker();});
 select.addEventListener('change',()=>{select.style.fontFamily=family(select.value);});
}
function attach(select,read,include){
 MangaFonts.populate(select,include);

 const root=document.createElement('div');root.className='font-preview';
 const caption=document.createElement('small'),text=document.createElement('div');text.className='font-preview-sample';
 const details=document.createElement('details'),summary=document.createElement('summary'),grid=document.createElement('div');
 summary.textContent=select.closest('.font-policy-row')?'글꼴 비교':'글꼴 비교 · 눌러서 선택';grid.className='font-preview-grid';details.append(summary,grid);root.append(caption,text,details);select.closest('label').after(root);
 let sequence=0,signature='',active=0,observing=false;
 const queue=new Set();
 const observer=new IntersectionObserver(entries=>{
  for(const entry of entries){
   const button=entry.target;
   if(entry.isIntersecting&&button.dataset.ready==='false')queue.add(button);
   else queue.delete(button);
  }
  drain();
 },{root:grid,rootMargin:'0px 0px 24px'});
 async function paint(button){
  const id=button.dataset.font,cssFamily=family(id);
  try{
   if(specimens.has(id))await specimens.get(id).load();
   else{
    await MangaFonts.ensure({target:'Korean',regions:[{fontChoice:id}]});
    if(!MangaFonts.isLoaded(id))throw Error('font unavailable');
   }
   button.firstChild.style.fontFamily=cssFamily;
   button.lastChild.style.fontFamily=cssFamily;
   button.dataset.ready='true';
  }catch{
   button.lastChild.textContent='미리보기를 불러오지 못했습니다.';
   button.dataset.ready='error';
  }
 }
 function drain(){
  while(active<3&&queue.size&&details.open&&!details.hidden&&root.isConnected){
   const button=queue.values().next().value;queue.delete(button);
   if(button.dataset.ready!=='false')continue;
   observer.unobserve(button);button.dataset.ready='loading';active++;
   paint(button).finally(()=>{active--;drain();});
  }
 }
 function pause(){
  observer.disconnect();queue.clear();observing=false;
 }
 function compare(region,fontDefaults){
  const ids=Array.from(select.options,option=>option.value).filter(id=>Object.hasOwn(MangaFonts.catalog,id)),key=JSON.stringify(ids);
  if(key!==signature){
   pause();signature=key;
   const rows=ids.map(id=>{
    const button=document.createElement('button');button.type='button';button.dataset.font=id;button.dataset.ready='false';
    const name=document.createElement('small'),example=document.createElement('span');
    name.textContent=MangaFonts.catalog[id];button.append(name,example);
    button.onclick=()=>{if(!select.disabled){select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}));}};
    return button;
   });
   grid.replaceChildren(...rows);
  }
  const sentence=MangaFonts.category(region)==='impact'?effectSample:sample;
  const decorated=MangaFonts.decorate({target:'Korean',fontDefaults,regions:[region]}).regions[0];
  grid.style.setProperty('--specimen-weight',MangaFonts.weight(decorated));
  for(const button of grid.children){
   button.disabled=select.disabled;button.setAttribute('aria-pressed',String(select.value===button.dataset.font));
   if(button.dataset.ready==='error'&&!observing)button.dataset.ready='false';
   if(button.dataset.ready!=='error'&&button.lastChild.textContent!==sentence)button.lastChild.textContent=sentence;
   if(!observing&&button.dataset.ready==='false')observer.observe(button);
  }
  observing=true;
 }
 async function update(){
  const seq=++sequence,{region={},target='Korean',light=false,fontDefaults}=read();
  details.hidden=light;
  if(light)pause();
  else if(details.open)compare(region,fontDefaults);
  const result={target,fontDefaults,regions:[region]};
  await MangaFonts.ensure(result,light);if(seq!==sequence)return;
  const decorated=MangaFonts.decorate(result,light).regions[0],id=decorated._fontId;
  caption.textContent=(select.value==='mixed'?'현재 영역: ':select.value==='auto'?'자동 → ':'')+(MangaFonts.catalog[id]||'기본 글꼴')+(light?' · 경량 처리':'');
  select.style.fontFamily=light?'':family(select.value);
  text.style.font=MangaFonts.css(23,decorated);
  text.textContent=region.translation||(MangaFonts.category(region)==='impact'?effectSample:sample);
  text.title=text.textContent;
 }
 details.addEventListener('toggle',()=>{
  if(!details.open){pause();return;}
  const {region={},fontDefaults,light=false}=read();
  if(!light)compare(region,fontDefaults);
 });
 select.addEventListener('change',update);
 return {update};
}
globalThis.MangaFontPreview={attach,family,bindPicker,warmPicker,effectSample};
})();
