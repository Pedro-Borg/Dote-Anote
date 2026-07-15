/**
 * Deliver a generated file to the user.
 *  - Android: write to app cache, then open the native Share sheet
 *    (WhatsApp / Telegram / Email / Drive / OneDrive / Nearby Share / save).
 *  - Web: Web Share API when available, else a normal download.
 */
import { isNative } from '../config.js';

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onloadend = () => resolve(String(r.result).split('base64,')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function base64ToBlob(base64, mime) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime || 'application/octet-stream' });
}

/**
 * @param {object} file { base64?, blob?, filename, mime, share=true }
 * @returns {Promise<{shared:boolean}>}
 */
export async function deliver({ base64, blob, filename, mime, share = true }) {
  if (isNative) {
    if (!base64 && blob) base64 = await blobToBase64(blob);
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    await Filesystem.writeFile({
      path: filename, data: base64, directory: Directory.Cache, recursive: true,
    });
    const { uri } = await Filesystem.getUri({ path: filename, directory: Directory.Cache });
    await Share.share({
      title: filename, text: 'Dote-anote', url: uri,
      dialogTitle: 'Compartilhar / salvar',
    });
    return { shared: true };
  }

  if (!blob && base64) blob = base64ToBlob(base64, mime);
  if (share && blob && navigator.canShare) {
    try {
      const f = new File([blob], filename, { type: mime });
      if (navigator.canShare({ files: [f] })) {
        await navigator.share({ files: [f], title: filename });
        return { shared: true };
      }
    } catch (_) { /* fall through to download */ }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { shared: false };
}
