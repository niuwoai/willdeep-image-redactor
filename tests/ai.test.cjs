'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const AI = require('../ui/ai.js');
const R = require('../ui/regions.js');

test('宿主能力探测与默认视觉模型选择优先挑出 VL 模型', () => {
  assert.equal(AI.hasHostVision({}), false);
  assert.equal(AI.hasHostVision({
    willdeep: {
      capabilities: ['ai.complete', 'ai.images'],
      executeCommand: async () => '{}',
      ai: { complete: async () => ({ text: '{}' }) }
    }
  }), true);

  const providers = AI.normalizeProviders({
    providers: [
      { providerID: 'text-only', displayName: 'Text', isActive: false, models: ['deepseek-chat'], flashModel: 'deepseek-chat' },
      { providerID: 'some-im', displayName: 'SomeIM', isActive: true, models: ['gpt-5-mini', 'qwen-vl-max'], flashModel: 'gpt-5-mini' }
    ]
  });
  const picked = AI.pickDefaultHostSelection(providers);
  assert.deepEqual(picked, { providerID: 'some-im', model: 'qwen-vl-max' });
});

test('解析 0-1000 归一化 JSON 与代码块围栏并映射到原图像素', () => {
  const raw = '```json\n{"coord_space":"0-1000","regions":[{"bbox_2d":[100,200,350,240],"category":"phone","label":"手机号"},{"bbox_2d":[0,0,990,990],"category":"visual","label":"整图误报"}]}\n```';
  const regions = AI.parseVisionResponse(raw, {
    sourceWidth: 2000,
    sourceHeight: 1000,
    sentWidth: 1000,
    sentHeight: 500,
    coordMode: 'auto',
    model: 'qwen-vl-max'
  });
  assert.deepEqual(regions, [
    { x: 200, y: 200, width: 500, height: 40, kind: 'ai', category: 'phone', label: '手机号' }
  ]);
});

test('自动识别像素坐标与 Gemini box_2d 顺序并还原为原图坐标', () => {
  const pixelJson = JSON.stringify({
    coord_space: 'pixel',
    regions: [{ bbox_2d: [64, 128, 320, 176], category: 'id_payment', label: '身份证号' }]
  });
  assert.deepEqual(
    AI.parseVisionResponse(pixelJson, {
      sourceWidth: 1280,
      sourceHeight: 1600,
      sentWidth: 640,
      sentHeight: 800,
      coordMode: 'auto',
      model: 'qwen2.5-vl-72b-instruct'
    }),
    [{ x: 128, y: 256, width: 512, height: 96, kind: 'ai', category: 'id_payment', label: '身份证号' }]
  );

  const geminiJson = JSON.stringify([
    { box_2d: [250, 100, 300, 400], category: 'phone', label: '手机号' }
  ]);
  assert.deepEqual(
    AI.parseVisionResponse(geminiJson, {
      sourceWidth: 1000,
      sourceHeight: 1000,
      sentWidth: 1000,
      sentHeight: 1000,
      coordMode: '0-1000'
    }),
    [{ x: 100, y: 250, width: 300, height: 50, kind: 'ai', category: 'phone', label: '手机号' }]
  );
});

test('宿主模式暂存临时图、带 imagePaths 调用并在异常时也严格清理', async () => {
  const calls = [];
  const win = {
    willdeep: {
      async executeCommand(id, args) {
        calls.push({ id, args });
        if (id === 'redactor.stage_vision') {
          return JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ path: '/tmp/redactor-vl-1.jpg' }) }] });
        }
        return JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ deleted: true }) }] });
      },
      ai: {
        async complete(req) {
          calls.push({ id: 'ai.complete', req });
          throw new Error('unavailable');
        }
      }
    }
  };

  await assert.rejects(
    () => AI.detectWithHost({
      win,
      image: { base64: 'AAAA', width: 640, height: 480 },
      prompt: { system: 'sys', user: 'usr' },
      providerID: 'some-im',
      model: 'qwen-vl-max',
      streamID: 's1'
    }),
    /unavailable/
  );
  assert.equal(calls.length, 3);
  assert.equal(calls[0].id, 'redactor.stage_vision');
  assert.deepEqual(calls[1].req.messages[0].imagePaths, ['/tmp/redactor-vl-1.jpg']);
  assert.equal(calls[2].id, 'redactor.cleanup_vision');
  assert.equal(calls[2].args.path, '/tmp/redactor-vl-1.jpg');
});

test('自定义 OpenAI 兼容 VL 接口构造正确的 image_url 请求', async () => {
  let captured = null;
  const result = await AI.detectWithCustomEndpoint({
    async fetchImpl(url, init) {
      captured = { url, headers: init.headers, body: JSON.parse(init.body) };
      return {
        ok: true,
        async json() {
          return {
            model: 'qwen-vl-max',
            choices: [{ message: { content: '{"coord_space":"0-1000","regions":[]}' } }]
          };
        }
      };
    },
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1/',
    apiKey: 'sk-demo',
    model: 'qwen-vl-max',
    image: { dataUrl: 'data:image/jpeg;base64,abc', width: 800, height: 600 },
    prompt: { system: 'sys', user: 'usr' }
  });
  assert.equal(captured.url, 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
  assert.equal(captured.headers.Authorization, 'Bearer sk-demo');
  assert.equal(captured.body.messages[1].content[0].image_url.url, 'data:image/jpeg;base64,abc');
  assert.equal(result.model, 'qwen-vl-max');
});

test('Edits.addBatch 一次压入撤销栈并过滤已覆盖选区', () => {
  const existing = { x: 10, y: 10, width: 100, height: 40, kind: 'manual' };
  const edits = new R.Edits([existing]);
  const added = edits.addBatch([
    { x: 20, y: 15, width: 40, height: 20, kind: 'ai', label: '重复手机号' },
    { x: 200, y: 50, width: 140, height: 28, kind: 'ai', label: '手机号' },
    { x: 200, y: 120, width: 180, height: 28, kind: 'ai', label: '身份证' }
  ]);
  assert.equal(added, 2);
  assert.equal(edits.active.length, 3);
  assert.equal(edits.past.length, 1);
  edits.undo();
  assert.deepEqual(edits.active, [existing]);
});
