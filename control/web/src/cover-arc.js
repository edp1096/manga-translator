export const isArc = layout => layout === 'arc' || layout === 'ellipse';
export const defaultEllipseRatio = 60;
export const anchorNames = ['시작점','통과점','끝점'];
export const centerAnchorNames = ['중심점','시작점','끝점 방향'];
export const insideCover = (p, width, height) => Array.isArray(p) && p.length===2 &&
 p.every(Number.isInteger) && p[0]>=0 && p[0]<=width && p[1]>=0 && p[1]<=height;
const turn = 2 * Math.PI;
const positiveTurn = angle => (angle + turn) % turn;

function arcGuide(center, rx, ry, start, sweep, a, b, width, height) {
 const [x,y] = center;
 const direction = Math.sign(sweep);
 const extrema = [a,b];
 for (const angle of [0,Math.PI/2,Math.PI,-Math.PI/2]) {
  if (positiveTurn(direction*(angle-start))<=Math.abs(sweep)) {
   extrema.push([x+rx*Math.cos(angle),y+ry*Math.sin(angle)]);
  }
 }
 const eps=1e-7;
 const fits=extrema.every(([x,y])=>x>=-eps && y>=-eps && x<=width+eps && y<=height+eps);
 const path=`M ${a[0]} ${a[1]} A ${rx} ${ry} 0 ${Math.abs(sweep)>Math.PI?1:0} ${sweep>0?1:0} ${b[0]} ${b[1]}`;
 return {path,fits,end:b};
}

export function centerArc(points, reverse, width, height) {
 if (points.length!==3 || points.some(p=>!insideCover(p,width,height))) return null;
 const [center,a,target]=points;
 const dx=a[0]-center[0],dy=a[1]-center[1],ex=target[0]-center[0],ey=target[1]-center[1];
 const radius=Math.hypot(dx,dy), distance=Math.hypot(ex,ey);
 const cross=dx*ey-dy*ex, dot=dx*ex+dy*ey;
 if (!radius || !distance || (!cross && dot>0)) return null;
 const start=Math.atan2(dy,dx);
 let sweep=cross ? Math.atan2(cross,dot) : Math.PI;
 if (reverse) sweep-=Math.sign(sweep)*turn;
 const b=[center[0]+radius*ex/distance,center[1]+radius*ey/distance];
 return arcGuide(center,radius,radius,start,sweep,a,b,width,height);
}

export function threePointArc(points, layout, ratio, width, height) {
 if (points.length!==3 || points.some(p=>!insideCover(p,width,height))) return null;
 const scale = layout === 'ellipse' ? ratio / 100 : 1;
 if (!Number.isFinite(scale) || scale<.25 || scale>4) return null;
 const [a,m,b] = points;
 const ux=m[0]-a[0], uy=(m[1]-a[1])/scale, vx=b[0]-a[0], vy=(b[1]-a[1])/scale;
 const d=2*((m[0]-a[0])*(b[1]-a[1])-(m[1]-a[1])*(b[0]-a[0]))/scale;
 if (!d) return null;
 const uu=ux*ux+uy*uy, vv=vx*vx+vy*vy;
 const cx=(uu*vy-vv*uy)/d, cy=(ux*vv-vx*uu)/d;
 const start=Math.atan2(-cy,-cx), mid=positiveTurn(Math.atan2(uy-cy,ux-cx)-start);
 let sweep=positiveTurn(Math.atan2(vy-cy,vx-cx)-start);
 if (mid>=sweep) sweep-=turn;
 const radius=Math.hypot(cx,cy);
 return arcGuide([a[0]+cx,a[1]+cy*scale],radius,radius*scale,start,sweep,a,b,width,height);
}

export function regionArc(region, width, height) {
 return region.layout==='arc' && region.arcFromCenter
  ? centerArc(region.curve,region.arcReverse,width,height)
  : threePointArc(region.curve,region.layout,region.ellipseRatio,width,height);
}
