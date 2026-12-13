const assert=require('node:assert/strict');
const {chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');
const path=require('node:path');
(async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  for(const file of ['polygon','render'])await page.addScriptTag({path:path.resolve(__dirname,'../extension/'+file+'.js')});
  const report=await page.evaluate(async()=>{
   const w=400,h=600,src=document.createElement('canvas');src.width=w;src.height=h;
   const ctx=src.getContext('2d');
   ctx.fillStyle='#fedcba';ctx.fillRect(0,0,w,h);
   const original=src.toDataURL();
   const bytes=[],word=n=>bytes.push(n&255,n>>>8&255,n>>>16&255,n>>>24&255);
   bytes.push(77,67,68,49);word(w);word(h);
   for(const [start,n] of [[100,1],[327*w-1,406],[w*h-3,3]]){
    word(start);word(n);
    ctx.fillStyle='#123456';
    for(let i=start;i<start+n;i++){bytes.push(18,52,86);ctx.fillRect(i%w,Math.floor(i/w),1,1);}
   }
   let hash=2166136261;for(const b of bytes)hash=Math.imul(hash^b,16777619);
   word(hash);
   const data=()=>'data:application/vnd.manga.cleaned-delta;base64,'+btoa(String.fromCharCode(...bytes));
   const full=src.toDataURL();
   let fallback=0;
   const paint=async cleaned=>{
    const canvas=document.createElement('canvas');
    const result={width:w,height:h,regions:[{id:1,type:'text',text:'日本語',translation:'대사',mode:'replace',bbox:[0,0,w,h],box:[90,30,280,135],fontSize:24}]};
    await MangaRender.render(canvas,result,original,cleaned);
    return canvas.toDataURL();
   };
   const loader=async()=>({delta:data(),fallback:async()=>{fallback++;return full;}});
   const expected=await paint(full),correct=(await paint(loader))===expected,first=fallback;
   bytes[22]^=1;
   return {correct,first,recovered:(await paint(loader))===expected,fallback,distinct:expected!==await paint(original)};
  });
  assert.deepEqual(report,{correct:true,first:0,recovered:true,fallback:1,distinct:true});
  console.log(report);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
