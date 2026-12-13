const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');
(async()=>{
 const browser=await chromium.launch({channel:process.env.MANGA_BROWSER_CHANNEL||'chromium'});
 try{
  const page=await browser.newPage();
  await page.addScriptTag({path:path.resolve(__dirname,'../extension/polygon.js')});
  await page.addScriptTag({path:path.resolve(__dirname,'../extension/render.js')});
  const report=await page.evaluate(async()=>{
   const row=(id,x,y,text=String(id))=>{
    const bbox=[x,y,x+28,y+30];
    return {id,type:'text',mode:'tooltip',text,translation:text,bbox,box:bbox,fontSize:12};
   };
   const regions=Array.from({length:14},(_,i)=>row(10+i,100+i%7*60+Math.floor(i/7)*6,150+Math.floor(i/7)*78-i%7*6));
   const result={width:1000,height:1400,regions};
   const cached={};
   for(const r of regions){
    const plan=MangaRender.forcePlan(result,r);
    cached[r.id]={key:plan.key,mask:plan.mask,box:plan.row.box,ref:{}};
   }
   const probe=async(data,geometry)=>{
    let calls=0,started=0;
    const forced=await MangaRender.forceRestore(data,'job',async()=>{calls++;throw Error('probe');},()=>true,()=>started++,geometry);
    return [calls,started,forced.failed,Object.keys(forced.saved).length];
   };
   const saved={...result,forcedRestorations:cached};
   const first=await probe(result),again=await probe(saved);
   const painted=MangaRender.forcePresentation(saved).regions.filter(r=>r.automaticForced).length;
   const bubble={width:1000,height:1400,bubbles:[{bbox:[95,140,135,190]}]};
   return {first,again,painted,protected:await probe(result,bubble),
    separate:await probe({...result,regions:[...regions,row(31,700,600,'30'),row(32,700,750,'301호')]}),
    single:await probe({...result,regions:regions.slice(0,7)})};
  });
  assert.deepEqual(report.first,[0,0,0,0]);
  assert.deepEqual(report.again,[0,0,0,14]);
  assert.equal(report.painted,0);
  assert.ok(report.protected[1]>=1);
  assert.equal(report.separate[1],2);
  assert.equal(report.single[1],7);
  console.log(report);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
