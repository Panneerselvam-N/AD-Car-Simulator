import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {MAPS,mapConfig,initialState,onRoad,environmentWorld,trafficPoses,footprint,overlaps,step,drawMap} from '../dist/engine.js';
import {roadContains,routePoint} from '../dist/maps.js';

const require=createRequire(import.meta.url),modules=process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES||'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {createCanvas}=require(modules+'/@napi-rs/canvas');

const forward={steering:0,throttle:1,brake:0,reverse:false};

test('all four environments spawn safely on a road and build distinct solid worlds',()=>{
  assert.deepEqual(Object.keys(MAPS),['urban','fork','highway','crossroads']);
  for(const id of Object.keys(MAPS)){
    const state=initialState(id),world=environmentWorld(state);
    assert.equal(state.map,id);
    assert(onRoad(state.x,state.z,id),`${id} spawn is off-road`);
    assert(world.polys.length>100,`${id} world is visually incomplete`);
    assert(world.colliders.length>=4,`${id} lacks collision boundaries`);
    assert(!world.colliders.some(o=>overlaps(footprint(state),o)),`${id} spawn is blocked`);
    assert.equal(trafficPoses(state).length,MAPS[id].trafficCount);
  }
});

test('fork has a drivable stem and two separated branch approaches that reconnect',()=>{
  const c=mapConfig('fork');
  for(const p of [[0,-80],[-28,25],[28,25],[-62,72],[62,72],[0,120]])assert(roadContains(c,...p),`fork road missing at ${p}`);
  assert(!roadContains(c,0,38),'fork center should be separated so language selects a branch');
});

test('highway provides four lanes and connected turnaround bends',()=>{
  const c=mapConfig('highway');
  for(const x of [48.5,52,58,61.5])assert(roadContains(c,x,0),`highway lane missing at x=${x}`);
  assert(!roadContains(c,35,0));
  for(const p of [[55,280],[0,335],[-55,280],[-55,-280],[0,-335],[55,-280]])assert(roadContains(c,...p),`turnaround missing at ${p}`);
});

test('crossroads supports straight, left, and right paths through its center',()=>{
  const c=mapConfig('crossroads');
  for(const p of [[0,-70],[0,0],[0,70],[-70,0],[70,0]])assert(roadContains(c,...p),`crossroad missing at ${p}`);
  assert(!roadContains(c,28,28));
});

test('traffic remains on each selected road after simulation advances',()=>{
  for(const id of ['fork','highway','crossroads']){
    const state=initialState(id);
    for(let i=0;i<600;i++)step(state,{steering:0,throttle:0,brake:1,reverse:false},1/60,true);
    for(const car of trafficPoses(state))assert(onRoad(car.x,car.z,id),`${id} traffic left the road`);
  }
});

test('route sampling preserves requested offsets and reverse heading',()=>{
  const route=mapConfig('highway').paths[0],a=routePoint(route,50,3.5,1),b=routePoint(route,50,3.5,-1);
  assert.equal(a.x,b.x);assert.equal(a.z,b.z);
  assert(Math.abs(Math.cos(a.h-b.h)+1)<1e-9);
});

test('minimap renders a highlighted start marker for every environment',()=>{
  for(const id of Object.keys(MAPS)){
    const canvas=createCanvas(150,140),state=initialState(id);
    drawMap(canvas,state);
    const config=mapConfig(id),scale=Math.min((150-16)/(config.bounds.x*2),(140-12)/(config.bounds.z*2));
    const x=Math.round(75+config.spawn.x*scale),y=Math.round(70-config.spawn.z*scale),pixel=canvas.getContext('2d').getImageData(x+5,y,1,1).data;
    assert(pixel[1]>pixel[0],`${id} start marker is not highlighted`);
  }
});

test('fork finish spans the drivable road and appears on the minimap', () => {
  const config = mapConfig('fork');
  const { x, z, halfWidth } = config.finish;
  for (const offset of [-halfWidth, 0, halfWidth]) assert(onRoad(x + offset, z, 'fork'));
  const canvas = createCanvas(150, 140);
  drawMap(canvas, initialState('fork'));
  const scale = Math.min((150 - 16) / (config.bounds.x * 2), (140 - 12) / (config.bounds.z * 2));
  const pixel = canvas.getContext('2d').getImageData(Math.round(75 + x * scale) + 5, Math.round(70 - z * scale), 1, 1).data;
  assert(pixel[0] > pixel[1] && pixel[1] > pixel[2], 'finish marker is highlighted');
});
