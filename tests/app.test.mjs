import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import * as engine from '../dist/engine.js';
const require=createRequire(import.meta.url),modules=process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES||'/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {createCanvas}=require(modules+'/@napi-rs/canvas');
const JSZip=require(modules+'/jszip');
const html=fs.readFileSync(new URL('../dist/index.html',import.meta.url),'utf8');
const source=fs.readFileSync(new URL('../dist/app.js',import.meta.url),'utf8').replace(/^import[^\n]+\n/,'');
function harness(){const events={},downloads=[];class Element{constructor(tag='div'){this.tag=tag;this.value='';this.disabled=false;this.hidden=false;this.style={};this.dataset={};this.classList={add(){},remove(){},toggle(){}};this.handlers={};this.children={};}addEventListener(n,f){(this.handlers[n]??=[]).push(f);}dispatch(n,e={}){for(const f of this.handlers[n]??[])f({target:this,preventDefault(){},...e});}querySelector(q){return this.children[q]??=new Element();}closest(q){return q.split(',').some(s=>s.trim()===this.tag)?this:null;}getBoundingClientRect(){return {width:960,height:560,left:0,right:960,top:0,bottom:560};}focus(){}replaceChildren(){}append(){}setAttribute(){}click(){this.onclick?.();}showModal(){}close(){}setPointerCapture(){}}
const elements={};for(const m of html.matchAll(/<([a-z]+)[^>]*\bid="([^"]+)"/g))elements[m[2]]=new Element(m[1]);for(const[id,w,h]of[['world',960,560],['sensor',320,180],['minimap',150,140]]){const base=elements[id],canvas=createCanvas(w,h);Object.assign(canvas,base);for(const name of Object.getOwnPropertyNames(Element.prototype)){if(name!=='constructor')canvas[name]=Element.prototype[name];}elements[id]=canvas;}
const touchButtons=Object.fromEntries([...html.matchAll(/<button[^>]*data-key="([^"]+)"/g)].map(([,key])=>{
  const button=new Element('button');
  button.dataset.key=key;
  return [key,button];
}));
elements.rate.value='10';elements.modelSource.value='baseline';elements.instruction.value='Follow the road.';const document={getElementById:id=>elements[id]??null,createElement:tag=>new Element(tag),querySelectorAll:selector=>selector==='[data-key]'?Object.values(touchButtons):[],addEventListener(){},hidden:false};const window={addEventListener(n,f){(events[n]??=[]).push(f);}};const timers=new Map();let timerId=0;const context=vm.createContext({...engine,document,window,ResizeObserver:class{observe(){}},devicePixelRatio:1,performance:{now:()=>0},requestAnimationFrame(){},setTimeout(f,ms){if(ms===30){queueMicrotask(f);return 0;}timers.set(++timerId,f);return timerId;},clearTimeout:id=>timers.delete(id),crypto,structuredClone,AbortController,Blob,URL:class extends URL{static createObjectURL(b){downloads.push(b);return 'blob:test';}static revokeObjectURL(){}},JSZip,fetch:async()=>{throw Error('unconfigured mock');},OffscreenCanvas:class{constructor(w,h){return createCanvas(w,h);}}});
// Engine feature extraction uses the host realm; avoid a browser dependency in this DOM harness.
globalThis.OffscreenCanvas=context.OffscreenCanvas;
vm.runInContext(source+`\nglobalThis.api={get state(){return state},get frames(){return frames},get episodes(){return episodes},get model(){return model},get paused(){return paused},get policy(){return policy},get budget(){return endpointBudget},get exported(){return exportedFrames},get busy(){return busy},simTick,ui,loop,queryEndpoint,setPaused,selectEnvironment};`,context);
return{api:context.api,el:elements,downloads,context,touchButtons,key(k,type='keydown',target=elements.viewport,repeat=false){for(const f of events[type]??[])f({key:k,target,repeat,preventDefault(){}});},step(n){for(let i=0;i<n;i++)context.api.simTick();}};}
test('keyboard works after buttons; R preserves held throttle; reverse labels and exact control timing survive ZIP export',async()=>{const h=harness();h.el.startBtn.click();h.key('w','keydown',h.el.chaseBtn);h.step(8);h.key('r');h.step(12);assert.equal(h.api.frames[0].action.throttle,1);h.key('w','keyup');h.key('s');h.step(100);h.key('s','keyup');h.el.recordBtn.click();h.api.ui();assert.equal(h.el.gear.textContent,'R');assert(Number(h.el.speed.textContent)>=0);const e=h.api.episodes[0];assert.equal(e.controls.length,112);assert(h.api.frames.some(f=>f.action.reverse));assert(e.controls.some(c=>c.next_state.signed_speed_mps<0));const duration=h.api.frames.reduce((a,f)=>a+f.dt_s,0);assert(Math.abs(duration-e.controls.length/60)<1e-8);for(const row of h.api.frames)assert(row.dt_s>0&&row.dt_s<=.1+1e-8);await h.el.exportBtn.onclick();assert.equal(h.downloads.length,1);assert.equal(h.api.busy,false);const zip=await JSZip.loadAsync(await h.downloads[0].arrayBuffer());const manifest=JSON.parse(await zip.file('manifest.json').async('string'));assert.equal(manifest.schema,'drive-lab-dataset-v3');assert.deepEqual(manifest.environments,['urban-loop-v2']);assert.equal(manifest.episodes[0].map_id,'urban');const controls=(await zip.file(e.id+'/controls.jsonl').async('string')).trim().split('\n').map(JSON.parse);assert.equal(controls.length,112);assert(controls.every(c=>typeof c.action.reverse==='boolean'));const png=await zip.file(h.api.frames[0].image).async('uint8array');assert.deepEqual(Array.from(png.slice(0,8)),[137,80,78,71,13,10,26,10]);assert.equal(h.api.exported,h.api.frames.length);});
test('pause adds no samples; training learns a reverse output and policy accepts keyboard takeover',async()=>{const h=harness();h.el.recordBtn.click();h.key('s');h.step(306);h.el.recordBtn.click();h.api.setPaused(true);const n=h.api.frames.length;h.api.loop(30);assert.equal(h.api.frames.length,n);await h.el.trainBtn.onclick();assert.equal(h.api.model.format,'drive-lab-linear-v2');assert.equal(h.api.model.weights[0].length,4);h.el.resetBtn.click();h.el.testBtn.click();assert(h.api.policy);assert.equal(h.el.mapSelect.disabled,true);h.step(12);assert(h.api.state.v<0);h.key('b');assert.equal(h.api.policy,false);assert.equal(h.el.mapSelect.disabled,false);h.step(30);assert.equal(h.api.state.v,0);});
test('baseline policy always starts from a clean spawn after data collection',async()=>{const h=harness();h.el.recordBtn.click();h.key('w');h.step(306);h.key('w','keyup');h.el.recordBtn.click();const endZ=h.api.state.z;assert.notEqual(endZ,0);await h.el.trainBtn.onclick();h.el.testBtn.click();assert(h.api.policy);assert.equal(h.api.state.time,0);assert.equal(h.api.state.distance,0);assert.equal(h.api.state.collisions,0);assert(h.el.policyStatus.textContent.includes('clean start'));h.step(12);assert(h.api.state.distance>0);});
test('map selector resets safely, locks during recording, and preserves map-aware episodes',async()=>{const h=harness();h.api.selectEnvironment('fork');assert.equal(h.api.state.map,'fork');assert.equal(h.el.sceneEnvironment.textContent,'FORKED ROAD');assert(h.el.instruction.value.includes('left branch'));h.el.recordBtn.click();assert.equal(h.el.mapSelect.disabled,true);h.el.mapSelect.value='highway';h.el.mapSelect.onchange({target:h.el.mapSelect});assert.equal(h.api.state.map,'fork');assert.equal(h.el.mapSelect.value,'fork');h.step(12);h.el.recordBtn.click();assert.equal(h.api.episodes[0].map_id,'fork');assert.equal(h.api.frames[0].environment,'forked-road-v3');h.api.selectEnvironment('highway');assert.equal(h.api.state.map,'highway');assert.equal(h.api.episodes.length,1);assert(h.el.instruction.value.includes('safe distance'));h.el.recordBtn.click();h.step(12);h.el.recordBtn.click();await h.el.exportBtn.onclick();const zip=await JSZip.loadAsync(await h.downloads[0].arrayBuffer()),manifest=JSON.parse(await zip.file('manifest.json').async('string'));assert.deepEqual(manifest.environments,['forked-road-v3','highway-v1']);assert.deepEqual(manifest.episodes.map(e=>e.map_id),['fork','highway']);});
test('endpoint reverse contract, paced 0.1-second actions, invalid response pause, stale replies ignored',async()=>{const h=harness();h.el.modelSource.value='endpoint';h.el.endpoint.value='https://model.example/predict';let request;h.context.fetch=async(url,options)=>{request=JSON.parse(options.body);return{ok:true,json:async()=>({steering:0,throttle:.5,brake:0,reverse:true})};};h.el.testBtn.click();await h.api.queryEndpoint();assert.equal(request.schema,'drive-lab-observation-v3');assert.equal(request.environment,'urban-loop-v2');assert.equal(request.map_id,'urban');assert.equal(request.gear,'D');assert.equal(h.api.budget,6);h.api.loop(17);assert(h.api.state.time<.04);h.api.loop(34);h.api.loop(51);h.api.loop(68);h.api.loop(85);h.api.loop(102);assert(Math.abs(h.api.state.time-.1)<1e-8);assert(h.api.state.v<0);h.context.fetch=async()=>({ok:true,json:async()=>({steering:0,throttle:1,brake:0,reverse:'yes'})});await h.api.queryEndpoint();assert(h.api.paused);assert(!h.api.policy);assert(h.el.policyStatus.textContent.includes('reverse must'));let resolve;h.context.fetch=()=>new Promise(r=>resolve=r);h.el.testBtn.click();const pending=h.api.queryEndpoint();h.key('w');resolve({ok:true,json:async()=>({steering:1,throttle:1,brake:0,reverse:true})});await pending;assert.equal(h.api.policy,false);assert.equal(h.api.budget,0);});

