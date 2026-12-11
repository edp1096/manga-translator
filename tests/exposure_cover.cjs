const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const scope=vm.createContext({document:{createElement:()=>({getContext:()=>({})})}});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/render.js'),'utf8'),scope);
const boxes=(r,mode)=>JSON.parse(JSON.stringify(scope.MangaRender.exposureBoxes(r,mode)));
const result={width:100,height:200,exposure:{version:1,width:100,height:200,chest:[[10,20,30,40]],body:[[0,0,70,190]]},
 coverEdits:{add:[{id:'user',box:[-8,183,105,210],style:'solid'}],hidden:['chest-0']}};
assert.deepEqual(boxes(result,'off'),[]);
assert.deepEqual(boxes(result,'manual'),[{id:'user',box:[0,183,100,200],style:'solid'}]);
assert.deepEqual(boxes(result,'chest'),boxes(result,'manual'));
assert.deepEqual(boxes(result,'body').map(x=>x.id),['body-0','user']);
assert.deepEqual(boxes({...result,width:101},'body').map(x=>x.id),['user']);
assert.deepEqual(result.exposure.chest,[[10,20,30,40]]);
assert.deepEqual(result.coverEdits.add[0].box,[-8,183,105,210]);
console.log('PASS exposure modes, hidden detections, manual boxes, image boundaries and source preservation');
const adjusted=structuredClone(result);
adjusted.coverEdits.hidden=[];
adjusted.coverEdits.adjust={'chest-0':{sourceBox:[10,20,30,40],box:[12,22,62,46],rotation:35}};
assert.deepEqual(boxes(adjusted,'chest')[0],{id:'chest-0',box:[12,22,62,46],rotation:35});
assert.deepEqual(boxes(adjusted,'manual'),boxes(result,'manual'));
assert.deepEqual(boxes(adjusted,'body'),boxes(result,'body'));
assert.deepEqual(adjusted.exposure,result.exposure);
adjusted.coverEdits.add[0].rotation=-45;
assert.equal(boxes(adjusted,'manual')[0].rotation,-45);
adjusted.coverEdits.adjust['chest-0'].box=[5,5,5,25];
assert.deepEqual(boxes(adjusted,'chest')[0],{id:'chest-0',box:result.exposure.chest[0]});
adjusted.exposure.chest[0]=[15,20,30,40];
adjusted.coverEdits.adjust['chest-0'].box=[1,2,50,60];
assert.deepEqual(boxes(adjusted,'chest')[0],{id:'chest-0',box:[15,20,30,40]});
console.log('PASS cover geometry, legacy boxes, per-mode adjustments and stale detection fallback');
const {coverAppearance,paintExposure}=scope.MangaRender;
assert.equal(coverAppearance({style:'invalid',block:1}).style,'mosaic');
assert.equal(coverAppearance({block:1}).block,5);
assert.equal(coverAppearance({block:999}).block,256);
assert.equal(coverAppearance().block,null);

const paintOps=[];
const tiles=[];
scope.document.createElement=()=>{
 const tile={getContext:()=>({drawImage(...args){tiles.push(args.slice(-2));}})};
 return tile;
};
const ctx={
 canvas:{},save(){},restore(){},translate(){},rotate(){},
 fillRect(){paintOps.push(['color',this.fillStyle]);},
 drawImage(source){paintOps.push(['image',source]);}
};
const sample={...result,coverEdits:{add:[{id:'manual-mosaic',box:[0,0,70,190],style:'mosaic'},...result.coverEdits.add]}};
paintExposure(ctx,sample,'body',{style:'solid'});
assert.deepEqual(paintOps.map(([op,value])=>op==='color'?value:op),['#000','image','#252525']);

paintOps.length=0;
const custom={};
paintExposure(ctx,sample,'body',{style:'custom'},custom);
assert.deepEqual(paintOps.slice(0,2),[['color','#000'],['image',custom]]);
paintOps.length=0;
paintExposure(ctx,sample,'body',{style:'custom'});
assert.deepEqual(paintOps[0],['color','#000']);
assert.equal(paintOps.filter(([op])=>op==='image').length,1);

tiles.length=0;
paintExposure(ctx,sample,'body',{style:'mosaic',block:64});
assert.deepEqual(tiles,[[2,3],[2,3]],'configured block size applies to automatic and manual mosaics');
tiles.length=0;
paintExposure(ctx,sample,'body');
assert.deepEqual(tiles,[[5,14],[5,14]],'legacy defaults retain adaptive mosaic sizing');
console.log('PASS chapter appearance, custom fallback and underlay, block bounds and legacy manual rendering');

const paired={width:100,height:200,exposure:{
 version:1,detectorRevision:3,width:100,height:200,chest:[[25,40,75,60]],groin:[[35,105,65,130]],body:[[0,0,100,200]],
},coverEdits:{adjust:{'groin-0':{sourceBox:[35,105,65,130],box:[32,108,65,130],rotation:20,style:'panties'}}}};
assert.deepEqual(boxes(paired,'groin'),[{id:'groin-0',box:[32,108,65,130],rotation:20,style:'mosaic'}]);
assert.equal(paired.coverEdits.adjust['groin-0'].style,'panties','saved geometry and settings are read without rewriting them');
assert.deepEqual(boxes(paired,'intimate').map(x=>x.id),['chest-0','groin-0']);
assert.deepEqual(boxes(result,'intimate'),boxes(result,'chest'),'legacy results still show saved chest coverage');
paired.coverEdits.hidden=['chest-0'];
assert.deepEqual(boxes(paired,'intimate'),boxes(paired,'groin'));
for(const style of ['bikini','bra','panties'])assert.equal(coverAppearance({style}).style,'mosaic');
const oldManual={...paired,coverEdits:{add:[{id:'legacy',box:[10,10,40,40],style:'bikini-top',rotation:-30}]}};
assert.deepEqual(boxes(oldManual,'manual'),[{id:'legacy',box:[10,10,40,40],style:'mosaic',rotation:-30}]);
console.log('PASS separate and combined scopes, stable geometry and old outfit fallback');

const independent=coverAppearance({style:'custom',block:19,styles:{groin:'panties',body:'solid'}});
assert.deepEqual(JSON.parse(JSON.stringify(independent.styles)),{chest:'custom',groin:'mosaic',body:'solid',torso:'mosaic'});
assert.equal(scope.MangaRender.sameCoverAppearance(independent,coverAppearance({style:'custom',block:19,styles:{groin:'mosaic',body:'solid'}})),true);
assert.equal(scope.MangaRender.coverUsesImage(coverAppearance({styles:{groin:'custom'}})),true);
const guarded=structuredClone(paired);
guarded.coverEdits.hidden=[];
guarded.exposure.faceGuards=[[30,22,50,44]];
const marked=scope.MangaRender.exposureBoxes(guarded,'intimate',true);
assert.deepEqual(JSON.parse(JSON.stringify(marked[0].guards)),[[30,22,50,44]]);
assert.equal(marked[1].guards,undefined);
assert.equal(scope.MangaRender.exposureBoxes(guarded,'body',true)[0].guards,undefined);
console.log('PASS cover styles are independent per target and face guard applies only to automatic chest rendering');
