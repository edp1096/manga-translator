const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');

(async()=>{
 const browser=await chromium.launch({channel:process.env.MANGA_BROWSER_CHANNEL||'chromium',headless:true});
 try{
  const page=await browser.newPage();
  for(const name of ['rotation','render'])await page.addScriptTag({path:path.join(__dirname,'../extension',name+'.js')});
  const answers=await page.evaluate(async()=>{
   const width=320,height=144,geometry={version:3,width,height,bubbles:[]};
   const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
   const blank=canvas.toDataURL();
   function sound(id,bbox){
    const text=id?'ガガ':'ドン',translation=id?'쾅':'쿵';
    const hitMask={version:1,kind:'detector-text-region',width,height,imageWidth:width,imageHeight:height,
     sourceBox:bbox,sourceText:text,runs:[(bbox[1]+2)*width+bbox[0]+2,1]};
    return {id,bbox,box:bbox,text,translation,hitMask,mode:'tooltip',type:'effect'};
   }
   const a=sound(0,[20,24,170,108]),b=sound(1,[135,24,285,108]);
   const p=[23,28],q=[281,104];
   function present(first=a,second=b,firstDot=p,secondDot=q){
    const regions=[first,second],meta=regions.map((r,i)=>{
     const [x,y]=i?secondDot:firstDot;
     return {id:r.id,sourceText:r.text,sourceBox:r.bbox,sourceTranslation:r.translation,translation:r.translation,
      proof:'instance-and-glyphs-v1',scope:'sound-effect',characterSize:54,maskPixels:1,bounds:[x,y,x+1,y+1],runs:[0,1],
      sourceEffectPaint:{fill:'#ffffff',stroke:'#000000'}};
    });
    return MangaRender.presentation({width,height,regions},'auto',geometry,'restore',{version:1,width,height,regions:meta});
   }
   const visible=r=>r.regions.filter(x=>x.restorationScope==='sound-effect').length;
   async function pixels(shown,r){
    await MangaRender.render(canvas,{...shown,regions:[r]},blank,blank,blank);
    return canvas.getContext('2d').getImageData(0,0,width,height).data;
   }
   const firstStroke=async(shown,i)=>{
    const pix=await pixels(shown,shown.regions[i]);
    for(let n=0;n<width*height;n++)if(pix[n*4+3]>160&&pix[n*4]<16)return [n%width,Math.floor(n/width)];
    throw Error('The reference rendering contains no black outline');
   };
   // A neighboring detector can claim a complete component of the same
   // diagonal inscription. The precise source mask owns only this component.
   const box=[48,30,208,105],row=sound(4,box),runs=[],grid=[];
   for(let y=34;y<99;y++){
    let x=51;
    while(x<199){
     const on=x=>Math.abs(y-(42+(x-52)*.28))<10;
     if(!on(x)){x++;continue;}
     const start=x;while(x<199&&on(x))x++;
     runs.push((y-box[1])*160+start-box[0],x-start);grid.push(y*width+start,x-start);
    }
   }
   const mask={id:row.id,scope:'sound-effect',sourceBox:box,sourceText:row.text,sourceTranslation:row.translation,
    translation:'쿠우웅',proof:'instance-and-glyphs-v1',bounds:box,runs,maskPixels:runs.filter((_,i)=>i%2).reduce((a,b)=>a+b,0),
    characterSize:58,sourceEffectPaint:{fill:'#eedd22',stroke:'#101010'}};
   const peer=sound(5,[40,18,240,115]);peer.hitMask.runs=[19*width+45,10,...grid];
   const fitted=(r,neighbors=[])=>MangaRender.presentation({width,height,regions:[r,...neighbors]},'auto',geometry,'restore',{version:1,width,height,regions:[mask]}).regions[0];
   const shared=fitted(row,[peer]),alone=fitted(row),angle=MangaRotation.angle(shared);
   // The stripe is 20 source pixels tall. The overlapping detector must
   // allow the same lettering as the isolated stripe, at its source scale.
   if(Math.abs(angle-15.6)>2||shared.fontSize<16||shared.fontSize!==alone.fontSize)throw Error('Diagonal sound was lost or squeezed: '+angle+' / '+shared.fontSize+' / '+alone.fontSize);
   if(MangaRotation.angle(fitted({...row,rotation:0}))!==0)throw Error('Explicit zero sound rotation lost');
   const narrow=sound(8,[75,25,94,64]),margin=[63,13,106,76],stripes=[];
   for(let y=29;y<61;y++)stripes.push((y-margin[1])*43+80-margin[0],9);
   const narrowMask={...mask,id:narrow.id,sourceText:narrow.text,sourceBox:narrow.bbox,sourceTranslation:narrow.translation,
    translation:'챙',bounds:margin,runs:stripes,maskPixels:32*9,characterSize:18};
   const short=MangaRender.presentation({width,height,regions:[narrow]},'auto',geometry,'restore',
    {version:1,width,height,regions:[narrowMask]}).regions[0];
   if(short.mode!=='restore'||short.fontSize<16||short.fontSize>20)throw Error('Narrow source column lost the source glyph size: '+short.fontSize);
   const base=present(),stroke=await firstStroke(base,0);
   const padding=present(a,b,p,[a.bbox[0]+4,a.bbox[1]+4]);
   const outline=present(a,b,p,stroke);
   const reverse=present(b,a,stroke,p);
   const relocated=await pixels(reverse,reverse.regions[1]);
   const reverseClear=!relocated[(stroke[1]*width+stroke[0])*4+3];
   const rotatedA={...a,rotation:24},rotated=present(rotatedA,b);
   const rotatedOutline=present(rotatedA,b,p,await firstStroke(rotated,0));
   const samePosition=present(a,sound(1,a.bbox));
   let letteringOverlap=false;
   if(visible(samePosition)===2){
    const one=await pixels(samePosition,samePosition.regions[0]),two=await pixels(samePosition,samePosition.regions[1]);
    for(let i=3;i<one.length;i+=4)if(one[i]&&two[i])letteringOverlap=true;
   }
   const fixed=present({...a,type:'text',mode:'white',manual:true},b,p,[a.bbox[0]+4,a.bbox[1]+4]);
   return {overlappingBoxes:visible(base),padding:visible(padding),outline:visible(outline),reverse:visible(reverse),reverseClear,
    sharedRestoration:visible(present(a,b,p,p)),rotated:visible(rotated),rotatedOutline:visible(rotatedOutline),
    firstKept:samePosition.regions[0].mode==='restore',letteringOverlap,fixed:visible(fixed)};
  });
  assert.deepEqual(answers,{overlappingBoxes:2,padding:2,outline:1,reverse:2,reverseClear:true,sharedRestoration:1,
   rotated:2,rotatedOutline:1,firstKept:true,letteringOverlap:false,fixed:0});
  console.log(JSON.stringify(answers));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
