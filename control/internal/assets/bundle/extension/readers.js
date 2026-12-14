// Reader adapters use only pages exposed by the open viewer and its own navigation.
// Tainted canvases are read through the existing visible-tab capture permission.
(()=>{
 if(globalThis.MangaReaders)return;
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const bigComicsEpisode=u=>['bigcomics.jp','www.bigcomics.jp'].includes(u.hostname)&&/^\/episodes\/[a-zA-Z0-9_-]+\/?$/.test(u.pathname);
 function pageIdentity(value=location.href){const u=new URL(value);u.hash='';
  if(bigComicsEpisode(u)){u.pathname=u.pathname.replace(/\/$/,'');u.search='';}
  if(u.hostname==='vw.mangaz.com'&&/^\/virgo\/view\/\d+/.test(u.pathname)){u.pathname=u.pathname.match(/^\/virgo\/view\/\d+/)[0];u.search='';}
  if(u.hostname==='comic-walker.com'&&/\/episodes\//.test(u.pathname)||['tonarinoyj.jp','www.sunday-webry.com','shonenjumpplus.com','comic-days.com','comic-earthstar.com'].includes(u.hostname)&&/^\/episode\//.test(u.pathname))u.search='';
  if(u.hostname==='ynjn.jp'&&/^\/viewer\/\d+\/\d+\/?$/.test(u.pathname)){u.pathname=u.pathname.replace(/\/$/,'');u.search='';}
  if(u.hostname==='yanmaga.jp'&&/^\/viewer\/comics\/[^/]+\/[^/]+\/?$/.test(u.pathname)){u.pathname=u.pathname.replace(/\/$/,'');const cid=u.searchParams.get('cid');u.search='';if(cid)u.searchParams.set('cid',cid);}
  const old=u.hostname==='urasunday.com'&&u.pathname.match(/^\/title\/(\d+)\/(\d+)\/?$/);
  if(old){u.hostname='manga-one.com';u.pathname=`/manga/${old[1]}/chapter/${old[2]}`;}
  if(u.hostname==='manga-one.com'&&/^\/manga\/\d+\/chapter\/\d+\/?$/.test(u.pathname)){u.pathname=u.pathname.replace(/\/$/,'');u.search='';}
  if(u.hostname==='www.pixiv.net'&&/^\/(?:[a-z]{2}\/)?artworks\/\d+\/?$/.test(u.pathname)){u.pathname='/artworks/'+u.pathname.match(/artworks\/(\d+)/)[1];u.search='';}
  return u.href;
 }
 const placeholder=index=>'data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="170"><rect width="120" height="170" fill="#e3e9ed"/><text x="60" y="91" text-anchor="middle" font-size="26" fill="#637383">${index+1}</text></svg>`);
 const visible=node=>{if(!node?.isConnected)return false;const r=node.getBoundingClientRect();return r.width>1&&r.height>1&&getComputedStyle(node).visibility!=='hidden';};
 const key=(node,name)=>node.dispatchEvent(new KeyboardEvent('keydown',{key:name,code:name,bubbles:true,cancelable:true}));
 function imageRecord(source,maximum=Infinity){const sw=source.naturalWidth||source.width,sh=source.naturalHeight||source.height,factor=Math.min(1,maximum/Math.max(sw,sh)),width=Math.max(1,Math.round(sw*factor)),height=Math.max(1,Math.round(sh*factor));const c=document.createElement('canvas');c.width=width;c.height=height;const context=c.getContext('2d');context.imageSmoothingQuality='high';context.drawImage(source,0,0,width,height);
  const scale=Math.min(1,120/width,170/height),thumb=document.createElement('canvas');thumb.width=Math.max(1,Math.round(width*scale));thumb.height=Math.max(1,Math.round(height*scale));thumb.getContext('2d').drawImage(c,0,0,thumb.width,thumb.height);
  return {data:c.toDataURL('image/png'),preview:thumb.toDataURL('image/jpeg',.7),width,height};
 }
 function localThumbnail(source){
   const width=source.naturalWidth||source.width,height=source.naturalHeight||source.height;
   const thumb=document.createElement('canvas'),scale=Math.min(1,120/width,170/height);
   thumb.width=Math.max(1,Math.round(width*scale));thumb.height=Math.max(1,Math.round(height*scale));
   thumb.getContext('2d').drawImage(source,0,0,thumb.width,thumb.height);
   return {thumb,width,height};
 }
 async function captureCanvas(source,capture,foreground){
  if(!capture)throw Error('이 뷰어는 활성 탭의 화면 읽기가 필요합니다.');
  const w=source.width,h=source.height;if(!w||!h||w*h>40000000)throw Error('읽을 수 없는 페이지 크기입니다.');
  const copy=document.createElement('canvas');copy.width=w;copy.height=h;copy.getContext('2d').drawImage(source,0,0);
  const cover=document.createElement('div');cover.dataset.mangaCapture='1';cover.setAttribute('popover','manual');cover.style.cssText='position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;border:0!important;background:white!important;overflow:hidden!important;z-index:2147483647!important';
  const ratio=devicePixelRatio||1;copy.style.cssText=`position:absolute!important;left:0;top:0;width:${w/ratio}px!important;height:${h/ratio}px!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;border:0!important;transform:none!important;opacity:1!important;visibility:visible!important`;
  cover.append(copy);document.documentElement.append(cover);if(cover.showPopover)cover.showPopover();
  const out=document.createElement('canvas');out.width=w;out.height=h;const ctx=out.getContext('2d');
  try{
   const tileW=Math.max(1,Math.floor(Math.min(innerWidth,document.documentElement.clientWidth||innerWidth)*ratio)),tileH=Math.max(1,Math.floor(Math.min(innerHeight,document.documentElement.clientHeight||innerHeight)*ratio));
   for(let y=0;y<h;y+=tileH)for(let x=0;x<w;x+=tileW){
    await foreground();copy.style.left=-x/ratio+'px';copy.style.top=-y/ratio+'px';await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const shot=await MangaRender.image(await capture()),actualX=shot.width/innerWidth,actualY=shot.height/innerHeight,tw=Math.min(tileW,w-x),th=Math.min(tileH,h-y);
    ctx.drawImage(shot,0,0,tw/ratio*actualX,th/ratio*actualY,x,y,tw,th);
   }
   return imageRecord(out);
  }finally{cover.remove();}
 }
 // Executed in the page's MAIN world by the background worker. Read only the
 // already-authorized viewer's page types/indices; never copy URLs, crypto
 // material, account data, or call authorization functions. Navigation uses public viewer controls.
 async function metadata(command){
  if(command?.reader==='ynjn'||!command?.reader&&location.hostname==='ynjn.jp'&&/^\/viewer\/\d+\/\d+\/?$/.test(location.pathname)){
   const comic=document.getElementById('__nuxt')?.__vue_app__?.config.globalProperties.$pinia?._s?.get('viewerComic');
   const list=matchMedia('(min-width: 640px)').matches?comic?.slideList:comic?.spSlideList;
   if(!Array.isArray(list)||!list.length||list.length>2000)return null;
   const viewer=[...document.querySelectorAll('.swiper-initialized:has(.swiper-slide canvas)')]
    .map(root=>root.swiper).find(v=>v?.slides?.length===list.length&&!v.destroyed);
   if(!viewer)return null;
   // Page numbers survive spread/single-page layout changes; slide offsets do not.
   const slots=[],seen=new Set();let target;
   for(let i=0;i<list.length;i++){
    const number=list[i]?.mangaPage?.pageNumber,slide=viewer.slides[i];
    if(number==null){delete slide.dataset.mangaYnjnPage;continue;}
    if(!Number.isSafeInteger(number)||number<1||seen.has(number))return null;
    seen.add(number);slots.push(number);slide.dataset.mangaYnjnPage=String(number);
    if(number===command?.slot)target=i;
   }
   if(command?.action==='locate'&&target!==undefined){
    if(viewer.isVertical())viewer.slides[target].scrollIntoView({block:'center',behavior:'instant'});
    else viewer.slideTo(target,0);
   }
   return {url:location.href,total:slots.length,slots:slots.sort((a,b)=>a-b)};
  }

  if(command?.reader==='speedbinb'||!command?.reader&&location.hostname==='yanmaga.jp'&&/^\/viewer\/comics\/[^/]+\/[^/]+\/?$/.test(location.pathname)){
   // Only expose the opened viewer's artwork indices, never its image sources
   // or decoding data. Reading uses the tiles the site has already rendered.
   const root=document.querySelector('#content.pages');let viewer,list;try{viewer=root&&window.SpeedBinb?.getInstance?.('content');list=viewer?.content?.page;}catch{return null;}
   if(!Array.isArray(list)||!list.length||list.length>2000||command?.reader!=='speedbinb'&&!Array.isArray(window.__sreaderFunc__?.currentPageInfo?.pageIdxs))return null;
   const end=Number.isInteger(viewer.recommendPageIndex)&&viewer.recommendPageIndex>=0?Math.min(viewer.recommendPageIndex,list.length):list.length,slots=[],positions=[],seen=new Set();
   for(let i=0;i<end;i++){const slot=list[i]?.index;if(Number.isInteger(slot)&&slot>=0&&slot<2000&&!seen.has(slot)){seen.add(slot);slots.push(slot);positions.push(i);}}
   if(command?.action==='locate'&&Number.isInteger(command.slot)&&slots.includes(command.slot)){
    const position=positions[slots.indexOf(command.slot)];
    // A chapter can start partway through a volume. The viewer addresses
    // local positions, including blanks, even when artwork IDs are offset.
    if(command.reader==='speedbinb'&&typeof viewer.moveTo==='function'){
     viewer.moveTo(position);
     return {url:location.href,total:list.length,slots,positions};
    }
    const node=document.getElementById('slider'),slider=window.jQuery?.(node);if(!node||typeof slider?.slider!=='function'){
     const page=document.getElementById('content-p'+(position+1));
     if(command?.reader!=='speedbinb'||!page)throw Error('SpeedBinb 페이지 이동 슬라이더가 없습니다.');
     page.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
     return {url:location.href,total:list.length,slots,positions};
    }
    const min=slider.slider('option','min'),max=slider.slider('option','max'),value=slider.slider('option','range')==='max'?max-position:min+position,stop=slider.slider('option','stop');
    if(!Number.isInteger(min)||!Number.isInteger(max)||value<min||value>max||typeof stop!=='function')throw Error('얀마가 페이지 이동 범위가 올바르지 않습니다.');
    slider.slider('value',value);stop.call(node,new Event('slidestop'),{value});
   }
   return {url:location.href,total:list.length,slots,positions};
  }

  if(!command?.reader&&location.hostname==='www.pixiv.net'&&/^\/(?:[a-z]{2}\/)?artworks\/\d+\/?$/.test(location.pathname)){const id=location.pathname.match(/artworks\/(\d+)/)[1],response=await fetch('/ajax/illust/'+id+'/pages',{credentials:'include',signal:AbortSignal.timeout(15000)});if(!response.ok)throw Error('Pixiv 원본 목록 HTTP '+response.status);const data=await response.json();if(data.error||!Array.isArray(data.body)||!data.body.length||data.body.length>2000)throw Error('Pixiv 원본 목록을 읽을 수 없습니다.');return {url:location.href,pages:data.body.map(p=>({url:p.urls?.original,width:p.width,height:p.height}))};}

  if(!command?.reader&&location.hostname==='soraraw.com'&&/^\/manga\/[^/]+\/ch-[^/]+\/?$/.test(location.pathname)){
   const vertical=document.getElementById('chapter-vertical-scroll');
   const root=vertical||document.querySelector('.swiper-horizontal-reader.swiper-initialized');
   if(!root)return null;
   const nodes=[...root.querySelectorAll(vertical?':scope > [data-index]':':scope > .swiper-wrapper > .swiper-slide[data-swiper-slide-index]')];
   if(!nodes.length||nodes.length>2001)return null;
   const index=node=>Number(vertical?node.dataset.index:node.dataset.swiperSlideIndex);
   // A spread can start with an intro slide. The numbered artwork, including
   // lazy slots without images yet, must have the same page key in every layout.
   let offset=0;
   if(!vertical){
    const sample=root.querySelector('.swiper-slide[data-swiper-slide-index] :is(img[alt^="頁 "],canvas[aria-label^="頁 "])');
    const number=(sample?.getAttribute('alt')||sample?.getAttribute('aria-label'))?.match(/^頁\s+(\d+)$/);
    if(!number)return null;
    offset=index(sample.closest('.swiper-slide'))-(Number(number[1])-1);
   }
   const artwork=nodes.filter(node=>index(node)>=offset);
   if(!artwork.length||artwork.length>2000||!artwork.every((node,i)=>index(node)===offset+i))return null;
   const slots=artwork.map((_,i)=>i+1);
   if(command?.action==='locate'&&Number.isInteger(command.slot)){
    const target=artwork[command.slot-1];
    if(!target)return null;
    if(vertical)target.scrollIntoView({block:'center',behavior:'instant'});
    else{
     const viewer=root.swiper;
     if(!viewer||viewer.destroyed)return null;
     root.scrollIntoView({block:'nearest',behavior:'instant'});
     viewer.slideTo(Array.prototype.indexOf.call(target.parentElement.children,target),0);
    }
   }
   return {url:location.href,total:slots.length,slots};
  }
  if(command?.reader==='mangaup'||!command?.reader&&location.hostname==='www.manga-up.com'&&/^\/titles\/\d+\/chapters\/\d+\/?$/.test(location.pathname)){
   const root=[...document.querySelectorAll('.swiper')].find(n=>n.querySelector('img[alt^="マンガページ"]'));
   if(!root)return null;
   const slots=[...root.querySelectorAll('.swiper-slide')].flatMap((n,i)=>n.querySelector('img[alt^="マンガページ"]')?[i]:[]);
   if(command?.action==='locate'&&Number.isInteger(command.slot)&&slots.includes(command.slot))root.swiper?.slideTo(command.slot,0);
   return {url:location.href,total:root.querySelectorAll('.swiper-slide').length,slots};
  }
  if(!command?.reader&&location.hostname==='palcy.jp'&&/^\/comics\/\d+\/?$/.test(location.pathname)){
   let node=document.getElementById('page-1');
   for(let depth=0;node&&depth<6;node=node.parentElement,depth++){
    const props=node[Object.keys(node).find(k=>k.startsWith('__reactProps$'))];
    function find(value,level){if(!value||level>3)return null;if(value.comic&&Array.isArray(value.comic.pages))return value.comic.pages;const children=Array.isArray(value.children)?value.children:[value.children];for(const child of children){const found=find(child?.props,level+1);if(found)return found;}return null;}
    const pages=find(props,0);if(pages&&pages.length&&pages.length<=2000)return {url:location.href,total:pages.length,slots:pages.map((p,i)=>Number(p.page)||i+1)};
   }return null;
  }
  if(command?.reader!=='mangaone'&&!['manga-one.com','manga-mee.jp'].includes(location.hostname))return null;
  const track=document.querySelector('[class*="_slide_container"]:has(img[alt^="page_"])')||
   document.querySelector('#viewerContainer, [class*="_viewer_wrapper"] > :has(> [class*="_page_container"]), img[alt^="page_"]');
  // The two layouts put src at different depths. Class suffixes change
  // when the viewer adds touch-mode flags to the root.
  for(let n=track,depth=0;n&&depth<7;n=n.parentElement,depth++){
   const props=n[Object.keys(n).find(k=>k.startsWith('__reactProps$'))];
   const children=Array.isArray(props?.children)?props.children:[props?.children];
   for(const prop of [props,...children.map(child=>child?.props)]){
    const src=prop?.src;
    if(!Array.isArray(src)||!src.length||src.length>2000||!src.every(p=>typeof p?.type==='string'))continue;
    return {url:location.href,total:src.length,slots:src.flatMap((page,i)=>page.type==='image'&&!page.anchor?[i]:[])};
   }
  }
  return null;
 }
 function yanmagaReader({onWait,cancelled,metadata}={},generic=false){
  const readMetadata=generic?command=>metadata?.({...command,reader:'speedbinb'}):metadata;
  if(!generic&&(location.hostname!=='yanmaga.jp'||!/^\/viewer\/comics\/[^/]+\/[^/]+\/?$/.test(location.pathname)))return null;
  const name=generic?'SpeedBinb':'얀마가',identity=pageIdentity(),cache=new Map();let rows=null,preparing=null,chain=Promise.resolve(),bytes=0;
  const check=()=>{if(cancelled?.())throw Error('작업이 중지되었습니다.');if(pageIdentity()!==identity)throw Error('다른 회차로 이동했습니다. 새로고침을 눌러주세요.');};
  async function foreground(){let waiting=false;while(document.hidden){check();if(!waiting){onWait?.(name+' 탭으로 돌아오면 페이지 읽기를 이어갑니다.');waiting=true;}await sleep(150);}check();}
  async function until(test,message,timeout=18000){let remaining=timeout;while(remaining>0){await foreground();const start=performance.now(),value=await test();check();if(value)return value;await sleep(100);if(!document.hidden)remaining-=performance.now()-start;}throw Error(message);}
  const serial=fn=>{const pending=chain.catch(()=>{}).then(fn);chain=pending;return pending;};
  async function prepare(){check();if(rows)return;if(preparing)return preparing;preparing=(async()=>{
   const data=await until(async()=>{const value=await readMetadata?.();return value&&pageIdentity(value.url)===identity&&Number.isInteger(value.total)&&value.total>0&&value.total<=2000&&Array.isArray(value.slots)&&value.slots.length>0&&value.slots.length<=value.total&&Array.isArray(value.positions)&&value.positions.length===value.slots.length&&value.slots.every((slot,i)=>Number.isInteger(slot)&&slot>=0&&slot<2000&&(!i||slot>value.slots[i-1])&&Number.isInteger(value.positions[i])&&value.positions[i]>=0&&value.positions[i]<value.total&&(!i||value.positions[i]>value.positions[i-1]))?value:null;},name+' 본문 목록을 읽지 못했습니다. 읽기 뷰어를 연 뒤 새로고침하세요.');
   rows=data.slots.map((slot,index)=>({index,slot,position:data.positions[index],sourceURL:identity+'#manga-page='+slot,width:0,height:0}));
  })().finally(()=>preparing=null);return preparing;}
  const pages=()=>rows||[],element=page=>page?document.getElementById('content-p'+((generic?page.position:page.slot)+1))?.querySelector(':scope > .pt-img')||null:null;
  function shown(page){const node=element(page),viewport=document.getElementById('content_base');if(!visible(node)||!viewport)return false;const r=node.getBoundingClientRect(),v=viewport.getBoundingClientRect();return Math.min(r.right,v.right)-Math.max(r.left,v.left)>Math.min(r.width,v.width)*.95&&Math.min(r.bottom,v.bottom)-Math.max(r.top,v.top)>Math.min(r.height,v.height)*.95;}
  function currentIndex(){return Math.max(0,pages().findIndex(shown));}
  function tiles(node){
   if(!node?.isConnected)return null;const r=node.getBoundingClientRect(),images=[...node.querySelectorAll(':scope > div > img')];
   if(!r.width||!r.height||!images.length||images.length>512||images.some(img=>!img.complete||!img.naturalWidth||!img.naturalHeight))return null;
   const parts=images.map(img=>{const b=img.getBoundingClientRect();return {img,x:b.left-r.left,y:b.top-r.top,w:b.width,h:b.height};});if(parts.some(p=>p.w<=0||p.h<=0))return null;
   const scale=Math.max(...parts.map(p=>p.img.naturalWidth/p.w)),tolerance=1/scale;
   if(!Number.isFinite(scale)||scale<=0||parts.some(p=>Math.abs((p.img.naturalHeight/p.h)/scale-1)>.02||Math.abs((p.img.naturalWidth/p.w)/scale-1)>.02))return null;
   // Check the rendered rectangles cover the complete page before composing it.
   // The viewer deliberately overlaps tile edges; clipping at the page boundary
   // removes this padding without dropping or duplicating manga pixels.
   const ys=[...new Set([0,r.height,...parts.flatMap(p=>[Math.max(0,p.y),Math.min(r.height,p.y+p.h)]).filter(y=>y>=0&&y<=r.height)])].sort((a,b)=>a-b);
   for(let i=1;i<ys.length;i++){if(ys[i]-ys[i-1]<=tolerance)continue;const y=(ys[i]+ys[i-1])/2,xs=parts.filter(p=>p.y<=y&&p.y+p.h>=y).map(p=>[Math.max(0,p.x),Math.min(r.width,p.x+p.w)]).sort((a,b)=>a[0]-b[0]);let edge=0;for(const [left,right]of xs){if(left>edge+tolerance)return null;edge=Math.max(edge,right);}if(edge<r.width-tolerance)return null;}
   const width=Math.round(r.width*scale),height=Math.round(r.height*scale);if(width<1||height<1||width>16000||height>16000||width*height>40000000)throw Error('읽을 수 없는 페이지 크기입니다.');
   return {parts,scale,width,height};
  }
  async function navigate(page){await foreground();await prepare();if(!rows.some(r=>r.slot===page?.slot&&r.sourceURL===page?.sourceURL))throw Error('현재 회차의 페이지가 아닙니다.');
   await readMetadata?.({action:'locate',slot:page.slot});check();let nextAttempt=performance.now()+700;
   return until(async()=>{const node=element(page);if(shown(page))return tiles(node)?node:null;if(performance.now()>=nextAttempt){await readMetadata?.({action:'locate',slot:page.slot});nextAttempt=performance.now()+700;}return null;},name+' 페이지 이미지가 아직 표시되지 않았습니다.');
  }
  return {kind:'yanmaga',name,identity,prepare,pages,element,placeholder,currentIndex,localAnchor:p=>element(p)?.parentElement||null,
   position:()=>({index:currentIndex(),x:scrollX,y:scrollY}),restore:p=>serial(async()=>{if(pageIdentity()===identity&&pages()[p.index]){await navigate(pages()[p.index]);scrollTo({left:p.x,top:p.y,behavior:'instant'});}}),locate:p=>serial(()=>navigate(p)),
   read:p=>serial(async()=>{check();await prepare();if(!rows.some(r=>r.index===p?.index&&r.slot===p?.slot&&r.sourceURL===p?.sourceURL))throw Error('현재 회차의 페이지가 아닙니다.');const saved=cache.get(p.index);if(saved)return saved;const node=await navigate(p),info=tiles(node);if(!info)throw Error(name+' 페이지 이미지가 변경되었습니다. 다시 시도하세요.');const canvas=document.createElement('canvas');canvas.width=info.width;canvas.height=info.height;const ctx=canvas.getContext('2d');for(const part of info.parts)ctx.drawImage(part.img,part.x*info.scale,part.y*info.scale,part.w*info.scale,part.h*info.scale);const record=imageRecord(canvas);check();cache.set(p.index,record);bytes+=record.data.length;while(bytes>256*1024*1024&&cache.size>1){const [id,item]=cache.entries().next().value;cache.delete(id);bytes-=item.data.length;}return record;})
  };
 }
 // These adapters index only artwork slots in the already-open public viewer.
 function extraReader({capture,fetchImage,onWait,cancelled,metadata:readMetadata}={},kind,label){
  const name=label||{comici:'Comici',bigcomics:'빅코믹스',soraraw:'소라로우',younganimal:'영애니멀',ynjn:'영점프+',pocket:'매거진 포켓',palcy:'팔시',mangaup:'망가업'}[kind],identity=pageIdentity(),images=new Map(),cache=new Map();let rows=null,preparing=null,chain=Promise.resolve(),bytes=0;
  const check=()=>{if(cancelled?.())throw Error('작업이 중지되었습니다.');if(pageIdentity()!==identity)throw Error('다른 회차로 이동했습니다. 새로고침을 눌러주세요.');};
  async function foreground(){let told=false;while(document.hidden){check();if(!told){onWait?.(name+' 탭으로 돌아오면 페이지 읽기를 이어갑니다.');told=true;}await sleep(150);}check();}
  async function until(test,message,timeout=18000){let remaining=timeout;while(remaining>0){await foreground();const start=performance.now(),value=await test();check();if(value)return value;await sleep(100);if(!document.hidden)remaining-=performance.now()-start;}throw Error(message);}
  const serial=fn=>{const pending=chain.catch(()=>{}).then(fn);chain=pending;return pending;};
  // Comici keeps an artwork wrapper for each page, including unloaded canvases.
  // Its seek bar also counts padding, promotions and the final recommendation.
  const comici=kind==='comici'||kind==='younganimal'||kind==='bigcomics';
  let artwork=[];
  function comiciArtwork(){
   artwork=[...document.querySelectorAll('#xCVPages > .-cv-page:not(.mode-empty):not(.mode-pr):has(.-cv-page-content .-cv-page-canvas)')];
   return artwork;
  }
  function comiciSlot(page){
   if(!artwork[page.index]?.isConnected)comiciArtwork();
   return artwork[page.index];
  }
  const verticalComici=()=>comici&&document.querySelector('#xCVVMainWrap > #xCVPages.-cv-v-main')?.parentElement;
  function comiciViewport(wrap){
   const rect=wrap.getBoundingClientRect();
   return {left:Math.max(0,rect.left),top:Math.max(0,rect.top),right:Math.min(innerWidth,rect.right),bottom:Math.min(innerHeight,rect.bottom)};
  }
  async function navigateComici(page){
   const slot=comiciSlot(page);
   if(!slot)throw Error(name+' 본문 페이지를 찾지 못했습니다.');
   const track=slot.parentElement,slider=!verticalComici()&&document.querySelector('#xCVSeekBar');
   if(!slider)slot.scrollIntoView({block:'center',behavior:'instant'});
   else{
    const step=Number(slider.step)||1,index=Array.prototype.indexOf.call(track.children,slot);
    const offset=Math.floor(index/step)*step;
    const value=(track.dir||getComputedStyle(track).direction)==='rtl'?Number(slider.max)-offset:Number(slider.min)+offset;
    if(slider.valueAsNumber!==value){
     slider.valueAsNumber=value;
     slider.dispatchEvent(new Event('input',{bubbles:true}));
    }
    track.parentElement.scrollIntoView({block:'nearest',behavior:'instant'});
   }
   // The seek value updates before the new spread settles and lazy canvases finish painting.
   let stable=null;
   return until(()=>{
    const node=element(page);
    if(!node?.width||!node.height||!shown(page)||!comiciSlot(page)?.classList.contains('mode-rendered')){stable=null;return null;}
    if(node===stable)return node;
    stable=node;return null;
   },name+' 페이지가 아직 표시되지 않았습니다.');
  }
  const pocketSlots=()=>[...document.querySelectorAll('.c-viewer__pages-item')];
  const ynjnRoot=()=>document.querySelector('.swiper-initialized:has([data-manga-ynjn-page])')||document.querySelector('.swiper-initialized:has(canvas)');
  const upRoot=()=>[...document.querySelectorAll('.swiper')].find(n=>n.querySelector('img[alt^="マンガページ"]'));
  function background(node){const value=getComputedStyle(node).backgroundImage,match=value.match(/^url\(["']?(blob:[^"')]+)["']?\)$/);return match?.[1];}
  async function prepare(){if(rows&&!comici&&(kind!=='ynjn'||ynjnRoot()?.querySelector('[data-manga-ynjn-page]')))return;if(preparing)return preparing;preparing=(async()=>{
   if(kind==='bigcomics'&&document.body?.textContent.includes('ビッコミには日本国内からのみアクセス'))throw Error('빅코믹스에서 일본 국내 접속만 허용합니다. 브라우저에서 회차를 먼저 열어 주세요.');
   const slots=await until(async()=>{
    if(comici){const slots=comiciArtwork();return slots.length?slots.map((_,i)=>i+1):null;}
    if(kind==='pocket'){const list=pocketSlots();return list.some(n=>n.querySelector('.c-viewer__comic-item-image'))?list.flatMap((n,i)=>n.querySelector('.c-viewer__comic-item-image')?[i]:[]):null;}
    if(kind==='palcy'||kind==='ynjn'||kind==='soraraw'){const data=await readMetadata?.();return data&&pageIdentity(data.url)===identity&&Number.isInteger(data.total)&&data.total>0&&data.total<=2000&&Array.isArray(data.slots)&&data.slots.length===data.total&&data.slots.every((n,i)=>Number.isInteger(n)&&n>=1&&(!i||n>data.slots[i-1]))?data.slots:null;}
    const value=await readMetadata?.();if(value&&pageIdentity(value.url)===identity&&Number.isInteger(value.total)&&value.total>0&&value.total<=2000&&Array.isArray(value.slots)&&value.slots.length&&value.slots.every((s,i)=>Number.isInteger(s)&&s>=0&&s<value.total&&(!i||s>value.slots[i-1])))return value.slots;
   },name+' 본문 목록을 읽지 못했습니다. 읽기 뷰어를 연 뒤 새로고침하세요.');
   if(slots.length>2000)throw Error('본문 페이지 수가 너무 많습니다.');rows=slots.map((slot,index)=>({index,slot,sourceURL:identity+'#manga-page='+slot,width:0,height:0}));
  })().finally(()=>preparing=null);return preparing;}
  const pages=()=>rows||[];
  const soraRoot=()=>document.getElementById('chapter-vertical-scroll')||document.querySelector('.swiper-horizontal-reader.swiper-initialized');
  function soraArtworkRect(node){
   const rect=node.getBoundingClientRect(),css=getComputedStyle(node);
   const sourceWidth=node.naturalWidth||node.width,sourceHeight=node.naturalHeight||node.height;
   if(css.objectFit!=='contain'||!sourceWidth||!sourceHeight)return rect;
   const scale=Math.min(rect.width/sourceWidth,rect.height/sourceHeight);
   const width=sourceWidth*scale,height=sourceHeight*scale;
   // Single-page images are centred. A spread aligns each page to its inner edge.
   const [x,y]=css.objectPosition.split(' ').map(value=>parseFloat(value)/100);
   const left=rect.left+(rect.width-width)*(Number.isFinite(x)?x:.5);
   const top=rect.top+(rect.height-height)*(Number.isFinite(y)?y:.5);
   return {left,top,right:left+width,bottom:top+height,width,height};
  }
  function element(page){if(!page)return null;
   if(kind==='soraraw')return soraRoot()?.querySelector('img[alt="頁 '+page.slot+'"],canvas[aria-label="頁 '+page.slot+'"]')||null;
   if(comici)return comiciSlot(page)?.querySelector('.-cv-page-canvas > canvas')||null;if(kind==='ynjn')return document.querySelector('.swiper-slide[data-manga-ynjn-page="'+page.slot+'"] canvas');if(kind==='pocket')return pocketSlots()[page.slot]?.querySelector('.c-viewer__comic-item-image canvas')||null;if(kind==='palcy')return document.getElementById('page-'+page.slot);return upRoot()?.querySelectorAll('.swiper-slide')[page.slot]?.querySelector('img[alt^="マンガページ"]')||null;}
  function bounds(page){const node=element(page);if(!node)return null;if(kind==='soraraw')return soraArtworkRect(node);const rect=node.getBoundingClientRect();if(kind!=='palcy')return rect;const image=images.get(page.slot);if(!image)return rect;const factor=Math.min(rect.width/image.naturalWidth,rect.height/image.naturalHeight),width=image.naturalWidth*factor,height=image.naturalHeight*factor,css=getComputedStyle(node),x=css.backgroundPositionX==='0%'||css.backgroundPositionX==='left'?0:css.backgroundPositionX==='100%'||css.backgroundPositionX==='right'?rect.width-width:(rect.width-width)/2;return {left:rect.left+x,top:rect.top+(rect.height-height)/2,width,height,right:rect.left+x+width,bottom:rect.top+(rect.height+height)/2};}
  function shown(page){const node=element(page);if(!visible(node))return false;
   const wrap=verticalComici();
   if(wrap){
    const r=node.getBoundingClientRect(),v=comiciViewport(wrap);
    const w=Math.min(r.right,v.right)-Math.max(r.left,v.left),h=Math.min(r.bottom,v.bottom)-Math.max(r.top,v.top);
    return w>0&&h>0&&w>=Math.min(r.width,v.right-v.left)*.8&&h>=Math.min(r.height,v.bottom-v.top)*.8;
   }
   const r=node.getBoundingClientRect(),viewport=comici?node.closest('#xCVPagesWrap'):kind==='ynjn'?node.closest('.swiper'):kind==='pocket'?document.querySelector('.c-viewer__pages-wrap'):kind==='mangaup'?upRoot():kind==='soraraw'?null:node.parentElement,v=viewport?.getBoundingClientRect()||{left:0,right:innerWidth,top:0,bottom:innerHeight};return Math.min(r.right,v.right)-Math.max(r.left,v.left)>r.width*.9&&Math.min(r.bottom,v.bottom)-Math.max(r.top,v.top)>Math.min(r.height,v.height||innerHeight)*.8;}
  function currentIndex(){
   const wrap=verticalComici();
   if(wrap){
    // Canvas nodes are recycled. The page wrappers retain their layout.
    const v=comiciViewport(wrap);
    let chosen=0,largest=0;
    for(const p of pages()){
     const rect=comiciSlot(p)?.getBoundingClientRect();
     if(!rect)continue;
     const overlap=Math.min(rect.bottom,v.bottom)-Math.max(rect.top,v.top);
     if(overlap>largest){chosen=p.index;largest=overlap;}
    }
    return chosen;
   }
   if(kind!=='soraraw')return Math.max(0,pages().findIndex(shown));
   let best=-1,area=0;
   for(const node of soraRoot()?.querySelectorAll('img[alt^="頁 "],canvas[aria-label^="頁 "]')||[]){
    if(!visible(node))continue;
    const r=soraArtworkRect(node);
    const size=Math.max(0,Math.min(r.right,innerWidth)-Math.max(r.left,0))*Math.max(0,Math.min(r.bottom,innerHeight)-Math.max(r.top,0));
    if(size>area){area=size;best=Number((node.alt||node.getAttribute('aria-label')).slice(2))-1;}
   }
   return best;
  }
  async function navigate(page,previewOnly=false){await foreground();if(!rows||!comici)await prepare();if(!rows.some(r=>r.sourceURL===page?.sourceURL))throw Error('현재 회차의 페이지가 아닙니다.');
   if(kind==='soraraw'){
    let nextAttempt=0;
    return until(async()=>{
     if(performance.now()>=nextAttempt){
      await readMetadata?.({action:'locate',slot:page.slot});check();nextAttempt=performance.now()+800;
     }
     const node=element(page);
     if(!node){
      const slot=document.querySelector('#chapter-vertical-scroll > [data-index="'+(page.slot-1)+'"]');
      if(slot&&/サーバー.{0,80}切り替えて/.test(slot.textContent))throw Error('소라로우 이미지 서버에서 원본을 불러오지 못했습니다. 뷰어에서 다른 이미지 서버를 선택하고 새로고침하세요.');
      return null;
     }
     if(!shown(page))return null;
     if(node instanceof HTMLCanvasElement){
      if(!node.width||!node.height||getComputedStyle(node).opacity==='0')return null;
      try{return node.getContext('2d')?.getImageData(node.width>>1,node.height>>1,1,1).data[3]?node:null;}
      catch(error){if(error.name==='SecurityError')return node;throw error;}
     }
     return node.complete&&node.naturalWidth?node:null;
    },'소라로우 본문 페이지를 표시하지 못했습니다. 뷰어에서 원본과 이미지 서버를 확인하세요.');
   }
   if(comici)return navigateComici(page);
   if(kind==='palcy'){element(page)?.scrollIntoView({inline:'nearest',block:'nearest',behavior:'instant'});}
   else if(kind==='mangaup'||kind==='ynjn'){await readMetadata?.({action:'locate',slot:page.slot});(kind==='ynjn'?ynjnRoot():upRoot())?.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});}
   else{
    const toggle=document.querySelector('.c-viewer__nav-btn--page');let slider=document.querySelector('input.c-viewer__range'),opened=false;if(!slider){toggle?.click();opened=true;slider=await until(()=>document.querySelector('input.c-viewer__range'),'페이지 이동 슬라이더를 찾지 못했습니다.',3000);}
    const min=Number(slider.min),step=Number(slider.step)||1,value=min+Math.floor((page.slot+1-min)/step)*step;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,String(Math.max(min,Math.min(Number(slider.max),value))));slider.dispatchEvent(new Event('input',{bubbles:true}));slider.dispatchEvent(new Event('change',{bubbles:true}));if(opened)toggle?.click();if(!previewOnly)document.querySelector('.c-viewer')?.scrollIntoView({block:'start',behavior:'instant'});
   }
   return until(()=>{const node=element(page);if(!shown(page))return null;if(node instanceof HTMLImageElement)return node.complete&&node.naturalWidth?node:null;if(node instanceof HTMLCanvasElement){if(!node.width||!node.height)return null;try{return node.getContext('2d').getImageData(Math.floor(node.width/2),Math.floor(node.height/2),1,1).data[3]?node:null;}catch{return node;}}return kind==='palcy'&&!background(node)?null:node;},'페이지 이미지가 아직 표시되지 않았습니다.');
  }
  async function pocketPreview(page){
   await foreground();
   // Pocket renders neighboring pages ahead of the active spread. Drawing
   // those canvases locally needs neither screen capture nor a scroll.
   let node=element(page);
   if(!node?.width||!node.height)node=await navigate(page,true);
   check();
   return localThumbnail(node);
  }
  return {kind,name,identity,prepare,pages,element,bounds,placeholder,currentIndex,
   preview:kind==='pocket'?page=>serial(()=>pocketPreview(page)):undefined,localAnchor:p=>element(p)?.parentElement||null,position:()=>{
    const position={index:currentIndex(),x:scrollX,y:scrollY};
    const wrap=verticalComici();if(wrap)position.comiciY=wrap.scrollTop;
    if(kind==='soraraw'&&document.getElementById('chapter-vertical-scroll')){
     position.bodyY=document.body.scrollTop;
     position.readerY=document.getElementById('chapter-vertical-scroll').scrollTop;
    }
    return position;
   },restore:p=>serial(async()=>{
    if(pageIdentity()!==identity||!pages()[p.index])return;
    await navigate(pages()[p.index]);scrollTo({left:p.x,top:p.y,behavior:'instant'});
    const wrap=verticalComici();if(wrap&&Number.isFinite(p.comiciY))wrap.scrollTop=p.comiciY;
    const vertical=kind==='soraraw'&&document.getElementById('chapter-vertical-scroll');
    if(vertical&&Number.isFinite(p.readerY)){document.body.scrollTop=p.bodyY;vertical.scrollTop=p.readerY;}
   }),locate:p=>serial(()=>navigate(p)),read:p=>serial(async()=>{
   check();const saved=cache.get(p.index);if(saved)return saved;let node=await navigate(p),record;
   if(kind==='palcy'){const url=background(node);if(!url)throw Error('본문 배경 이미지가 없습니다.');const image=new Image();image.src=url;await image.decode();check();images.set(p.slot,image);record=imageRecord(image);}
   else try{record=imageRecord(node);}catch(error){
    if(kind==='soraraw'&&node instanceof HTMLImageElement&&error.name==='SecurityError'&&fetchImage){
     const image=new Image();image.src=await fetchImage(node.currentSrc||node.src);await image.decode();check();
     if(image.naturalWidth!==node.naturalWidth||image.naturalHeight!==node.naturalHeight)throw Error('소라로우 원본 이미지 크기가 변경되었습니다.');
     record=imageRecord(image);
    }else{if(!(node instanceof HTMLCanvasElement))throw error;record=await captureCanvas(node,capture,foreground);}
   }
   check();cache.set(p.index,record);bytes+=record.data.length;while(bytes>256*1024*1024&&cache.size>1){const [id,item]=cache.entries().next().value;cache.delete(id);bytes-=item.data.length;}return record;
  })};
 }
 // A KLManga chapter can contain multiple scans joined vertically in one JPEG.
 // Measure horizontal gutters and sudden changes across adjacent scan lines.
 function stripCuts(image){
  const w=image.naturalWidth,h=image.naturalHeight;
  if(h<=2.25*w)return [0,h];
  const samples=48,canvas=document.createElement('canvas');
  canvas.width=samples;canvas.height=512;
  const ctx=canvas.getContext('2d',{willReadFrequently:true}),edges=new Float32Array(h);
  const previous=new Uint8Array(samples);let lastBlank=0;
  for(let y=0;y<h;y+=canvas.height){
   const count=Math.min(canvas.height,h-y);
   ctx.drawImage(image,0,y,w,count,0,0,samples,count);
   const data=ctx.getImageData(0,0,samples,count).data;
   for(let row=0;row<count;row++){
    let light=0,dark=0,change=0;
    for(let x=0;x<samples;x++){
     const i=4*(row*samples+x),v=(data[i]+2*data[i+1]+data[i+2])>>2;
     light+=v>243;dark+=v<12;change+=Math.abs(v-previous[x]);previous[x]=v;
    }
    const blank=Math.max(light,dark)/samples;
    edges[y+row]=Math.max(blank,lastBlank)**5+Math.min(1,change*4/(samples*255));lastBlank=blank;
   }
  }
  const ideal=w*Math.SQRT2;
  let bestCount=0,best=-Infinity,next=-Infinity;
  for(let n=Math.max(2,Math.ceil(h/(w*1.9)));n<=Math.ceil(h/(w*1.12));n++){
   let score=0;for(let i=1;i<n;i++)score+=edges[Math.round(i*h/n)];
   score=score/(n-1)-0.1*Math.abs(h/n/w-Math.SQRT2);
   if(score>best){next=best;best=score;bestCount=n;}else next=Math.max(next,score);
  }
  if(best>=0.65&&best-next>=0.12)return Array.from({length:bestCount+1},(_,i)=>Math.round(i*h/bestCount));
  // Uneven scans and continuous strips have no reliable repeating boundary.
  // Choose a nearby gutter, always keeping the final rows and complete coverage.
  const cuts=[0];
  while(h-cuts.at(-1)>ideal*1.5){
   const start=cuts.at(-1),center=Math.round(start+ideal);let cut=center,quality=-Infinity;
   for(let y=Math.round(center-ideal*.22);y<=center+ideal*.22;y++){
    const score=edges[y]-.4*Math.abs(y-center)/ideal;
    if(score>quality){quality=score;cut=y;}
   }
   cuts.push(cut);
  }
  cuts.push(h);return cuts;
 }

 function klmangaReader({fetchImage,cancelled}){
  const identity=pageIdentity(),name='KLManga';
  let rows=[],sources=[],indexed=[],preparing=null,decoded=null;
  const check=()=>{if(cancelled?.())throw Error('작업이 중지되었습니다.');if(identity!==pageIdentity())throw Error('다른 회차로 이동했습니다.');};
  const button=()=>document.querySelector('.go-open-popup-wrap a.go-open-popup');
  const awaitingOpen=()=>button()&&!nodes().length&&!visible(document.querySelector('.premium-loading'));
  const nodes=()=>[...document.querySelectorAll('.z_content img')].filter(img=>img.matches('[data-preload]')||!img.matches('.h-loading')&&/^https?:/.test(img.currentSrc||img.src));
  const src=img=>img.currentSrc||img.src;
  async function readable(img){
   const url=src(img);
   if(decoded?.url===url)return decoded.image;
   await img.decode();check();
   const probe=document.createElement('canvas');probe.width=probe.height=1;
   const ctx=probe.getContext('2d');ctx.drawImage(img,0,0,1,1,0,0,1,1);
   let image=img;
   try{ctx.getImageData(0,0,1,1);}catch(error){
    if(error.name!=='SecurityError'||!fetchImage)throw error;
    image=new Image();image.src=await fetchImage(url);await image.decode();check();
    if(image.naturalWidth!==img.naturalWidth||image.naturalHeight!==img.naturalHeight)throw Error('본문 이미지 크기가 변경되었습니다. 새로고침하세요.');
   }
   decoded={url,image};return image;
  }
  async function prepare(){
   check();
   if(!document.querySelector('.z_content')||awaitingOpen())return;
   if(preparing)return preparing;
   preparing=(async()=>{
    const limit=Date.now()+60000;
    while(document.querySelector('.premium-loading')||!nodes().length){
     check();if(Date.now()>limit)throw Error('KLManga 본문 이미지를 불러오지 못했습니다.');await sleep(150);
    }
    const list=nodes();
    if(list.length===indexed.length&&indexed.every((source,i)=>source.node===list[i]&&source.url===src(list[i])))return;
    const groups=[],pages=[];
    for(const img of list){
     if(img.loading==='lazy')img.loading='eager';
     await img.decode();check();
     if(!img.naturalWidth||!img.naturalHeight)throw Error('KLManga 원본 이미지가 비어 있습니다.');
     const width=img.naturalWidth,height=img.naturalHeight;
     if(width<32||height<32)continue;
     if(height/width>2000||pages.length>=2000)throw Error('본문 페이지 수가 너무 많습니다.');
     const cuts=height>2.25*width?stripCuts(await readable(img)):[0,height];
     const source=groups.length;groups.push({node:img,url:src(img)});
     for(let i=1;i<cuts.length;i++){
      const index=pages.length;
      pages.push({index,source,top:cuts[i-1],width,height:cuts[i]-cuts[i-1],sourceURL:cuts.length===2?src(img):identity+'#manga-page='+(index+1)});
     }
    }
    check();sources=groups;rows=pages;indexed=list.map(node=>({node,url:src(node)}));
   })().finally(()=>{preparing=null;});return preparing;
  }
  const element=p=>sources[p?.source]?.node;
  function bounds(p){
   const img=element(p);if(!img?.isConnected)return null;
   const r=img.getBoundingClientRect(),scale=r.height/img.naturalHeight,top=r.top+p.top*scale,height=p.height*scale;
   return {left:r.left,right:r.right,width:r.width,top,bottom:top+height,height};
  }
  function currentIndex(){
   let best=-1,visible=0;
   for(const p of rows){const r=bounds(p);if(!r)continue;const amount=Math.min(innerHeight,r.bottom)-Math.max(0,r.top);if(amount>visible){best=p.index;visible=amount;}}
   return best;
  }
  return {kind:'klmanga',identity,name,prepare,pages:()=>rows,element,bounds,currentIndex,
   async openForPreload(){
    // A chapter button can appear before the site's event handler is ready.
    // Stop retrying immediately once the loader or artwork appears.
    const deadline=Date.now()+5000;
    let retry=0;
    while(awaitingOpen()){
     check();
     const btn=button();
     if(Date.now()>=deadline)throw Error('챕터 보기 버튼이 응답하지 않습니다. 회차 열람 상태를 확인하세요.');
     if(Date.now()>=retry&&btn.getAttribute('aria-disabled')!=='true'&&!btn.hasAttribute('disabled')){
      btn.click();retry=Date.now()+1000;
     }
     if(awaitingOpen())await sleep(100);
    }
   },
   position:()=>({x:scrollX,y:scrollY}),restore:p=>{check();scrollTo({left:p.x,top:p.y,behavior:'instant'});},
   locate:p=>{check();const r=bounds(p);if(!r)throw Error('본문 이미지를 찾을 수 없습니다.');scrollBy({top:r.top-Math.max(0,(innerHeight-r.height)/2),behavior:'instant'});},
   read:async p=>{
    check();const img=element(p);if(!img?.isConnected)throw Error('본문 이미지가 변경되었습니다. 새로고침하세요.');
    const image=await readable(img),canvas=document.createElement('canvas');canvas.width=p.width;canvas.height=p.height;
    canvas.getContext('2d').drawImage(image,0,p.top,p.width,p.height,0,0,p.width,p.height);
    return imageRecord(canvas);
   }
  };
 }
 // One registry for auto detection, the panel, and saved/batch selections.
 // Site hints also work before the viewer mounts. Generic matches require
 // artwork-specific markup; a carousel alone is never a reader.
 const has=selector=>!!document.querySelector(selector);
 const mangaColumn='[class*="_viewer_wrapper"] > :has(> [class*="_page_container"])';
 const mangaTrack='[class*="_slide_container"]:has(img[alt^="page_"])';
 // Image-based spreads have no episode JSON or range control.
 const spreadRoot='.js-horizontal-viewer .js-viewer-content';
 const spreadImage=spreadRoot+' > .js-page-area:not(.js-front-flyleaf,.js-back-matter-area,.js-ad-area) > img.js-page-image[src]';
 const imageSpread=()=>!has('#episode-json')&&has(spreadImage)&&has('.js-slide-forward')&&has('.js-slide-backward');
 const gigaHosts={'tonarinoyj.jp':'토나리노 영점프','www.sunday-webry.com':'선데이 웨브리','shonenjumpplus.com':'소년점프+','comic-days.com':'코믹데이즈','comic-earthstar.com':'코믹 어스스타'};
 const swiperProfile=()=>{
  if(has('.swiper .swiper-slide img[alt^="マンガページ"]'))return 'mangaup';
  if(has('#__nuxt .swiper-initialized:has(.swiper-slide canvas):has(.swiper-slide ~ .swiper-slide canvas)'))return 'ynjn';
  return null;
 };
 const groups=[
  {id:'klmanga',adapter:klmangaReader,label:'KLManga',kinds:['klmanga'],root:'.z_content',
   match:()=>has('.z_content')&&(has('.go-open-popup-wrap a.go-open-popup, .z_content + .premium-loading, .z_content img[data-preload]')||
    /^\/manga-raw\/[^/]+\/chapter-[^/]+\/?$/.test(location.pathname)&&has('.z_content img:not(.h-loading)'))},
  {id:'comici',adapter:extraReader,label:'Comici',kinds:['comici','bigcomics','younganimal'],root:'#xCVPages',
   match:()=>has('#comici-viewer #xCVPages, #xCVPages > .-cv-page .-cv-page-canvas')},
  {id:'gigaviewer',adapter:pageReader,label:'GigaViewer',kinds:['tonari'],root:'#episode-json, '+spreadRoot,
   match:()=>has('#episode-json[data-value]')&&has('.js-viewer')||imageSpread()},
  {id:'speedbinb',adapter:(options,kind,label)=>yanmagaReader(options,!!label),label:'SpeedBinb',kinds:['yanmaga'],root:'#content.pages',
   match:()=>has('#content.pages')&&has('#content_base, #content.pages [id^="content-p"] .pt-img')},
  {id:'slides',adapter:pageReader,metadata:true,label:'이미지 슬라이드',kinds:['mangaone'],root:mangaTrack+', '+mangaColumn+', #viewerContainer',
   match:()=>has(mangaTrack)||has(mangaColumn+':has(img[alt^="page_"])')},
  {id:'splide',adapter:pageReader,label:'Splide Canvas',kinds:['comicwalker'],root:'.splide .splide__slide canvas',
   match:()=>has('.splide .splide__slide :is([data-type="contents"] canvas,canvas[mode="pc"],canvas[mode="sp"],canvas[mode="vertical"])')},
  {id:'pocket',adapter:extraReader,label:'C-Viewer',kinds:['pocket'],root:'.c-viewer__pages-item',
   match:()=>has('.c-viewer__pages-item .c-viewer__comic-item-image')},
  {id:'swiper',adapter:extraReader,metadata:true,profile:swiperProfile,label:'Swiper',kinds:['mangaup','ynjn'],root:'.swiper .swiper-slide',match:swiperProfile}
 ];
 const modes=[{id:'auto',label:'자동 감지'},...groups.map(({id,label})=>({id,label})),{id:'scroll',label:'일반 스크롤'}];
 function groupFor(kind){return groups.find(g=>g.kinds.includes(kind));}
 function siteKind({hostname:host,pathname:path}){
  if(host==='yanmaga.jp'&&/^\/viewer\/comics\/[^/]+\/[^/]+\/?$/.test(path))return 'yanmaga';
  if(bigComicsEpisode({hostname:host,pathname:path}))return 'bigcomics';
  if(host==='younganimal.com'&&/^\/episodes\/[a-zA-Z0-9_-]+\/?$/.test(path))return 'younganimal';
  if(host==='soraraw.com'&&/^\/manga\/[^/]+\/ch-[^/]+\/?$/.test(path))return 'soraraw';
  if(host==='ynjn.jp'&&/^\/viewer\/\d+\/\d+\/?$/.test(path))return 'ynjn';
  if(host==='pocket.shonenmagazine.com'&&/^\/title\/\d+\/episode\/\d+\/?$/.test(path))return 'pocket';
  if(host==='palcy.jp'&&/^\/comics\/\d+\/?$/.test(path))return 'palcy';
  if(host==='www.manga-up.com'&&/^\/titles\/\d+\/chapters\/\d+\/?$/.test(path))return 'mangaup';
  if(host==='comic-walker.com'&&(/\/episodes\//.test(path)||/^\/detail\/[^/]+\/?$/.test(path)))return 'comicwalker';
  if(gigaHosts[host]&&/^\/episode\/\d+\/?$/.test(path))return 'tonari';
  if(host==='vw.mangaz.com'&&/^\/virgo\/view\/\d+/.test(path))return 'mangaz';
  if(host==='manga-one.com'&&/^\/manga\/\d+\/chapter\/\d+\/?$/.test(path)||host==='manga-mee.jp'&&/^\/detail\/\d+\/?$/.test(path))return 'mangaone';
  if(host==='www.pixiv.net'&&/^\/(?:[a-z]{2}\/)?artworks\/\d+\/?$/.test(path))return 'pixiv';
  return null;
 }
 function create(options={}){
  const mode=options.mode||'auto';
  if(mode==='scroll')return null;
  const known=siteKind(location);
  const group=mode==='auto'?(known?groupFor(known):groups.find(g=>g.match())):groups.find(g=>g.id===mode);
  const useSite=known&&(mode==='auto'||group?.kinds.includes(known));
  const kind=useSite?known:group?.profile?group.profile():group?.kinds[0];
  if(!kind)return null;
  if(!group){
   if(kind==='pixiv'||kind==='mangaz')return pageReader(options,kind,kind==='pixiv'?'Pixiv':'망가즈');
   return extraReader(options,kind);
  }
  const scoped=group.metadata?{...options,metadata:command=>options.metadata?.({...command,reader:kind})}:options;
  const names={comicwalker:'카도코미',tonari:gigaHosts[location.hostname],mangaone:location.hostname==='manga-mee.jp'?'망가미':'망가원·우라선데이'};
  const reader=group.adapter(scoped,kind,useSite?names[kind]:group.label);
  // Generic carousels can resemble a reader. Verify the public page list
  // before letting a structural guess supersede normal scrolling.
  if(!useSite&&mode==='auto'&&group.metadata){
   reader.confirm=async()=>{
    const data=await scoped.metadata();
    return !!data&&pageIdentity(data.url)===reader.identity&&Array.isArray(data.slots)&&data.slots.length>0;
   };
  }
  return reader;
 }
 function pageReader({capture,fetchImage,onWait,cancelled,metadata:readMetadata},kind,name){
  const identity=pageIdentity(),cache=new Map();let cachedBytes=0,chain=Promise.resolve(),mangaOne=null,pixivCount=0,pixivPages=null,preparing=null;
  const serial=fn=>{const pending=chain.catch(()=>{}).then(fn);chain=pending;return pending;};
  const checkCancelled=()=>{if(cancelled?.())throw Error('작업이 중지되었습니다.');};
  async function foreground(){
   let waiting=false;
   while(document.hidden){checkCancelled();if(!waiting){onWait?.(name+' 탭으로 돌아오면 페이지 읽기를 이어갑니다.');waiting=true;}await sleep(150);}
   checkCancelled();
  }
  async function until(test,message,timeout=18000){
   let remaining=timeout;
   while(remaining>0){
    await foreground();const start=performance.now(),value=test();if(value)return value;
    await sleep(100);if(!document.hidden)remaining-=performance.now()-start;
   }
   throw Error(message);
  }
  async function moveUntil(changed,move,moving=()=>false){
   let nextAttempt=0;
   return until(()=>{
    if(changed())return true;
    // Viewer keyboard/click handlers can ignore an input while busy. Retry
    // only if the page has not changed and its animation has settled.
    if(moving())nextAttempt=Math.max(nextAttempt,performance.now()+180);
    else if(performance.now()>=nextAttempt){move();nextAttempt=performance.now()+700;}
    return changed();
   },'뷰어 페이지 이동 시간 초과',20000);
  }
  async function prepare(){
   if(kind==='comicwalker'){await until(()=>comicCanvases().length>0,'카도코미 만화 뷰어를 불러오지 못했습니다. 읽기 뷰어를 연 뒤 새로고침하세요.',15000);return;}
   if(kind==='tonari'){await until(()=>imageSpread()||tonariPages().some(p=>p.type==='main'&&typeof p.src==='string')&&document.querySelector('.js-viewer .js-page-area'),'본문 페이지 목록이 없습니다. 회차의 읽기 뷰어를 여세요.',8000);return;}
   if(kind==='pixiv'){
    if(pixivCount&&(!readMetadata||pixivPages))return;if(preparing)return preparing;
    preparing=(async()=>{await until(()=>{const slider=pixivSlider(),count=Number(slider?.max);if(Number.isInteger(count)&&count>0&&count<=2000&&Number(slider.min)===1){pixivCount=count;return true;}return false;},'Pixiv에서 작품 읽기 뷰어를 연 뒤 새로고침하세요.',6000);
     if(readMetadata){const value=await readMetadata();checkCancelled();if(pageIdentity()!==identity||pageIdentity(value?.url)!==identity||!Array.isArray(value?.pages)||value.pages.length!==pixivCount)throw Error('Pixiv 원본 목록이 현재 작품과 일치하지 않습니다.');const artwork=new URL(identity).pathname.match(/artworks\/(\d+)/)[1];for(let i=0;i<value.pages.length;i++){const p=value.pages[i];let valid=false;try{const u=new URL(p.url),m=u.pathname.match(/\/(\d+)_p(\d+)\.[A-Za-z0-9]+$/);valid=u.protocol==='https:'&&(u.hostname==='i.pximg.net'||u.hostname.endsWith('.pximg.net'))&&u.pathname.startsWith('/img-original/')&&m?.[1]===artwork&&Number(m[2])===i;}catch{}if(!valid||![p.width,p.height].every(n=>Number.isInteger(n)&&n>0&&n<=16000)||p.width*p.height>64000000)throw Error('Pixiv 원본 이미지 정보가 올바르지 않거나 너무 큽니다.');}pixivPages=value.pages;}
    })();try{await preparing;}finally{preparing=null;}return;
   }
   if(kind!=='mangaone'||mangaOne)return;
   if(preparing)return preparing;
   preparing=(async()=>{
    for(let attempt=0;attempt<40;attempt++){
     await foreground();const data=await readMetadata?.();
     if(pageIdentity()!==identity)throw Error('다른 회차로 이동했습니다. 새로고침을 눌러주세요.');
     if(data&&pageIdentity(data.url)===identity&&Number.isInteger(data.total)&&data.total>0&&data.total<=2000&&Array.isArray(data.slots)&&data.slots.length<=data.total&&data.slots.every((slot,i)=>Number.isInteger(slot)&&slot>=0&&slot<data.total&&(i===0||slot>data.slots[i-1]))){mangaOne=data;return;}
     await sleep(150);
    }
    throw Error(name+' 뷰어의 페이지 목록을 읽지 못했습니다. 회차를 연 뒤 새로고침하세요.');
   })().finally(()=>preparing=null);return preparing;
  }
  // A vertical reader keeps the page containers in slot order, including
  // promos, and replaces only nearby images as the inner viewport scrolls.
  let column;
  function verticalList(){
   if(kind!=='mangaone')return null;
   if(!column?.isConnected)column=document.querySelector(mangaColumn);
   return column;
  }
  const verticalViewport=()=>verticalList()?.parentElement?.parentElement;
  const mangaOneRoot=()=>verticalViewport()||document.getElementById('viewerContainer')||document.querySelector(mangaTrack)?.parentElement||document.querySelector('img[alt^="page_"]')?.closest('[class*="_root"]');
  const mangaOneImages=()=>[...(mangaOneRoot()?.querySelectorAll('img[alt^="page_"]')||[])].filter(img=>/^page_\d+$/.test(img.alt));
  function mangaOneShown(node){
   if(!visible(node))return false;const r=node.getBoundingClientRect(),v=mangaOneRoot()?.getBoundingClientRect();
   if(v&&verticalList())return Math.min(r.bottom,v.bottom)-Math.max(r.top,v.top)>=Math.min(r.height,v.height)*.9&&v.height>0;
   return !!v&&Math.min(r.right,v.right)-Math.max(r.left,v.left)>r.width*.95&&Math.min(r.bottom,v.bottom)-Math.max(r.top,v.top)>r.height*.95;
  }
  const mangaOneMoving=()=>!!mangaOneRoot()?.querySelector('[class$="_slide_container"]')?.getAnimations().some(a=>a.playState==='running');
  function mangaOneSlot(){
   const viewport=verticalViewport();
   if(viewport){
    const v=viewport.getBoundingClientRect();
    let best=0,overlap=0;
    for(const node of mangaOneImages()){
     const r=node.getBoundingClientRect(),height=Math.min(r.bottom,v.bottom)-Math.max(r.top,v.top);
     if(height>overlap){best=Number(node.alt.slice(5));overlap=height;}
    }
    return best;
   }
   const slots=mangaOneImages().filter(mangaOneShown).map(img=>Number(img.alt.slice(5)));if(slots.length)return Math.min(...slots);
   // At the final recommendation screens no manga image is visible. The public
   // seek thumb lets the reader navigate backwards without selecting a chapter.
   const thumb=mangaOneRoot()?.parentElement.querySelector('[class$="_seek_area"] > div'),ratio=parseFloat(thumb?.style.right)/100;
   return Number.isFinite(ratio)?Math.round(ratio*((mangaOne?.total||1)-1)):0;
  }
  const pixivSlider=()=>document.querySelector('input.gtm-manga-viewer-change-page[type="range"]');
  function pixivImages(index){
   const artwork=new URL(identity).pathname.match(/artworks\/(\d+)/)?.[1];
   return [...document.querySelectorAll('.gtm-expand-full-size-illust[data-page] img')].filter(img=>{
    if(img.closest('[data-manga-translator-overlay],[data-manga-capture]')||Number(img.closest('[data-page]').dataset.page)!==index+1)return false;
    try{const u=new URL(img.currentSrc||img.src),m=u.pathname.match(/\/(\d+)_p(\d+)(?:_|\.)/);return u.protocol==='https:'&&(u.hostname==='i.pximg.net'||u.hostname.endsWith('.pximg.net'))&&m?.[1]===artwork&&Number(m[2])===index;}catch{return false;}
   });
  }
  function pixivViewport(node){for(let p=node?.parentElement;p&&p!==document.body;p=p.parentElement){const css=getComputedStyle(p);if(/auto|scroll/.test(css.overflowX+' '+css.overflowY))return p;}return null;}
  function pixivShown(node){if(!visible(node))return false;const r=node.getBoundingClientRect(),v=pixivViewport(node)?.getBoundingClientRect()||{left:0,top:0,right:innerWidth,bottom:innerHeight};return Math.min(r.right,v.right)-Math.max(r.left,v.left)>=Math.min(r.width,v.right-v.left)*.9&&Math.min(r.bottom,v.bottom)-Math.max(r.top,v.top)>=Math.min(r.height,v.bottom-v.top)*.8;}
  function comicCanvases(){return [...document.querySelectorAll('[data-type="contents"] canvas,canvas[mode="vertical"],canvas[mode="sp"],canvas[mode="pc"]')].filter(c=>!c.closest('[data-manga-translator-overlay],[data-manga-capture]'));}
  const spreadImages=()=>[...document.querySelectorAll(spreadImage)];
  async function navigateSpread(page){
   const target=element(page),viewer=target?.closest('.js-horizontal-viewer');
   if(!viewer)throw Error('본문 페이지 위치를 찾지 못했습니다.');
   const rtl=getComputedStyle(target.closest('.js-viewer-content')).direction==='rtl';
   const shown=()=>{
    const r=target.getBoundingClientRect(),v=viewer.getBoundingClientRect();
    return r.width>0&&v.width>0&&Math.min(r.right,v.right)-Math.max(r.left,v.left)>=Math.min(r.width,v.width)*.95;
   };
   // Check actual visibility after each turn. A blank cover partner and
   // switching between one and two columns both change the turn count.
   const turns=spreadImages().length+2;
   for(let i=0;i<turns;i++){
    if(shown())return;
    const before=target.getBoundingClientRect(),v=viewer.getBoundingClientRect();
    const forward=(before.left+before.right<v.left+v.right)===rtl;
    const button=document.querySelector(forward?'.js-slide-forward':'.js-slide-backward');
    if(!button||!target.isConnected||pageIdentity()!==identity)break;
    let previous=before.left,changedAt=performance.now();
    await moveUntil(()=>{
     const left=target.getBoundingClientRect().left;
     if(Math.abs(left-previous)>=.5)changedAt=performance.now();
     previous=left;
     return performance.now()-changedAt>=50&&Math.abs(left-before.left)>v.width*.25;
    },()=>button.click(),()=>Math.abs(target.getBoundingClientRect().left-before.left)>1);
   }
   throw Error('선택한 페이지로 이동하지 못했습니다.');
  }
  function tonariPages(){try{return JSON.parse(document.querySelector('#episode-json')?.dataset.value||'{}').readableProduct?.pageStructure?.pages||[];}catch{return [];}}
  function pages(){
   if(kind==='pixiv')return Array.from({length:pixivCount},(_,index)=>({index,sourceURL:`${identity}#manga-page=${index}`,width:0,height:0}));
   if(kind==='mangaone')return (mangaOne?.slots||[]).map((slot,index)=>({index,slot,sourceURL:`${identity}#manga-page=${slot}`,width:0,height:0}));
   if(kind==='comicwalker')return comicCanvases().map((node,index)=>({index,sourceURL:`${identity}#manga-page=${index}`,width:node.width,height:node.height}));
   if(kind==='tonari'&&imageSpread())return spreadImages().map((img,index)=>({index,slot:index,sourceURL:img.src,width:img.naturalWidth,height:img.naturalHeight,imageSpread:true}));
   if(kind==='tonari')return tonariPages().map((page,slot)=>({...page,slot})).filter(p=>p.type==='main'&&typeof p.src==='string').map((p,index)=>({index,slot:p.slot,sourceURL:`${identity}#manga-page=${index}`,width:p.width,height:p.height}));
   const count=Number(document.querySelector('.total-number')?.textContent);return Number.isInteger(count)&&count>0&&count<=2000?Array.from({length:count},(_,index)=>({index,sourceURL:`${identity}#manga-page=${index}`,width:0,height:0})):[];
  }
  function element(page){
   if(kind==='pixiv'){const nodes=pixivImages(page.index);return nodes.find(pixivShown)||nodes.find(visible)||nodes[0]||null;}
   if(kind==='mangaone'){
    const list=verticalList();
    if(list)return list.children[page.slot]?.querySelector('img[alt="page_'+page.slot+'"]')||null;
    return mangaOneImages().find(img=>Number(img.alt.slice(5))===page.slot)||null;
   }
   if(kind==='comicwalker')return comicCanvases()[page.index]||null;
   if(page.imageSpread)return spreadImages()[page.index]||null;
   if(kind==='tonari')return [...document.querySelectorAll('.js-viewer .js-page-area')].filter(n=>!n.querySelector('.page-dummy'))[page.slot]?.querySelector('canvas.js-page-image,img.js-page-image')||null;
   return [...document.querySelectorAll('#book .page_unit img.image[no]')].find(img=>Number(img.getAttribute('no'))===page.index&&visible(img))||null;
  }
  function currentIndex(){const all=pages();
   if(kind==='pixiv')return Math.max(0,Math.min(all.length-1,(Number(pixivSlider()?.value)||1)-1));
   if(kind==='mangaone'){const slot=mangaOneSlot(),index=all.findIndex(p=>p.slot>=slot);return index<0?Math.max(0,all.length-1):index;}
   if(kind==='comicwalker'){
    const canvases=comicCanvases(),first=canvases[0];if(first?.getAttribute('mode')!=='vertical'){const i=canvases.findIndex(node=>node.closest('.splide__slide')?.classList.contains('is-active'));return Math.max(0,i);}
    const viewport=first?.closest('.splide__track,[data-radix-scroll-area-viewport]')?.getBoundingClientRect()||{left:0,right:innerWidth,top:0,bottom:innerHeight};let best=0,area=0;
    for(const p of all){const node=canvases[p.index];if(!node)continue;const r=node.getBoundingClientRect(),size=Math.max(0,Math.min(r.right,viewport.right)-Math.max(r.left,viewport.left))*Math.max(0,Math.min(r.bottom,viewport.bottom)-Math.max(r.top,viewport.top));if(size>area){best=p.index;area=size;}}return best;
   }
   if(kind==='mangaz'){const current=Number(document.querySelector('.current-number')?.textContent)-1;if(Number.isInteger(current)&&current>=0&&current<all.length)return current;const nums=[...document.querySelectorAll('#book img.image[no]')].filter(visible).map(x=>Number(x.getAttribute('no')));return nums.length?Math.min(...nums):0;}
   const spread=all[0]?.imageSpread;
   const viewer=document.querySelector(spread?'.js-horizontal-viewer':'.js-viewer')?.getBoundingClientRect();if(!viewer)return 0;const slots=spread?spreadImages().map(n=>n.parentElement):[...document.querySelectorAll('.js-viewer .js-page-area')].filter(n=>!n.querySelector('.page-dummy'));let best=0,area=0;for(const p of all){const node=slots[p.slot]?.querySelector('canvas.js-page-image,img.js-page-image');if(!node)continue;const r=node.getBoundingClientRect(),size=Math.max(0,Math.min(r.right,viewer.right)-Math.max(r.left,viewer.left))*Math.max(0,Math.min(r.bottom,viewer.bottom)-Math.max(r.top,viewer.top));if(size>area){best=p.index;area=size;}}return best;
  }
  function readyPage(page){
   const node=element(page);
   if(!node||!visible(node)||kind==='mangaone'&&(!mangaOneShown(node)||mangaOneMoving()))return null;
   if(node instanceof HTMLImageElement)return node.complete&&node.naturalWidth?node:null;
   if(!node.width||!node.height)return null;
   try{const c=node.getContext('2d');if(!c)return node;for(const [x,y]of [[.5,.5],[.1,.1],[.9,.9],[.9,.1]])if(c.getImageData(Math.floor(node.width*x),Math.floor(node.height*y),1,1).data[3])return node;return null;}catch{return node;}
  }
  async function preview(page){
   await foreground();
   if(pageIdentity()!==identity)throw Error('다른 회차로 이동했습니다. 새로고침을 눌러주세요.');
   // A rendered cross-origin canvas may be drawn locally but never exported.
   // Only turn the viewer for pages outside its lazy-loaded neighborhood.
   const source=readyPage(page)||await navigate(page,true);
   checkCancelled();
   if(pageIdentity()!==identity)throw Error('다른 회차로 이동했습니다. 새로고침을 눌러주세요.');
   return localThumbnail(source);
  }
  async function navigate(page,previewOnly=false){
   await foreground();
   if(pageIdentity()!==identity)throw Error('다른 회차로 이동했습니다. 새로고침을 눌러주세요.');
   if(kind==='pixiv'){
    await prepare();if(!pixivSlider())throw Error('Pixiv에서 작품 읽기 뷰어를 다시 열어주세요.');
    let attempts=0;await moveUntil(()=>pixivShown(element(page)),()=>{const slider=pixivSlider();if(!slider)throw Error('Pixiv 뷰어가 닫혔습니다.');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,String(page.index+1));slider.dispatchEvent(new Event('input',{bubbles:true}));slider.dispatchEvent(new Event('change',{bubbles:true}));if(++attempts>1){const node=element(page)||document.querySelector(`.gtm-expand-full-size-illust[data-page="${page.index+1}"]`);node?.scrollIntoView({block:'start',inline:'nearest',behavior:'instant'});}});
   }else if(kind==='comicwalker'){
    const node=element(page);if(!node)throw Error('뷰어 페이지를 찾지 못했습니다.');const slide=node.closest('.splide__slide'),root=node.closest('.splide');
    if(!slide||!root){node.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});}
    else{
     root.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
     const slides=[...root.querySelectorAll('.splide__list > .splide__slide')],target=slides.indexOf(slide),vertical=node.getAttribute('mode')==='vertical'||root.classList.contains('splide--ttb');
     if(vertical){
      const track=node.closest('.splide__track');if(!track)throw Error('세로 뷰어 이동 요소를 찾지 못했습니다.');
      // The viewer loads pages on its wheel callback. Its keyboard-only move
      // changes the carousel index without notifying the page loader.
      const delta=slide.getBoundingClientRect().top-track.getBoundingClientRect().top+1;
      track.dispatchEvent(new WheelEvent('wheel',{deltaY:delta,bubbles:true,cancelable:true}));
      await until(()=>Math.abs(slide.getBoundingClientRect().top-track.getBoundingClientRect().top)<3,'세로 페이지 이동 시간 초과',5000);
     }else{
      // The viewer's own seek control handles Home in a single transition.
      // Only use an unambiguous slider whose range matches this slide list.
      if(target===0&&slides.findIndex(x=>x.classList.contains('is-active'))>1){
       const sliders=document.querySelectorAll('[data-is-slider-root-element="true"]:not([aria-disabled="true"]) [role="slider"][aria-valuemin="1"][aria-valuemax="'+slides.length+'"]');
       if(sliders.length===1){
        key(sliders[0],'Home');
        for(let i=0;i<12&&!slide.classList.contains('is-active');i++){await sleep(40);await foreground();}
       }
      }
      for(let n=0;n<slides.length+2;n++){
       const at=slides.findIndex(x=>x.classList.contains('is-active'));if(at===target)break;
       await moveUntil(()=>slides.findIndex(x=>x.classList.contains('is-active'))!==at,()=>key(root,target>at?'ArrowLeft':'ArrowRight'),()=>root.querySelector('.splide__list')?.getAnimations().some(a=>a.playState==='running'));
      }
     }
    }
   }else if(page.imageSpread){
    await navigateSpread(page);
   }else if(kind==='tonari'){
    const slider=document.querySelector('input.js-slider'),viewer=document.querySelector('.js-viewer');if(!slider||!viewer)throw Error('뷰어 이동 요소를 찾지 못했습니다.');
    const areas=[...viewer.querySelectorAll('.js-page-area')];
    const target=areas.filter(n=>!n.querySelector('.page-dummy'))[page.slot],slot=areas.indexOf(target);
    if(slot<0)throw Error('본문 페이지 위치를 찾지 못했습니다.');
    // Hidden ad slots still have metadata indices but don't occupy a
    // spread position. Keep visible blank partners and unloaded pages.
    const spread=!!viewer.querySelector('.js-viewer-content.is-spread');
    const spreadSlot=spread?areas.slice(0,slot).filter(area=>!area.classList.contains('hide')).length:slot;
    const min=Number(slider.min),max=Number(slider.max);
    const leadingDummy=areas[0]?.querySelector('.page-dummy');
    const value=spread?min+Math.floor(spreadSlot/2):slot+(leadingDummy?0:min);
    slider.value=String(Math.max(min,Math.min(max,value)));
    slider.dispatchEvent(new Event('input',{bubbles:true}));slider.dispatchEvent(new Event('change',{bubbles:true}));
    if(!previewOnly){
     viewer.scrollIntoView({block:'start',behavior:'instant'});
     await until(()=>{
      const node=element(page);if(!node)return false;
      const r=node.getBoundingClientRect(),v=viewer.getBoundingClientRect();
      return Math.min(r.right,v.right)-Math.max(r.left,v.left)>=Math.min(r.width,v.width)*.85&&r.width>0&&v.width>0;
     },'선택한 페이지로 이동하지 못했습니다.');
    }
   }else if(kind==='mangaone'){
    await prepare();const viewer=mangaOneRoot();if(!viewer)throw Error('뷰어 이동 요소를 찾지 못했습니다.');
    if(verticalList()){
     if(!mangaOne.slots.includes(page.slot))throw Error('현재 회차의 본문 페이지가 아닙니다.');
     const target=verticalList().children[page.slot];
     if(!target)throw Error('세로 본문 위치를 찾지 못했습니다.');
     target.scrollIntoView({block:'start',inline:'nearest',behavior:'instant'});
     let retryAt=performance.now()+200;
     return until(()=>{
      if(pageIdentity()!==identity)throw Error('다른 회차로 이동했습니다. 새로고침을 눌러주세요.');
      // Large jumps may advance the lazy window only one batch per event.
      // Recheck at the same position without scrolling through every page.
      if(!element(page)&&performance.now()>=retryAt){
       viewer.dispatchEvent(new Event('scroll'));
       retryAt=performance.now()+200;
      }
      return readyPage(page);
     },'세로 본문 이미지가 아직 표시되지 않았습니다.');
    }
    viewer.scrollIntoView({block:'start',behavior:'instant'});
    await until(()=>!mangaOneMoving(),'뷰어 페이지 이동 시간 초과');
    for(let n=0;n<mangaOne.total+2;n++){
     if(mangaOneShown(element(page)))break;const before=mangaOneSlot();
     await moveUntil(()=>!mangaOneMoving()&&(mangaOneShown(element(page))||mangaOneSlot()!==before),()=>key(viewer,page.slot>before?'ArrowLeft':'ArrowRight'),mangaOneMoving);
    }
   }else{
    for(let n=0;n<pages().length+2;n++){
     if(element(page))break;const before=currentIndex(),beforeURL=location.href,beforeNumber=document.querySelector('.current-number')?.textContent,forward=page.index>before,button=document.querySelector(forward?'.btnNext.next,.btnBack.next':'.btnNext.prev,.btnBack.prev')||document.querySelector(forward?'.btnNext':'.btnBack');if(!button)throw Error('뷰어 이동 요소를 찾지 못했습니다.');
     // The viewer can report the target page while a late paired-page load
     // leaves its image hidden. Ask its public resize handler to redraw it,
     // rather than trying to move backwards past page zero.
     await moveUntil(()=>element(page)||currentIndex()!==before,()=>{if(before===page.index)window.dispatchEvent(new Event('resize'));else button.click();},()=>location.href!==beforeURL||document.querySelector('.current-number')?.textContent!==beforeNumber);
    }
   }
   return until(()=>readyPage(page),'페이지 이미지가 아직 표시되지 않았습니다.');
  }
  function remember(index,record){
   const old=cache.get(index);if(old)cachedBytes-=old.data.length;cache.delete(index);cache.set(index,record);cachedBytes+=record.data.length;
   while(cachedBytes>256*1024*1024&&cache.size>1){const [key,value]=cache.entries().next().value;cache.delete(key);cachedBytes-=value.data.length;}return record;
  }
  return {kind,name,identity,prepare,pages,element,placeholder,currentIndex,
   get layout(){return verticalList()?'vertical':undefined;},
   preview:kind==='tonari'?page=>serial(()=>preview(page)):undefined,
   localAnchor:page=>element(page)?.parentElement||null,
   position:()=>{const index=currentIndex(),node=element(pages()[index]||{}),track=node?.closest('.splide__track,[data-radix-scroll-area-viewport]');return {index,x:scrollX,y:scrollY,columnY:verticalViewport()?.scrollTop,mode:node?.getAttribute('mode'),offset:track?node.getBoundingClientRect().top-track.getBoundingClientRect().top:null,...(kind==='pixiv'?{viewerX:pixivViewport(node)?.scrollLeft,viewerY:pixivViewport(node)?.scrollTop,direction:document.querySelector('.gtm-manga-viewer-change-direction [direction]')?.getAttribute('direction')}:{} )};},
   restore:position=>serial(async()=>{const p=pages()[position.index];if(p&&pageIdentity()===identity){await navigate(p);if(Number.isFinite(position.columnY))verticalViewport()?.scrollTo({top:position.columnY,behavior:'instant'});const node=element(p);if(kind==='pixiv'&&position.direction===document.querySelector('.gtm-manga-viewer-change-direction [direction]')?.getAttribute('direction')&&Number.isFinite(position.viewerX)&&Number.isFinite(position.viewerY))pixivViewport(node)?.scrollTo({left:position.viewerX,top:position.viewerY,behavior:'instant'});const track=node?.closest('.splide__track');if(kind==='comicwalker'&&position.mode==='vertical'&&node?.getAttribute('mode')==='vertical'&&track&&Number.isFinite(position.offset)){const delta=node.getBoundingClientRect().top-track.getBoundingClientRect().top-position.offset;if(Math.abs(delta)>.5)track.dispatchEvent(new WheelEvent('wheel',{deltaY:delta,bubbles:true,cancelable:true}));}scrollTo({left:position.x,top:position.y,behavior:'instant'});}}),
   locate:page=>serial(()=>navigate(page)),
   read:page=>serial(async()=>{if(pageIdentity()!==identity)throw Error('다른 회차로 이동했습니다. 새로고침을 눌러주세요.');const saved=cache.get(page.index);if(saved)return saved;const node=(page.imageSpread&&readyPage(page))||await navigate(page);if(kind==='pixiv'&&pixivPages){if(!fetchImage)throw Error('Pixiv 원본 이미지 읽기가 준비되지 않았습니다.');const source=pixivPages[page.index],data=await fetchImage(source.url);checkCancelled();if(pageIdentity()!==identity)throw Error('다른 작품으로 이동했습니다. 새로고침을 눌러주세요.');const image=new Image();try{image.src=data;await image.decode();if(image.naturalWidth!==source.width||image.naturalHeight!==source.height)throw Error('Pixiv 원본 이미지 크기가 목록과 일치하지 않습니다.');return remember(page.index,imageRecord(image,2400));}finally{image.src='';}}let record;try{record=imageRecord(node);}catch(error){if((kind==='pixiv'||page.imageSpread)&&node instanceof HTMLImageElement&&fetchImage){const url=node.currentSrc||node.src;const data=await fetchImage(url);checkCancelled();if(pageIdentity()!==identity)throw Error('다른 작품으로 이동했습니다. 새로고침을 눌러주세요.');const image=new Image();image.src=data;await image.decode();record=imageRecord(image);}else{if(!(node instanceof HTMLCanvasElement))throw error;record=await captureCanvas(node,capture,foreground);}}return remember(page.index,record);})
  };
 }
 globalThis.MangaReaders={usesMetadata:kind=>!!groupFor(kind)?.metadata,create,pageIdentity,placeholder,metadata,modes,groupFor,rootFor:mode=>groups.find(g=>g.id===mode)?.root};
})();