test('fork finish saves the final applied control and exports completion from either side of the exit road', async () => {
  const h = harness();
  h.api.selectEnvironment('fork');
  const { spawn, finish } = engine.mapConfig('fork');

  for (const direction of [1, -1]) {
    h.el.resetBtn.click();
    assert.equal(h.api.state.x, spawn.x);
    assert.equal(h.api.state.z, spawn.z);
    h.el.recordBtn.click();
    h.step(1);
    assert.equal(h.api.episodes.length, direction === 1 ? 0 : 1);

    Object.assign(h.api.state, {
      x: finish.x + direction * 3.5,
      z: finish.z - 0.05,
      h: 0,
      v: 6,
    });
    h.key('w');
    h.step(1);
    const episode = h.api.episodes.at(-1);
    assert.equal(episode.end_reason, 'finish_line');
    assert.equal(episode.controls.length, 2);
    assert(episode.controls.at(-1).next_state.z_m > finish.z);
    assert(Math.abs(h.api.frames.at(-1).dt_s - 2 / 60) < 1e-8);
    assert.equal(h.el.mapSelect.disabled, false);

    const frameCount = h.api.frames.length;
    h.step(12);
    assert.equal(h.api.frames.length, frameCount);
  }

  await h.el.exportBtn.onclick();
  const zip = await JSZip.loadAsync(await h.downloads[0].arrayBuffer());
  for (const episode of h.api.episodes) {
    const metadata = JSON.parse(await zip.file(episode.id + '/episode.json').async('string'));
    assert.equal(metadata.end_reason, 'finish_line');
  }
});

