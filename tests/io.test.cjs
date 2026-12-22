'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const IO = require('../ui/io.js');

function fakeDom({ showSaveFilePicker, frameElement } = {}) {
  const appended = [];
  const clicked = [];
  const removed = [];
  const createdUrls = [];
  const win = {
    frameElement: frameElement || null,
    showSaveFilePicker,
    URL: {
      createObjectURL(blob) {
        const url = `blob:test/${createdUrls.length + 1}`;
        createdUrls.push({ url, blob });
        return url;
      }
    }
  };
  const doc = {
    body: {
      append(node) {
        appended.push(node);
      }
    },
    createElement(tag) {
      assert.equal(tag, 'a');
      const node = {
        tag,
        href: '',
        download: '',
        rel: '',
        style: {},
        click() {
          clicked.push({ href: node.href, download: node.download, rel: node.rel });
        },
        remove() {
          removed.push(node);
        }
      };
      return node;
    }
  };
  return { win, doc, appended, clicked, removed, createdUrls };
}

test('输出文件名始终带 -redacted.png 后缀并兼容无名剪贴板 Blob', () => {
  assert.equal(IO.outputFileName({ name: 'chat.jpg' }), 'chat-redacted.png');
  assert.equal(IO.outputFileName({ name: 'a.b.webp' }), 'a.b-redacted.png');
  assert.equal(IO.outputFileName({ name: '' }, 'clipboard'), 'clipboard-redacted.png');
  assert.equal(IO.outputFileName({}, 'clipboard'), 'clipboard-redacted.png');
  assert.equal(IO.outputFileName(null), 'image-redacted.png');
});

test('paste 事件优先提取受支持图片，支持 items 与 files 回退', () => {
  const tiff = { type: 'image/tiff', name: 'clip.tiff' };
  const png = { type: 'image/png', name: 'clip.png' };
  const fromItems = IO.extractClipboardImage({
    items: [
      { kind: 'string', type: 'text/plain', getAsFile: () => null },
      { kind: 'file', type: 'image/tiff', getAsFile: () => tiff },
      { kind: 'file', type: 'image/png', getAsFile: () => png }
    ]
  });
  assert.equal(fromItems, png);

  const fromFiles = IO.extractClipboardImage({
    items: [],
    files: [{ type: 'text/plain', name: 'note.txt' }, { type: '', name: 'photo.webp' }]
  });
  assert.deepEqual(fromFiles, { type: '', name: 'photo.webp' });

  assert.equal(IO.extractClipboardImage({
    items: [{ kind: 'string', type: 'text/plain', getAsFile: () => null }],
    files: []
  }), null);
});

