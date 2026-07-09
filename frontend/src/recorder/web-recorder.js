/**
 * Browser fallback recorder using MediaRecorder.
 * Produces a webm (Chrome/Firefox) or mp4/m4a (Safari) blob.
 */
let mediaRecorder = null;
let chunks = [];
let stream = null;
let mimeType = 'audio/webm';

function pickMimeType() {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/mpeg'];
  for (const c of candidates) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(c)) return c;
  }
  return '';
}

export async function start() {
  stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const chosen = pickMimeType();
  mimeType = chosen || 'audio/webm';
  chunks = [];
  mediaRecorder = new MediaRecorder(stream, chosen ? { mimeType: chosen } : undefined);
  mediaRecorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  mediaRecorder.start(1000); // gather data every second (robust for long meetings)
  return { started: true };
}

export function isRecording() {
  return !!mediaRecorder && mediaRecorder.state === 'recording';
}

export async function stop() {
  return new Promise((resolve, reject) => {
    if (!mediaRecorder) return reject(new Error('Nenhuma gravação em andamento.'));
    mediaRecorder.onstop = () => {
      const type = (mimeType || 'audio/webm').split(';')[0];
      const ext = type.includes('mp4') ? 'm4a' : type.includes('mpeg') ? 'mp3' : 'webm';
      const blob = new Blob(chunks, { type });
      if (stream) stream.getTracks().forEach((t) => t.stop());
      const result = {
        blob,
        mimeType: type,
        filename: `recording-${Date.now()}.${ext}`,
      };
      mediaRecorder = null;
      stream = null;
      resolve(result);
    };
    mediaRecorder.stop();
  });
}