test('crossing the finish axis outside the fork road does not end a recording', () => {
  const h = harness();
  h.api.selectEnvironment('fork');
  h.el.recordBtn.click();
  const { finish } = engine.mapConfig('fork');
  Object.assign(h.api.state, { x: -0.05, z: 120, h: Math.PI / 2, v: 6 });
  h.step(1);
  assert(h.api.state.x > 0);
  assert.equal(h.api.episodes.length, 0);

  Object.assign(h.api.state, { x: finish.x + finish.halfWidth + 1, z: finish.z - 0.05, h: 0, v: 6 });
  h.step(1);
  assert(h.api.state.z > finish.z);
  assert.equal(h.api.episodes.length, 0);
  assert.equal(h.el.mapSelect.disabled, true);
  h.el.recordBtn.click();
  assert.equal(h.api.episodes[0].end_reason, undefined);
});

test('keyboard and touch forward turns export simultaneous steering and throttle', async () => {
  const h = harness();
  h.el.recordBtn.click();

  h.key('w');
  h.key('ArrowUp');
  h.key('ArrowLeft');
  h.step(12);
  h.key('w', 'keyup');
  h.step(6);
  assert.equal(h.api.frames.at(-1).action.throttle, 1);
  assert(h.api.frames.at(-1).action.steering < 0);
  h.key('ArrowLeft', 'keyup');
  h.key('d');
  h.step(42);
  assert.equal(h.api.frames.at(-1).action.throttle, 1);
  assert(h.api.frames.at(-1).action.steering > 0);
  h.key('ArrowUp', 'keyup');
  h.key('d', 'keyup');

  h.touchButtons.wa.dispatch('pointerdown', { pointerId: 1 });
  h.step(42);
  assert.equal(h.api.frames.at(-1).action.throttle, 1);
  assert(h.api.frames.at(-1).action.steering < 0);

  h.touchButtons.w.dispatch('pointerdown', { pointerId: 2 });
  h.touchButtons.wa.dispatch('pointercancel', { pointerId: 1 });
  h.step(30);
  assert.equal(h.api.frames.at(-1).action.throttle, 1);
  assert.equal(h.api.frames.at(-1).action.steering, 0);
  h.touchButtons.w.dispatch('pointerup', { pointerId: 2 });

  h.touchButtons.wd.dispatch('pointerdown', { pointerId: 3 });
  h.step(24);
  assert.equal(h.api.frames.at(-1).action.throttle, 1);
  assert(h.api.frames.at(-1).action.steering > 0);
  h.touchButtons.wd.dispatch('lostpointercapture', { pointerId: 3 });
  h.step(30);
  assert.equal(h.api.frames.at(-1).action.throttle, 0);
  assert.equal(h.api.frames.at(-1).action.steering, 0);

  await h.el.exportBtn.onclick();
  const episode = h.api.episodes[0];
  const zip = await JSZip.loadAsync(await h.downloads[0].arrayBuffer());
  const forwardTurn = direction => ({ action }) =>
    action.throttle === 1 && action.brake === 0 && !action.reverse && Math.sign(action.steering) === direction;
  for (const name of ['actions', 'controls']) {
    const lines = await zip.file(episode.id + '/' + name + '.jsonl').async('string');
    const rows = lines.trim().split('\n').map(JSON.parse);
    for (const direction of [-1, 1]) assert(rows.some(forwardTurn(direction)), name);
  }
});

