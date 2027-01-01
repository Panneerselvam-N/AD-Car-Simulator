import{MAPS,mapConfig,roadContains,mapTraffic,mapTrafficPose}from'./maps.js?v=8';
export{MAPS,mapConfig};
export const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export const VEHICLE={width:1.9,length:4,wheelbase:2.7,maxForward:22,maxReverse:6};
export function roadPoint(t,offset=0){const x=65*Math.cos(t),z=95*Math.sin(t),h=Math.atan2(-65*Math.sin(t),95*Math.cos(t));return{x:x+Math.cos(h)*offset,z:z-Math.sin(h)*offset,h};}
const roadSegments=Array.from({length:160},(_,i)=>[roadPoint(i*Math.PI/80),roadPoint((i+1)*Math.PI/80)]);
export function onRoad(x,z,map='urban'){if(map!=='urban')return roadContains(mapConfig(map),x,z);let best=Infinity;for(const[a,b]of roadSegments){const dx=b.x-a.x,dz=b.z-a.z,t=clamp(((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz),0,1);best=Math.min(best,(x-a.x-t*dx)**2+(z-a.z-t*dz)**2);}return best<=49;}
export function initialState(map='urban'){const config=mapConfig(map);return{...config.spawn,map,v:0,gear:1,time:0,distance:0,offroad:0,collisions:0,hit:false,contactTime:-1,traffic:mapTraffic(map)};}
export function normalizeAction(a){if(!a||typeof a!=='object')throw Error('Action must be an object.');for(const k of['steering','throttle','brake'])if(typeof a[k]!=='number'||!Number.isFinite(a[k]))throw Error('Action requires finite steering, throttle and brake numbers.');if(a.reverse!==undefined&&typeof a.reverse!=='boolean')throw Error('reverse must be true or false.');return{steering:clamp(a.steering,-1,1),throttle:clamp(a.throttle,0,1),brake:clamp(a.brake,0,1),reverse:a.reverse??false};}
export function keyboardAction(keys,s,previous,dt){const w=keys.has('w'),r=keys.has('s'),braking=keys.has('b')||(w&&r);let reverse=(s.gear??1)<0,throttle=0,brake=braking?1:0;if(!braking&&w){if(s.v<-.08)brake=1;else{reverse=false;throttle=1;}}else if(!braking&&r){if(s.v>.08)brake=1;else{reverse=true;throttle=1;}}const target=(keys.has('d')?1:0)-(keys.has('a')?1:0);return{steering:previous.steering+clamp(target-previous.steering,-dt*3,dt*3),throttle,brake,reverse};}
export const staticColliders=[];
export function footprint(p,width=VEHICLE.width,length=VEHICLE.length){return{x:p.x,z:p.z,h:p.h??0,hx:width/2,hz:length/2};}
// Separating-axis intersection of oriented vehicle rectangles and solid footprints.
export function overlaps(a,b,margin=0){const axes=[[Math.cos(a.h),-Math.sin(a.h)],[Math.sin(a.h),Math.cos(a.h)],[Math.cos(b.h),-Math.sin(b.h)],[Math.sin(b.h),Math.cos(b.h)]];const radius=(r,ax,az)=>(r.hx+margin)*Math.abs(ax*Math.cos(r.h)-az*Math.sin(r.h))+(r.hz+margin)*Math.abs(ax*Math.sin(r.h)+az*Math.cos(r.h));for(const[ax,az]of axes){if(Math.abs((b.x-a.x)*ax+(b.z-a.z)*az)>=radius(a,ax,az)+radius(b,ax,az))return false;}return true;}
export function trafficPoses(s){if(s.map&&s.map!=='urban')return s.traffic.map(car=>mapTrafficPose(s.map,car));return(s.traffic??Array.from({length:5},(_,i)=>({t:.6+i*1.15+s.time*.058}))).map(car=>roadPoint(car.t,3.5));}
function blockingCollider(p,obstacles){
  const car=footprint(p);
  return obstacles.find(o=>Math.abs(o.x-p.x)<o.hx+3&&Math.abs(o.z-p.z)<o.hz+3&&overlaps(car,o));
}
export function blocked(p,obstacles=staticColliders){return Boolean(blockingCollider(p,obstacles));}
export function step(s,input,dt,traffic=true){const a=normalizeAction(input);if(!Number.isFinite(dt)||dt<0||dt>1)throw Error('Physics step must be between 0 and 1 second.');const count=Math.max(1,Math.ceil(dt/(1/120))),sub=dt/count;let collisionKind=null;for(let i=0;i<count;i++){const off=!onRoad(s.x,s.z,s.map??'urban'),desired=a.reverse?-1:1;let throttle=a.throttle,brake=a.brake;const gear=s.gear??(s.v<0?-1:1);if(desired!==gear&&Math.abs(s.v)>.08){throttle=0;brake=Math.max(brake,1);}else{s.gear=desired;if(desired!==gear)s.v=0;}const resistance=brake*11+.15*Math.abs(s.v)+(off?.9:.12);let speed=Math.max(0,Math.abs(s.v)-resistance*sub);if(brake>0)s.v=Math.sign(s.v)*speed;else s.v=clamp(Math.sign(s.v)*speed+desired*throttle*5.5*sub,-VEHICLE.maxReverse,VEHICLE.maxForward);if(Math.abs(s.v)<.001)s.v=0;const turn=s.v/VEHICLE.wheelbase*Math.tan(a.steering*.48)*sub;const p={x:s.x+Math.sin(s.h+turn/2)*s.v*sub,z:s.z+Math.cos(s.h+turn/2)*s.v*sub,h:s.h+turn};const obstacle=blockingCollider(p,environmentWorld(s).colliders);
const trafficHit=obstacle?.kind!=='tree'&&traffic&&trafficPoses(s).some(t=>overlaps(footprint(p),footprint(t)));
const impact=trafficHit?'traffic':obstacle?.kind;
if(impact){
  s.v=0;
  if(impact!=='obstacle'||collisionKind===null)collisionKind=impact;
}else{s.distance+=Math.hypot(p.x-s.x,p.z-s.z);Object.assign(s,p);}s.time+=sub;if(off)s.offroad+=sub;
if(traffic){s.traffic??=Array.from({length:5},(_,j)=>({t:.6+j*1.15}));for(let j=0;j<s.traffic.length;j++){const car=s.traffic[j],next=s.map&&s.map!=='urban'?mapTrafficPose(s.map,car,sub):roadPoint(car.t+sub*.058,3.5),shape=footprint(next);const others=trafficPoses(s);if(!overlaps(shape,footprint(s),.16)&&!others.some((o,k)=>k!==j&&overlaps(shape,footprint(o),.16))&&!blocked(next,environmentWorld(s).colliders)){if(s.map&&s.map!=='urban')car.distance+=sub*car.speed*car.direction;else car.t+=sub*.058;}}}}
if(collisionKind){if(s.time-(s.contactTime??-Infinity)>.25)s.collisions++;s.contactTime=s.time;}s.hit=collisionKind!==null;s.collisionKind=collisionKind;return s;}
const verts=(...v)=>v;
const world=[];let buildPolys=world,buildColliders=staticColliders;
function poly(v,c){buildPolys.push({v,c});}
function box(x,y,z,w,h,d,c,kind='obstacle'){if(y===0)buildColliders.push({x,z,h:0,hx:w/2,hz:d/2,kind});const l=x-w/2,r=x+w/2,f=z-d/2,b=z+d/2;poly(verts([l,y,f],[r,y,f],[r,y+h,f],[l,y+h,f]),c[0]);poly(verts([r,y,f],[r,y,b],[r,y+h,b],[r,y+h,f]),c[1]||c[0]);poly(verts([r,y,b],[l,y,b],[l,y+h,b],[r,y+h,b]),c[0]);poly(verts([l,y,b],[l,y,f],[l,y+h,f],[l,y+h,b]),c[1]||c[0]);poly(verts([l,y+h,f],[r,y+h,f],[r,y+h,b],[l,y+h,b]),c[2]||c[0]);}
function tree(x,z,height=5){
  box(x,0,z,.6,3,.6,['#776b4c','#665d43'],'tree');
  box(x,2.4,z,4.3,height,4.3,['#6b8a58','#5f7b4d','#89a56b']);
}
function ribbon(t,t2,a,b,y,c){const p=roadPoint(t,a),q=roadPoint(t2,a),r=roadPoint(t2,b),s=roadPoint(t,b);poly([[p.x,y,p.z],[q.x,y,q.z],[r.x,y,r.z],[s.x,y,s.z]],c);}
for(let i=0;i<160;i++){let t=i*Math.PI/80,t2=(i+1)*Math.PI/80;ribbon(t,t2,-10,10,.01,'#a5af9c');ribbon(t,t2,-7,7,.04,i%2?'#535f5f':'#545f60');ribbon(t,t2,-6.6,-6.4,.06,'#d5d9c7');ribbon(t,t2,6.4,6.6,.06,'#d5d9c7');if(i%3!==0)ribbon(t,t2,-.07,.07,.065,'#efe6b0');}
// A deliberately simple, deterministic town around the test circuit.
for(let i=0;i<18;i++){const t=i*Math.PI*2/18,p=roadPoint(t,-29-(i%3)*3),height=8+(i%5)*3;box(p.x,0,p.z,10,height,12,['#a9bcb6','#90a8a1','#c7d1c4']);for(let yy=3;yy<height-1;yy+=3){for(let xx=-3;xx<=3;xx+=3){poly([[p.x+xx-1,yy,p.z-6.02],[p.x+xx+1,yy,p.z-6.02],[p.x+xx+1,yy+1.4,p.z-6.02],[p.x+xx-1,yy+1.4,p.z-6.02]],'#658783');poly([[p.x+5.02,yy,p.z+xx-1],[p.x+5.02,yy,p.z+xx+1],[p.x+5.02,yy+1.4,p.z+xx+1],[p.x+5.02,yy+1.4,p.z+xx-1]],'#63847c');}}}
for(let i=0;i<32;i++){const t=i*Math.PI/16,p=roadPoint(t,15+(i%3)*4);tree(p.x,p.z,4+(i%3));}
for(let i=0;i<16;i++){const t=i*Math.PI/8,p=roadPoint(t,9);box(p.x,0,p.z,.15,6,.15,['#67746a']);box(p.x,5.9,p.z,1,.16,.5,['#e5dfb7']);}
for(const [x,z,w,d]of[[0,146,294,2],[0,-146,294,2],[146,0,2,290],[-146,0,2,290]])box(x,0,z,w,1.3,d,['#82947e','#71856f','#a4b79a']);
const worldCache={urban:{polys:world,colliders:staticColliders}};
export function environmentWorld(state){const id=typeof state==='string'?state:state.map??'urban';if(worldCache[id])return worldCache[id];const config=mapConfig(id);buildPolys=[];buildColliders=[];
function disc(x,z,r,y,color){const v=[];for(let i=0;i<24;i++){const t=i*Math.PI/12;v.push([x+Math.cos(t)*r,y,z+Math.sin(t)*r]);}poly(v,color);}
function strip(seg,a,b,y,color,start=-.035,end=1.035){const dx=seg.b.x-seg.a.x,dz=seg.b.z-seg.a.z,nx=dz/seg.length,nz=-dx/seg.length;poly([[seg.a.x+dx*start+nx*a,y,seg.a.z+dz*start+nz*a],[seg.a.x+dx*end+nx*a,y,seg.a.z+dz*end+nz*a],[seg.a.x+dx*end+nx*b,y,seg.a.z+dz*end+nz*b],[seg.a.x+dx*start+nx*b,y,seg.a.z+dz*start+nz*b]],color);}
// Paint all shoulders, then all asphalt, then markings. Path joins have paved disks.
for(const r of config.paths){for(const seg of r.segments)strip(seg,-r.width/2-2,r.width/2+2,.01,'#535f5f');for(const p of r.points)disc(p.x,p.z,r.width/2+2,.011,'#535f5f');}
for(const r of config.paths){for(const seg of r.segments)strip(seg,-r.width/2,r.width/2,.04,'#535f5f');for(const p of r.points)disc(p.x,p.z,r.width/2,.041,'#535f5f');}for(const c of config.circles)disc(c.x,c.z,c.radius,.043,'#535f5f');
for(const r of config.paths)for(const seg of r.segments){const mx=(seg.a.x+seg.b.x)/2,mz=(seg.a.z+seg.b.z)/2;
// Leave crossings and the branch mouth free of divider/edge stripes.
const junction=(id==='crossroads'&&(Math.abs(mx)<11&&Math.abs(mz)<11))||(id==='fork'&&(Math.hypot(mx,mz+10)<12||Math.hypot(mx,mz-120)<10));if(junction)continue;
for(const edge of[-r.width/2+.4,r.width/2-.4])strip(seg,edge-.08,edge+.08,.06,'#e2e4d4');
if(id==='highway'){strip(seg,-.3,-.16,.065,'#eee1a1');strip(seg,.16,.3,.065,'#eee1a1');for(const lane of[-4.5,4.5]){for(let d=0;d<seg.length;d+=6)strip(seg,lane-.08,lane+.08,.066,'#eef0de',d/seg.length,Math.min(1,(d+3)/seg.length));}}
else if(Math.floor(seg.start/4)%2===0){if(seg.length>8){for(let d=0;d<seg.length;d+=7)strip(seg,-.08,.08,.065,'#eee1a1',d/seg.length,Math.min(1,(d+3)/seg.length));}else strip(seg,-.08,.08,.065,'#eee1a1');}}
if(config.finish){
  const {x,z,halfWidth}=config.finish;
  const startZ=config.spawn.z;
  poly([[-7,.07,startZ-.4],[7,.07,startZ-.4],[7,.07,startZ+.4],[-7,.07,startZ+.4]],'#c1f879');
  for(let col=0;col<2;col++)for(let row=0;row<halfWidth*2;row++){
    const left=x-halfWidth+row,near=z+col-1;
    poly([[left,.07,near],[left+1,.07,near],[left+1,.07,near+1],[left,.07,near+1]],(col+row)%2?'#313b37':'#f1f3dd');
  }
}
if(id==='fork'){for(let i=0;i<32;i++){const x=-112+(i%8)*32,z=-82+Math.floor(i/8)*62;if(!roadContains(config,x,z)&&!roadContains(config,x+6,z)&&!roadContains(config,x-6,z))tree(x,z);}box(0,0,15,2,1.4,2,['#d4b676','#a18c63','#e7d3a4']);}
if(id==='crossroads'){for(const x of[-47,47])for(const z of[-47,47])box(x,0,z,22,18+(x>0?7:0),24,['#a9bcb6','#90a8a1','#c7d1c4']);for(const x of[-20,20])for(const z of[-65,65])tree(x,z);}
if(id==='highway'){for(const x of[-80,80])for(let z=-270;z<=270;z+=60){box(x,0,z,.25,8,.25,['#718074']);box(x,7.8,z,2,.2,1,['#dedfc6']);}for(const x of[-23,23])for(let z=-220;z<=220;z+=85)tree(x,z);}
for(const[x,z,w,d]of[[0,config.bounds.z+1,config.bounds.x*2+4,2],[0,-config.bounds.z-1,config.bounds.x*2+4,2],[config.bounds.x+1,0,2,config.bounds.z*2],[-config.bounds.x-1,0,2,config.bounds.z*2]])box(x,0,z,w,1.3,d,['#82947e','#71856f','#a4b79a']);
const built={polys:buildPolys,colliders:buildColliders};worldCache[id]=built;buildPolys=world;buildColliders=staticColliders;return built;}
function carPolys(x,z,h,color){const list=[];const transform=(v)=>v.map(([a,b,c])=>[x+a*Math.cos(h)+c*Math.sin(h),b,z-a*Math.sin(h)+c*Math.cos(h)]);function face(v,c){list.push({v:transform(v),c});}face([[-.95,.45,-2],[.95,.45,-2],[.95,.95,-2],[-.95,.95,-2]],color);face([[.95,.45,-2],[.95,.45,2],[.95,1,2],[.95,.95,-2]],color);face([[-.95,.45,2],[-.95,.45,-2],[-.95,.95,-2],[-.95,1,2]],color);face([[-.95,.95,-2],[.95,.95,-2],[.95,1,2],[-.95,1,2]],color);face([[-.8,1,-1.2],[.8,1,-1.2],[.7,1.65,-.5],[-.7,1.65,-.5]],'#233c39');face([[-.7,1.65,-.5],[.7,1.65,-.5],[.7,1.65,.6],[-.7,1.65,.6]],color);face([[-.7,1.65,.6],[.7,1.65,.6],[.8,1,1.2],[-.8,1,1.2]],'#294440');face([[.8,1,-1.2],[.8,1,1.2],[.7,1.65,.6],[.7,1.65,-.5]],'#365148');face([[-.8,1,1.2],[-.8,1,-1.2],[-.7,1.65,-.5],[-.7,1.65,.6]],'#365148');for(let a of[-.65,.65])face([[a-.19,.62,-2.015],[a+.19,.62,-2.015],[a+.19,.81,-2.015],[a-.19,.81,-2.015]],'#f68867');return list;}
function clipNear(v){const out=[];for(let i=0;i<v.length;i++){const a=v[i],b=v[(i+1)%v.length];if(a[2]>=.35)out.push(a);if((a[2]>=.35)!==(b[2]>=.35)){const f=(.35-a[2])/(b[2]-a[2]);out.push([a[0]+f*(b[0]-a[0]),a[1]+f*(b[1]-a[1]),.35]);}}return out;}
export function render(canvas,s,chase=false){const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;const sky=ctx.createLinearGradient(0,0,0,h*.6);sky.addColorStop(0,'#98bebf');sky.addColorStop(1,'#d6ddc6');ctx.fillStyle=sky;ctx.fillRect(0,0,w,h);ctx.fillStyle='#8ea578';ctx.fillRect(0,h*.48-w*.79*Math.tan(chase?.28:.035),w,h);const back=chase?11:0,camX=s.x-Math.sin(s.h)*back,camZ=s.z-Math.cos(s.h)*back,camY=chase?6:1.55,pitch=chase?.28:.035,co=Math.cos(s.h),si=Math.sin(s.h),cp=Math.cos(pitch),sp=Math.sin(pitch),f=w*.79;let shapes=[];let objects=environmentWorld(s).polys.slice();const traffic=trafficPoses(s);for(let i=0;i<traffic.length;i++){const p=traffic[i];objects.push(...carPolys(p.x,p.z,p.h,['#c2b9a0','#d5e1db','#b1c0d0','#c7a78e','#98b49f'][i%5]));}if(chase)objects.push(...carPolys(s.x,s.z,s.h,'#c1ef7c').map(o=>({...o,player:true})));
for(const obj of objects){let vv=obj.v.map(([x,y,z])=>{const dx=x-camX,dz=z-camZ,dy=y-camY,zz=dx*si+dz*co;return[dx*co-dz*si,dy*cp+zz*sp,zz*cp-dy*sp];});if(vv.every(v=>v[2]<.35)||vv.every(v=>v[2]>220))continue;vv=clipNear(vv);if(vv.length<3)continue;const screen=vv.map(v=>[w/2+v[0]*f/v[2],h*.48-v[1]*f/v[2]]);if(screen.every(p=>p[0]<0)||screen.every(p=>p[0]>w)||screen.every(p=>p[1]<0)||screen.every(p=>p[1]>h))continue;shapes.push({p:screen,d:obj.player?-1e9:vv.reduce((n,v)=>n+v[2],0)/vv.length,c:obj.c});}
shapes.sort((a,b)=>b.d-a.d);for(const o of shapes){ctx.fillStyle=o.c;ctx.beginPath();ctx.moveTo(...o.p[0]);for(let j=1;j<o.p.length;j++)ctx.lineTo(...o.p[j]);ctx.closePath();ctx.fill();}if(!chase){ctx.fillStyle='#293b35';ctx.beginPath();ctx.moveTo(w*.16,h);ctx.lineTo(w*.26,h*.94);ctx.quadraticCurveTo(w*.5,h*.92,w*.74,h*.94);ctx.lineTo(w*.84,h);ctx.fill();}}
export function drawMap(canvas,s){const c=canvas.getContext('2d'),w=canvas.width,h=canvas.height,config=mapConfig(s.map??'urban'),scale=Math.min((w-16)/(config.bounds.x*2),(h-12)/(config.bounds.z*2));c.clearRect(0,0,w,h);const roads=config.id==='urban'?[{points:roadSegments.map(s=>s[0]),closed:true,width:14}]:config.paths;for(const road of roads){c.strokeStyle='#65795e';c.lineWidth=Math.max(3,road.width*scale);c.beginPath();road.points.forEach((p,i)=>{const x=w/2+p.x*scale,z=h/2-p.z*scale;i?c.lineTo(x,z):c.moveTo(x,z);});if(road.closed)c.closePath();c.stroke();}for(const car of trafficPoses(s)){c.fillStyle='#b2c4a3';c.fillRect(w/2+car.x*scale-1,h/2-car.z*scale-1,2,2);}drawMapMarker(c,w,h,scale,config.spawn,'S','#c1f879');if(config.finish)drawMapMarker(c,w,h,scale,config.finish,'F','#ffd484');c.save();c.translate(w/2+s.x*scale,h/2-s.z*scale);c.rotate(s.h);c.fillStyle='#ffffff';c.beginPath();c.moveTo(0,-6);c.lineTo(4,5);c.lineTo(0,3);c.lineTo(-4,5);c.closePath();c.fill();c.restore();}
function drawMapMarker(ctx,width,height,scale,point,label,color){
  const x=width/2+point.x*scale,y=height/2-point.z*scale;
  ctx.fillStyle=color;
  ctx.beginPath();
  ctx.arc(x,y,6,0,Math.PI*2);
  ctx.fill();
  ctx.fillStyle='#152016';
  ctx.font='bold 8px sans-serif';
  ctx.textAlign='center';
  ctx.textBaseline='middle';
  ctx.fillText(label,x,y+.5);
}
// Ridge regression on a fixed grayscale camera grid plus normalized speed.
export function features(canvas,speed){const c=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(12,6):Object.assign(document.createElement('canvas'),{width:12,height:6});const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(canvas,0,0,12,6);const d=ctx.getImageData(0,0,12,6).data;const f=[1,speed/22];for(let i=0;i<d.length;i+=4)f.push((d[i]*.299+d[i+1]*.587+d[i+2]*.114)/255);return f;}
export function fit(rows,lambda=.1){const n=74,A=Array.from({length:n},()=>new Float64Array(n+4));for(const r of rows){const x=r.features,y=[r.action.steering,r.action.throttle,r.action.brake,r.action.reverse?1:0];for(let i=0;i<n;i++){for(let j=0;j<n;j++)A[i][j]+=x[i]*x[j];for(let k=0;k<4;k++)A[i][n+k]+=x[i]*y[k];}}for(let i=1;i<n;i++)A[i][i]+=lambda;A[0][0]+=1e-6;for(let i=0;i<n;i++){let p=i;for(let j=i+1;j<n;j++)if(Math.abs(A[j][i])>Math.abs(A[p][i]))p=j;[A[i],A[p]]=[A[p],A[i]];const pivot=A[i][i];if(Math.abs(pivot)<1e-12)throw Error('Training data is singular. Record more varied driving.');for(let k=i;k<n+4;k++)A[i][k]/=pivot;for(let j=0;j<n;j++)if(j!==i){const f=A[j][i];for(let k=i;k<n+4;k++)A[j][k]-=f*A[i][k];}}return{format:'drive-lab-linear-v2',input:{width:320,height:180,grid:[12,6],speed_scale:22},weights:A.map(r=>Array.from(r.slice(n))),trained_frames:rows.length};}
export function validModel(m){const outputs=m?.format==='drive-lab-linear-v2'?4:m?.format==='drive-lab-linear-v1'?3:0;return !!outputs&&m.input?.grid?.join()==='12,6'&&m.input?.width===320&&m.input?.height===180&&m.input?.speed_scale===22&&Array.isArray(m.weights)&&m.weights.length===74&&m.weights.every(row=>Array.isArray(row)&&row.length===outputs&&row.every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e6));}
export function predict(model,f){const y=[0,0,0,0];for(let i=0;i<74;i++)for(let k=0;k<model.weights[i].length;k++)y[k]+=f[i]*model.weights[i][k];const drive=clamp(y[1],0,1)-clamp(y[2],0,1);return normalizeAction({steering:y[0],throttle:Math.max(0,drive),brake:Math.max(0,-drive),reverse:y[3]>=.5});}
