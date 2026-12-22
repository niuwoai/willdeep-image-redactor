'use strict';

const RedactionIO = (() => {
  const PREFERRED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  const IMAGE_NAME_RE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;

  function isImageFile(file) {
    if (!file) return false;
    if (typeof file.type === 'string' && file.type) return file.type.startsWith('image/');
    return typeof file.name === 'string' && IMAGE_NAME_RE.test(file.name);
  }

  function pickPreferredImage(files) {
    for (const type of PREFERRED_IMAGE_TYPES) {
      const match = files.find(file => file && file.type === type);
      if (match) return match;
    }
    return files.find(isImageFile) || null;
  }

  function outputFileName(file, fallbackStem = 'image') {
    const rawName = typeof file?.name === 'string' ? file.name : '';
    const stem = rawName.replace(/\.[^.]+$/, '').trim() || fallbackStem;
    return `${stem}-redacted.png`;
  }

  function extractClipboardImage(clipboardData) {
    if (!clipboardData) return null;
    const files = [];
    if (clipboardData.items) {
      for (const item of clipboardData.items) {
        if (!item || item.kind !== 'file') continue;
        if (item.type && !item.type.startsWith('image/')) continue;
        const file = typeof item.getAsFile === 'function' ? item.getAsFile() : null;
        if (isImageFile(file)) files.push(file);
      }
    }
    if (!files.length && clipboardData.files) {
      for (const file of clipboardData.files) {
        if (isImageFile(file)) files.push(file);
      }
    }
    return pickPreferredImage(files);
  }

  async function readClipboardImage(clipboard) {
    if (!clipboard || typeof clipboard.read !== 'function') {
      return { ok: false, reason: 'unsupported' };
    }
    try {
      const items = await clipboard.read();
      for (const type of PREFERRED_IMAGE_TYPES) {
        for (const item of items) {
          if (Array.isArray(item?.types) && item.types.includes(type)) {
            return { ok: true, blob: await item.getType(type) };
          }
        }
      }
      for (const item of items) {
        const imageType = Array.isArray(item?.types)
          ? item.types.find(type => typeof type === 'string' && type.startsWith('image/'))
          : null;
        if (imageType) {
          return { ok: true, blob: await item.getType(imageType) };
        }
      }
      return { ok: false, reason: 'empty' };
    } catch (error) {
      const name = error?.name || '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        return { ok: false, reason: 'denied', error };
      }
      if (name === 'NotFoundError') {
        return { ok: false, reason: 'empty', error };
      }
      return { ok: false, reason: 'error', error };
    }
  }

  function sandboxBlocksDownloads(win) {
    try {
      const frame = win?.frameElement;
      if (!frame || typeof frame.hasAttribute !== 'function' || !frame.hasAttribute('sandbox')) {
        return false;
      }
      if (frame.sandbox && typeof frame.sandbox.contains === 'function') {
        return !frame.sandbox.contains('allow-downloads');
      }
      const attr = typeof frame.getAttribute === 'function' ? frame.getAttribute('sandbox') || '' : '';
      return !attr.split(/\s+/).includes('allow-downloads');
    } catch {
      return false;
    }
  }

  async function savePng({ getBlob, fileName, win, doc, isCurrent = () => true }) {
    // 先启动 PNG 编码，并保持在点击同步帧内调用 showSaveFilePicker 以保留用户手势激活。
    const blobPromise = Promise.resolve().then(() => getBlob()).catch(() => null);
    let handle = null;
    if (typeof win?.showSaveFilePicker === 'function') {
      try {
        handle = await win.showSaveFilePicker({
          suggestedName: fileName,
          types: [{ description: 'PNG 图片', accept: { 'image/png': ['.png'] } }]
        });
      } catch (error) {
        if (!isCurrent()) return { status: 'stale' };
        if (error?.name === 'AbortError') return { status: 'cancelled' };
        // 内嵌页或受限上下文拒绝文件选择器时，回退到直接触发下载。
      }
    }

    const blob = await blobPromise;
    if (!isCurrent()) return { status: 'stale' };
    if (!blob) return { status: 'error' };

    if (handle) {
      let writable = null;
      try {
        writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return { status: 'saved', fileName: handle.name || fileName };
      } catch (error) {
        if (writable && typeof writable.abort === 'function') {
          await writable.abort().catch(() => {});
        }
        return { status: 'error', error };
      }
    }

    const url = win.URL.createObjectURL(blob);
    if (sandboxBlocksDownloads(win)) {
      return { status: 'manual', url, fileName };
    }
    const link = doc.createElement('a');
    link.href = url;
    link.download = fileName;
    link.rel = 'noopener';
    link.style.display = 'none';
    const host = doc.body || doc.documentElement;
    if (host && typeof host.append === 'function') host.append(link);
    link.click();
    if (typeof link.remove === 'function') link.remove();
    return { status: 'downloaded', url, fileName };
  }

  return {
    outputFileName,
    extractClipboardImage,
    readClipboardImage,
    sandboxBlocksDownloads,
    savePng
  };
})();

if (typeof module === 'object' && module.exports) module.exports = RedactionIO;
