const fs=require('fs'),path=require('path'),assert=require('assert/strict'),{chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');
(async()=>{const browser=await chromium.launch({channel:process.env.MANGA_BROWSER_CHANNEL||'chromium',headless:true});try{const page=await browser.newPage();await page.setContent('<canvas></canvas>');await page.addScriptTag({path:path.join(__dirname,'../extension/fonts.js')});const ids=['dialogue','narration','reflective','handwritten','stone','impact','kimdaegeon','shower','yeonsung','euljiro','anjunggeun','heejoy'];const files=Object.fromEntries(ids.map(id=>[id,fs.readFileSync(path.join(__dirname,'../extension/fonts',id+(['yeonsung','euljiro','anjunggeun','heejoy'].includes(id)?'.ttf':'.woff'))).toString('base64')]));const report=await page.evaluate(async files=>{
let requests=0;MangaFonts.setLoader(async id=>{requests++;if(!files[id])throw Error('offline fixture');return 'data:font/woff;base64,'+files[id];});await MangaFonts.ensure({target:'Korean',regions:Object.keys(files).map(fontChoice=>({fontChoice}))});const reports=[];
for(const id of Object.keys(files)){
 const effect=['impact','kimdaegeon','shower','euljiro','anjunggeun'].includes(id),text=id==='anjunggeun'?'우르르쾅쾅우르르쾅쾅쾅쾅':id==='heejoy'?'그때처음알았다그때처음알':effect?'ドカバキドカバキドカバキ':'あいうえおかきくけこさし',chars=[...text],cols=4,rows=3,c=document.createElement('canvas');c.width=208;c.height=160;const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,208,160);ctx.fillStyle='#111';ctx.font=`400 40px "MangaSchool_${id}"`;ctx.textAlign='center';ctx.textBaseline='middle';chars.forEach((ch,i)=>ctx.fillText(ch,8+i%cols*48+24,8+Math.floor(i/cols)*48+24));
 const r={id:1,type:effect?'effect':'text',text,translation:effect?'콰앙!':'그때는 아무것도 몰랐다.',fontStyle:{role:effect?'impact':'narration'},bbox:[0,0,208,160],box:[0,0,208,160]},result={target:'Korean',width:208,height:160,regions:[r]};
 await MangaFonts.analyze(result,c.toDataURL(),null,false);const chosen=MangaFonts.choice(r,'Korean');reports.push({source:id,chosen,evidence:r.sourceTypography});
 if(chosen!==(['dialogue','narration'].includes(id)?'reflective':id))throw Error(JSON.stringify(reports));
 const before=JSON.stringify(r.sourceTypography);await MangaFonts.analyze(result,'invalid',null,false);if(JSON.stringify(r.sourceTypography)!==before)throw Error('Cached original analyzed again');
 r.fontChoice='handwritten';if(MangaFonts.choice(r,'Korean')!=='handwritten')throw Error('Manual choice ignored');if(MangaFonts.choice(r,'Korean',true)!=='default')throw Error('Lightweight changed');delete r.fontChoice;r.text+='x';if(MangaFonts.choice(r,'Korean')!==(effect?'nanum-brush':'reflective'))throw Error('Stale shape reused');
}
// Same owned lettering on two different backgrounds must give the same
// evidence. Only the thickness of the source outline should change its ratio.
async function outlinedEffect(border,background){
 const w=220,h=90,c=document.createElement('canvas');c.width=w;c.height=h;
 const ctx=c.getContext('2d');ctx.fillStyle=background;ctx.fillRect(0,0,w,h);
 const runs=[];
 for(let y=18;y<72;y++)for(let x=22;x<210;x+=46){
  runs.push(y*w+x,26);
  ctx.fillStyle='#060606';ctx.fillRect(x,y,26,1);
  if(y>=18+border&&y<72-border){ctx.fillStyle='#2448a8';ctx.fillRect(x+border,y,26-border*2,1);}
 }
 const bbox=[0,0,w,h],r={id:1,text:'ドドドド',type:'effect',mode:'tooltip',translation:'두두두',bbox};
 const mask={id:r.id,sourceText:r.text,sourceTranslation:r.translation,sourceBox:bbox,translation:r.translation,
  scope:'sound-effect',proof:'instance-and-glyphs-v1',sourceEffectPaint:{fill:'#2448a8',stroke:'#060606'},
  runs,bounds:bbox,characterSize:54,maskPixels:runs.length/2*26};
 await MangaFonts.analyze({target:'Korean',width:w,height:h,regions:[r]},c.toDataURL(),null,false,{regions:[mask]});
 return r.sourceTypography;
}
const thin=await outlinedEffect(2,'white'),busy=await outlinedEffect(2,'#2448a8'),thick=await outlinedEffect(4,'white');
if(JSON.stringify(thin)!==JSON.stringify(busy)||Math.abs(thin.outlineRatio-4/54)>1e-6||Math.abs(thick.outlineRatio-8/54)>1e-6)throw Error('Source mask / outline width regression: '+JSON.stringify([thin,busy,thick]));
// Two isolated glyphs and a long extender on the same line. Compare the
// compact source strokes with the Korean glyph rendered at the chosen weight.
const repeatCanvas=document.createElement('canvas');repeatCanvas.width=430;repeatCanvas.height=110;
const repeatCtx=repeatCanvas.getContext('2d');repeatCtx.fillStyle='#ffffff';repeatCtx.fillRect(0,0,430,110);
repeatCtx.fillStyle='#ae2441';
for(const x of [22,127]){
 repeatCtx.beginPath();for(const [i,[dx,y]] of [[0,26],[28,28],[30,8],[39,28],[68,31],[48,87],[52,40],[11,37],[13,55]].entries()){
  if(i===0)repeatCtx.moveTo(x+dx,y);else repeatCtx.lineTo(x+dx,y);
 }
 repeatCtx.closePath();repeatCtx.fill();
}
repeatCtx.fillRect(220,54,195,5);
const box=[0,0,430,110],rr={id:7,type:'effect',mode:'tooltip',text:'カカーー',translation:'원래 소리',bbox:box};
const proof={id:7,sourceText:rr.text,sourceBox:box,sourceTranslation:rr.translation,translation:'우우우',proof:'instance-and-glyphs-v1',scope:'sound-effect',
 bounds:box,runs:[0,430*110],maskPixels:430*110,characterSize:80,sourceEffectPaint:{fill:'#ae2441',stroke:null}};
const pageResult={width:430,height:110,target:'Korean',regions:[rr]};
await MangaFonts.analyze(pageResult,repeatCanvas.toDataURL(),null,false,{regions:[proof]});
if(rr.sourceTypography.method!=='source-to-hangul'||!rr.sourceTypography.choice)throw Error('Repeated source lettering: '+JSON.stringify(rr.sourceTypography));
const active={...rr,restorationScope:proof.scope,restorationMask:proof,translation:proof.translation};
if(MangaFonts.choice(active,'Korean')!==rr.sourceTypography.choice||MangaFonts.sourceKey(active)===MangaFonts.sourceKey({...active,translation:'하하하'})||
 MangaFonts.sourceKey(active)===MangaFonts.sourceKey({...active,fontWeight:400}))throw Error('Repeated lettering cache ignored glyph or weight');
if(MangaFonts.choice({...active,fontChoice:'shower'},'Korean')!=='shower'||MangaFonts.choice(active,'Korean',true)!=='default')throw Error('Repeated lettering overrode explicit font or lightweight');
proof.translation='움찔';
await MangaFonts.analyze(pageResult,repeatCanvas.toDataURL(),null,false,{regions:[proof]});
// The limited fixture has no close face for these two syllables. It must
// discard the previous match and use the bundled sound-lettering fallback.
if(rr.sourceTypography.method!=='sound-lettering-fallback'||rr.sourceTypography.choice!=='kimdaegeon'||
 rr.sourceTypography.key!==MangaFonts.sourceKey({...active,translation:proof.translation})||rr.sourceTypography.key===MangaFonts.sourceKey(active))throw Error('Stale non-repeating lettering: '+JSON.stringify(rr.sourceTypography));
const count=requests;await MangaFonts.analyze({target:'Korean',regions:[{type:'text',fontStyle:{role:'narration'},text:'source',bbox:[0,0,30,30]}]},'invalid',null,true);if(requests!==count)throw Error('Lightweight loaded fonts');return reports;},files);assert.equal(report.length,12);console.log(JSON.stringify(report));}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1});
