import{clamp,roadPoint,onRoad,initialState,step,render,drawMap,features,fit,predict,keyboardAction,normalizeAction,validModel,MAPS,mapConfig}from'./engine.js?v=9';
const $=id=>document.getElementById(id),world=$('world'),sensor=$('sensor');let state=initialState(),action={steering:0,throttle:0,brake:0,reverse:false},heldInputs=new Map(),paused=true,chase=true,recording=false,episode=null,episodes=[],frames=[],model=null,policy=false,inferencePending=false,policyGeneration=0,endpointBudget=0,controller=null,recordTicks=0,policyTicks=0,tick=0,totalBytes=0,last=performance.now(),acc=0,toastTimer,busy=false,exportedFrames=0,lastSensorAt=-Infinity;const sessionId=crypto.randomUUID().slice(0,8);
const FIXED_DT=1/60,MAX_FRAMES=1800,MAX_IMAGE_BYTES=80*1024*1024;
function toast(s){$('toast').textContent=s;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,5000);}
function resize(){const r=world.getBoundingClientRect();world.width=Math.min(1400,Math.round(r.width*devicePixelRatio));world.height=Math.round(world.width*r.height/r.width);render(world,state,chase);}
new ResizeObserver(resize).observe(world);window.addEventListener('resize',resize);
function ui(){const speed=Math.round(Math.abs(state.v)*3.6),road=onRoad(state.x,state.z,state.map);$('speed').textContent=String(speed).padStart(2,'0');$('gear').textContent=state.gear<0?'R':'D';$('steerValue').textContent=action.steering.toFixed(2);$('steerBar').style.left=`${50+action.steering*50}%`;$('throttleValue').textContent=Math.round(action.throttle*100)+'%';$('brakeValue').textContent=Math.round(action.brake*100)+'%';$('throttleBar').style.width=action.throttle*100+'%';$('brakeBar').style.width=action.brake*100+'%';$('headingValue').textContent=String(Math.round(((state.h*180/Math.PI)%360+360)%360)).padStart(3,'0')+'°';$('positionValue').textContent=`X ${state.x.toFixed(1)} · Z ${state.z.toFixed(1)}`;$('simTime').textContent=`${String(Math.floor(state.time/60)).padStart(2,'0')}:${(state.time%60).toFixed(1).padStart(4,'0')}`;$('distance').textContent=Math.round(state.distance)+' m traveled';$('roadStatus').textContent=state.hit?'COLLISION':road?'ON ROAD':'OFF ROAD';$('roadStatus').style.color=state.hit||!road?'#ffc58c':'#c1f879';$('offroadValue').textContent=state.offroad.toFixed(1)+' s';$('collisionValue').textContent=state.collisions;$('modeBadge').textContent=recording?'● RECORDING':policy?'POLICY CONTROL':'MANUAL CONTROL';drawMap($('minimap'),state);}
function datasetUI(){const n=frames.length;$('sampleCount').textContent=n.toLocaleString()+' frames';$('episodeCount').textContent=episodes.length+(episode?1:0);$('durationCount').textContent=(frames.reduce((s,r)=>s+r.dt_s,0)).toFixed(1)+' s';$('sizeCount').textContent=(totalBytes/1e6).toFixed(1)+' MB';$('exportBtn').disabled=busy||!n;$('captureState').textContent=recording?(paused?'Recording paused':'Capturing synchronized frames'):'Ready to capture';$('recordBtn').innerHTML=recording?'<span class="record-icon"></span> Stop recording <kbd>R</kbd>':'<span class="record-icon"></span> Start recording <kbd>R</kbd>';$('instruction').disabled=recording||policy||busy;$('rate').disabled=recording||busy;$('mapSelect').disabled=recording||policy||busy;const all=[...episodes,...(episode?[episode]:[])];if(all.length){$('datasetList').className='dataset-list has-data';$('datasetList').replaceChildren(...all.slice().reverse().map(e=>{const div=document.createElement('div');div.className='episode-row';const name=document.createElement('div');name.textContent=e.id;const span=document.createElement('span');span.textContent=e.frames+' frames'+(e===episode?' · live':'');div.append(name,span);return div;}));}}
function stopPolicy(message='Policy stopped. Manual control restored.'){policy=false;policyGeneration++;$('modelSource').disabled=busy;$('mapSelect').disabled=recording||busy;$('endpoint').disabled=false;$('instruction').disabled=recording||busy;controller?.abort();inferencePending=false;endpointBudget=0;action={steering:0,throttle:0,brake:0,reverse:false};$('testBtn').textContent='▶ Run policy';$('policyStatus').textContent=message;}
function setPaused(v){paused=v;heldInputs.clear();if(v){action={steering:0,throttle:0,brake:0,reverse:false};if(policy)stopPolicy();}$('pauseOverlay').hidden=!v;$('pauseOverlay').querySelector('strong').textContent=state.time?'Simulation paused.':'Ready when you are.';$('pauseOverlay').querySelector('span').textContent=state.time?'Resume whenever you’re ready.':'Click the scene, then hold W to drive.';$('startBtn').innerHTML=state.time?'Resume driving ↗':'Start driving ↗';acc=0;last=performance.now();datasetUI();}
function startRecording(){if(busy)return;if(recording){finishInterval();recording=false;if(episode?.frames)episodes.push(episode);episode=null;datasetUI();return;}if(frames.length>=MAX_FRAMES||totalBytes>=MAX_IMAGE_BYTES){toast('This tab has reached its frame or image-memory limit. Export the dataset, then reload for another session.');return;}if(policy)stopPolicy();const config=mapConfig(state.map);episode={id:sessionId+'_episode_'+String(episodes.length+1).padStart(3,'0'),created_at:new Date().toISOString(),environment:config.version,map_id:config.id,instruction:$('instruction').value.trim(),fps:Number($('rate').value),initial_state:structuredClone(state),frames:0,controls:[]};recording=true;recordTicks=0;if(paused)setPaused(false);$('viewport').focus();datasetUI();}
function finishInterval(){const row=frames.at(-1);if(row&&episode&&row.episode_id===episode.id)row.dt_s=Math.max(0,state.time-row.timestamp_s);}
function capture(){if(!recording)return;if(frames.length>=MAX_FRAMES||totalBytes>=MAX_IMAGE_BYTES){startRecording();setPaused(true);toast('Capture limit reached (1,800 frames or 80 MB of images). Export your dataset to continue in a new session.');return;}finishInterval();render(sensor,state,false);const png=sensor.toDataURL('image/png'),idx=episode.frames;const row={episode_id:episode.id,environment:episode.environment,map_id:episode.map_id,frame_index:idx,timestamp_s:state.time,dt_s:0,nominal_dt_s:1/episode.fps,image:`${episode.id}/frames/${String(idx).padStart(6,'0')}.png`,instruction:episode.instruction,action:{...action},state:{x_m:state.x,z_m:state.z,heading_rad:state.h,speed_mps:Math.abs(state.v),signed_speed_mps:state.v,gear:state.gear<0?'R':'D'},on_road:onRoad(state.x,state.z,state.map),collision:state.hit,source:'manual',features:features(sensor,state.v),png};frames.push(row);episode.frames++;totalBytes+=Math.floor(png.split(',')[1].length*.75);datasetUI();}
function manualAction(){
  const commands=new Set();
  for(const input of heldInputs.values()){
    for(const command of input)commands.add(command);
  }
  action=keyboardAction(commands,state,action,FIXED_DT);
}
function crossedFinishLine(before,after,finish){
  if(!finish||before.z_m>=finish.z||after.z<finish.z)return false;
  const fraction=(finish.z-before.z_m)/(after.z-before.z_m);
  const crossingX=before.x_m+fraction*(after.x-before.x_m);
  return Math.abs(crossingX-finish.x)<=finish.halfWidth;
}
function simTick(){
  try{
    if(!policy)manualAction();
    else if($('modelSource').value==='baseline'&&policyTicks++%6===0){
      render(sensor,state,false);
      action=predict(model,features(sensor,state.v));
    }
    if(recording&&recordTicks++%(60/episode.fps)===0)capture();
    if(paused)return;
    const control=recording?{
      timestamp_s:state.time,dt_s:FIXED_DT,frame_index:Math.max(0,episode.frames-1),
      action:{...action},
      state:{x_m:state.x,z_m:state.z,heading_rad:state.h,signed_speed_mps:state.v,gear:state.gear<0?'R':'D'}
    }:null;
    step(state,action,FIXED_DT);
    if(control){
      control.collision=state.hit;
      if(state.hit)control.collision_kind=state.collisionKind;
      control.next_state={x_m:state.x,z_m:state.z,heading_rad:state.h,signed_speed_mps:state.v,gear:state.gear<0?'R':'D'};
      episode.controls.push(control);
      finishInterval();
    }
    if(state.collisionKind==='tree'||state.collisionKind==='traffic'){
      if(episode)episode.end_reason='collision';
      const object=state.collisionKind==='tree'?'a tree':'another car';
      const message='Hit '+object+'. Returned to the start.';
      resetVehicle(message);
      toast(message);
    }else if(recording&&crossedFinishLine(control.state,state,mapConfig(state.map).finish)){
      episode.end_reason='finish_line';
      startRecording();
      toast('Finish line crossed. Episode saved in this tab.');
    }
    tick++;
  }catch(e){
    if(recording)startRecording();
    stopPolicy();
    setPaused(true);
    toast('Simulation paused: '+e.message);
  }
}
async function queryEndpoint(){if(inferencePending||paused||!policy)return;inferencePending=true;const gen=policyGeneration;controller=new AbortController();const requestController=controller;const timer=setTimeout(()=>requestController.abort(),10000);render(sensor,state,false);const began=performance.now(),config=mapConfig(state.map);try{const response=await fetch($('endpoint').value.trim(),{method:'POST',headers:{'Content-Type':'application/json'},signal:requestController.signal,body:JSON.stringify({schema:'drive-lab-observation-v3',environment:config.version,map_id:config.id,image_base64:sensor.toDataURL('image/png').split(',')[1],image_mime:'image/png',width:320,height:180,instruction:$('instruction').value.trim(),timestamp_s:state.time,speed_mps:Math.abs(state.v),signed_speed_mps:state.v,gear:state.gear<0?'R':'D',previous_action:action})});if(!response.ok)throw Error('Server returned HTTP '+response.status);const body=await response.json(),a=body.action??body;const normalized=normalizeAction(a);if(gen!==policyGeneration)return;action=normalized;acc=0;endpointBudget=6;$('policyStatus').textContent=`Connected · ${Math.round(performance.now()-began)} ms inference · 0.1 s per action`;}catch(err){if(gen===policyGeneration){stopPolicy();setPaused(true);$('policyStatus').textContent='Inference stopped: '+(err.name==='AbortError'?'request exceeded 10 seconds.':err.message);toast('Model connection stopped. Check the endpoint and its CORS settings.');}}finally{clearTimeout(timer);if(gen===policyGeneration)inferencePending=false;}}
function loop(now){const elapsed=Math.min((now-last)/1000,.1);last=now;if(!paused){if(policy&&$('modelSource').value==='endpoint'){if(endpointBudget>0){acc+=elapsed;while(acc>=FIXED_DT&&endpointBudget>0&&!paused){endpointBudget--;acc-=FIXED_DT;simTick();}if(endpointBudget===0)acc=0;}else{acc=0;queryEndpoint();}}else{acc+=elapsed;while(acc>=FIXED_DT&&!paused){acc-=FIXED_DT;simTick();}}}else acc=0;render(world,state,chase);if(now-lastSensorAt>=50){render(sensor,state,false);lastSensorAt=now;}ui();requestAnimationFrame(loop);}
function editable(e){return e.target.closest('input,textarea,select,dialog,[contenteditable="true"]');}
const keyMap={arrowup:'w',arrowdown:'s',arrowleft:'a',arrowright:'d'};
window.addEventListener('keydown',e=>{if(editable(e)||e.ctrlKey||e.metaKey||e.altKey||busy)return;if(e.key===' '&&e.target.closest('button'))return;const key=e.key.toLowerCase(),k=keyMap[key]||key;if(['w','a','s','d','b',' ','r'].includes(k)){e.preventDefault();if(k===' '&&!e.repeat){setPaused(!paused);return;}if(k==='r'&&!e.repeat){startRecording();return;}if('wasdb'.includes(k)&&k.length===1){if(policy){stopPolicy('Keyboard takeover.');toast('Manual control restored.');}if(paused){
  if(e.repeat)return;
  setPaused(false);
}heldInputs.set('key:'+key,k);}}});
window.addEventListener('keyup',e=>heldInputs.delete('key:'+e.key.toLowerCase()));window.addEventListener('blur',()=>{if(!paused)setPaused(true);});document.addEventListener('visibilitychange',()=>{if(document.hidden)setPaused(true);});window.addEventListener('beforeunload',e=>{if(frames.length>exportedFrames){e.preventDefault();e.returnValue='';}});
$('startBtn').onclick=()=>{setPaused(false);$('viewport').focus();};$('viewport').addEventListener('pointerdown',e=>{if(!e.target.closest('button'))$('viewport').focus();});$('recordBtn').onclick=startRecording;$('resetBtn').onclick=()=>{if(!busy)resetVehicle('Vehicle reset. Ready for another run.');};
function resetVehicle(message){
  if(recording)startRecording();
  stopPolicy(message);
  state=initialState(state.map);
  setPaused(true);
  ui();
}
const drivePanel=$('drivePanel'),fullscreenBtn=$('fullscreenBtn');
fullscreenBtn.onclick=async()=>{
  try{
    if(document.fullscreenElement===drivePanel){
      await document.exitFullscreen();
    }else if(document.fullscreenEnabled){
      await drivePanel.requestFullscreen();
    }else{
      toast('Fullscreen is unavailable in this browser or view.');
    }
  }catch{
    toast('Could not switch fullscreen mode.');
  }
};
drivePanel.addEventListener('fullscreenchange',()=>{
  fullscreenBtn.textContent=document.fullscreenElement===drivePanel?'Exit fullscreen':'Fullscreen';
  $('viewport').focus({preventScroll:true});
  resize();
});
window.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&document.fullscreenElement===drivePanel){
    e.preventDefault();
    fullscreenBtn.click();
  }
});
$('chaseBtn').onclick=()=>{chase=true;$('chaseBtn').classList.add('active');$('driverBtn').classList.remove('active');$('viewport').focus();};$('driverBtn').onclick=()=>{chase=false;$('driverBtn').classList.add('active');$('chaseBtn').classList.remove('active');$('viewport').focus();};
for(const btn of document.querySelectorAll('[data-key]')){
  btn.addEventListener('pointerdown',e=>{
    e.preventDefault();
    if(busy)return;
    if(policy)stopPolicy();
    if(paused)setPaused(false);
    heldInputs.set('pointer:'+e.pointerId,btn.dataset.key);
    btn.setPointerCapture(e.pointerId);
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture']){
    btn.addEventListener(event,e=>heldInputs.delete('pointer:'+e.pointerId));
  }
}
function tab(record){$('recordPanel').hidden=!record;$('modelPanel').hidden=record;for(const [id,active]of[['recordTab',record],['modelTab',!record]]){$(id).classList.toggle('active',active);$(id).setAttribute('aria-selected',String(active));}}
$('recordTab').onclick=()=>tab(true);$('modelTab').onclick=()=>tab(false);$('modelSource').onchange=()=>{if(policy){stopPolicy();setPaused(true);}const baseline=$('modelSource').value==='baseline';$('baselineFields').hidden=!baseline;$('endpointFields').hidden=baseline;};
function selectEnvironment(id,notify=true){if(recording||policy||busy){$('mapSelect').value=state.map;return;}const config=mapConfig(id);$('mapSelect').value=id;state=initialState(id);action={steering:0,throttle:0,brake:0,reverse:false};$('environmentDescription').textContent='/ '+config.description;$('sceneEnvironment').textContent=config.name.toUpperCase();$('minimapLabel').textContent=config.name.toUpperCase();$('instruction').value=config.instruction;setPaused(true);render(world,state,chase);render(sensor,state,false);ui();if(notify)toast(`${config.name} loaded. Your existing recorded episodes are preserved.`);}
$('mapSelect').onchange=e=>selectEnvironment(e.target.value);
function setBusy(v){busy=v;for(const id of['recordBtn','trainBtn','testBtn','resetBtn','startBtn','loadModelBtn','modelSource','mapSelect'])$(id).disabled=v;datasetUI();$('exportBtn').disabled=v||!frames.length;}
function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
const readme=`# Drive Lab dataset\n\nEducational driving simulation. Coordinates and controls are simplified and are not calibrated to a real vehicle. Environments include Urban loop, Forked road, Highway, and Crossroads. The environment and map_id fields identify the exact map for every episode and frame.\n\nEach episode has PNG RGB frames (320x180) and actions.jsonl. A row contains the observation BEFORE its action is applied. dt_s is the actual simulation interval covered by the frame; nominal_dt_s is the requested camera interval. actions.jsonl contains instantaneous image/action labels. controls.jsonl records EVERY 60 Hz applied action, pre/post vehicle state, and collision result, so control changes between camera frames can be replayed accurately. Timestamp is simulation time in seconds. A paused tab does not add samples.\n\nAction convention: steering -1 left, +1 right (normalized maximum wheel angle 0.48 rad); throttle and brake 0..1; reverse is a boolean gear request. Braking opposes motion in both directions, and gear changes require stopping. World +Z is forward at heading 0; +X is right; positive heading turns right. speed_mps is the absolute speed; signed_speed_mps is negative in reverse. Gear is D or R. W accelerates forward; S brakes then reverses; B brakes without changing gear. Maximum speeds: forward 22 m/s, reverse 6 m/s. Collisions block the full car footprint against buildings, tree trunks, lamp posts, boundary walls, and traffic. PNG files exclude UI overlays. Camera horizontal FOV is approximately 64.6 degrees (focal length 0.79*width); camera height is 1.55 m and downward pitch is 0.035 rad.\n\nTrain outside this app with your own VLA framework, pairing each image and instruction with the action vector. Split by EPISODE before making temporal windows to avoid leakage. For language conditioning, collect the same junction with different instructions and demonstrate the intended branch. The included browser ridge baseline ignores language and uses a 12x6 grayscale camera grid plus speed. It is not a pretrained VLA.\n\nRun a model via an HTTPS POST endpoint with CORS allowing the origin of the simulator. Request: {schema, environment, map_id, image_base64, image_mime, width, height, instruction, timestamp_s, speed_mps, signed_speed_mps, gear, previous_action}. Return {steering, throttle, brake, reverse} or {action:{steering, throttle, brake, reverse}}. The simulator waits for inference, then advances 0.1 seconds, so slow inference does not silently drop action labels. Requests time out after 10 seconds; failures pause the run. Do not place API secrets in browser code.\n\nThe browser retains data only in this open tab. Export before closing. Limit: 1800 frames or approximately 80 MB of PNG images per tab. More sessions can be combined externally using unique episode folders.\n`;
$('exportBtn').onclick=async()=>{if(busy)return;if(recording)startRecording();setPaused(true);setBusy(true);$('exportBtn').disabled=true;$('exportBtn').textContent='Preparing dataset…';try{const zip=new JSZip();for(const e of episodes){const rows=frames.filter(r=>r.episode_id===e.id);for(const r of rows)zip.file(r.image,r.png.split(',')[1],{base64:true});zip.file(`${e.id}/actions.jsonl`,rows.map(({png,features,...r})=>JSON.stringify(r)).join('\n')+'\n');zip.file(`${e.id}/controls.jsonl`,e.controls.map(r=>JSON.stringify(r)).join('\n')+'\n');const {controls,...metadata}=e;zip.file(`${e.id}/episode.json`,JSON.stringify(metadata,null,2));}const environmentIds=[...new Set(episodes.map(e=>e.environment))];zip.file('manifest.json',JSON.stringify({schema:'drive-lab-dataset-v3',session_id:sessionId,created_at:new Date().toISOString(),environments:environmentIds,camera:{width:320,height:180,format:'PNG',color:'RGB'},action_order:['steering','throttle','brake','reverse'],frame_count:frames.length,episodes:episodes.map(({id,frames,fps,instruction,environment,map_id})=>({id,frames,fps,instruction,environment,map_id})),physics_hz:60,observation_timing:'before action integration',limitations:'Simplified bidirectional bicycle dynamics with footprint collision blocking. Exact 60 Hz control history in controls.jsonl; image labels are instantaneous.'},null,2));zip.file('README.md',readme);const blob=await zip.generateAsync({type:'blob',compression:'STORE'});download(blob,'drive-lab-dataset-'+new Date().toISOString().replace(/[:.]/g,'-')+'.zip');exportedFrames=frames.length;toast('Dataset exported with images, map IDs, frame labels, and exact control history.');}catch(e){toast('Export failed: '+e.message);}finally{setBusy(false);$('exportBtn').disabled=!frames.length;$('exportBtn').innerHTML='↓ Export dataset <span>.ZIP</span>';}};
$('trainBtn').onclick=async()=>{if(busy)return;if(recording)startRecording();setPaused(true);if(frames.length<50){toast('Record at least 50 frames before training.');return;}setBusy(true);$('trainBtn').disabled=true;$('trainingStatus').textContent='Fitting image → action weights…';await new Promise(r=>setTimeout(r,30));try{let train,val,split;if(episodes.length>=2){const held=episodes.at(-1).id;train=frames.filter(r=>r.episode_id!==held);val=frames.filter(r=>r.episode_id===held);split='held-out episode';}else{const cut=Math.floor(frames.length*.8);train=frames.slice(0,cut);val=frames.slice(cut);split='temporal holdout; adjacent frames may inflate results';}const evalModel=fit(train);let err=0;for(const r of val){const p=predict(evalModel,r.features);for(const k of['steering','throttle','brake','reverse'])err+=(p[k]-r.action[k])**2;}const mse=err/val.length/4;model=fit(frames);model.validation={mse,frames:val.length,split};$('trainingStatus').textContent=`Trained on ${frames.length} frames. Validation action MSE: ${mse.toFixed(4)} (${split}). Final model refit on all frames.`;$('saveModelBtn').disabled=false;toast('Baseline trained. Reset the car and run the policy.');}catch(e){$('trainingStatus').textContent='Training failed: '+e.message;}finally{setBusy(false);$('trainBtn').disabled=false;}};
$('saveModelBtn').onclick=()=>download(new Blob([JSON.stringify(model)],{type:'application/json'}),'drive-lab-policy.json');$('loadModelBtn').onclick=()=>$('modelFile').click();$('modelFile').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;if(file.size>2000000)throw Error('Model JSON must be smaller than 2 MB.');const m=JSON.parse(await file.text());if(!validModel(m))throw Error('Use a compatible Drive Lab linear policy JSON. Connect other models through an endpoint.');if(policy){stopPolicy();setPaused(true);}model=m;$('saveModelBtn').disabled=false;$('trainingStatus').textContent='Loaded '+file.name;toast('Model loaded. Ready to test.');}catch(err){toast(err.message);}e.target.value='';};
$('testBtn').onclick=()=>{if(busy)return;if(policy){stopPolicy();setPaused(true);return;}const source=$('modelSource').value;if(source==='baseline'&&!model){toast('Train or load a baseline first.');return;}if(source==='endpoint'){try{const url=new URL($('endpoint').value.trim());if(url.protocol!=='https:')throw Error();}catch{toast('Enter a valid HTTPS inference endpoint.');return;}}if(recording)startRecording();heldInputs.clear();if(source==='baseline')state=initialState($('mapSelect').value);else{state.offroad=0;state.collisions=0;state.hit=false;state.contactTime=-1;}policyTicks=0;endpointBudget=0;setPaused(false);policy=true;policyGeneration++;$('modelSource').disabled=true;$('mapSelect').disabled=true;$('endpoint').disabled=true;$('instruction').disabled=true;$('testBtn').textContent='■ Stop policy';$('policyStatus').textContent=source==='baseline'?'Image policy running at 10 Hz from a clean start.':'Connecting to your model…';$('viewport').focus();};
function showDialog(title,html){setPaused(true);$('dialogTitle').textContent=title;$('dialogContent').innerHTML=html;$('guide').showModal();}
$('guideBtn').onclick=()=>showDialog('A lap from data to policy',`<ol><li><strong>Choose a map.</strong> Use Urban loop for basic lane following, Forked road for instruction-conditioned branch choice, Highway for speed and following-distance behavior, or Crossroads for turn commands. Changing maps resets the vehicle but preserves completed episodes.</li><li><strong>Drive.</strong> Click the scene. Hold W or ↑ to accelerate; S or ↓ brakes, then reverses; B brakes in either direction; A/D or ←/→ steer. Space pauses. Hold W to brake while reversing, then move forward. The driver camera always supplies the model image, even in chase view.</li><li><strong>Record.</strong> Write an instruction, choose a capture rate, and press R. Collect varied turns, braking and recoveries. For VLA learning, record the same junction with different instructions and matching actions.</li><li><strong>Export.</strong> Download a ZIP of real PNG frames, map-aware labels and exact 60 Hz controls. Export before closing: data is held only in this tab.</li><li><strong>Train and test.</strong> The browser baseline ignores language. A connected VLA receives the selected environment and instruction with every observation. Keyboard controls immediately take over.</li></ol><p>This is a simplified educational simulator with four environments and moving traffic. It supports practicing the data and control loop; it does not reproduce CARLA physics or establish real-world driving safety.</p>`);
$('contractBtn').onclick=()=>showDialog('Connect your model',`<p>Your HTTPS server must accept cross-origin POST requests and OPTIONS preflight from this site's origin. No authentication headers are sent. Use a dedicated development endpoint.</p><h3>Request · JSON</h3><pre>{
  "schema": "drive-lab-observation-v3",
  "environment": "forked-road-v3",
  "map_id": "fork",
  "image_base64": "&lt;PNG bytes, base64 encoded&gt;",
  "image_mime": "image/png",
  "width": 320, "height": 180,
  "instruction": "Follow the road…",
  "timestamp_s": 12.5,
  "speed_mps": 4.2, "signed_speed_mps": 4.2, "gear": "D",
  "previous_action": {
    "steering": 0.0, "throttle": 0.4, "brake": 0.0, "reverse": false
  }
}</pre><h3>Response · JSON</h3><pre>{"steering": -0.2, "throttle": 0.3, "brake": 0.0, "reverse": false}</pre><p>Steering: −1 left to +1 right. Throttle and brake: 0–1. Set reverse: true to request reverse; omit it for forward. Gear changes brake to a stop first. The simulation waits for each prediction, then advances 0.1 seconds. Invalid responses or a 10-second timeout pause the run. Host your Python model separately; inference and VLA training do not run on the site's server.</p>`);
$('closeGuide').onclick=()=>$('guide').close();$('guide').addEventListener('click',e=>{const r=$('guide').getBoundingClientRect();if(e.target===$('guide')&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))$('guide').close();});$('guide').addEventListener('close',()=>$('viewport').focus());document.addEventListener('focusin',e=>{if(editable(e))heldInputs.clear();});
selectEnvironment('urban',false);resize();render(sensor,state,false);datasetUI();ui();requestAnimationFrame(loop);
