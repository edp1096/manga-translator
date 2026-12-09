const path=require('node:path');
const {chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');
(async()=>{
 const browser=await chromium.launch({channel:process.env.MANGA_BROWSER_CHANNEL||'chromium',headless:true});
 try{
  const page=await browser.newPage();
  for(const file of ['polygon.js','render.js'])await page.addScriptTag({path:path.resolve(__dirname,'../extension',file)});
  await page.evaluate(async()=>{
   const check=(value,message)=>{if(!value)throw Error(message);};
   const width=160,height=100,box=[80,20,100,60];
   const row={id:1,type:'text',mode:'replace',text:'？！',translation:'어떻게?!',bbox:box,box:[62,8,125,70],fontSize:16};
   const result={width,height,regions:[row]};
   for(const text of ['??',' ? ! ','！？','⁉','…','⋯','「！」','。']){
    for(const mode of ['replace','white','tooltip','restore']){
     const source={...result,regions:[{...row,text,mode}]};
     for(const light of [false,true]){
      const shown=MangaRender.presentation(source,'white',null,'restore',null,light,true);
      check(!shown.regions.length&&!MangaRender.tooltipRegions(shown).length,'Visible '+text+' in '+mode);
      check(shown.preservedRegions.length===1&&MangaRender.prepare(shown)===shown,'Duplicate protection');
      check(source.regions.length===1&&!source.preservedRegions,'Source modified');
     }
    }
   }
   for(const text of ['♡','♥','♪','♫♬','♡♪','♪！'])check(MangaRender.originalPunctuation({...row,text}),'Decorative symbol was translated: '+text);
   for(const text of ['ビクッ♡','ピロン♪','하아♥'])check(!MangaRender.originalPunctuation({...row,text}),'Lost decorated text '+text);
   for(const text of ['',' ','어?!','3!','あ…','ー','A?'])check(!MangaRender.originalPunctuation({...row,text}),'Lost text '+text);
   for(const flag of ['manual','textEdited','layoutOverride','displayOverride','manualRecognition'])
    check(!MangaRender.originalPunctuation({...row,[flag]:true}),'Lost explicit edit '+flag);
   check(MangaRender.originalPunctuation({...row,automaticForced:true,layoutOverride:true,displayOverride:true}),'Old forced restoration visible');
   check(MangaRender.prepare({...result,regions:[{...row,punctuationMismatch:{version:1}}]}).regions.length===0,'Legacy fallback visible');

   const source=document.createElement('canvas');source.width=width;source.height=height;
   const c=source.getContext('2d');c.fillStyle='white';c.fillRect(0,0,width,height);c.fillStyle='black';c.fillRect(80,20,20,40);
   const clean=document.createElement('canvas');clean.width=width;clean.height=height;const g=clean.getContext('2d');g.fillStyle='white';g.fillRect(0,0,width,height);
   const target=document.createElement('canvas');
   const pixels=()=>target.getContext('2d').getImageData(80,20,20,40).data;
   await MangaRender.render(target,result,source.toDataURL(),clean.toDataURL());check(pixels().every((v,i)=>v===(i%4===3?255:0)),'Source pixels changed');
   const peer={...row,id:2,text:'待って!',translation:'기다려!',bbox:[50,10,96,65],box:[1,4,65,65]};
   const mixed={...result,regions:[peer,row]};
   await MangaRender.render(target,mixed,source.toDataURL(),clean.toDataURL());check(pixels().every((v,i)=>v===(i%4===3?255:0)),'Neighbor erased punctuation');
   check(MangaRender.prepare(mixed).regions[0].translation==='기다려!','Lost adjacent dialogue');
   const manual={...peer,manual:true,displayOverride:true,mode:'white',whiteScope:'box',bbox:box,box:[74,15,110,65],translation:'A'};
   await MangaRender.render(target,{...result,regions:[row,manual]},source.toDataURL(),clean.toDataURL());check(pixels().some((v,i)=>i%4!==3&&v===255),'Explicit manual overlay blocked');
  });
  console.log('PASS punctuation-only original pixels, overlapping cleanup, all display modes, edit guards and mixed dialogue');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
