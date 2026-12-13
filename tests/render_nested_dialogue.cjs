const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');
(async()=>{
 const browser=await chromium.launch({channel:process.env.MANGA_BROWSER_CHANNEL||'chromium'});
 try{
  const page=await browser.newPage();
  await page.addScriptTag({path:path.resolve(__dirname,'../extension/render.js')});
  const results=await page.evaluate(()=>{
   const width=1416,height=2000,bbox=[280,254,349,440];
   const row=(id,text,translation,box,runs)=>({id,text,translation,bbox:box,box,type:'text',mode:'replace',fontSize:32,
    hitMask:{version:1,kind:'detector-text-region',sourceText:text,sourceBox:box,imageWidth:width,imageHeight:height,
     width:192,height:192,runs,pixels:runs.filter((_,i)=>i%2).reduce((a,b)=>a+b,0)}});
   const a=row(1,'吉野(36)','요시노 (36)',bbox,[5223,8]);
   const b=row(2,'301号室吉野の(36)','301호 요시노 (36)',[250,180,370,450],[5031,8,5223,8]);
   const count=(part,owner,light=false)=>MangaRender.presentation({width,height,regions:[part,owner]},'white',null,'tooltip',null,light).regions.length;
   const counts=[count(a,b),count(a,b,true),count({...a,manual:true},b),count(a,{...b,translation:'301호 요시노 (37)'}),
    count(a,{...b,hitMask:{...b.hitMask,runs:[5031,8,5415,8]}}),count(a,{...b,bbox:[800,180,920,450]})];
   const r={...a,mode:'tooltip',translation:'가나다',text:'アイウ',id:3,hitMask:null};
   const result={width,height,regions:[r]};
   const key=JSON.stringify(['source-ink-v3',3,r.text,bbox,null,null,width,height,[[3,bbox]]]);
   result.sourceWhites={3:{kind:'source-ink',key,box:[302,258,325,292]}};
   const runs=[4456,2,4648,8,4840,8,...Array.from({length:16},(_,i)=>[5029+i*192,11]).flat(),8104,7];
   function size(confidence,interior,light=false){
    const bubble={confidence,bbox:[258,233,365,460],runs,width:192,height:192,supports:[{type:'text',bbox,inside:1,interior,confidence:.84}]};
    const shown=MangaRender.presentation(result,'white',{width,height,bubbles:[bubble]},'tooltip',null,light).regions[0];
    return [shown.mode,MangaRender.textLayout(shown)?.fontSize,shown.whiteBackground?.kind];
   }
   return {counts,ok:size(.738,.943),low:size(.69,.943),edge:size(.738,.93),light:size(.738,.943,true)};
  });
  assert.deepEqual(results.counts,[1,1,2,2,2,2]);
  assert.equal(results.ok[2],'source-ink');
  assert.ok(results.ok[1]>=28&&results.low[1]<28&&results.edge[1]<28,JSON.stringify(results));
  assert.equal(results.light[0],'tooltip');
  console.log(results);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
