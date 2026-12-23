'use strict';

const RedactionAI = (() => {
  const STORAGE_KEY = 'willdeep-image-redactor:ai-settings:v1';
  const MAX_VISION_SIDE = 1280;
  const MAX_STAGE_BASE64_CHARS = 600000;
  const MAX_REGION_AREA_RATIO = 0.85;
  const EXPLICIT_VL_RE = /(?:^|[-_/:.])(vl|vision|qvq|glm-4v|kimi-vl|pixtral|llava|internvl|minicpm-v)/i;
  const MULTIMODAL_RE = /(?:^|[-_/:.])(gpt-4o|gpt-4\.1|gpt-5|gemini|claude)/i;

  const CATEGORIES = [
    {
      id: 'phone',
      name: '手机号 / 电话',
      prompt: '手机号、固定电话、分机号、400/800 客服号等电话号码'
    },
    {
      id: 'id_payment',
      name: '身份证 / 银行卡 / 支付',
      prompt: '身份证号、护照/证件号、银行卡号、支付/收款账号与卡号'
    },
    {
      id: 'account',
      name: '邮箱 / 账号 / 昵称',
      prompt: '电子邮箱、微信号、QQ号、登录账号、@用户名与聊天昵称'
    },
    {
      id: 'personal',
      name: '姓名 / 地址 / 订单取件码',
      prompt: '真实姓名、收件人、详细地址、订单号、快递单号、取件码、验证码'
    },
    {
      id: 'visual',
      name: '头像 / 人脸 / 车牌',
      prompt: '聊天头像、清晰人脸、机动车车牌号'
    }
  ];

  const CATEGORY_NAMES = Object.fromEntries(CATEGORIES.map(item => [item.id, item.name]));

  function hasHostVision(win) {
    const bridge = win?.willdeep;
    if (!bridge || !bridge.ai || typeof bridge.ai.complete !== 'function' || typeof bridge.executeCommand !== 'function') {
      return false;
    }
    const caps = Array.isArray(bridge.capabilities) ? bridge.capabilities : [];
    return caps.includes('ai.complete') && caps.includes('ai.images');
  }

  function hasHostStorage(win) {
    const bridge = win?.willdeep;
    if (!bridge?.storage || typeof bridge.storage.get !== 'function' || typeof bridge.storage.set !== 'function') {
      return false;
    }
    const caps = Array.isArray(bridge.capabilities) ? bridge.capabilities : [];
    return caps.includes('storage');
  }

  function defaultSettings(hostAvailable) {
    return {
      mode: hostAvailable ? 'host' : 'custom',
      providerID: '',
      model: '',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      apiKey: '',
      customModel: 'qwen-vl-max',
      categories: CATEGORIES.map(item => item.id),
      customPrompt: '',
      autoDetect: false,
      coordMode: 'auto'
    };
  }

  function normalizeSettings(raw, hostAvailable) {
    const base = defaultSettings(hostAvailable);
    if (!raw || typeof raw !== 'object') return base;
    const validCategories = Array.isArray(raw.categories)
      ? raw.categories.filter(id => Object.prototype.hasOwnProperty.call(CATEGORY_NAMES, id))
      : base.categories;
    const mode = raw.mode === 'host' || raw.mode === 'custom'
      ? (raw.mode === 'host' && !hostAvailable ? 'custom' : raw.mode)
      : base.mode;
    const coordMode = ['auto', '0-1000', 'pixel'].includes(raw.coordMode) ? raw.coordMode : 'auto';
    return {
      mode,
      providerID: typeof raw.providerID === 'string' ? raw.providerID : '',
      model: typeof raw.model === 'string' ? raw.model : '',
      baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl : base.baseUrl,
      apiKey: typeof raw.apiKey === 'string' ? raw.apiKey : '',
      customModel: typeof raw.customModel === 'string' ? raw.customModel : base.customModel,
      categories: validCategories.length ? validCategories : base.categories,
      customPrompt: typeof raw.customPrompt === 'string' ? raw.customPrompt.slice(0, 300) : '',
      autoDetect: Boolean(raw.autoDetect),
      coordMode
    };
  }

  async function loadSettings(win) {
    const hostAvailable = hasHostVision(win);
    try {
      if (hasHostStorage(win)) {
        const stored = await win.willdeep.storage.get(STORAGE_KEY);
        if (stored && typeof stored === 'object') {
          return normalizeSettings(stored, hostAvailable);
        }
      }
    } catch {
      // 回落到 localStorage。
    }
    try {
      const text = win?.localStorage?.getItem(STORAGE_KEY);
      if (text) return normalizeSettings(JSON.parse(text), hostAvailable);
    } catch {
      // 忽略无法访问存储的环境。
    }
    return defaultSettings(hostAvailable);
  }

  async function saveSettings(win, settings) {
    const normalized = normalizeSettings(settings, hasHostVision(win));
    try {
      if (hasHostStorage(win)) {
        await win.willdeep.storage.set(STORAGE_KEY, normalized);
      }
    } catch {
      // 宿主存储不可用时继续写 localStorage。
    }
    try {
      win?.localStorage?.setItem(STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // 忽略存储限制。
    }
    return normalized;
  }

  function normalizeProviders(raw) {
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.providers) ? raw.providers : [];
    return list
      .filter(item => item && typeof item.providerID === 'string' && item.providerID)
      .map(item => ({
        providerID: item.providerID,
        displayName: item.displayName || item.providerID,
        isActive: Boolean(item.isActive),
        isLocal: Boolean(item.isLocal),
        flashModel: typeof item.flashModel === 'string' ? item.flashModel : '',
        models: Array.isArray(item.models)
          ? [...new Set(item.models.filter(m => typeof m === 'string' && m.trim()))]
          : []
      }));
  }

  function pickModelForProvider(provider, preferredModel = '') {
    if (!provider || !provider.models.length) return '';
    if (preferredModel && provider.models.includes(preferredModel)) return preferredModel;
    // 优先选择显式 VL 模型，其次选择 WillDeep 追加的 vision_model（不同于 flashModel），再选常见多模态模型。
    const explicitVl = provider.models.find(model => EXPLICIT_VL_RE.test(model));
    if (explicitVl) return explicitVl;
    const secondary = provider.models.find(model => model !== provider.flashModel);
    if (secondary) return secondary;
    const multimodal = provider.models.find(model => MULTIMODAL_RE.test(model));
    return multimodal || provider.models[0];
  }

  function pickDefaultHostSelection(providers, savedProviderID = '', savedModel = '') {
    if (!providers.length) return { providerID: '', model: '' };
    let provider = providers.find(item => item.providerID === savedProviderID);
    if (!provider) {
      provider = providers.find(item => item.isActive && item.models.some(m => EXPLICIT_VL_RE.test(m)))
        || providers.find(item => item.models.some(m => EXPLICIT_VL_RE.test(m)))
        || providers.find(item => item.isActive && item.models.some(m => MULTIMODAL_RE.test(m)))
        || providers.find(item => item.isActive && item.models.length)
        || providers.find(item => item.models.length)
        || providers[0];
    }
    return {
      providerID: provider.providerID,
      model: pickModelForProvider(provider, provider.providerID === savedProviderID ? savedModel : '')
    };
  }

  function buildPrompt({ categories, customPrompt, sentWidth, sentHeight, coordMode }) {
    const selected = CATEGORIES.filter(item => categories.includes(item.id));
    const list = (selected.length ? selected : CATEGORIES)
      .map(item => `- ${item.id}：${item.prompt}`)
      .join('\n');
    const extra = customPrompt && customPrompt.trim()
      ? `\n- 额外要求：${customPrompt.trim()}`
      : '';
    const usePixels = coordMode === 'pixel';
    const coordSpec = usePixels
      ? `坐标使用这张图片（宽 ${sentWidth} 像素、高 ${sentHeight} 像素）的绝对像素整数 [x1, y1, x2, y2]，左上角为 [0, 0]，右下角为 [${sentWidth}, ${sentHeight}]，"coord_space" 固定填 "pixel"。`
      : `坐标使用 0 到 1000 的归一化整数 [x1, y1, x2, y2]（x 按图片宽 ${sentWidth} 归一化，y 按图片高 ${sentHeight} 归一化，左上角 [0, 0]，右下角 [1000, 1000]），"coord_space" 固定填 "0-1000"。`;

    const system = [
      '你是高精度的图片隐私脱敏定位器。你的唯一任务是找出图片中需要打码的敏感信息区域，并输出严格 JSON。',
      '不要解释、不要寒暄、不要输出多余文字。如果图片中没有任何敏感信息，返回 {"coord_space":"0-1000","regions":[]}。',
      '每个边框都要紧密且完整地包住敏感内容（尤其是手机号、证件号、单号的首尾数字不要截断），不要框进大段无关正文或整张图片。'
    ].join('\n');

    const user = [
      `请仔细检查这张图片（尺寸 ${sentWidth}x${sentHeight}），定位所有符合以下类别的敏感信息：`,
      list + extra,
      '',
      coordSpec,
      '请仅输出如下 JSON 格式：',
      `{"coord_space":"${usePixels ? 'pixel' : '0-1000'}","regions":[{"bbox_2d":[x1,y1,x2,y2],"category":"phone","label":"手机号"}]}`
    ].join('\n');

    return { system, user };
  }

  function extractJsonText(raw) {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) return fenced[1].trim();
    const startObj = trimmed.indexOf('{');
    const startArr = trimmed.indexOf('[');
    let start = -1;
    let open = '';
    let close = '';
    if (startObj !== -1 && (startArr === -1 || startObj < startArr)) {
      start = startObj;
      open = '{';
      close = '}';
    } else if (startArr !== -1) {
      start = startArr;
      open = '[';
      close = ']';
    }
    if (start === -1) return '';
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === open) depth++;
      else if (ch === close) {
        depth--;
        if (depth === 0) return trimmed.slice(start, i + 1);
      }
    }
    return trimmed.slice(start);
  }

  function extractBox(item) {
    if (!item || typeof item !== 'object') return null;
    const arr = Array.isArray(item.bbox_2d) ? item.bbox_2d
      : Array.isArray(item.bbox) ? item.bbox
      : Array.isArray(item.box) ? item.box
      : null;
    if (arr && arr.length === 4 && arr.every(n => typeof n === 'number' && Number.isFinite(n))) {
      return { x1: arr[0], y1: arr[1], x2: arr[2], y2: arr[3] };
    }
    if (Array.isArray(item.box_2d) && item.box_2d.length === 4 &&
        item.box_2d.every(n => typeof n === 'number' && Number.isFinite(n))) {
      // Gemini 原生 box_2d 顺序为 [ymin, xmin, ymax, xmax]
      const [y1, x1, y2, x2] = item.box_2d;
      return { x1, y1, x2, y2 };
    }
    if ([item.x1, item.y1, item.x2, item.y2].every(n => typeof n === 'number' && Number.isFinite(n))) {
      return { x1: item.x1, y1: item.y1, x2: item.x2, y2: item.y2 };
    }
    if ([item.x, item.y, item.width, item.height].every(n => typeof n === 'number' && Number.isFinite(n))) {
      return { x1: item.x, y1: item.y, x2: item.x + item.width, y2: item.y + item.height };
    }
    return null;
  }

  function resolveCoordScale({ declaredSpace, coordMode, boxes, sentWidth, sentHeight, model }) {
    if (coordMode === 'pixel') return { sx: sentWidth, sy: sentHeight };
    if (coordMode === '0-1000') return { sx: 1000, sy: 1000 };

    const coords = boxes.flatMap(b => [b.x1, b.y1, b.x2, b.y2]);
    const maxVal = coords.length ? Math.max(...coords) : 0;
    const hasFractional = coords.some(v => v > 0 && v < 1);
    if (maxVal <= 1 && hasFractional) return { sx: 1, sy: 1 };

    const space = typeof declaredSpace === 'string' ? declaredSpace.toLowerCase() : '';
    if (space.includes('pixel') || space.includes('px')) return { sx: sentWidth, sy: sentHeight };
    if (space.includes('1000')) return { sx: 1000, sy: 1000 };

    if (maxVal > 1000 && Math.max(sentWidth, sentHeight) > 1000) {
      return { sx: sentWidth, sy: sentHeight };
    }
    if (typeof model === 'string' && /qwen2\.5[-_]?vl/i.test(model) && maxVal <= Math.max(sentWidth, sentHeight) + 2) {
      return { sx: sentWidth, sy: sentHeight };
    }
    return { sx: 1000, sy: 1000 };
  }

  function parseVisionResponse(text, { sourceWidth, sourceHeight, sentWidth, sentHeight, coordMode = 'auto', model = '' }) {
    const jsonText = extractJsonText(text);
    if (!jsonText) throw new Error('模型未返回可解析的 JSON 坐标结果');
    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      throw new Error('模型返回的 JSON 格式无效');
    }

    const declaredSpace = !Array.isArray(parsed) && parsed && typeof parsed === 'object'
      ? parsed.coord_space || parsed.coordSpace || parsed.coordinate_space || ''
      : '';
    const rawList = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.regions) ? parsed.regions
      : Array.isArray(parsed?.items) ? parsed.items
      : Array.isArray(parsed?.boxes) ? parsed.boxes
      : [];

    const extracted = [];
    for (const item of rawList) {
      const box = extractBox(item);
      if (!box) continue;
      const category = typeof item.category === 'string' ? item.category : '';
      const rawLabel = typeof item.label === 'string' ? item.label.trim() : '';
      const label = rawLabel || CATEGORY_NAMES[category] || '敏感信息';
      extracted.push({ box, category, label });
    }

    if (!extracted.length) return [];

    const { sx, sy } = resolveCoordScale({
      declaredSpace,
      coordMode,
      boxes: extracted.map(e => e.box),
      sentWidth: sentWidth || sourceWidth,
      sentHeight: sentHeight || sourceHeight,
      model
    });

    const totalArea = sourceWidth * sourceHeight;
    const regions = [];
    for (const { box, category, label } of extracted) {
      const left = Math.max(0, Math.min(sourceWidth, Math.floor(Math.min(box.x1, box.x2) * sourceWidth / sx)));
      const top = Math.max(0, Math.min(sourceHeight, Math.floor(Math.min(box.y1, box.y2) * sourceHeight / sy)));
      const right = Math.max(0, Math.min(sourceWidth, Math.ceil(Math.max(box.x1, box.x2) * sourceWidth / sx)));
      const bottom = Math.max(0, Math.min(sourceHeight, Math.ceil(Math.max(box.y1, box.y2) * sourceHeight / sy)));
      const width = right - left;
      const height = bottom - top;
      if (width < 2 || height < 2) continue;
      if (width * height > totalArea * MAX_REGION_AREA_RATIO) continue;
      regions.push({ x: left, y: top, width, height, kind: 'ai', category, label });
    }
    return regions;
  }

  function encodeImageForVision(sourceCanvas, doc) {
    const srcW = sourceCanvas.width;
    const srcH = sourceCanvas.height;
    const candidates = [
      { maxSide: MAX_VISION_SIDE, quality: 0.86 },
      { maxSide: MAX_VISION_SIDE, quality: 0.72 },
      { maxSide: 1024, quality: 0.72 },
      { maxSide: 800, quality: 0.65 }
    ];
    let last = null;
    for (const { maxSide, quality } of candidates) {
      const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
      const width = Math.max(1, Math.round(srcW * scale));
      const height = Math.max(1, Math.round(srcH * scale));
      const canvas = doc.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(sourceCanvas, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      const comma = dataUrl.indexOf(',');
      const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
      last = { dataUrl, base64, width, height };
      if (base64.length <= MAX_STAGE_BASE64_CHARS) return last;
    }
    return last;
  }

  function unwrapCommandResult(raw) {
    let value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (value && Array.isArray(value.content)) {
      const textItem = value.content.find(item => item && item.type === 'text' && typeof item.text === 'string');
      if (value.isError) throw new Error(textItem ? textItem.text : '插件命令执行失败');
      if (textItem) value = JSON.parse(textItem.text);
    }
    return value;
  }

  function formatHostError(error) {
    const raw = String(error?.message || error || '');
    if (raw.includes('permissionDenied')) return '尚未批准 AI 权限，请在插件中心重新批准「隐私打码」后再试。';
    if (raw.includes('unknownModel')) return '当前所选模型不在 WillDeep 配置中，请重新选择模型。';
    if (raw.includes('unknownProvider')) return '当前所选服务商不可用，请刷新模型列表。';
    if (raw.includes('cancelled')) return '已取消 AI 识别。';
    if (raw.includes('mediaOutsidePluginData')) return '临时图片目录不匹配，请重启或更新插件后重试。';
    if (raw.includes('unavailable')) return `WillDeep 模型调用失败（${raw}），请确认所选模型支持图片输入。`;
    return raw || 'AI 识别失败，请检查模型配置。';
  }

  async function detectWithHost({ win, image, prompt, providerID, model, streamID }) {
    const stageRaw = await win.willdeep.executeCommand('redactor.stage_vision', {
      image_base64: image.base64
    });
    const staged = unwrapCommandResult(stageRaw);
    if (!staged || typeof staged.path !== 'string' || !staged.path) {
      throw new Error('临时视觉图片写入失败');
    }
    try {
      const payload = {
        system: prompt.system,
        messages: [{ role: 'user', content: prompt.user, imagePaths: [staged.path] }],
        max_output_tokens: 2048,
        streamID
      };
      if (providerID) payload.provider = providerID;
      if (model) payload.model = model;
      const response = await win.willdeep.ai.complete(payload);
      return {
        text: response?.text || '',
        model: response?.model || model || '',
        providerID: response?.providerID || providerID || ''
      };
    } finally {
      try {
        await win.willdeep.executeCommand('redactor.cleanup_vision', { path: staged.path });
      } catch {
        // 清理失败不影响返回，服务侧也会定期清理过期临时文件。
      }
    }
  }

  function normalizeChatCompletionsUrl(baseUrl) {
    const trimmed = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (!trimmed) throw new Error('请先填写 VL 接口地址（Base URL）。');
    if (trimmed.endsWith('/chat/completions')) return trimmed;
    return `${trimmed}/chat/completions`;
  }

  async function detectWithCustomEndpoint({ fetchImpl, baseUrl, apiKey, model, image, prompt, signal }) {
    const url = normalizeChatCompletionsUrl(baseUrl);
    if (!model || !model.trim()) throw new Error('请先填写 VL 模型名称（例如 qwen-vl-max）。');
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey && apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;

    const response = await fetchImpl(url, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        model: model.trim(),
        temperature: 0.1,
        max_tokens: 2048,
        messages: [
          { role: 'system', content: prompt.system },
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: image.dataUrl } },
              { type: 'text', text: prompt.user }
            ]
          }
        ]
      })
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 200);
      throw new Error(`VL 接口返回 HTTP ${response.status}${detail ? `：${detail}` : ''}`);
    }
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    const text = typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map(part => (typeof part?.text === 'string' ? part.text : '')).join('\n')
        : '';
    return { text, model: data?.model || model.trim() };
  }

  return {
    CATEGORIES,
    CATEGORY_NAMES,
    STORAGE_KEY,
    hasHostVision,
    defaultSettings,
    normalizeSettings,
    loadSettings,
    saveSettings,
    normalizeProviders,
    pickModelForProvider,
    pickDefaultHostSelection,
    buildPrompt,
    extractJsonText,
    parseVisionResponse,
    encodeImageForVision,
    unwrapCommandResult,
    formatHostError,
    normalizeChatCompletionsUrl,
    detectWithHost,
    detectWithCustomEndpoint
  };
})();

if (typeof module === 'object' && module.exports) module.exports = RedactionAI;
