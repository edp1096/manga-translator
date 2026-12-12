// Identify possible spreads from original page borders. A match never changes
// the ZIP plan until the reader has explicitly saved the preview selection.
globalThis.MangaSpreads = (() => {
 const el=id=>document.getElementById('spread-'+id);
 function correlation(x,y,from,to,shift,gradient=false){
  let a=0,b=0,aa=0,bb=0,ab=0;
  if(gradient)to-=2;
  for(let i=from;i<to;i++){
   const j=i+shift;
   const u=gradient?x[i]-x[i+2]:x[i],v=gradient?y[j]-y[j+2]:y[j];
   a+=u;b+=v;aa+=u*u;bb+=v*v;ab+=u*v;
  }
  const n=to-from,va=aa-a*a/n,vb=bb-b*b/n;
  if(Math.min(va,vb)<n*22*22)return 0;
  return (ab-a*b/n)/Math.sqrt(va*vb);
 }
 function compare(a,b,dir){
  if(!a||!b||b.page!==a.page+1||a.width>=a.height||b.width>=b.height||
    Math.abs(a.width/a.height-b.width/b.height)>.10)return null;
  const side=dir==='ltr'?1:0;
  let best=null;
  for(const depth of [0,2]){
   const x=a.edges[depth+side],y=b.edges[depth+1-side];
   for(let shift=-5;shift<=5;shift++){
    const tone=correlation(x,y,5,715,shift);
    if(tone<.35)continue;
    const detail=correlation(x,y,5,715,shift,true);
    const score=.6*tone+.4*detail;
    if(score<(depth ? .62 : .48)||best&&score<=best.score)continue;
    let sections=0;
    for(let k=5;k<715;k+=71)if(correlation(x,y,k,k+71,shift)>.5)sections++;
    if(sections<2)continue;
    best={score,sections,recommended:!depth&&score>=.70&&sections>=4&&detail>=.35};
   }
  }
  return best;
 }
 const overlaps=(a,b)=>a.some(id=>b.includes(id));
 function candidates(pages,dir){
  const hits=[];
  for(let i=1;i<pages.length;i++){
   const a=pages[i-1],b=pages[i],match=compare(a,b,dir);
   if(match)hits.push({...match,a,b,pair:[a.sourceURL,b.sourceURL]});
  }
  for(const h of hits)if(hits.some(other=>h!==other&&overlaps(h.pair,other.pair)))h.recommended=false;
  return hits;
 }
 let session;
 function update(s){
  const selected=s.rows.filter(row=>row.check.checked);
  el('count').textContent='후보 '+s.rows.length+'쌍 · 선택 '+selected.length+'쌍';
  el('save').disabled=s.busy||!selected.length;
  el('recommend').disabled=s.busy||!s.rows.some(row=>row.recommended&&!row.check.disabled);
 }
 function select(s,row){
  if(row.check.checked)for(const other of s.rows){
   if(other!==row&&other.key===row.key&&overlaps(row.pair,other.pair))other.check.checked=false;
  }
  update(s);
 }
 async function request(s,path){
  const res=await fetch(s.host+'/api/library/spreads'+path,{
   headers:{Authorization:'Bearer '+s.auth},signal:AbortSignal.any([s.cancel.signal,AbortSignal.timeout(25000)]),redirect:'error'
  });
  if(!res.ok)throw Error(res.status===404?'묶음 미리보기를 지원하는 관리 앱과 저장 원본이 필요합니다.':'저장 원본 조회 실패 (HTTP '+res.status+')');
  return res;
 }
 function node(parent,tag,text){
  const child=document.createElement(tag);
  if(text!==undefined)child.textContent=text;
  parent.append(child);
  return child;
 }
 async function show(s,group,hit,key,saved){
  const article=node(group,'article'),label=node(article,'label'),check=node(label,'input');
  check.type='checkbox';check.disabled=true;
  const row={...hit,check,key,saved};
  const pairs=saved?.mode==='manual'?saved.pairs||[]:[];
  const already=pairs.some(p=>p[0]===hit.pair[0]&&p[1]===hit.pair[1]);
  const blocked=pairs.some(p=>overlaps(p,hit.pair));
  label.append(hit.a.page+'–'+hit.b.page+'쪽 · '+(already?'저장된 묶음':blocked?'기존 묶음과 겹침':hit.recommended?'추천':'확인 필요'));
  const figure=node(article,'figure');
  const order=s.dir==='ltr'?[hit.a,hit.b]:[hit.b,hit.a];
  const width=order.reduce((sum,p)=>sum+p.width/p.height,0);
  const images=order.map(p=>{
   const img=node(figure,'img');img.alt=p.page+'쪽';
   img.style.setProperty('--page-share',100*(p.width/p.height)/width+'%');
   return img;
  });
  try{
   await Promise.all(order.map(async(p,i)=>{
    const blob=await (await request(s,'/'+encodeURIComponent(p.id)+'?preview=1')).blob();
    s.cancel.signal.throwIfAborted();
    const uri=URL.createObjectURL(blob);s.blobs.push(uri);
    images[i].src=uri;await images[i].decode();
   }));
   figure.onclick=()=>{
    const zoom=figure.classList.toggle('zoom');
    if(zoom)figure.scrollLeft=images[0].offsetWidth-figure.clientWidth/2;
   };
   if(blocked||saved?.mode==='pairs')return;
   check.disabled=false;
   check.onchange=()=>select(s,row);
   s.rows.push(row);update(s);
  }catch(error){
   s.cancel.signal.throwIfAborted();
   figure.remove();label.append(' · 미리보기 불러오기 실패');
  }
 }
 async function scan(s){
  s.busy=true;update(s);
  el('direction').disabled=true;el('scan').disabled=true;
  let skipped=0,examined=0;
  const status=el('status');
  try{
   const cfg=await chrome.storage.local.get(['managementServer','server','token','target']);
   if(!cfg.token)throw Error('확장 연결을 확인하세요.');
   s.host=MangaServers.management({...cfg,server:cfg.server||'http://127.0.0.1:8793'});
   s.auth=cfg.token;
   for(const [i,url] of s.urls.entries()){
    const key='export-groups:'+url;
    const saved=(await chrome.storage.local.get(key))[key];
    s.cancel.signal.throwIfAborted();
    const heading=(i+1)+' / '+s.urls.length+'회차';
    status.textContent=heading+' · 저장 목록 확인 중';
    const params=new URLSearchParams({pageURL:url,target:cfg.target||'Korean'});
    const {pages,ambiguous}=await (await request(s,'?'+params)).json();
    s.cancel.signal.throwIfAborted();
    const group=node(el('items'),'section');
    node(group,'strong',heading+' · '+url);
    if(saved?.mode==='pairs'||saved?.mode==='manual'&&saved.pairs?.length&&saved.direction!==s.dir){
     node(group,'p','기존 묶음과 읽기 방향을 유지합니다. 변경은 해당 회차 패널에서 하세요.');continue;
    }
    if(pages.length<2){node(group,'p','저장된 페이지가 부족합니다.');skipped++;continue;}
    if(ambiguous)node(group,'p','같은 번호의 다른 원본이 있는 '+ambiguous+'장을 제외했습니다.');
   let next=0,done=0;
    async function read(){
     while(next<pages.length){
      const j=next++,page=pages[j];
      try{
       const info=await (await request(s,'/'+encodeURIComponent(page.id))).json();
       if(info.edges.length!==4)throw Error();
       const edges=info.edges.map(raw=>Uint8Array.from(atob(raw),ch=>ch.charCodeAt(0)));
       if(edges.some(a=>a.length!==720))throw Error();
       Object.assign(page,{width:info.width,height:info.height,edges});
      }catch(error){s.cancel.signal.throwIfAborted();pages[j]=null;skipped++;}
      s.cancel.signal.throwIfAborted();
      status.textContent=heading+' · 가장자리 검사 '+(++done)+' / '+pages.length+'장';
     }
    }
    await Promise.all([read(),read()]);
    s.cancel.signal.throwIfAborted();
    const hits=candidates(pages,s.dir);
    if(!hits.length)node(group,'p','연결 후보가 없습니다.');
    for(const hit of hits){
     s.cancel.signal.throwIfAborted();
     await show(s,group,hit,key,saved);
    }
    examined++;
   }
   status.textContent=examined+'회차 검사 완료 · 기존 묶음은 유지합니다. 그림을 클릭하면 경계를 확대합니다.'+(skipped?' · 읽기 누락 있음':'');
  }catch(error){
   if(s.cancel.signal.aborted)return;
   status.textContent=error.message;
  }finally{
   if(session===s){s.busy=false;el('direction').disabled=false;el('scan').disabled=false;update(s);}
  }
 }
 async function save(s){
  if(!s||s.busy)return;
  const selected=s.rows.filter(row=>row.check.checked);
  if(!selected.length)return;
  s.busy=true;update(s);
  try{
   const values={},stored=await chrome.storage.local.get([...new Set(selected.map(row=>row.key))]);
   for(const row of selected){
    if(JSON.stringify(row.saved)!==JSON.stringify(stored[row.key]))throw Error('묶음 설정이 변경됐습니다. 다시 검사하세요.');
    const options=values[row.key]??={mode:'manual',direction:s.dir,firstSingle:false,
     pairs:row.saved?.mode==='manual'?[...(row.saved.pairs||[])]:[]};
    if(options.pairs.some(p=>overlaps(p,row.pair)))throw Error('기존 묶음과 겹칩니다.');
    options.pairs.push(row.pair);
   }
   s.cancel.signal.throwIfAborted();
   await chrome.storage.local.set(values);
   if(session!==s)return;
   for(const row of s.rows)row.check.disabled=true;
   s.rows=[];el('status').textContent=Object.keys(values).length+'회차 · '+selected.length+'쌍 저장 완료. 회차별 ZIP 다운로드에 적용됩니다.';
  }catch(error){if(session===s)el('status').textContent=error.message;}
  finally{if(session===s){s.busy=false;update(s);if(!s.rows.length)el('count').textContent='';}}
 }
 function clear(){
  if(session){session.cancel.abort();session.blobs.forEach(url=>URL.revokeObjectURL(url));session=null;}
  el('items').replaceChildren();
  el('direction').disabled=el('scan').disabled=false;
  el('save').disabled=el('recommend').disabled=true;
  el('count').textContent='';
 }
 function open(urls){
  const dialog=el('dialog');
  const chapters=[...new Set(urls.map(url=>MangaReaders.pageIdentity(url)))];
  const reset=()=>{clear();el('status').textContent=chapters.length+'회차 · 읽기 방향을 확인하고 후보 검사를 누르세요.';};
  reset();
  el('direction').onchange=reset;
  el('scan').onclick=()=>{
   clear();
   session={urls:chapters,dir:el('direction').value,rows:[],blobs:[],cancel:new AbortController()};
   scan(session);
  };
  el('recommend').onclick=()=>{
   for(const row of session.rows)row.check.checked=row.recommended;
   update(session);
  };
  el('save').onclick=()=>save(session);
  el('close').onclick=()=>dialog.close();
  dialog.onclose=clear;
  dialog.showModal();
 }
 return {open,compare,candidates};
})();
