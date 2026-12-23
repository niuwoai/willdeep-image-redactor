'use strict';

(() => {
  const isMac = /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || '');
  const pasteShortcut = isMac ? '⌘V' : 'Ctrl+V';
  const copy = {
    title: '隐私打码', intro: '在图片上拖框遮住敏感信息，点击打码块可单独还原。',
    choose: '选择图片', paste: '粘贴图片', pasteShort: '粘贴',
    pasteTitle: `从剪贴板粘贴图片（${pasteShortcut}）`,
    privacy: `支持直接 ${pasteShortcut} 粘贴图片 · 默认纯本地处理，原图保持不变`,
    replace: '换图', clear: '关闭图片，返回初始页', undo: '撤销', redo: '重做',
    aiDetect: 'AI 识别', aiCancel: '取消识别', aiSettings: 'AI 设置',
    aiSource: '模型来源', aiModeHost: 'WillDeep 宿主模型（推荐）', aiModeCustom: '自定义 VL 接口（OpenAI 兼容）',
    aiProvider: '服务商', aiModel: '模型', aiRefresh: '刷新',
    aiBaseUrl: 'Base URL', aiApiKey: 'API Key', aiExtra: '补充要求',
    aiCoord: '坐标基准', aiCoordAuto: '自动', aiCoordNorm: '0–1000 归一化', aiCoordPixel: '图片像素',
    aiAuto: '选图/粘贴后自动识别', aiRunNow: '立即识别当前图片',
    aiHostHint: '复用 WillDeep 已配置模型，密钥不出宿主；识别用缩放图完成后自动清理。',
    aiHostNoProviders: '未读取到 WillDeep 模型配置，请先在 WillDeep 设置中添加支持视觉（VL）的模型。',
    aiHostPermError: '读取 WillDeep 模型列表失败：请确认已在插件中心批准「隐私打码」的 AI 权限。',
    aiCustomHint: '配置仅保存在本机浏览器，点击「AI 识别」时会将缩放图发送至你填写的接口。',
    aiCustomCspWarn: 'WillDeep Web 内嵌页禁止前端直连外部域名，建议切换为「WillDeep 宿主模型」。',
    aiRunning: model => `正在通过 ${model || 'VL 模型'} 识别敏感信息…`,
    aiDone: (added, total) => added
      ? `AI 识别新增 ${added} 处打码（共 ${total} 处），请复核范围。`
      : 'AI 未发现新的敏感信息区域。',
    aiCancelled: '已取消 AI 识别。',
    aiNeedConfig: '请先在下方选择 WillDeep 模型或填写自定义 VL 接口配置。',
    zoom: '放大', fit: '适应窗口', settings: '调整', export: '导出 PNG',
    blur: '模糊强度', padding: '边缘扩展', pixels: n => `${n} px`,
    help: '点击只还原该处，拖框补码', summary: n => `已打码 ${n} 处`,
    loading: '正在分析图片…', review: '请检查有无遗漏，再导出图片。',
    badFile: '图片读取失败，请选择有效的 PNG、JPEG、WebP 或 GIF 图片。',
    tooLarge: '浏览器无法处理这张大图，请缩小图片或分段处理。',
    noLayout: '在图片上拖框选中要打码的区域，或点「AI 识别」自动定位敏感信息。',
    noClipboardImage: '剪贴板中没有图片，请先复制图片或截图。',
    pasteDenied: `当前环境限制按钮读取剪贴板，请直接按 ${pasteShortcut} 粘贴图片。`,
    pasteUnsupported: `当前浏览器不支持按钮读取剪贴板，请直接按 ${pasteShortcut} 粘贴图片。`,
    pasteFailed: `读取剪贴板图片失败，请尝试直接按 ${pasteShortcut} 粘贴图片。`,
    restore: (name, i) => `仅还原第 ${i} 处${name}`, restored: n => n ? `仅还原了这一处，其他 ${n} 处仍已打码。` : '已还原最后一处，可撤销。',
    avatar: '头像', nickname: '文字', manual: '选区', ai: '敏感信息',
    added: kind => `已按${kind}边界补码，请检查范围。`, fallback: '未找到清晰边界，已按选框打码，请检查范围。',
    duplicate: '这块区域已经打码。', cancelled: '已取消圈选。', undone: '已撤销上一步。', redone: '已重做。',
    adjusted: '已更新打码效果。', encoding: '正在生成 PNG…', error: '生成图片失败，请调整图片或重新选择。',
    result: '当前打码结果', saveHelp: '右键点击下图，选择“图片另存为”。触屏可长按图片保存。',
    back: '返回编辑', saved: name => `已保存 ${name}。`, saveCancelled: '已取消保存。',
    download: name => `已触发保存 ${name}。`, manualSave: '未弹出？手动另存', ready: '已生成当前打码图片。',
    fileStem: 'image', clipboardStem: 'clipboard'
  };
  const R = RedactionRegions;
  const IO = RedactionIO;
  const AI = RedactionAI;
  const el = id => document.getElementById(id);
  const source = el('source'), preview = el('preview'), workspace = el('workspace');
  const outline = el('outline'), dialog = el('result'), png = el('png');
  const blur = el('blur-radius'), pad = el('padding');
  const blurred = document.createElement('canvas');
  const MAX_SIDE = 32767, MAX_PIXELS = 32000000;
  const DRAG_THRESHOLD = 3, MIN_BOX = 2, MIN_READABLE_WIDTH = 360;
  let edits = null, gesture = null, fileName = '', exportURL = null;
  let version = 0, imageGeneration = 0, cachedRadius = 0, enlarged = false;
  const hostVisionAvailable = AI.hasHostVision(window);
  let aiSettings = AI.defaultSettings(hostVisionAvailable);
  let hostProviders = [], hostProvidersLoaded = false, hostProvidersError = '';
  let activeAi = null, aiSeq = 0;

  function regionLabel(region) {
    return (region && typeof region.label === 'string' && region.label) || copy[region?.kind] || copy.manual;
  }

  function isEditableTarget(target) {
    if (!target || typeof target.closest !== 'function') return false;
    const input = target.closest('input, textarea, select, [contenteditable="true"]');
    return Boolean(input && input.type !== 'range' && input.type !== 'checkbox' && input.type !== 'radio');
  }

  document.title = copy.title;
  document.querySelectorAll('[data-text]').forEach(node => { node.textContent = copy[node.dataset.text]; });
  for (const action of ['undo', 'redo']) {
    el(action).setAttribute('aria-label', copy[action]);
    el(action).title = copy[action];
  }
  for (const id of ['paste-start', 'paste']) {
    el(id).title = copy.pasteTitle;
    el(id).setAttribute('aria-label', copy.paste);
  }
  el('clear').title = copy.clear;
  el('clear').setAttribute('aria-label', copy.clear);
  el('ai-detect-label').textContent = copy.aiDetect;
  el('image-file').setAttribute('aria-label', copy.choose);
  preview.setAttribute('aria-label', copy.result);
  png.alt = copy.result;

  function status(text, error = false, action = null) {
    const node = el('status');
    node.replaceChildren(document.createTextNode(text));
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'status-action';
      button.textContent = action.label;
      button.onclick = action.onClick;
      node.append(' ', button);
    }
    node.classList.toggle('error', error);
  }

  function invalidateExport() {
    version++;
    if (dialog.open) dialog.close();
    png.removeAttribute('src');
    if (exportURL) URL.revokeObjectURL(exportURL);
    exportURL = null;
  }

  function resize() {
    if (!edits) return;
    const style = getComputedStyle(workspace);
    const width = workspace.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const height = workspace.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const fitted = Math.min(width, Math.max(MIN_READABLE_WIDTH, height * source.width / source.height), source.width);
    const large = Math.max(Math.min(source.width, width), fitted * 1.6);
    el('image').style.width = `${Math.floor(enlarged ? large : fitted)}px`;
    el('zoom').textContent = enlarged ? copy.fit : copy.zoom;
    el('zoom').setAttribute('aria-pressed', String(enlarged));
  }
  new ResizeObserver(resize).observe(workspace);

  function position(node, r) {
    node.style.left = `${100 * r.x / source.width}%`;
    node.style.top = `${100 * r.y / source.height}%`;
    node.style.width = `${100 * r.width / source.width}%`;
    node.style.height = `${100 * r.height / source.height}%`;
  }

  function pixels(crop) {
    const { width, height } = R.analysisSize(crop);
    const sample = document.createElement('canvas');
    sample.width = width;
    sample.height = height;
    const ctx = sample.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height);
  }

  function buildBlur() {
    const radius = blur.valueAsNumber;
    if (cachedRadius === radius) return;
    const { width, height } = source;
    blurred.width = width;
    blurred.height = height;
    const ctx = blurred.getContext('2d', { alpha: false });
    // 滤镜在图像外采样透明像素。打码层用不透明底色，避免边缘透出和 PNG 透明度取整误差。
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    if ('filter' in ctx) {
      ctx.filter = `blur(${radius}px)`;
      ctx.drawImage(source, 0, 0);
    } else {
      // 缺少 Canvas 滤镜的浏览器使用像素化，避免无声导出原图。
      const small = document.createElement('canvas');
      const block = Math.max(3, radius);
      small.width = Math.max(1, Math.floor(width / block));
      small.height = Math.max(1, Math.floor(height / block));
      small.getContext('2d').drawImage(source, 0, 0, small.width, small.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(small, 0, 0, width, height);
    }
    cachedRadius = radius;
  }

  const padded = r => R.padded(r, pad.valueAsNumber, source);

  function copyBlock(ctx, layer, { x, y, width, height }) {
    ctx.clearRect(x, y, width, height);
    ctx.drawImage(layer, x, y, width, height, x, y, width, height);
  }

  function render(message, changed = null) {
    invalidateExport();
    cancelGesture();
    const regions = edits.active;
    el('export').disabled = true;
    el('summary').textContent = copy.summary(regions.length);
    el('undo').disabled = !edits.past.length;
    el('redo').disabled = !edits.future.length;
    for (const input of [blur, pad]) input.nextElementSibling.value = copy.pixels(input.value);
    const targets = el('targets');
    targets.replaceChildren();
    try {
      if (regions.length) buildBlur();
      const ctx = preview.getContext('2d');
      // 单块编辑仅写这块的像素。若和其他打码块重叠，交集仍取模糊层。
      const patch = changed ? padded(changed) : { x: 0, y: 0, width: source.width, height: source.height };
      copyBlock(ctx, source, patch);
      regions.forEach((region, i) => {
        const rect = padded(region);
        const visible = R.intersect(rect, patch);
        if (visible) copyBlock(ctx, blurred, visible);
        const button = document.createElement('button');
        button.setAttribute('aria-label', copy.restore(regionLabel(region), i + 1));
        position(button, rect);
        button.onclick = () => {
          restore(region);
          (targets.children[i] || targets.lastElementChild || el('undo')).focus();
        };
        targets.append(button);
      });
      preview.hidden = false;
      el('export').disabled = !regions.length;
      status(message);
    } catch (error) {
      console.error('render', error.name);
      preview.hidden = true;
      status(copy.error, true);
    }
  }

  function cancelAiDetection(silent = true) {
    if (!activeAi) return;
    const current = activeAi;
    activeAi = null;
    updateAiBusyState();
    if (current.streamID && window.willdeep?.ai?.cancel) {
      window.willdeep.ai.cancel(current.streamID).catch(() => {});
    }
    if (current.controller) current.controller.abort();
    if (!silent) status(copy.aiCancelled);
  }

  function resetToStart(message = '', resetControls = false) {
    imageGeneration++;
    cancelAiDetection(true);
    invalidateExport();
    cancelGesture();
    edits = null;
    fileName = '';
    cachedRadius = 0;
    enlarged = false;
    source.width = source.height = 0;
    preview.width = preview.height = 0;
    blurred.width = blurred.height = 0;
    preview.hidden = false;
    el('image').style.width = '';
    el('targets').replaceChildren();
    el('summary').textContent = '';
    el('undo').disabled = true;
    el('redo').disabled = true;
    el('zoom').textContent = copy.zoom;
    el('zoom').setAttribute('aria-pressed', 'false');
    el('editor').hidden = true;
    el('controls').hidden = true;
    el('settings').setAttribute('aria-expanded', 'false');
    el('ai-panel').hidden = true;
    el('ai-settings').setAttribute('aria-expanded', 'false');
    el('start').hidden = false;
    el('export').disabled = true;
    if (resetControls) {
      blur.value = blur.defaultValue;
      pad.value = pad.defaultValue;
    }
    status(message);
  }

  async function load(file, fallbackStem = copy.fileStem) {
    resetToStart(copy.loading);
    const request = version;
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (request !== version) return;
      const width = image.naturalWidth, height = image.naturalHeight;
      if (!width || !height || Math.max(width, height) > MAX_SIDE || width * height > MAX_PIXELS) {
        status(copy.tooLarge, true);
        return;
      }
      fileName = IO.outputFileName(file, fallbackStem);
      preview.width = source.width = width;
      preview.height = source.height = height;
      source.getContext('2d').drawImage(image, 0, 0);
      const candidates = R.detect(pixels({ x: 0, y: 0, width, height }), source);
      edits = new R.Edits(candidates);
      el('editor').hidden = false;
      el('start').hidden = true;
      render(candidates.length ? copy.review : copy.noLayout);
      resize();
      workspace.scrollTo(0, 0);
      if (aiSettings.autoDetect) {
        runAiDetection({ auto: true });
      }
    } catch (error) {
      if (request !== version) return;
      console.error('load', error.name);
      status(copy.badFile, true);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function imagePoint(event) {
    const bounds = preview.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(source.width, (event.clientX - bounds.left) * source.width / bounds.width)),
      y: Math.max(0, Math.min(source.height, (event.clientY - bounds.top) * source.height / bounds.height))
    };
  }

  function hit(point) {
    return edits.active.findLast(r => R.contains(r, point)) || edits.active.findLast(r => R.contains(padded(r), point));
  }

  function restore(region) {
    edits.remove(region);
    render(copy.restored(edits.active.length), region);
  }

  function add(raw) {
    let region = R.match(raw, edits.candidates);
    if (!region) {
      const crop = R.localWindow(raw, source);
      region = R.detectLocal(raw, crop, pixels(crop), source);
    }
    const added = region || { ...raw, kind: 'manual' };
    if (!edits.add(added)) {
      status(copy.duplicate);
      return;
    }
    render(region ? copy.added(copy[region.kind]) : copy.fallback, added);
  }

  function cancelGesture() {
    const id = gesture?.id;
    gesture = null;
    if (id !== undefined && preview.hasPointerCapture(id)) preview.releasePointerCapture(id);
    outline.hidden = true;
    el('image').classList.remove('dragging');
    preview.classList.remove('over');
    preview.removeAttribute('title');
  }

  function track(event) {
    if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) >= DRAG_THRESHOLD) gesture.dragged = true;
    return R.rectangle(gesture.start, imagePoint(event));
  }

  preview.addEventListener('pointerdown', event => {
    if (!edits || gesture || !event.isPrimary || event.button !== 0) return;
    cancelGesture();
    preview.setPointerCapture(event.pointerId);
    gesture = { id: event.pointerId, start: imagePoint(event), x: event.clientX, y: event.clientY, dragged: false };
  });
  preview.addEventListener('pointermove', event => {
    if (!edits || !event.isPrimary) return;
    if (gesture) {
      if (event.pointerId !== gesture.id) return;
      const raw = track(event);
      if (!gesture.dragged) return;
      el('image').classList.add('dragging');
      position(outline, raw);
      outline.classList.add('drawing');
      outline.hidden = false;
    } else if (event.pointerType !== 'touch') {
      const region = hit(imagePoint(event));
      outline.hidden = !region;
      outline.classList.remove('drawing');
      preview.classList.toggle('over', Boolean(region));
      if (region) {
        position(outline, padded(region));
        preview.title = copy.restore(regionLabel(region), edits.active.indexOf(region) + 1);
      } else preview.removeAttribute('title');
    }
  });
  preview.addEventListener('pointerup', event => {
    if (gesture?.id !== event.pointerId) return;
    const raw = track(event);
    const { dragged, start } = gesture;
    cancelGesture();
    if (!dragged) {
      const region = hit(start);
      if (region && region === hit(imagePoint(event))) restore(region);
    } else if (raw.width >= MIN_BOX && raw.height >= MIN_BOX) add(raw);
  });
  for (const name of ['pointercancel', 'lostpointercapture']) {
    preview.addEventListener(name, event => { if (gesture?.id === event.pointerId) cancelGesture(); });
  }
  preview.addEventListener('pointerleave', () => { if (!gesture) cancelGesture(); });
  window.addEventListener('blur', cancelGesture);

  function history(redo) {
    if (!edits || (redo ? el('redo') : el('undo')).disabled) return;
    if (redo) edits.redo();
    else edits.undo();
    render(redo ? copy.redone : copy.undone);
  }
  document.addEventListener('keydown', event => {
    if (dialog.open || !edits || isEditableTarget(event.target)) return;
    if (event.key === 'Escape' && gesture) {
      cancelGesture();
      status(copy.cancelled);
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      history(event.shiftKey);
    }
  });
  async function pasteFromClipboard() {
    const request = version;
    const result = await IO.readClipboardImage(navigator.clipboard);
    if (request !== version) return;
    if (result.ok) {
      await load(result.blob, copy.clipboardStem);
      return;
    }
    if (result.reason === 'empty') status(copy.noClipboardImage, true);
    else if (result.reason === 'denied') status(copy.pasteDenied, true);
    else if (result.reason === 'unsupported') status(copy.pasteUnsupported, true);
    else {
      console.error('clipboard', result.error?.name || result.error);
      status(copy.pasteFailed, true);
    }
  }

  document.addEventListener('paste', event => {
    if (dialog.open || isEditableTarget(event.target)) return;
    const file = IO.extractClipboardImage(event.clipboardData);
    if (!file) {
      status(copy.noClipboardImage, true);
      return;
    }
    event.preventDefault();
    load(file, copy.clipboardStem);
  });

  function updateAiBusyState() {
    const busy = Boolean(activeAi);
    el('ai-detect').classList.toggle('busy', busy);
    el('ai-detect-label').textContent = busy ? copy.aiCancel : copy.aiDetect;
    el('ai-run-now').disabled = busy || !edits;
  }

  function renderAiCategories() {
    const container = el('ai-categories');
    container.replaceChildren();
    for (const item of AI.CATEGORIES) {
      const label = document.createElement('label');
      label.className = 'ai-chip';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = item.id;
      input.checked = aiSettings.categories.includes(item.id);
      input.onchange = () => {
        const checked = [...container.querySelectorAll('input:checked')].map(node => node.value);
        if (!checked.length) {
          input.checked = true;
          return;
        }
        aiSettings = { ...aiSettings, categories: checked };
        AI.saveSettings(window, aiSettings);
      };
      label.append(input, document.createTextNode(item.name));
      container.append(label);
    }
  }

  function syncAiModelOptions() {
    const providerSelect = el('ai-provider');
    const modelSelect = el('ai-model');
    providerSelect.replaceChildren();
    modelSelect.replaceChildren();
    if (!hostProviders.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '无可用服务商';
      providerSelect.append(opt);
      const mOpt = document.createElement('option');
      mOpt.value = '';
      mOpt.textContent = '无可用模型';
      modelSelect.append(mOpt);
      providerSelect.disabled = true;
      modelSelect.disabled = true;
      return;
    }
    providerSelect.disabled = false;
    modelSelect.disabled = false;
    const picked = AI.pickDefaultHostSelection(hostProviders, aiSettings.providerID, aiSettings.model);
    aiSettings = { ...aiSettings, providerID: picked.providerID, model: picked.model };
    for (const provider of hostProviders) {
      const opt = document.createElement('option');
      opt.value = provider.providerID;
      opt.textContent = provider.isActive ? `${provider.displayName}（当前默认）` : provider.displayName;
      providerSelect.append(opt);
    }
    providerSelect.value = aiSettings.providerID;
    const selectedProvider = hostProviders.find(p => p.providerID === aiSettings.providerID) || hostProviders[0];
    const models = selectedProvider?.models || [];
    if (!models.length) {
      const mOpt = document.createElement('option');
      mOpt.value = '';
      mOpt.textContent = '默认模型';
      modelSelect.append(mOpt);
    } else {
      for (const model of models) {
        const mOpt = document.createElement('option');
        mOpt.value = model;
        mOpt.textContent = model;
        modelSelect.append(mOpt);
      }
      modelSelect.value = aiSettings.model || models[0];
    }
  }

  function syncAiPanel() {
    const modeSelect = el('ai-mode');
    const hostOption = modeSelect.querySelector('option[value="host"]');
    if (hostOption) hostOption.disabled = !hostVisionAvailable;
    if (!hostVisionAvailable && aiSettings.mode === 'host') {
      aiSettings = { ...aiSettings, mode: 'custom' };
    }
    modeSelect.value = aiSettings.mode;
    const isHost = aiSettings.mode === 'host';
    el('ai-host-fields').hidden = !isHost;
    el('ai-custom-fields').hidden = isHost;
    el('ai-base-url').value = aiSettings.baseUrl;
    el('ai-api-key').value = aiSettings.apiKey;
    el('ai-custom-model').value = aiSettings.customModel;
    el('ai-extra').value = aiSettings.customPrompt;
    el('ai-coord-mode').value = aiSettings.coordMode;
    el('ai-auto').checked = aiSettings.autoDetect;
    syncAiModelOptions();
    renderAiCategories();

    const note = el('ai-note');
    note.classList.remove('warn');
    if (isHost) {
      if (hostProvidersError) {
        note.textContent = hostProvidersError;
        note.classList.add('warn');
      } else if (hostProvidersLoaded && !hostProviders.length) {
        note.textContent = copy.aiHostNoProviders;
        note.classList.add('warn');
      } else {
        note.textContent = copy.aiHostHint;
      }
    } else if (window.willdeep && window.self !== window.top) {
      note.textContent = copy.aiCustomCspWarn;
      note.classList.add('warn');
    } else {
      note.textContent = copy.aiCustomHint;
    }
    updateAiBusyState();
  }

  async function refreshHostProviders() {
    if (!hostVisionAvailable) return [];
    hostProvidersError = '';
    try {
      const raw = await window.willdeep.ai.providers();
      hostProviders = AI.normalizeProviders(raw);
      hostProvidersLoaded = true;
      const picked = AI.pickDefaultHostSelection(hostProviders, aiSettings.providerID, aiSettings.model);
      if (picked.providerID && (picked.providerID !== aiSettings.providerID || picked.model !== aiSettings.model)) {
        aiSettings = await AI.saveSettings(window, { ...aiSettings, ...picked });
      }
    } catch (error) {
      hostProvidersLoaded = true;
      hostProviders = [];
      hostProvidersError = AI.formatHostError(error) || copy.aiHostPermError;
    }
    syncAiPanel();
    return hostProviders;
  }

  function isAiReady() {
    if (aiSettings.mode === 'host') {
      return hostVisionAvailable && hostProviders.length > 0 && Boolean(aiSettings.providerID);
    }
    return Boolean(aiSettings.baseUrl.trim() && aiSettings.customModel.trim());
  }

  function openAiPanel() {
    el('ai-panel').hidden = false;
    el('ai-settings').setAttribute('aria-expanded', 'true');
    if (hostVisionAvailable && !hostProvidersLoaded) refreshHostProviders();
  }

  async function runAiDetection({ auto = false } = {}) {
    if (!edits || !source.width || !source.height) return;
    if (activeAi) {
      if (!auto) cancelAiDetection(false);
      return;
    }
    if (aiSettings.mode === 'host' && hostVisionAvailable && !hostProvidersLoaded) {
      await refreshHostProviders();
    }
    if (!isAiReady()) {
      if (!auto) {
        openAiPanel();
        status(copy.aiNeedConfig, true);
      }
      return;
    }

    const currentImage = imageGeneration;
    const runId = ++aiSeq;
    const streamID = `redactor-vl-${Date.now()}-${runId}`;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const activeModel = aiSettings.mode === 'host' ? aiSettings.model : aiSettings.customModel.trim();
    activeAi = { runId, streamID, controller };
    updateAiBusyState();
    status(copy.aiRunning(activeModel));

    try {
      const encoded = AI.encodeImageForVision(source, document);
      const prompt = AI.buildPrompt({
        categories: aiSettings.categories,
        customPrompt: aiSettings.customPrompt,
        sentWidth: encoded.width,
        sentHeight: encoded.height,
        coordMode: aiSettings.coordMode
      });
      const response = aiSettings.mode === 'host'
        ? await AI.detectWithHost({
            win: window,
            image: encoded,
            prompt,
            providerID: aiSettings.providerID,
            model: aiSettings.model,
            streamID
          })
        : await AI.detectWithCustomEndpoint({
            fetchImpl: window.fetch.bind(window),
            baseUrl: aiSettings.baseUrl,
            apiKey: aiSettings.apiKey,
            model: aiSettings.customModel,
            image: encoded,
            prompt,
            signal: controller?.signal
          });

      if (!activeAi || activeAi.runId !== runId || currentImage !== imageGeneration || !edits) return;
      const regions = AI.parseVisionResponse(response.text, {
        sourceWidth: source.width,
        sourceHeight: source.height,
        sentWidth: encoded.width,
        sentHeight: encoded.height,
        coordMode: aiSettings.coordMode,
        model: response.model || activeModel
      });
      const added = edits.addBatch(regions);
      activeAi = null;
      updateAiBusyState();
      if (added > 0) {
        render(copy.aiDone(added, edits.active.length));
      } else {
        status(copy.aiDone(0, edits.active.length));
      }
    } catch (error) {
      if (!activeAi || activeAi.runId !== runId || currentImage !== imageGeneration) return;
      activeAi = null;
      updateAiBusyState();
      if (error?.name === 'AbortError' || String(error?.message || '').includes('cancelled')) {
        status(copy.aiCancelled);
        return;
      }
      console.error('ai-detect', error?.name || error);
      const message = aiSettings.mode === 'host'
        ? AI.formatHostError(error)
        : (error?.message || '自定义 VL 接口调用失败，请检查地址、密钥或跨域限制。');
      status(message, true);
    }
  }

  function bindAiSettingsEvents() {
    const persist = (patch, sync = true) => {
      aiSettings = { ...aiSettings, ...patch };
      AI.saveSettings(window, aiSettings);
      if (sync) syncAiPanel();
    };
    el('ai-mode').onchange = event => persist({ mode: event.target.value });
    el('ai-provider').onchange = event => {
      const providerID = event.target.value;
      const provider = hostProviders.find(p => p.providerID === providerID);
      const model = AI.pickModelForProvider(provider, '');
      persist({ providerID, model });
    };
    el('ai-model').onchange = event => persist({ model: event.target.value });
    el('ai-refresh-providers').onclick = () => { refreshHostProviders(); };
    el('ai-base-url').oninput = event => persist({ baseUrl: event.target.value.trim() }, false);
    el('ai-api-key').oninput = event => persist({ apiKey: event.target.value.trim() }, false);
    el('ai-custom-model').oninput = event => persist({ customModel: event.target.value.trim() }, false);
    el('ai-extra').oninput = event => persist({ customPrompt: event.target.value.trim() }, false);
    el('ai-coord-mode').onchange = event => persist({ coordMode: event.target.value });
    el('ai-auto').onchange = event => persist({ autoDetect: event.target.checked });
    el('ai-detect').onclick = () => { runAiDetection(); };
    el('ai-run-now').onclick = () => { runAiDetection(); };
    el('ai-settings').onclick = () => {
      const opening = el('ai-panel').hidden;
      el('ai-panel').hidden = !opening;
      el('ai-settings').setAttribute('aria-expanded', String(opening));
      if (opening && hostVisionAvailable && !hostProvidersLoaded) refreshHostProviders();
    };
  }

  bindAiSettingsEvents();
  AI.loadSettings(window).then(loaded => {
    aiSettings = loaded;
    syncAiPanel();
    if (hostVisionAvailable) refreshHostProviders();
  });

  el('undo').onclick = () => history(false);
  el('redo').onclick = () => history(true);
  el('choose').onclick = el('replace').onclick = () => el('image-file').click();
  el('clear').onclick = () => {
    resetToStart('', true);
    el('choose').focus({ preventScroll: true });
  };
  el('paste-start').onclick = el('paste').onclick = () => { pasteFromClipboard(); };
  el('image-file').onchange = event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (file) load(file);
  };
  el('zoom').onclick = () => {
    enlarged = !enlarged;
    resize();
  };
  el('settings').onclick = () => {
    el('controls').hidden = !el('controls').hidden;
    el('settings').setAttribute('aria-expanded', String(!el('controls').hidden));
  };
  for (const input of [blur, pad]) input.oninput = () => render(copy.adjusted);

  function openManualSave() {
    if (!exportURL) return;
    png.src = exportURL;
    dialog.showModal();
    status(copy.ready);
  }

  el('close').onclick = () => dialog.close();
  dialog.onclose = () => { if (!dialog.open) png.removeAttribute('src'); };
  window.addEventListener('pagehide', invalidateExport);
  el('export').onclick = async () => {
    if (!edits?.active.length) return;
    cancelGesture();
    invalidateExport();
    const request = version;
    el('export').disabled = true;
    status(copy.encoding);
    try {
      const result = await IO.savePng({
        getBlob: () => new Promise(resolve => preview.toBlob(resolve, 'image/png')),
        fileName,
        win: window,
        doc: document,
        isCurrent: () => request === version
      });
      if (request !== version || result.status === 'stale') return;
      if (result.status === 'saved') {
        status(copy.saved(result.fileName));
      } else if (result.status === 'cancelled') {
        status(copy.saveCancelled);
      } else if (result.status === 'manual') {
        exportURL = result.url;
        openManualSave();
      } else if (result.status === 'downloaded') {
        exportURL = result.url;
        if (window.self !== window.top || window.willdeep) {
          status(copy.download(result.fileName), false, {
            label: copy.manualSave,
            onClick: openManualSave
          });
        } else {
          status(copy.download(result.fileName));
        }
      } else {
        if (result.error) console.error('export', result.error.name || result.error);
        status(copy.error, true);
      }
    } finally {
      if (request === version) el('export').disabled = false;
    }
  };
})();
