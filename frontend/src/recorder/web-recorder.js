/**
 * Browser fallback recorder using MediaRecorder, split into ~10-minute segments
 * to match the native recorder. Each segment is a self-contained blob emitted via
 * the onSegment() callback as soon as it closes, so the app can transcribe it
 * live and avoid holding a huge single blob / hitting the model's output limit.
 *
 * Rotation stops the current MediaRecorder and starts a fresh one on the same
 * mic stream (~sub-second gap at each boundary — negligible for speech).
 */
const SEGMENT_MS = 10 * 60 * 1000; // 10 minutes

let stream = null;
let chosenMime = '';
let mimeType = 'audio/webm';
let current = null; // { mr, chunks }
let segmentCb = null;
let rotateTimer = null;
let segIndex = 0;

// --- Real-time level meter (drives the waveform UI) -------------------------
let audioCtx = null;
let analyser = null;
let levelData = null;
let levelRAF = null;
let levelCb = null;

/** Tap the live mic stream with an AnalyserNode and push a 0..1 level per frame. */
function startLevelMeter() {
  if (!stream || audioCtx) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume?.();
    const src = audioCtx.createMediaStreamSource(stream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.6;
    src.connect(analyser);
    levelData = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      analyser.getByteFrequencyData(levelData);
      let sum = 0;
      for (let i = 0; i < levelData.length; i++) sum += levelData[i];
      const avg = sum / levelData.length / 255; // 0..1
      if (levelCb) levelCb(Math.min(1, avg * 1.8)); // scale up: speech rarely maxes out
      levelRAF = requestAnimationFrame(tick);
    };
    tick();
  } catch (_) { /* level meter is optional; recording still works */ }
}

function stopLevelMeter() {
  if (levelRAF) { cancelAnimationFrame(levelRAF); levelRAF = null; }
  if (audioCtx) { try { audioCtx.close(); } catch (_) { /* noop */ } audioCtx = null; }
  analyser = null;
  levelData = null;
}

/** Subscribe to live 0..1 mic levels; starts the meter if the stream is up. */
export function subscribeLevel(cb) {
  levelCb = cb;
  startLevelMeter();
}

export function unsubscribeLevel() {
  levelCb = null;
  stopLevelMeter();
}

function pickMimeType() {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/mpeg'];
  for (const c of candidates) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(c)) return c;
  }
  return '';
}

/** Register the callback that receives each finished segment. */
export function onSegment(cb) {
  segmentCb = cb;
}

function baseType() {
  return (mimeType || 'audio/webm').split(';')[0];
}

function extFor(type) {
  return type.includes('mp4') ? 'm4a' : type.includes('mpeg') ? 'mp3' : 'webm';
}

function startSegmentRecorder() {
  const chunks = [];
  const recorderOpts = { audioBitsPerSecond: 48000 };
  if (chosenMime) recorderOpts.mimeType = chosenMime;
  const mr = new MediaRecorder(stream, recorderOpts);
  mr.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
  mr.start(1000); // gather data every second (robust for long meetings)
  current = { mr, chunks };
}

/** Stop the current recorder and resolve with its finished blob (or null). */
function stopCurrent() {
  return new Promise((resolve) => {
    const c = current;
    current = null;
    if (!c || !c.mr || c.mr.state === 'inactive') { resolve(null); return; }
    c.mr.onstop = () => resolve(new Blob(c.chunks, { type: baseType() }));
    try { c.mr.stop(); } catch (_) { resolve(null); }
  });
}

function scheduleRotate() {
  rotateTimer = setTimeout(rotate, SEGMENT_MS);
}

async function rotate() {
  const idx = segIndex;
  const blob = await stopCurrent();
  segIndex++;
  startSegmentRecorder(); // reopen before emitting so the gap stays minimal
  scheduleRotate();
  if (blob && blob.size && segmentCb) {
    segmentCb({ blob, index: idx, last: false, mimeType: baseType(), filename: `segment-${idx}.${extFor(baseType())}` });
  }
}

export async function start() {
  // Speech-optimized capture: mono, 16 kHz, with echo/noise processing. Matches
  // the native recorder so both platforms feed the ASR the same kind of audio.
  // Browsers may ignore sampleRate; channelCount:1 (mono) is widely honored.
  stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      sampleRate: 16000,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  chosenMime = pickMimeType();
  mimeType = chosenMime || 'audio/webm';
  segIndex = 0;
  startSegmentRecorder();
  scheduleRotate();
  // If a level subscriber is already waiting (subscribeLevel runs before start()
  // in the recording view), the stream is now up — kick off the meter.
  if (levelCb) startLevelMeter();
  return { started: true };
}

export function isRecording() {
  return !!current && !!current.mr && current.mr.state === 'recording';
}

export async function stop() {
  if (rotateTimer) { clearTimeout(rotateTimer); rotateTimer = null; }
  stopLevelMeter();
  const idx = segIndex;
  const blob = await stopCurrent();
  if (stream) stream.getTracks().forEach((t) => t.stop());
  const type = baseType();
  if (blob && blob.size && segmentCb) {
    segmentCb({ blob, index: idx, last: true, mimeType: type, filename: `segment-${idx}.${extFor(type)}` });
  }
  stream = null;
  segmentCb = null;
  return { mimeType: type, durationMs: 0 };
}
