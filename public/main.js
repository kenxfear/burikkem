// BurikCam — Redesain + Settings + "semut" blur + performance-friendly loop
const $ = (id)=> document.getElementById(id);

// Elements
const preview = $('preview');
const canvas = $('stage');
const overlay = $('overlay');
const modeSel = $('mode');
const resSel = $('res');
const permBtn = $('perm');
const switchBtn = $('switchCam');
const startRecBtn = $('startRec');
const stopRecBtn = $('stopRec');
const snapBtn = $('snap');
const dlBtn = $('download');
const dlLink = $('dlLink');
const statusEl = $('status');
const vhsChk = $('vhs');
const noiseChk = $('noise');
const ditherChk = $('dither');
const noiseLvl = $('noiseLvl');
const contrast = $('contrast');
const shift = $('shift');
const fpsRange = $('fps');
const blurStyle = $('blurStyle');
const blurInt = $('blurInt');
const perfMode = $('perfMode');
const presetsBtn = $('presetsBtn');
const settingsBtn = $('settingsBtn');
const settingsModal = $('settingsModal');
const closeSettings = $('closeSettings');
const modalSave = $('modalSave');
const modalBlurStyle = $('modalBlurStyle');
const modalBlurInt = $('modalBlurInt');
const modalPerfMode = $('modalPerfMode');
const saveSettingsBtn = $('saveSettings');
const resetSettingsBtn = $('resetSettings');
const onboardPerm = $('onboardPerm');
const quickStart = $('quickStart');
const cameraSelect = $('cameraSelect');
const presetButtons = document.querySelectorAll('[data-preset]');

let currentStream = null, micStream = null, recorder = null, chunks = [];
let selectedDeviceId = '', useBack = true, cameras = [];
let drawLoop = null, lastFrameTime = 0, fpsLimit = 30;

// Helpers
const log = (t)=> statusEl.textContent = t;
const parseRes = ()=> { const [w,h]=resSel.value.split('x').map(Number); return {w,h}; };

async function stopStream(stream){ if(!stream) return; stream.getTracks().forEach(t=>t.stop()); }

// save/load settings
const SETTINGS_KEY = 'burikcam:settings';
const defaultSettings = {
  vhs:true, noise:true, dither:false, noiseLvl:40, contrast:10, shift:1,
  fps:30, blurStyle:'semut', blurInt:6, perfMode:false, res:'160x120'
};
function loadSettings(){ try{ const s = JSON.parse(localStorage.getItem(SETTINGS_KEY)); return {...defaultSettings, ...s}; }catch(e){ return {...defaultSettings}; } }
function saveSettings(s){ localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); log('Pengaturan disimpan.'); }

// apply settings to UI
function applySettingsToUI(s){
  vhsChk.checked = !!s.vhs; noiseChk.checked = !!s.noise; ditherChk.checked = !!s.dither;
  noiseLvl.value = s.noiseLvl; contrast.value = s.contrast; shift.value = s.shift;
  fpsRange.value = s.fps; blurStyle.value = s.blurStyle; blurInt.value = s.blurInt; perfMode.checked = s.perfMode;
  resSel.value = s.res;
}
function readUISettings(){ return {
  vhs: vhsChk.checked, noise: noiseChk.checked, dither: ditherChk.checked,
  noiseLvl: parseInt(noiseLvl.value,10), contrast: parseInt(contrast.value,10), shift: parseInt(shift.value,10),
  fps: parseInt(fpsRange.value,10), blurStyle: blurStyle.value, blurInt: parseInt(blurInt.value,10),
  perfMode: perfMode.checked, res: resSel.value
}; }

// camera enumeration
async function listCameras(){
  try{
    const devs = await navigator.mediaDevices.enumerateDevices();
    cameras = devs.filter(d=>d.kind==='videoinput');
    cameraSelect.innerHTML = '<option value="">(otomatis)</option>';
    cameras.forEach((c,idx)=>{ const opt=document.createElement('option'); opt.value=c.deviceId; opt.textContent=c.label||`Kamera ${idx+1}`; cameraSelect.appendChild(opt); });
    if(selectedDeviceId) cameraSelect.value = selectedDeviceId;
  }catch(e){ /* ignore */ }
}