test('hitting a tree or traffic saves the impact and pauses at the selected map spawn', async () => {
  const h = harness();
  for (const map of ['urban', 'fork']) {
    h.api.selectEnvironment(map);
    const spawn = engine.mapConfig(map).spawn;
    const kind = map === 'urban' ? 'tree' : 'traffic';
    h.el.recordBtn.click();
    if (kind === 'tree') {
      Object.assign(h.api.state, { x: 80, z: -2.35, h: 0, v: 10 });
    } else {
      const car = engine.trafficPoses(h.api.state)[0];
      Object.assign(h.api.state, {
        x: car.x - 4.06 * Math.sin(car.h),
        z: car.z - 4.06 * Math.cos(car.h),
        h: car.h,
        v: 22,
      });
    }
    h.key('w');
    h.step(1);
    assert.deepEqual(h.api.state, engine.initialState(map));
    assert(h.api.paused);
    const episode = h.api.episodes.at(-1);
    assert.equal(episode.end_reason, 'collision');
    assert.equal(episode.controls.length, 1);
    assert.equal(episode.controls[0].collision_kind, kind);
    assert.equal(episode.controls[0].collision, true);
    assert.notEqual(episode.controls[0].next_state.z_m, spawn.z);
    assert(Math.abs(h.api.frames.at(-1).dt_s - 1 / 60) < 1e-8);
    h.key('w', 'keydown', h.el.viewport, true);
    h.step(5);
    assert.equal(h.api.state.time, 0);
    assert(h.api.paused);
    h.key('w', 'keyup');
    h.key('w');
    h.step(1);
    assert(!h.api.paused);
    assert(h.api.state.v > 0);
    h.key('w', 'keyup');
  }

  await h.el.exportBtn.onclick();
  const zip = await JSZip.loadAsync(await h.downloads[0].arrayBuffer());
  for (const episode of h.api.episodes) {
    const metadata = JSON.parse(await zip.file(episode.id + '/episode.json').async('string'));
    const impact = JSON.parse((await zip.file(episode.id + '/controls.jsonl').async('string')).trim());
    assert.equal(metadata.end_reason, 'collision');
    assert.equal(impact.collision_kind, episode.map_id === 'urban' ? 'tree' : 'traffic');
  }
});

test('wall collisions still block the car at the impact point', () => {
  const h = harness();
  h.api.selectEnvironment('fork');
  h.el.startBtn.click();
  Object.assign(h.api.state, { x: 0, z: engine.mapConfig('fork').bounds.z - 2.05, h: 0, v: 10 });
  h.key('w');
  h.step(1);
  assert.equal(h.api.state.collisionKind, 'obstacle');
  h.step(20);
  assert(h.api.state.z > 180);
  assert(h.api.state.z <= engine.mapConfig('fork').bounds.z - 2);
  assert(!h.api.paused);
});
