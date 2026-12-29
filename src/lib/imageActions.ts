import { smartFetch } from './api';
import { safeFilename } from './export';
import { getImage, putImage } from './imageStore';
import { useChatStore } from '../store/useChatStore';

export const SAFE_IMAGE_MIME_RE = /^image\/(png|jpe?g|gif|webp|avif|bmp)\b/i;
export const MAX_FALLBACK_IMAGE_BYTES = 20 * 1024 * 1024;

function cacheKeyForUrl(url: string): string {
  return `remote:${url}`;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error('读取图片失败'));
    reader.readAsDataURL(blob);
  });
}

export async function getCachedRemoteImageDataUrl(url: string): Promise<string | null> {
  if (!/^https?:\/\//i.test(url)) return null;
  return getImage(cacheKeyForUrl(url));
}

export async function cacheRemoteImageBlob(url: string, blob: Blob): Promise<string | null> {
  if (!/^https?:\/\//i.test(url)) return null;
  if (blob.size === 0 || blob.size > 12 * 1024 * 1024) return null; // avoid huge IDB entries
  try {
    const dataUrl = await blobToDataUrl(blob);
    if (!/^data:image\/(png|jpe?g|gif|webp|avif|bmp);base64,/i.test(dataUrl)) return null;
    await putImage(cacheKeyForUrl(url), dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

export async function fetchImageBlobViaProxy(
  url: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const { settings } = useChatStore.getState();
  const res = await smartFetch(
    url,
    {
      method: 'GET',
      headers: { Accept: 'image/avif,image/webp,image/png,image/*,*/*;q=0.8' },
      signal,
    },
    {
      useLocalProxy: settings.useLocalProxy,
      proxy: {
        mode: settings.proxyMode ?? 'system',
        url: settings.proxyUrl ?? '',
        bypass: settings.proxyBypass ?? 'localhost,127.0.0.1,::1',
      },
    },
  );
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const ctype = (res.headers.get('content-type') || '').trim();
  if (ctype && !SAFE_IMAGE_MIME_RE.test(ctype) && !/octet-stream/i.test(ctype)) {
    throw new Error(`不支持的图片格式 (${ctype.split(';')[0]})`);
  }
  const blob = await res.blob();
  if (blob.size === 0) throw new Error('返回图片为空');
  if (blob.size > MAX_FALLBACK_IMAGE_BYTES) throw new Error('图片超过 20MB 限制');
  return SAFE_IMAGE_MIME_RE.test(blob.type) ? blob : new Blob([blob], { type: 'image/png' });
}

export async function resolveImageBlob(src: string, originalUrl?: string): Promise<Blob> {
  if (src.startsWith('data:') || src.startsWith('blob:')) {
    const res = await fetch(src);
    return res.blob();
  }
  const target = originalUrl || src;
  const cached = await getCachedRemoteImageDataUrl(target);
  if (cached) {
    const res = await fetch(cached);
    return res.blob();
  }
  return fetchImageBlobViaProxy(target);
}

function getExtFromMimeOrUrl(mime: string, url: string): string {
  const m = mime.toLowerCase();
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  if (m.includes('avif')) return 'avif';
  if (m.includes('bmp')) return 'bmp';
  const urlMatch = url.match(/\.(png|jpe?g|gif|webp|avif|bmp)(\?|$)/i);
  if (urlMatch?.[1]) return urlMatch[1].toLowerCase().replace('jpeg', 'jpg');
  return 'png';
}

export async function saveImageAsFile(
  src: string,
  altName = 'noriless-image',
  originalUrl?: string,
): Promise<'picker' | 'download' | 'cancelled'> {
  const blob = await resolveImageBlob(src, originalUrl);
  const ext = getExtFromMimeOrUrl(blob.type, originalUrl || src);
  const mime = blob.type && SAFE_IMAGE_MIME_RE.test(blob.type) ? blob.type : `image/${ext === 'jpg' ? 'jpeg' : ext}`;
  const suggestedName = `${safeFilename(altName || 'noriless-image')}.${ext}`;

  const win = window as unknown as {
    showSaveFilePicker?: (opts: {
      suggestedName: string;
      types: Array<{ description: string; accept: Record<string, string[]> }>;
    }) => Promise<{
      createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
    }>;
  };

  if (typeof win.showSaveFilePicker === 'function') {
    try {
      const handle = await win.showSaveFilePicker({
        suggestedName,
        types: [{ description: ext.toUpperCase(), accept: { [mime]: [`.${ext}`] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return 'picker';
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to blob download fallback if picker fails
    }
  }

  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = suggestedName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(objUrl), 1500);
  return 'download';
}

export async function copyImageToClipboard(src: string, originalUrl?: string): Promise<boolean> {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    return false;
  }
  const blob = await resolveImageBlob(src, originalUrl);
  let pngBlob = blob;
  if (blob.type !== 'image/png') {
    // Most WebViews only accept image/png in ClipboardItem
    const bitmapUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('图片解码失败'));
        el.src = bitmapUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return false;
      ctx.drawImage(img, 0, 0);
      pngBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG 转换失败'))), 'image/png');
      });
    } finally {
      URL.revokeObjectURL(bitmapUrl);
    }
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
  return true;
}