// init media
async function initMedia(){
  const s = readUISettings();
  const {w,h} = parseRes();
  fpsLimit = s.fps || 30;

  await stopStream(currentStream); await stopStream(micStream);

  const videoConstraints = selectedDeviceId ? { deviceId:{exact:selectedDeviceId}, width:{ideal:w}, height:{ideal:h}, frameRate:{ideal:fpsLimit} }
                                            : { facingMode: useBack ? 'environment' : 'user', width:{ideal:w}, height:{ideal:h}, frameRate:{ideal:fpsLimit} };
  const constraints = { audio:true, video: videoConstraints };

  log('Minta izin perangkat...');
  const stream = await navigator.mediaDevices.getUserMedia(constraints);
  currentStream = stream;
  micStream = new MediaStream(stream.getAudioTracks());
  preview.srcObject = stream;
  await preview.play();
  await listCameras();
  overlay.classList.add('hidden');
  snapBtn.classList.toggle('hidden', modeSel.value!=='photo');
  startRecBtn.classList.toggle('hidden', modeSel.value==='photo');
  stopRecBtn.classList.add('hidden'); dlBtn.classList.add('hidden');
  canvas.classList.add('hidden');
  log(`Izin OK — ${w}×${h} @ ${fpsLimit}fps`);
  startDrawLoop();
}

// optimized draw loop using requestAnimationFrame and time accumulator
function startDrawLoop(){
  stopDrawLoop();
  const settings = readUISettings();
  const {w,h} = parseRes();
  canvas.width = w; canvas.height = h; canvas.classList.remove('hidden');
  const ctx = canvas.getContext('2d', { alpha:false });
  let acc = 0, last = performance.now();
  const target = 1000 / Math.max(8, settings.fps || 30);

  function frame(now){
    acc += now - last; last = now;
    if (acc >= target){
      acc = acc % target;
      // draw and apply effects
      ctx.drawImage(preview, 0, 0, w, h);
      try{ applyEffects(ctx, w, h, settings); }catch(e){ console.error(e); }
    }
    drawLoop = requestAnimationFrame(frame);
  }
  drawLoop = requestAnimationFrame(frame);
}

function stopDrawLoop(){ if(drawLoop) cancelAnimationFrame(drawLoop); drawLoop = null; }

// Effects: contrast, noise, dither, vhs scanlines, shift, blur styles
function applyEffects(ctx, w, h, settings){
  const img = ctx.getImageData(0,0,w,h);
  const d = img.data;
  const copy = new Uint8ClampedArray(d);
  const k = (settings.contrast||0)/100;
  const f = (259 * (k*255 + 255)) / (255 * (259 - k*255));
  const cshift = settings.shift|0;
  const doDither = settings.dither;
  const bayer4 = [0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5];
  const nLevel = settings.noiseLvl||0;
  const addNoise = settings.noise;
  const vhs = settings.vhs;

  for (let y=0;y<h;y++){
    const yW = y*w*4;
    for (let x=0;x<w;x++){
      const i = yW + x*4;
      let srcIdx = i;
      if (cshift){
        const dx = (x + (y%2?cshift:-cshift));
        const sx = Math.max(0, Math.min(w-1, dx));
        srcIdx = yW + sx*4;
      }
      let r = copy[srcIdx], g = copy[srcIdx+1], b = copy[srcIdx+2], a = d[i+3];
      r = f*(r-128)+128; g = f*(g-128)+128; b = f*(b-128)+128;
      if (addNoise){
        r += (Math.random()*2-1)*nLevel;
        g += (Math.random()*2-1)*nLevel;
        b += (Math.random()*2-1)*nLevel;
      }
      if (doDither){
        const m = bayer4[(y&3)*4 + (x&3)];
        const th = (m/16 - 0.5) * 32;
        r += th; g += th; b += th;
      }
      if (vhs && (y%2===1)){ r*=0.88; g*=0.88; b*=0.88; }
      d[i]=clamp(r); d[i+1]=clamp(g); d[i+2]=clamp(b); d[i+3]=a;
    }
  }
  ctx.putImageData(img,0,0);

  // Apply blur after pixel ops if needed
  if (settings.blurStyle && settings.blurStyle !== 'none' && settings.blurInt > 0){
    if (settings.blurStyle === 'soft') gaussianSoftBlur(ctx, w, h, settings.blurInt, settings.perfMode);
    else if (settings.blurStyle === 'semut') semutBlur(ctx, w, h, settings.blurInt, settings.perfMode);
  }
}

function clamp(v){ return Math.max(0, Math.min(255, v|0)); }

