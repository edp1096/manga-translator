(() => {
 const allowed = new Set(['kakuyomu.jp','comic-walker.com','www.kadokawa.co.jp','store.kadokawa.co.jp','shonenjumpplus.com','tonarinoyj.jp','comic-days.com','www.sunday-webry.com','urasunday.com','manga-one.com','pocket.shonenmagazine.com','younganimal.com','comic-earthstar.com','manga-mee.jp','palcy.jp','www.manga-up.com','ynjn.jp','yanmaga.jp','ncode.syosetu.com','bigcomicbros.net','bigcomics.jp','www.shogakukan.co.jp','shogakukan-comic.jp','e-comi.shogakukan.co.jp','www.shueisha.co.jp','www.shonenjump.com','www.kodansha.co.jp','kc.kodansha.co.jp','www.hakusensha.co.jp','magazine.jp.square-enix.com','www.akitashoten.co.jp','www.shinchosha.co.jp']);
 // Generic roles remain dialogue vocabulary even when the source annotates them.
 const commonRoles=new Set(['先生','老師','師匠','師父','教官','院長','先生さま','シスター','神父','エージェント','生徒','隊長','団長','社長']);
 function lookupTerms(terms,corpus,known=new Set()){
  const unique=new Set();
  const add=term=>{if(term&&term.length>=2&&!known.has(term)&&!commonRoles.has(term)&&corpus.some(line=>line.includes(term)))unique.add(term);};
  for(const term of terms){
   const parts=term.split(/(?<=\p{Script=Han})[—―ー](?=\p{Script=Han})/u);
   for(const part of parts)add(part);
   for(const prefix of terms)if(prefix!==term&&term.startsWith(prefix)){
    const suffix=term.slice(prefix.length);
    if(corpus.some(line=>line.includes(suffix)&&!line.includes(term)))add(suffix);
   }
  }
  return [...unique];
 }
 // A disagreement in the work stays reviewable; repeated translations never win by vote.
 function libraryEntries(names,pages){
  const bySource=new Map(),blocked=new Set();
  function add(entry,weight){
   if(commonRoles.has(entry.source)||blocked.has(entry.source))return;
   const old=bySource.get(entry.source);
   if(old&&(old.translation!==entry.translation||(old.kind&&entry.kind&&old.kind!==entry.kind))){
    blocked.add(entry.source);bySource.delete(entry.source);return;
   }
   if(old){old.kind=old.kind||entry.kind;old.count+=weight;return;}
   bySource.set(entry.source,{...entry,count:weight});
  }
  for(const c of names){
   if(new Set(c.variants.map(v=>v.translation)).size!==1||new Set(c.variants.map(v=>v.reading).filter(Boolean)).size>1){blocked.add(c.source);continue;}
   if(c.chapters<2)continue;
   const v=c.variants.find(v=>v.reading)||c.variants[0];
   add({source:c.source,translation:v.translation,kind:v.reading?'':'person',reading:v.reading||'',reference:v.chapter},c.pages);
  }
  for(const {chapter,entries,coverLabels=[],groupLines=[]} of pages){
   const counted=new Set();
   for(let e of entries){
    if(e.kind==='organization'&&coverLabels.includes(e.source))continue;
    if(e.kind==='organization'&&e.source.endsWith('一味')&&!/(일당|패거리|일파|무리)$/u.test(e.translation)){
     const full=new Set();
     for(const [source,line] of groupLines){
      if(!source.includes(e.source))continue;
      const at=line.indexOf(e.translation);if(at<0)continue;
      const tail=line.slice(at+e.translation.length).match(/^\s*(일당|패거리|일파|무리)/u);
      if(tail)full.add(e.translation+tail[0]);
     }
     if(full.size!==1)continue;
     e={...e,translation:[...full][0]};
    }
    const key=JSON.stringify([e.kind,e.source,e.translation]);
    if(counted.has(key))continue;
    counted.add(key);add({...e,reference:chapter},1);
   }
  }
  const entries=[...bySource.values()].sort((a,b)=>b.count-a.count).map(({count,reference,...e})=>({
   ...e,kind:e.kind||'term',contextual:e.kind==='person',...(reference?.startsWith('https://')?{reference}:{})
  }));
  return {entries,ambiguous:blocked.size,conflicts:[...blocked]};
 }
 // Collect evidence by source spelling across saved pages. A title containing a
 // character's name is evidence for the title, not for the character's spelling.
 const entityEndings=[['一族','족'],['族','족'],['王国','왕국'],['騎士団','기사단'],['部隊','부대'],['山脈','산맥'],['村','마을'],['城','성'],['島','섬']];
 const labelText=s=>s.trim().replace(/^[『「“"']+|[』」”"'。.!?！？…]+$/gu,'').trim();
 function savedSpellings(source,lines){
  const variants=new Map(),ending=entityEndings.find(([ja])=>source.endsWith(ja))?.[1];
  for(const e of lines){
   let word='';
   if(labelText(e.original)===source)word=labelText(e.rendered);
   else if(ending){
    const matches=[...e.rendered.matchAll(new RegExp('[가-힣]{1,16}?'+ending+'(?=$|[^가-힣]|(?:이|가|을|를|은|는|의|에|으|과|와|도|만|으로|처럼|이라|에게|들))','gu'))];
    if(matches.length===1)word=matches[0][0];
   }
   if(word&&word.length<=60&&/[가-힣]/u.test(word)&&!variants.has(word))variants.set(word,{...e,translation:word});
  }
  return [...variants.values()];
 }
 function workEvidence(pages,title,pageURL,names=[]){
  const addressPattern=/(?:https?:\/\/|www\.)?[A-Za-z\d-]+(?:\.[A-Za-z\d-]+)*\.[a-z]{2,16}(?:\/[A-Za-z\d_/%.-]*)?/gu;
  const addressesInPrint=new Set();
  for(const page of pages)for(const {text} of page.lines||[]){
   for(const [address] of text.matchAll(addressPattern))addressesInPrint.add(address.toLowerCase());
  }
  function withoutWebAddresses(text){
   return text.replace(addressPattern,' ').replace(/[A-Za-z\d-]+,[a-z]{2,16}/gu,word=>
    addressesInPrint.has(word.replace(',','.').toLowerCase())?' ':word);
  }
  const titles=new Set();
  const addresses=new Set([pageURL,...pages.map(p=>p.chapter)]),labels=new Set([title,...pages.map(p=>p.title).filter(Boolean)]);
  for(const address of addresses){
   for(const part of new URL(address).pathname.split('/')){
    try{if(/[ぁ-ヿ㐀-鿿]/u.test(decodeURIComponent(part)))labels.add(decodeURIComponent(part));}catch{}
   }
  }
  for(const value of labels){
   const label=cleanTitle(value).replace(/[-\s]+raw(?:[-\s]+free)?$/iu,'').trim();
   if(label.length>=2&&label.length<=80)titles.add(label);
  }
  const terms=new Map();
  function record(source,role,line,page){
   if(source.length<2||source.length>60||commonRoles.has(source)||!/[\p{L}]/u.test(source))return;
   let e=terms.get(source);
   if(!e){e={source,role,pages:new Set(),chapters:new Set(),examples:new Map()};terms.set(source,e);}
   if(role==='title'||!e.role)e.role=role;
   e.pages.add(page.id);e.chapters.add(page.chapter);
   const key=line.text+'\n'+line.translation;
   if(!e.examples.has(key))e.examples.set(key,{original:line.text,rendered:line.translation,chapter:page.chapter});
  }
  for(const page of pages)for(const line of page.lines||[]){
   const text=withoutWebAddresses(line.text).trim(),label=text.replace(/^[『「]|[』」]$/gu,'');
   if(!text)continue;
   if(titles.has(label)){record(label,'title',line,page);continue;}
   if(/フィクション|無断転載|著作権|実在.{0,20}(人物|団体)|月刊.{0,15}(マガジン|No\.)|(?:copyright|all rights reserved)/iu.test(text))continue;
   const tokens=new Map();
   for(const m of text.matchAll(/[ァ-ヺ][ァ-ヺー]*(?:・[ァ-ヺ][ァ-ヺー]*)*(?:一族|部族|族|村|城|王国)?/gu))tokens.set(m[0],'');
   for(const m of text.matchAll(/[\p{Script=Han}々]{2,16}/gu))tokens.set(m[0],/(?:一族|族|王国|村|島|城|山脈|部隊|騎士団)$/u.test(m[0])?'named':'');
   for(const m of text.matchAll(/([\p{Script=Han}々ぁ-ゖ]{2,10}?)(?:さん|さま|ちゃん|くん)(?=[\s、。！？!?]|$)/gu))tokens.set(m[1],'');
   for(const m of text.matchAll(/\b[A-Z][a-zA-Z'-]{2,}(?: [A-Z][a-zA-Z'-]{2,})*\b/gu))tokens.set(m[0],'');
   for(const [token,role] of tokens)record(token,role,{...line,text},page);
  }
  const evidence=[];
  for(const t of terms.values()){
   if(t.pages.size<2)continue;
   const lines=[...t.examples.values()].sort((a,b)=>a.original.length-b.original.length);
   if(t.role!=='title'){
    const usage=lines.some(e=>{const rest=e.original.replace(t.source,'');return /[ぁ-ゖ]/u.test(rest)||/[a-z]{2}/u.test(rest)&&/\s/u.test(rest);});
    if(lines.length<2||!usage)continue;
   }
   // Retain both direct labels and sentence usage; diversify the publisher's
   // examples across translations and chapters before using more from one chapter.
   const examples=[],used=new Set(),chapters=new Set();
   for(const distinctChapter of [true,false]){
    for(const e of lines){
     if(examples.length===6)break;
     if(distinctChapter&&chapters.has(e.chapter)||used.has(e.rendered)||e.original.length>160||e.rendered.length>220)continue;
     used.add(e.rendered);chapters.add(e.chapter);examples.push(e);
    }
   }
   if(examples.length)evidence.push({source:t.source,role:t.role,pages:t.pages.size,chapters:t.chapters.size,examples,variants:savedSpellings(t.source,lines)});
  }
  for(const name of names){
   if(name.pages<2||commonRoles.has(name.source)||!name.variants.length)continue;
   const readings=[...new Set(name.variants.map(v=>v.reading).filter(Boolean))];
   let proof=evidence.find(p=>p.source===name.source);
   if(!proof){
    proof={source:name.source,role:'',chapters:name.chapters,pages:name.pages,examples:[],variants:[]};
    evidence.push(proof);
   }
   if(readings.length===1)proof.reading=readings[0];
   for(const v of name.variants){
    if(!proof.variants.some(other=>other.translation===v.translation))proof.variants.push(v);
    if(!proof.examples.some(other=>other.original===v.original&&other.rendered===v.rendered))proof.examples.unshift(v);
   }
  }
  return evidence.sort((a,b)=>Number(b.role==='title')-Number(a.role==='title')||b.chapters-a.chapters||b.pages-a.pages||a.source.localeCompare(b.source));
 }
 function workVerificationRow(p,id){
  return {id:String(id),term:p.source,reading:p.reading||(/^[ァ-ヺー]+$/u.test(p.source)?p.source:''),
   evidenceType:'저장된 동일 작품 원문과 번역이다. 오른쪽은 표기가 서로 다른 기존 번역이다.',
   entityCheck:'작중 특정 인물, 장소, 부족·단체, 이 작품 제목만 확정한다. 일반 호칭, 욕설, 동작, 출판 정보, 작가명은 uncertain.',
   role:p.role==='title'?'이 만화의 제목 전체. 뜻과 이름을 모두 살린다.':p.role==='named'?'특정 부족, 조직 또는 지명인지 판단한다.':'',
   observed:p.variants.slice(0,12).map(v=>v.translation),
   canonical:'기존 번역은 오역을 포함한다. 원문 합성어의 수식 관계와 고유명의 읽기를 확인하고 의미를 보존하는 한국어 표기를 선택하라. 다수결로 오역을 채택하거나 kanji를 답에 병기하지 않는다. 인명은 person, 고유 부족은 organization이다.',
   context:p.examples.slice(0,5).map(e=>(p.role==='title'?'作品名 ':'')+e.original+' → '+e.rendered)};

 }
 function workVerdict(proof,verdict){
  if(!verdict||verdict.status!=='confirmed'||!['person','place','organization','term'].includes(verdict.kind))return null;
  if(verdict.kind==='term'&&!proof.role)return null;
  if(['place','organization','person'].includes(verdict.kind)&&/(?:試験|試合|作戦|訓練)$/u.test(proof.source)&&/(?:시험|시합|경기|작전|훈련)$/u.test(verdict.korean||''))return null;
  const translation=verdict.korean?.trim();
  if(!translation||translation.length>60||!/[가-힣]/u.test(translation)||/[ぁ-ヿ㐀-鿿\r\n\t]/u.test(translation))return null;
  // A short substring in the middle of another Korean word is not an attestation.
  const spelling=translation.replace(/\s/gu,'');
  const hits=proof.examples.filter(e=>{
   const parts=e.rendered.split(translation);
   if(parts.slice(0,-1).some((part,i)=>!/[가-힣]$/u.test(part)&&(!/^[가-힣]/u.test(parts[i+1])||/^(?:에게|에서|으로|이라|라고|처럼|하고|까지|부터|이다|이야|입니다|이랑|랑|은|는|이|가|을|를|의|에|와|과|도|만|씨|님|짱|군|야|아)(?:$|[^가-힣])/u.test(parts[i+1]))))return true;
   return proof.role==='title'&&e.rendered.replace(/\s/gu,'')===spelling;
  });
  const attested=proof.variants.find(v=>v.translation.replace(/\s/gu,'')===spelling);
  if(proof.role==='title'&&!attested)return null;
  // A descriptive group name can have a sound target rendering that no old
  // line got entirely right. Require independent, similar, attested group forms.
  const ending=entityEndings.find(([ja])=>proof.source.endsWith(ja))?.[1];
  if(proof.role==='named'&&ending){
   const kind=['족','기사단','부대'].includes(ending)?'organization':'place';
   if(verdict.kind!==kind)return null;
  }
  const near=ending&&spelling.endsWith(ending)?proof.variants.filter(v=>{
   const word=v.translation.replace(/\s/gu,'');
   if(!word.endsWith(ending)||Math.min(word.length,spelling.length)<4)return false;
   const shorter=word.length<spelling.length?word:spelling,longer=word.length<spelling.length?spelling:word;
   if(longer.length===shorter.length)return [...longer].filter((c,i)=>c!==shorter[i]).length===1;
   return longer.length===shorter.length+1&&[...longer].some((_,i)=>longer.slice(0,i)+longer.slice(i+1)===shorter);
  }):[];
  if(!hits.length&&!attested&&new Set(near.map(v=>v.chapter)).size<2)return null;
  const example=attested||hits[0]||near[0];
  return {kind:proof.role==='title'?'term':verdict.kind,source:proof.source,translation,contextual:verdict.kind==='person',reference:example.chapter};
 }
 // Independently attested components can disambiguate several observed renderings
 // of a title or group. Only select a whole form actually used for that label.
 function alignWorkEntries(entries,evidence,saved=[]){
  const compact=v=>v.normalize('NFKC').replace(/\s+/gu,'');
  const proofs=new Map(evidence.map(p=>[p.source,p]));
  function distance(a,b){
   let prior=Array.from({length:b.length+1},(_,i)=>i);
   for(let i=0;i<a.length;i++){
    const next=[i+1];
    for(let j=0;j<b.length;j++)next.push(Math.min(prior[j+1]+1,next[j]+1,prior[j]+Number(a[i]!==b[j])));
    prior=next;
   }
   return prior[b.length];
  }
  return entries.map(e=>{
   const proof=proofs.get(e.source);
   if(!['title','named'].includes(proof?.role)||proof.variants.length<2)return e;
   const stems=[...saved,...entries].filter(root=>root.source!==e.source&&root.source?.length>=2&&e.source.includes(root.source)&&root.translation?.length>=2&&
    (saved.includes(root)||proofs.get(root.source)?.chapters>=2)).map(root=>compact(root.translation));
   const original=compact(e.translation);
   const missing=stems.filter(stem=>!original.includes(stem)&&proof.variants.some(v=>compact(v.translation).includes(stem)));
   if(!missing.length)return e;
   const supported=stems.filter(stem=>original.includes(stem)).concat(missing);
   const choices=new Map();
   for(const v of proof.variants){
    const label=compact(v.translation);
    if(supported.every(stem=>label.includes(stem))&&!choices.has(label))choices.set(label,v);
   }
   const ranked=[...choices].map(([label,v])=>({v,score:distance(original,label)})).sort((a,b)=>a.score-b.score);
   if(!ranked.length||ranked[0].score>Math.max(2,original.length/3)||ranked[0].score===ranked[1]?.score)return e;
   return {...e,translation:ranked[0].v.translation,reference:ranked[0].v.chapter};
  });
 }
 function workReview(proof){
  return proof.variants.length>1?{source:proof.source,kind:proof.role==='title'?'term':'person',pages:proof.pages,chapters:proof.chapters,variants:proof.variants}:null;
 }
 const searchable = text => String(text||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
 const cleanTitle = title => String(title||'').replace(/\s+(?:raw|raw free|chapter|episode|제?\s*\d+화|第\d+話)\b.*$/iu,'').split(/\s+[|｜]\s+/)[0].trim().slice(0,110);
 function official(value) {
  try {
   const url = new URL(value);
   if(url.protocol!=='https:'||url.username||url.password||url.port||!allowed.has(url.hostname))return null;
   url.hash='';
   for(const key of [...url.searchParams.keys()])if(key.startsWith('utm_'))url.searchParams.delete(key);
   return url;
  } catch { return null; }
 }
 function oneGlyphApart(a,b) {
  const first=[...a],second=[...b];
  return first.length>=2&&first.length===second.length&&first.filter((x,i)=>x!==second[i]).length===1;
 }
 function resultLinks() {
  return [...document.querySelectorAll('a[data-testid="result-title-a"], article h2 a, a.result__a')].slice(0,16).map(anchor=>{
   const href=new URL(anchor.href);
   return {url:href.searchParams.get('uddg')||href.href,title:anchor.textContent.trim()};
  });
 }
 function pageEvidence(terms,overview=false) {
  const trim=value=>value.replace(/\s+/gu,' ').trim();
  const root=document.querySelector('.widget-episodeBody, article, main')||document.body;
  const lines=[...root.querySelectorAll('p, h1, h2, h3, dt, dd, figcaption')].map(p=>trim(p.textContent)).filter(p=>p&&p.length<=420);
  const rubies=[...root.querySelectorAll('ruby')].map(node=>{
   const reading=trim(node.querySelector('rt')?.textContent||'');
   const copy=node.cloneNode(true);copy.querySelectorAll('rt,rp').forEach(part=>part.remove());
   return {term:trim(copy.textContent),reading};
  }).filter(r=>r.term.length>=2&&/^[ぁ-ヿー]+$/u.test(r.reading));
  if(overview){
   // Restrict unsupervised entity discovery to the publisher's description and cast.
   // A work page may also advertise unrelated series below that description.
   const sections=[...root.querySelectorAll('[itemprop="description"],[class*="synopsis" i],[class*="summary" i],[class*="character-list" i],.work-post-col02 .p1s1-list-h__box01__text')];
   const blocks=[];
   for(const head of root.querySelectorAll('h2,h3,h4,dt')){
    if(!/^(?:作品紹介|あらすじ|ストーリー|登場人物(?:紹介)?|キャラクター(?:紹介)?|あらすじ・作品紹介|synopsis|story|characters)$/iu.test(trim(head.textContent)))continue;
    for(let el=head.nextElementSibling;el&&blocks.length<36;el=el.nextElementSibling){
     if(el.matches('h2,h3,h4,dt,nav,aside,footer')||el.querySelector('h2,h3,h4'))break;
     blocks.push(el);
    }
   }
   const sample=new Set(),readings=[];
   const add=text=>{for(const part of trim(text).split(/(?<=[。！？])\s*/u))if(part.length>=2&&part.length<=350&&!/の作品(?:詳細|紹介)?ページ|の公式サイト|好評発売中/u.test(part))sample.add(part);};
   add(document.querySelector('meta[property="og:description"]')?.content||document.querySelector('meta[name="description"]')?.content||'');
   for(const el of [...sections,...blocks].slice(0,48)){
    if(el.closest('nav,aside,footer'))continue;
    const paragraphs=el.querySelectorAll('p,li,dt,dd,figcaption');
    for(const item of paragraphs.length?paragraphs:[el]){
     if(item.closest('nav,aside,footer')||item.matches(':has(p,li,dt,dd,figcaption)'))continue;
     const copy=item.cloneNode(true);copy.querySelectorAll('rt,rp,script,style').forEach(node=>node.remove());
     add(copy.textContent);
    }
    for(const node of el.querySelectorAll('ruby')){
     const copy=node.cloneNode(true),reading=trim(copy.querySelector('rt')?.textContent||'');
     copy.querySelectorAll('rt,rp').forEach(n=>n.remove());
     const term=trim(copy.textContent);
     if(term&&/^[ぁ-ヿー]+$/u.test(reading))readings.push({term,reading});
    }
   }
   return {title:[document.querySelector('meta[property="og:title"]')?.content,document.title,document.querySelector('h1')?.textContent].filter(Boolean).join(' ｜ ').slice(0,550),
    lines:[...sample].slice(0,36),rubies:readings.slice(0,80)};
  }
  const meta=document.querySelector('meta[property="og:title"]')?.content||'';
  return {title:[document.title,meta,document.querySelector('h1')?.textContent||''].join(' ').slice(0,550),rubies:rubies.slice(0,300),
   lines:lines.filter(line=>terms.some(term=>line.includes(term))||rubies.some(row=>terms.some(term=>term.includes(row.term))&&line.includes(row.term))).slice(0,100)};
 }
 async function navigate(tab,url,fn,args=[],search=false) {
  await chrome.tabs.update(tab,{url});
  const until=Date.now()+10500;
  do {
   await new Promise(resolve=>setTimeout(resolve,380));
   const state=await chrome.tabs.get(tab);
   if(state.status!=='complete')continue;
   const current=new URL(state.url);
   const samePage=(a,b)=>a&&b&&a.origin===b.origin&&a.pathname.replace(/\/$/,'')===b.pathname.replace(/\/$/,'')&&a.search===b.search;
   if(search?current.origin!=='https://duckduckgo.com'||current.searchParams.get('q')!==new URL(url).searchParams.get('q'):!samePage(official(current),official(url)))continue;
   try {
    const data=(await chrome.scripting.executeScript({target:{tabId:tab,frameIds:[0]},func:fn,args}))[0]?.result;
    if(data&&(!search||data.length))return data;
   } catch {}
  }while(Date.now()<until);
  return null;
 }
 function records(doc,url,terms,corpus,known,overview=false) {
  const out=[];
  function add(term,reading,alias) {
   if(known.has(term)||commonRoles.has(term)||out.some(x=>x.term===term))return;
   const useful=doc.lines.filter(line=>line.includes(term));
   const address=line=>line.includes(term+'くん')||line.includes(term+'さん')||line.includes(term+'君')||/名前|名付|呼び名/.test(line);
   useful.sort((a,b)=>Number(address(b))-Number(address(a)));
   if(!useful.length)return;
   out.push({term,reading,reference:url,context:[...new Set(useful)].slice(0,4).map(line=>line.slice(0,170)),...(alias?{alias}:{})});
  }
  for(const term of terms) {
   const exact=doc.rubies.filter(row=>row.term===term||(term.includes(row.term)&&/[—―・ー（）「」]/u.test(term)&&corpus.some(line=>line.includes(row.term))));
   for(const item of exact)if(!exact.some(other=>other.term===item.term&&other.reading!==item.reading))add(item.term,item.reading);
   if(!exact.length&&(overview&&doc.lines.some(line=>line.includes(term))||doc.lines.filter(line=>line.includes(term)).length>=2||(doc.title.includes(term)&&doc.lines.some(line=>line.includes(term))))){
    add(term,/^[ぁ-ゖァ-ヺー]+$/u.test(term)?term:'');
   }
   // A spelling difference is eligible only if the canonical term is present
   // elsewhere in this chapter and its official reading is unambiguous.
   const close=doc.rubies.filter(r=>oneGlyphApart(r.term,term)&&corpus.some(line=>line.includes(r.term)));
   if(!exact.length&&new Set(close.map(x=>x.term+'\0'+x.reading)).size===1)add(close[0].term,close[0].reading,term);
  }
  return out;
 }
 // Compare a publisher's kana subtitle against a romanized reader title.
 const kanaRomaji=new Map();
 for(const row of ['アイウエオ a i u e o','カキクケコ ka ki ku ke ko','ガギグゲゴ ga gi gu ge go',
  'サシスセソ sa shi su se so','ザジズゼゾ za ji zu ze zo','タチツテト ta chi tsu te to',
  'ダヂヅデド da ji zu de do','ナニヌネノ na ni nu ne no','ハヒフヘホ ha hi fu he ho',
  'バビブベボ ba bi bu be bo','パピプペポ pa pi pu pe po','マミムメモ ma mi mu me mo',
  'ヤユヨ ya yu yo','ラリルレロ ra ri ru re ro','ワヲンヴ wa wo n vu','ァィゥェォ a i u e o']){
  const [chars,...sounds]=row.split(' ');[...chars].forEach((ch,i)=>kanaRomaji.set(ch,sounds[i]));
 }
 function kanaTitle(word){
  let out='',double=false;
  for(const ch of word.normalize('NFKC').replace(/[ぁ-ゖ]/gu,c=>String.fromCodePoint(c.codePointAt(0)+96))){
   if(ch==='ッ'){double=true;continue;}
   if(ch==='ー'){out+=/[aeiou]$/.test(out)?out.slice(-1):'';continue;}
   if('ャュョ'.includes(ch)&&out.endsWith('i')){
    out=out.slice(0,-1)+(/(?:sh|ch|j)i$/.test(out)?'':'y')+({ャ:'a',ュ:'u',ョ:'o'})[ch];continue;
   }
   const sound=kanaRomaji.get(ch);if(!sound)return '';
   out+=(double?sound[0]:'')+sound;double=false;
  }
  return out;
 }
 // A romanized reader title can yield mixed kana/kanji while the publisher prints
 // a kanji title and a kana subtitle. Require the main title in the chapter as well.
 function matchesWork(label,titles,corpus){
  const key=searchable(label);
  if(titles.some(title=>key.includes(searchable(title))))return true;
  const latin=titles.flatMap(t=>t.split(/[－—―|｜-]/u)).filter(t=>/^[a-z][a-z\s']+$/iu.test(t.trim())).map(searchable);
  if(latin.length&&(label.match(/[ァ-ヺー]{3,}/gu)||[]).some(k=>latin.includes(kanaTitle(k))))return true;
  const work=label.match(/『([^』]+)』/u)?.[1]||label.split(/[|｜]/u)[0];
  const [main,subtitle]=work.trim().split(/\s*[－—―-]\s*/u);
  if(!subtitle||[...main].length<3||!corpus.some(line=>line.includes(main)))return false;
  return titles.some(title=>(title.match(/[ァ-ヺー]{3,}/gu)||[]).some(kana=>subtitle.includes(kana)));
 }
 async function discover({title,originalTitle,corpus,known,terms,source}) {
  const evidence=new Map();
  const titleKey=searchable(title);
  const titles=[title,originalTitle].filter(t=>t&&searchable(t).length>=3);
  if(titleKey.length<3)throw Error('검색에 사용할 작품명을 입력하세요.');
  const windowTab=await chrome.tabs.create({url:'about:blank',active:false});
  try {
   if(source) {
    const url=official(source);
    if(!url)throw Error('지원하는 원작·출판사 페이지 주소를 입력하세요.');
    const doc=await navigate(windowTab.id,url.href,pageEvidence,[terms]);
    if(!doc||!matchesWork(doc.title,titles,corpus))throw Error('출처에서 현재 작품명을 확인하지 못했습니다. 원작 제목을 확인하세요.');
    for(const row of records(doc,url.href,terms,corpus,known))evidence.set(row.term,row);
   }else {
    const visited=new Set();
    for(const term of terms.slice(0,5)){
     if(evidence.has(term))continue;
     const query='https://duckduckgo.com/?q='+encodeURIComponent(title+' '+term);
     const links=await navigate(windowTab.id,query,resultLinks,[],true);
     if(!links)break;
     const references=links.map(link=>({url:official(link.url),title:link.title})).filter(link=>link.url&&!visited.has(link.url.href)&&matchesWork(link.title,titles,corpus));
     references.sort((a,b)=>Number(/\/episodes?\//.test(b.url.pathname))-Number(/\/episodes?\//.test(a.url.pathname)));
     for(const {url} of references.slice(0,2)){
      if(visited.has(url.href))continue;
      visited.add(url.href);
      const doc=await navigate(windowTab.id,url.href,pageEvidence,[terms]);
      if(!doc||!matchesWork(doc.title,titles,corpus))continue;
      for(const row of records(doc,url.href,terms,corpus,known))if(!evidence.has(row.term))evidence.set(row.term,row);
      if(evidence.has(term)||evidence.size>=10)break;
     }
     if(evidence.size>=10)break;
    }
   }
  }finally { await chrome.tabs.remove(windowTab.id).catch(()=>{}); }
  return [...evidence.values()].slice(0,10);
 }
 // Title-only discovery has no manga dialogue to disambiguate a sequel or
 // spin-off. Match a complete title, quoted title, or explicitly printed reading.
 function publisherTitle(label,titles){
  const parts=text=>[...text.split(/[|｜]/u),...Array.from(text.matchAll(/[『「]([^』」]+)[』」]/gu),m=>m[1])].map(s=>s.trim()).filter(Boolean);
  const wanted=titles.flatMap(parts),labels=parts(label);
  const keys=new Set(wanted.map(searchable).filter(Boolean));
  if(labels.some(s=>keys.has(searchable(s))))return true;
  const latin=new Set(wanted.flatMap(t=>t.split(/[－—―-]/u)).map(t=>t.trim()).filter(t=>/^[a-z][a-z ']+$/iu.test(t)).map(searchable));
  return labels.some(t=>t.split(/[－—―-]/u).some(part=>/^[ァ-ヺー]+$/u.test(part.trim())&&latin.has(kanaTitle(part.trim()))));
 }
 // A reversible search hint for romanized reader titles. The publisher must
 // independently match that reading before its character list is used.
 function romanTitleKana(text){
  const word=searchable(text);if(!/^[a-z]{4,80}$/u.test(word))return '';
  const syllables=new Map([...kanaRomaji].filter(([ch])=>!'ァィゥェォヂヅヲ'.includes(ch)).map(([k,v])=>[v,k]));
  for(const [prefix,base] of Object.entries({ky:'キ',gy:'ギ',sh:'シ',ch:'チ',j:'ジ',ny:'ニ',hy:'ヒ',by:'ビ',py:'ピ',my:'ミ',ry:'リ'}))
   for(const [vowel,small] of Object.entries({a:'ャ',u:'ュ',o:'ョ'}))syllables.set(prefix+vowel,base+small);
  let kana='';
  for(let i=0;i<word.length;){
   const c=word[i],next=word[i+1]||'';
   if(c==='n'&&(!next||!/[aeiouy]/.test(next))){kana+='ン';i++;continue;}
   if(c===next&&!/[aeiou]/.test(c)){kana+='ッ';i++;continue;}
   const part=[3,2,1].map(n=>word.slice(i,i+n)).find(key=>syllables.has(key));
   if(!part)return '';kana+=syllables.get(part);i+=part.length;
  }
  return kana;
 }
 // Read a catalogue link only when its title identifies a unique work. The
 // catalogue supplies navigation; name evidence must still come from a publisher.
 async function titleReferences(title){
  let titles=[title],raw=null;
  const url=new URL('https://api.mangadex.org/manga');url.search=new URLSearchParams({title,limit:'8'});
  try{
   const response=await fetch(url,{signal:AbortSignal.timeout(4500),credentials:'omit'});
   if(response.ok){
    const {data}=await response.json();
    const matches=data.map(({attributes:a})=>({titles:[a.title,...a.altTitles].flatMap(t=>Object.values(t)),raw:official(a.links?.raw)}))
     .filter(row=>row.titles.some(t=>searchable(t)===searchable(title)));
    if(matches.length===1){titles=[title,...matches[0].titles.filter(t=>/[ぁ-ヿ㐀-鿿]/u.test(t))];raw=matches[0].raw;}
   }
  }catch{}
  const refs=[];
  if(!raw||['bigcomics.jp','bigcomicbros.net','www.shogakukan.co.jp','shogakukan-comic.jp'].includes(raw.hostname)){
   const japanese=titles.flatMap(t=>t.match(/[ァ-ヺー]{3,}|[㐀-鿿]{2,}/gu)||[]).sort((a,b)=>b.length-a.length);
   const key=japanese[0]||title.split(/[－—―|｜-]/u).map(romanTitleKana).find(Boolean);
   if(key)try{
    const index=new URL('https://bigcomicbros.net/wp-json/wp/v2/search');
    index.search=new URLSearchParams({search:key,subtype:'work',per_page:'8'});
    const res=await fetch(index,{signal:AbortSignal.timeout(4500),credentials:'omit'});
    if(res.ok){
     const rows=await res.json(),matches=rows.filter(row=>matchesWork(row.title,titles,[]));
     // Some publisher indexes return phonetic slugs as titles. Verify the
     // actual work page, even when the index label cannot identify it.
     for(const row of matches.length?matches.slice(0,2):rows.slice(0,2)){
      const link=official(row.url);if(link)refs.push(link);
     }
    }
   }catch{}
  }
  if(raw)refs.push(raw);
  return {refs,titles};
 }
 // Start a new dictionary from a work title, before any OCR or translation exists.
 async function discoverFromTitle({title,pageURL,source,known,extractTerms}){
  if(!searchable(title))throw Error('검색할 작품명을 입력하세요.');
  const tab=await chrome.tabs.create({url:'about:blank',active:false}),visited=new Set(),evidence=new Map();
  let matched=false,searchUnavailable=false,titles=[title];
  async function check(url){
   if(!url||visited.has(url.href))return;
   visited.add(url.href);
   const doc=await navigate(tab.id,url.href,pageEvidence,[[],true]);
   if(!doc||!publisherTitle(doc.title,titles))return;
   matched=true;
   const lines=doc.lines.filter(line=>new TextEncoder().encode(line).length<=420);
   if(!lines.length)return;
   const suggested=await extractTerms(lines);
   const terms=lookupTerms([...new Set([...doc.rubies.map(r=>r.term),...suggested])],lines,known);
   for(const row of records({...doc,lines},url.href,terms,lines,known,true)){
    if(!evidence.has(row.term))evidence.set(row.term,row);
   }
  }
  try{
   if(source){
    const url=official(source);if(!url)throw Error('지원하는 원작·출판사 페이지 주소를 입력하세요.');
    await check(url);
   }else{
    await check(official(pageURL));
    if(!evidence.size){
     const query='https://duckduckgo.com/?q='+encodeURIComponent(title+' 漫画 作品紹介 登場人物');
     const links=await navigate(tab.id,query,resultLinks,[],true);
     searchUnavailable=!links;
     const refs=(links||[]).map(link=>official(link.url)).filter(Boolean);
     for(const url of [...new Map(refs.map(u=>[u.href,u])).values()].slice(0,4)){
      await check(url);if(evidence.size>=10)break;
     }
     if(!evidence.size){
      const catalogue=await titleReferences(title);titles=catalogue.titles;
      for(const url of catalogue.refs){await check(url);if(evidence.size)break;}
     }
    }
   }
  }finally{await chrome.tabs.remove(tab.id).catch(()=>{});}
  const warning=evidence.size?'':searchUnavailable?'DuckDuckGo 검색 결과를 읽을 수 없습니다. 원작·출판사 주소를 입력해 다시 시도할 수 있습니다.':matched?'현재 작품의 공식 소개에서 확인할 명칭을 찾지 못했습니다.':'현재 작품과 일치하는 공식 출처를 찾지 못했습니다.';
  return {evidence:[...evidence.values()].slice(0,10),warning};
 }
 globalThis.MangaGlossary={alignWorkEntries,workVerificationRow,workEvidence,workVerdict,workReview,discover,discoverFromTitle,publisherTitle,cleanTitle,lookupTerms,libraryEntries};
})();
