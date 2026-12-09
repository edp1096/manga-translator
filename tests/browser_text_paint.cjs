const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium}=require(process.env.MANGA_PLAYWRIGHT||'playwright');
(async()=>{const b=await chromium.launch({channel:process.env.MANGA_BROWSER_CHANNEL||'chromium',headless:true});try{const p=await b.newPage();await p.setContent('<canvas id="out"></canvas>');for(const f of ['fonts.js','render.js'])await p.addScriptTag({path:path.resolve(__dirname,'../extension',f)});
const report=await p.evaluate(async()=>{
 const check=(v,m)=>{if(!v)throw Error(m);},samples=c=>Array(256).fill(c),r={id:1,type:'text',manual:true,mode:'replace',bbox:[10,10,170,160],box:[10,10,170,160],fontSize:36,text:'原文',translation:'읽기 쉬운 글자',color:'#111111'};
 check(MangaRender.resolvePaint(r,samples([255,255,255])).stroke===null,'White paper outline');check(MangaRender.resolvePaint(r,samples([0,0,0])).fill==='#ffffff','Dark paper text');check(MangaRender.resolvePaint(r,samples([0,0,0])).stroke==='#111111','Dark outline');check(MangaRender.resolvePaint(r,[...Array(128).fill([0,0,0]),...Array(128).fill([255,255,255])]).stroke,'Texture contrast');check(MangaRender.resolvePaint({...r,color:'#aa0000'},samples([255,255,255])).fill==='#aa0000','Legible source accent');check(MangaRender.resolvePaint({...r,color:'#ffff00'},samples([255,255,255])).fill==='#111111','Illegible accent');check(MangaRender.resolvePaint(r,samples([0,0,0]),true).fill==='#111111','Light analyzed background');
 const manual={fill:'#ffffff',stroke:'#112244',width:5};check(MangaRender.resolvePaint({...r,textPaint:manual},samples([255,255,255]),true).stroke==='#112244','Manual/light override');check(MangaRender.resolvePaint({...r,textPaint:{...manual,width:99}},samples([255,255,255])).fill==='#111111','Invalid override');
 const sound={mode:'restore',restorationScope:'sound-effect'};
 const soundPaint=(fill,stroke,extra={})=>MangaRender.resolvePaint({...sound,...extra,restorationMask:{sourceEffectPaint:{fill,stroke}}},null);
 check(soundPaint('#050303',null).stroke==='#ffffff','Black SFX missing white rim');
 check(soundPaint('#070707','#0a0a0a').stroke==='#ffffff','Indistinguishable black rim');
 check(soundPaint('#3351a6','#080606').stroke==='#080606','Source colored lettering changed');
 check(soundPaint('#1c0303',null).stroke===null,'Dark colored ink changed');
 check(soundPaint('#040404','#f0cb75').stroke==='#f0cb75','Distinct colored outline changed');
 check(soundPaint('#050303',null,{outlineChoice:'none'}).stroke===null,'No-outline override ignored');
 check(soundPaint('#050303',null,{textPaint:manual}).stroke==='#112244','Manual SFX paint ignored');
 const pale={...sound,mode:'restore',box:[0,0,86,110],fontSize:84,translation:'슉',backgroundColor:'#ffffff',
  restorationMask:{sourceEffectPaint:{fill:'#fbfbfb',stroke:null}}};
 const white=samples([255,255,255]),dark=samples([18,18,18]);
 const paint=(region,pixels)=>MangaRender.resolvePaint(region,pixels);
 const planned=paint(pale,null),onWhite=paint(pale,white),onDark=paint(pale,dark);
 check(planned.stroke==='#111111'&&onWhite.stroke===planned.stroke&&onDark.stroke===null,'White SFX rim must follow the restored paper');
 check(paint({...pale,backgroundColor:'#161616'},white).stroke==='#111111','Actual pixels take priority over source background');
 check(paint({...pale,restorationMask:{sourceEffectPaint:{fill:'#fbfbfb',stroke:'#fafafa'}}},white).stroke==='#111111','Indistinguishable white rim');
 check(paint({...pale,restorationMask:{sourceEffectPaint:{fill:'#fbfbfb',stroke:'#ffde9b'}}},white).stroke==='#ffde9b','Colored SFX stroke');
 check(paint({...pale,outlineChoice:'none'},white).stroke===null&&paint({...pale,outlineChoice:'white'},white).stroke==='#ffffff','Explicit outline');
 check(paint({...pale,textPaint:manual},white).width===5&&paint({...pale,manual:true},white).stroke===null,'Manual SFX paint');
 check(MangaRender.resolvePaint(pale,white,true).fill==='#111111','Lightweight SFX paint');
 const layout=MangaRender.textLayout(pale),size=layout.fontSize;
 check(onWhite.widthRatio===.07&&layout.metrics.every(m=>m.width<=86-size*.07-2),'White SFX outline space');
 check(MangaRender.textLayout({...pale,_paintStyle:onDark}).fontSize===size,'Sampling dark paper moved the glyph');
 const art=document.createElement('canvas'),painted=document.createElement('canvas');art.width=100;art.height=120;
 const soundRow={...pale,bbox:pale.box,restorationMask:{...pale.restorationMask,bounds:[0,0,1,1],runs:[0,1]}};
 const sheet={width:100,height:120,regions:[soundRow]};
 for(const [paper,wantRim] of [['#ffffff',true],['#333333',false]]){
  const ctx=art.getContext('2d');ctx.fillStyle=paper;ctx.fillRect(0,0,100,120);const asset=art.toDataURL();
  await MangaRender.render(painted,sheet,asset,asset,asset);
  const rgba=painted.getContext('2d').getImageData(0,0,100,120).data;
  const hasColor=value=>rgba.some((c,i)=>i%4===0&&c===value&&rgba[i+1]===value&&rgba[i+2]===value);
  check(hasColor(251)&&hasColor(17)===wantRim,'Rendered white SFX fill and outline on '+paper);
 }
 const bg=document.createElement('canvas');bg.width=180;bg.height=180;const x=bg.getContext('2d');x.fillStyle='#111';x.fillRect(0,0,180,180);const source=bg.toDataURL(),canvas=document.querySelector('canvas');const result={width:180,height:180,target:'Korean',regions:[r]};const before=JSON.stringify(result);await MangaRender.render(canvas,result,source,source);const auto=canvas.toDataURL();check(JSON.stringify(result)===before,'Automatic paint mutated saved result');const pixels=canvas.getContext('2d').getImageData(0,0,180,180).data;check(pixels.some((n,i)=>i%4===0&&n>230),'White auto text not painted');
 r.textPaint=manual;const styles=new Map();await MangaRender.render(canvas,result,source,source,undefined,'off',undefined,styles);check(styles.get(1).width===5,'Reported visible stroke width');const custom=canvas.toDataURL();check(custom!==auto,'Custom paint ignored');const saved=MangaRender.editedBase(result,result);await MangaRender.render(canvas,JSON.parse(JSON.stringify(saved)),source,source);check(canvas.toDataURL()===custom,'Save/export pixels changed');
 const a=MangaRender.textLayout(r);r.textPaint={fill:'#ffffff',stroke:'#000000',width:12};const c=MangaRender.textLayout(r);check(a!==c,'Stroke metric cache stale');check(c.metrics.every(m=>m.width<=r.box[2]-r.box[0]-26),'Stroke clipped horizontally');
 // Actual sampling must be skipped in light mode, not merely its answer ignored.
 const get=CanvasRenderingContext2D.prototype.getImageData;CanvasRenderingContext2D.prototype.getImageData=function(){throw Error('Light mode sampled pixels');};try{delete r.textPaint;await MangaRender.render(canvas,{...result,_fontLight:true},source,source);}finally{CanvasRenderingContext2D.prototype.getImageData=get;}
 return {automatic:true,accent:true,manual:true,persistence:true,strokeBounds:true,lightweight:true};});assert(report.lightweight);
const fonts=Object.fromEntries(['dialogue','reflective','narration','shout','impact'].map(id=>[id,fs.readFileSync(path.resolve(__dirname,'../extension/fonts',id+'.woff')).toString('base64')]));
await p.evaluate(async fonts=>{MangaFonts.setLoader(id=>'data:font/woff;base64,'+fonts[id]);const c=document.querySelector('canvas'),bg=document.createElement('canvas');bg.width=300;bg.height=180;bg.getContext('2d').fillStyle='#aaa';bg.getContext('2d').fillRect(0,0,300,180);const source=bg.toDataURL();for(const id of ['default',...Object.keys(fonts)]){const r={manual:true,mode:'replace',box:[10,10,290,170],bbox:[10,10,290,170],fontSize:38,translation:'색상과 테두리',fontChoice:id,textPaint:{fill:'#ffffff',stroke:'#000000',width:4}},result={width:300,height:180,target:'Korean',regions:[r]};await MangaRender.render(c,result,source,source);const white=c.toDataURL();r.textPaint={fill:'#ffdf00',stroke:'#112244',width:6};await MangaRender.render(c,result,source,source);if(c.toDataURL()===white)throw Error('Font paint unchanged '+id);}},fonts);report.fonts=6;console.log(JSON.stringify(report));}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1});
