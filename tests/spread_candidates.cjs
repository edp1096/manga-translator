'use strict';
const assert = require('node:assert/strict');
require('../extension/spreads.js');
const {compare,candidates}=globalThis.MangaSpreads;
const flat=new Uint8Array(720).fill(255);
const texture=Uint8Array.from(flat,(_,i)=>(i*73+(i*i%157))%256);
const band=flat.slice();
band.set(texture.slice(0,55),228);
const page=(n,left,right)=>({page:n,width:1200,height:1700,sourceURL:'img-'+n,edges:[left,right,flat,flat]});
const a=page(1,texture,flat),b=page(2,flat,texture);
assert(compare(a,b,'rtl').recommended);
assert(!compare(a,b,'ltr'));
assert(compare(page(1,flat,texture),page(2,texture,flat),'ltr').recommended);
assert(!compare(a,{...b,page:3},'rtl'));
assert(!compare(a,{...b,width:2200},'rtl'));
for(const edge of [flat,band]){
 assert(!compare(page(1,edge,flat),page(2,flat,edge),'rtl'),'single band or blank borders');
}
const shifted=flat.slice();
shifted.set(texture.slice(0,717),3);
assert(compare(a,page(2,flat,shifted),'rtl').recommended);
const hits=candidates([a,page(2,texture,texture),page(3,flat,texture)],'rtl');
assert.equal(hits.length,2);
assert(hits.every(hit=>!hit.recommended),'conflicts must be reviewed');
assert.equal(candidates([a,null,b],'rtl').length,0);
console.log('PASS reading direction, offset, blank and single-band rejection, overlap and missing page safeguards');
