// Asset previews: the server hands back base64; we turn it into object URLs (and small thumbnails) once.
import { useEffect, useState } from 'preact/hooks';
import { mimeOfExt } from '../../core/mime';
import type { Asset } from '../../core/types';
import { call } from '../lib/transport';

export function assetMime(asset: Asset): string {
  return mimeOfExt(asset.file.split('.').pop() ?? '');
}

const urlCache = new Map<string, Promise<string>>();
const thumbCache = new Map<string, Promise<string>>();

function decodeBase64(dataBase64: string): Uint8Array {
  const bin = atob(dataBase64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** Chunked read-back: a single multi-megabyte tool result kills the ZCode MCP App bridge. */
async function readAssetBytes(id: string): Promise<{ asset: Asset; bytes: Uint8Array }> {
  const meta = await call<{ asset: Asset; size: number; tooLarge?: boolean }>('assets.read.meta', { id });
  if (meta.tooLarge) throw new Error('文件太大，无法预览');
  const parts: Uint8Array[] = [];
  let total = 0;
  let offset = 0;
  for (;;) {
    const chunk = await call<{ dataBase64: string; nextOffset: number; done: boolean; size: number }>('assets.read.chunk', { id, offset });
    if (chunk.dataBase64) {
      const bytes = decodeBase64(chunk.dataBase64);
      parts.push(bytes);
      total += bytes.length;
    }
    if (chunk.done || chunk.nextOffset <= offset) break;
    offset = chunk.nextOffset;
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return { asset: meta.asset, bytes };
}

function toObjectUrl(id: string): Promise<string> {
  let p = urlCache.get(id);
  if (!p) {
    p = (async () => {
      const { asset, bytes } = await readAssetBytes(id);
      return URL.createObjectURL(new Blob([bytes as BlobPart], { type: assetMime(asset) }));
    })().catch((e) => {
      urlCache.delete(id);
      throw e;
    });
    urlCache.set(id, p);
  }
  return p;
}

async function shrink(url: string, max: number): Promise<string> {
  const img = new Image();
  img.src = url;
  await img.decode().catch(() => undefined);
  const scale = Math.min(1, max / Math.max(img.naturalWidth || max, img.naturalHeight || max));
  if (scale >= 1) return url;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round((img.naturalWidth || 1) * scale);
  canvas.height = Math.round((img.naturalHeight || 1) * scale);
  canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

/** Small preview (≤ 420px) for cards. */
export function thumbUrl(asset: Asset): Promise<string> {
  let p = thumbCache.get(asset.id);
  if (!p) {
    p = toObjectUrl(asset.id)
      .then((url) => (asset.kind === 'image' ? shrink(url, 420) : url))
      .catch((e) => {
        thumbCache.delete(asset.id);
        throw e;
      });
    thumbCache.set(asset.id, p);
  }
  return p;
}

/** Full-size object URL (images, video, audio). */
export function fullUrl(asset: Asset): Promise<string> {
  return toObjectUrl(asset.id);
}

function useResolved(p: Promise<string> | null): { url: string | null; error: string | null } {
  const [state, setState] = useState<{ url: string | null; error: string | null }>({ url: null, error: null });
  useEffect(() => {
    let alive = true;
    setState({ url: null, error: null });
    p?.then(
      (url) => alive && setState({ url, error: null }),
      (e) => alive && setState({ url: null, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      alive = false;
    };
  }, [p]);
  return state;
}

export function useThumb(asset: Asset | undefined) {
  return useResolved(asset ? thumbUrl(asset) : null);
}

export function useFullUrl(asset: Asset | undefined) {
  return useResolved(asset ? fullUrl(asset) : null);
}