test('异步剪贴板 API 区分无支持、空剪贴板、权限拒绝与优先读取 PNG', async () => {
  assert.deepEqual(await IO.readClipboardImage(null), { ok: false, reason: 'unsupported' });

  const pngBlob = { size: 12, type: 'image/png' };
  const ok = await IO.readClipboardImage({
    async read() {
      return [
        { types: ['text/plain', 'image/tiff'], async getType() { return { type: 'image/tiff' }; } },
        { types: ['image/png'], async getType(type) { assert.equal(type, 'image/png'); return pngBlob; } }
      ];
    }
  });
  assert.deepEqual(ok, { ok: true, blob: pngBlob });

  const empty = await IO.readClipboardImage({
    async read() {
      return [{ types: ['text/plain'], async getType() { return {}; } }];
    }
  });
  assert.deepEqual(empty, { ok: false, reason: 'empty' });

  const denied = await IO.readClipboardImage({
    async read() {
      const error = new Error('denied');
      error.name = 'NotAllowedError';
      throw error;
    }
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.reason, 'denied');

  const notFound = await IO.readClipboardImage({
    async read() {
      const error = new Error('empty');
      error.name = 'NotFoundError';
      throw error;
    }
  });
  assert.equal(notFound.ok, false);
  assert.equal(notFound.reason, 'empty');
});

test('支持文件保存选择器时直接弹出保存并写入 PNG', async () => {
  const blob = { type: 'image/png', size: 128 };
  const writes = [];
  let pickerOptions = null;
  const { win, doc, clicked } = fakeDom({
    async showSaveFilePicker(options) {
      pickerOptions = options;
      return {
        name: 'custom-redacted.png',
        async createWritable() {
          return {
            async write(data) { writes.push(data); },
            async close() { writes.push('closed'); }
          };
        }
      };
    }
  });

  const result = await IO.savePng({ getBlob: () => blob, fileName: 'shot-redacted.png', win, doc });
  assert.deepEqual(result, { status: 'saved', fileName: 'custom-redacted.png' });
  assert.equal(pickerOptions.suggestedName, 'shot-redacted.png');
  assert.deepEqual(pickerOptions.types[0].accept, { 'image/png': ['.png'] });
  assert.deepEqual(writes, [blob, 'closed']);
  assert.equal(clicked.length, 0);
});

test('用户在保存对话框取消时不回退下载', async () => {
  const { win, doc, clicked } = fakeDom({
    async showSaveFilePicker() {
      const error = new Error('user cancelled');
      error.name = 'AbortError';
      throw error;
    }
  });

  const result = await IO.savePng({
    getBlob: () => Promise.reject(new Error('should not leak')),
    fileName: 'shot-redacted.png',
    win,
    doc
  });
  assert.deepEqual(result, { status: 'cancelled' });
  assert.equal(clicked.length, 0);
});

test('选择器不可用或内嵌受限时直接触发浏览器文件下载', async () => {
  const blob = { type: 'image/png', size: 64 };
  const { win, doc, appended, clicked, removed } = fakeDom({
    async showSaveFilePicker() {
      const error = new Error('cross-origin iframe');
      error.name = 'SecurityError';
      throw error;
    }
  });

  const result = await IO.savePng({ getBlob: () => blob, fileName: 'clipboard-redacted.png', win, doc });
  assert.equal(result.status, 'downloaded');
  assert.equal(result.fileName, 'clipboard-redacted.png');
  assert.equal(appended.length, 1);
  assert.equal(removed.length, 1);
  assert.deepEqual(clicked, [{ href: result.url, download: 'clipboard-redacted.png', rel: 'noopener' }]);
});

test('明确禁用下载的沙箱 iframe 回退到手动另存', async () => {
  const blockedFrame = {
    hasAttribute: name => name === 'sandbox',
    sandbox: { contains: token => token === 'allow-scripts' }
  };
  const allowedFrame = {
    hasAttribute: name => name === 'sandbox',
    sandbox: { contains: token => token === 'allow-scripts' || token === 'allow-downloads' }
  };
  assert.equal(IO.sandboxBlocksDownloads({ frameElement: blockedFrame }), true);
  assert.equal(IO.sandboxBlocksDownloads({ frameElement: allowedFrame }), false);

  const blob = { type: 'image/png', size: 64 };
  const blocked = fakeDom({ frameElement: blockedFrame });
  const manual = await IO.savePng({ getBlob: () => blob, fileName: 'a-redacted.png', win: blocked.win, doc: blocked.doc });
  assert.equal(manual.status, 'manual');
  assert.equal(blocked.clicked.length, 0);

  const allowed = fakeDom({ frameElement: allowedFrame });
  const downloaded = await IO.savePng({ getBlob: () => blob, fileName: 'a-redacted.png', win: allowed.win, doc: allowed.doc });
  assert.equal(downloaded.status, 'downloaded');
  assert.equal(allowed.clicked.length, 1);
});

test('过期导出不会写入文件也不会触发下载', async () => {
  let current = true;
  const { win, doc, clicked, createdUrls } = fakeDom();
  const result = await IO.savePng({
    getBlob: async () => {
      current = false;
      return { type: 'image/png', size: 32 };
    },
    fileName: 'stale-redacted.png',
    win,
    doc,
    isCurrent: () => current
  });
  assert.deepEqual(result, { status: 'stale' });
  assert.equal(clicked.length, 0);
  assert.equal(createdUrls.length, 0);
});