// soft gaussian-ish blur (fast multiple downscale/upscale passes)
function gaussianSoftBlur(ctx, w, h, intensity, perf){
  // lower intensity and resolution on perf mode
  const passes = perf ? 1 : 2;
  const scale = Math.max(0.25, 1 - intensity/40);
  const tmp = document.createElement('canvas');
  tmp.width = Math.max(1, Math.round(w*scale)); tmp.height = Math.max(1, Math.round(h*scale));
  const tctx = tmp.getContext('2d');
  // downscale
  tctx.drawImage(canvas, 0, 0, tmp.width, tmp.height);
  // upscale with slight alpha layering to simulate blur
  ctx.save();
  ctx.globalAlpha = 0.9;
  for (let i=0;i<passes;i++){
    const ox = (i - (passes/2)) * (intensity/12);
    const oy = (i - (passes/2)) * (intensity/12);
    ctx.drawImage(tmp, ox, oy, w, h);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

// semut blur: grainy multi-offset copies at low alpha -> "semut" fuzzy edges
function semutBlur(ctx, w, h, intensity, perf){
  const steps = perf ? Math.max(1, Math.floor(intensity/4)) : Math.max(2, Math.floor(intensity/2));
  const alpha = perf ? 0.08 : 0.06;
  // capture current image
  const snap = ctx.getImageData(0,0,w,h);
  const tmp = document.createElement('canvas'); tmp.width=w; tmp.height=h;
  const t = tmp.getContext('2d'); t.putImageData(snap,0,0);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i=0;i<steps;i++){
    const ang = Math.random()*Math.PI*2;
    const r = (Math.random()*intensity) * 0.6;
    const ox = Math.round(Math.cos(ang)*r), oy = Math.round(Math.sin(ang)*r);
    ctx.globalAlpha = alpha;
    ctx.drawImage(tmp, ox, oy, w, h);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.restore();
}

// photo capture
async function takePhoto(){
  startDrawLoopIfNeeded();
  await wait(60);
  canvas.toBlob((blob)=>{
    if(!blob) return;
    const url = URL.createObjectURL(blob);
    dlLink.href=url; dlLink.download=`burik_${Date.now()}.jpg`;
    dlBtn.onclick = ()=> dlLink.click(); dlBtn.classList.remove('hidden');
    log(`Foto siap — ${(blob.size/1024).toFixed(1)} KB`);
  }, 'image/jpeg', 0.75);
}

// video recording (canvas capture + mic)
function combineStreams(canvasStream, micStream){ const out = new MediaStream(); canvasStream.getVideoTracks().forEach(t=>out.addTrack(t)); micStream && micStream.getAudioTracks().forEach(t=>out.addTrack(t)); return out; }
function startRecording(){
  startDrawLoopIfNeeded();
  const settings = readUISettings();
  const cStream = canvas.captureStream(settings.fps || 24);
  const mix = combineStreams(cStream, micStream);
  const mimeTypes = ['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'];
  let mime = mimeTypes.find(t=>MediaRecorder.isTypeSupported(t)) || '';
  try{
    recorder = new MediaRecorder(mix, mime ? { mimeType: mime, videoBitsPerSecond: settings.perfMode ? 300_000 : 700_000 } : { videoBitsPerSecond: 700_000 });
  }catch(e){ log('MediaRecorder tidak didukung.'); return; }
  chunks=[];
  recorder.ondataavailable = e=>{ if(e.data.size) chunks.push(e.data); };
  recorder.onstop = ()=>{
    const blob = new Blob(chunks, { type: recorder.mimeType || 'video/webm' });
    const url = URL.createObjectURL(blob); dlLink.href=url; dlLink.download=`burik_${Date.now()}.webm`; dlBtn.onclick = ()=> dlLink.click(); dlBtn.classList.remove('hidden');
    log(`Video siap — ${(blob.size/1024/1024).toFixed(2)} MB`);
  };
  recorder.start(300);
  startRecBtn.classList.add('hidden'); stopRecBtn.classList.remove('hidden'); dlBtn.classList.add('hidden');
  log('Merekam...');
}
function stopRecording(){ if(recorder && recorder.state !== 'inactive') recorder.stop(); stopRecBtn.classList.add('hidden'); startRecBtn.classList.remove('hidden'); }

// helpers
function wait(ms){ return new Promise(r=>setTimeout(r, ms)); }
function startDrawLoopIfNeeded(){ if(!drawLoop) startDrawLoop(); }
function clamp(v){ return Math.max(0, Math.min(255, v|0)); }

// events
permBtn.onclick = async ()=>{ try{ await initMedia(); }catch(e){ console.error(e); log('Gagal akses kamera/mic — pastikan HTTPS/localhost & beri izin.'); } };
onboardPerm.onclick = ()=> permBtn.click();
quickStart.onclick = ()=> permBtn.click();
switchBtn.onclick = async ()=>{ if(selectedDeviceId){ const idx=cameras.findIndex(c=>c.deviceId===selectedDeviceId); const next=cameras[(idx+1)%Math.max(1,cameras.length)]; selectedDeviceId = next?.deviceId||''; cameraSelect.value = selectedDeviceId||''; } else { useBack=!useBack; } await initMedia(); };

cameraSelect.onchange = (e)=>{ selectedDeviceId = e.target.value; initMedia(); };

modeSel.onchange = ()=>{ snapBtn.classList.toggle('hidden', modeSel.value!=='photo'); startRecBtn.classList.toggle('hidden', modeSel.value==='photo'); stopRecBtn.classList.add('hidden'); dlBtn.classList.add('hidden'); log(`Mode: ${modeSel.value}`); };

snapBtn.onclick = takePhoto;
startRecBtn.onclick = startRecording;
stopRecBtn.onclick = stopRecording;

// presets
presetButtons.forEach(btn=> btn.addEventListener('click', ()=>{
  const p = btn.dataset.preset;
  if(p==='vhs') applyPreset({vhs:true, noise:true, dither:true, noiseLvl:48, contrast:6, shift:2, blurStyle:'semut', blurInt:6});
  if(p==='film') applyPreset({vhs:false, noise:true, dither:true, noiseLvl:36, contrast:8, shift:0, blurStyle:'semut', blurInt:8});
  if(p==='soft') applyPreset({vhs:false, noise:true, dither:false, noiseLvl:16, contrast:6, shift:0, blurStyle:'soft', blurInt:6});
  if(p==='extreme') applyPreset({vhs:true, noise:true, dither:true, noiseLvl:72, contrast:18, shift:3, blurStyle:'semut', blurInt:14});
}));

function applyPreset(obj){
  const s = loadSettingsLocal();
  const merged = {...s, ...obj};
  applySettingsToUI(merged);
  saveSettingsLocal(merged);
  log('Preset applied');
}

// settings modal
settingsBtn.onclick = ()=>{ settingsModal.classList.remove('hidden'); };
closeSettings.onclick = ()=> settingsModal.classList.add('hidden');
modalSave.onclick = ()=>{ modalApply(); settingsModal.classList.add('hidden'); };

function modalApply(){
  blurStyle.value = modalBlurStyle.value; blurInt.value = modalBlurInt.value; perfMode.checked = modalPerfMode.checked;
  const s = readUISettings(); saveSettingsLocal(s); applySettingsToUI(s); log('Settings diterapkan');
}

// local storage helpers
function loadSettingsLocal(){ return loadSettings(); }
function saveSettingsLocal(s){ saveSettings(s); }

// load/save settings functions (wrap earlier ones to be accessible)
function loadSettings(){ try{ const s=JSON.parse(localStorage.getItem(SETTINGS_KEY)); return {...defaultSettings, ...s}; }catch(e){ return {...defaultSettings}; } }
function saveSettings(s){ localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); log('Pengaturan disimpan'); }
const SETTINGS_KEY = 'burikcam:settings';
const defaultSettings = {
  vhs:true, noise:true, dither:false, noiseLvl:40, contrast:10, shift:1,
  fps:30, blurStyle:'semut', blurInt:6, perfMode:false, res:'160x120'
};

function applySettingsToUI(s){ vhsChk.checked = !!s.vhs; noiseChk.checked = !!s.noise; ditherChk.checked = !!s.dither; noiseLvl.value = s.noiseLvl; contrast.value = s.contrast; shift.value = s.shift; fpsRange.value = s.fps; blurStyle.value = s.blurStyle; blurInt.value = s.blurInt; perfMode.checked = s.perfMode; resSel.value = s.res; modalBlurStyle.value = s.blurStyle; modalBlurInt.value = s.blurInt; modalPerfMode.checked = s.perfMode; }
function readUISettings(){ return { vhs:vhsChk.checked, noise:noiseChk.checked, dither:ditherChk.checked, noiseLvl:parseInt(noiseLvl.value,10), contrast:parseInt(contrast.value,10), shift:parseInt(shift.value,10), fps:parseInt(fpsRange.value,10), blurStyle:blurStyle.value, blurInt:parseInt(blurInt.value,10), perfMode:perfMode.checked, res:resSel.value }; }

// init load
(function initApp(){
  const s = loadSettingsLocal();
  applySettingsToUI(s);
  listCameras();
  // wire save/reset
  saveSettingsBtn.onclick = ()=>{ const s = readUISettings(); saveSettingsLocal(s); log('Pengaturan tersimpan'); };
  resetSettingsBtn.onclick = ()=>{ localStorage.removeItem(SETTINGS_KEY); applySettingsToUI(defaultSettings); log('Reset ke default'); };
  // modal linkage
  modalBlurStyle.oninput = ()=> blurStyle.value = modalBlurStyle.value;
  modalBlurInt.oninput = ()=> blurInt.value = modalBlurInt.value;
  modalPerfMode.onchange = ()=> perfMode.checked = modalPerfMode.checked;
})();

// ensure graceful stop
window.addEventListener('beforeunload', ()=>{ stopStream(currentStream); stopStream(micStream); });

// expose some functions for debugging in console
window._burik = { takePhoto, startRecording, stopRecording, applySettingsToUI };
