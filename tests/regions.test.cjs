'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../ui/regions.js');
const rect = (x, y, width, height) => ({ x, y, width, height });

function fixture(width, height, marks) {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const mark of marks) {
    for (let y = mark.y; y < mark.y + mark.height; y++) {
      for (let x = mark.x; x < mark.x + mark.width; x++) {
        const i = (y * width + x) * 4;
        data.fill(40, i, i + 3);
      }
    }
  }
  return { width, height, data };
}

const avatar = { ...rect(30, 40, 72, 72), kind: 'avatar' };
const name = { ...rect(126, 46, 46, 20), kind: 'nickname' };
const marks = [avatar, rect(126, 46, 20, 20), rect(152, 46, 20, 20)];

test('自动识别头像和分离的短文字，忽略后面的正文', () => {
  const sample = fixture(960, 500, [...marks, rect(126, 94, 350, 48)]);
  assert.deepEqual(R.detect(sample, sample), [avatar, name]);
});

test('高清图仅缩小分析副本，结果映射到原图', () => {
  const source = { width: 1920, height: 2560 };
  assert.deepEqual(R.analysisSize(source), { width: 960, height: 1280 });
  assert.deepEqual(R.detect(fixture(960, 1280, marks), source), [
    { ...rect(60, 80, 144, 144), kind: 'avatar' }, { ...rect(252, 92, 92, 40), kind: 'nickname' }
  ]);
});

test('非聊天区域不自动打码，局部重扫能找出居中的头像', () => {
  const bounds = { width: 960, height: 500 };
  const middle = rect(440, 198, 72, 72);
  assert.deepEqual(R.detect(fixture(960, 500, [middle]), bounds), []);
  const raw = rect(470, 220, 12, 8);
  const crop = R.localWindow(raw, bounds);
  const sample = fixture(crop.width, crop.height, [rect(middle.x - crop.x, middle.y - crop.y, 72, 72)]);
  assert.deepEqual(R.detectLocal(raw, crop, sample, bounds), { ...middle, kind: 'avatar' });
});

test('局部合并同一行昵称，忽略附近的头像和下一行正文', () => {
  const bounds = { width: 960, height: 500 };
  const crop = rect(0, 0, 380, 260);
  const image = fixture(380, 260, [...marks, rect(126, 85, 31, 25)]);
  assert.deepEqual(R.detectLocal(rect(130, 48, 10, 10), crop, image, bounds), name);
  assert.equal(R.detectLocal(rect(230, 46, 12, 8), crop, image, bounds), null);
});

test('反向拖框与边缘扩展不越界，零扩展精确生效', () => {
  const bounds = { width: 100, height: 70 };
  const raw = R.rectangle({ x: 11.2, y: 16.7 }, { x: 0.8, y: 0.3 });
  assert.deepEqual(raw, rect(0, 0, 12, 17));
  assert.deepEqual(R.padded(raw, 0, bounds), raw);
  assert.deepEqual(R.padded(raw, 4, bounds), rect(0, 0, 16, 21));
  assert.deepEqual(R.padded(rect(85, 45, 15, 25), 4, bounds), rect(81, 41, 19, 29));
});

test('局部框匹配候选，擦边框和大框不会被缩小到候选', () => {
  assert.equal(R.match(rect(60, 70, 12, 8), [avatar, name]), avatar);
  assert.equal(R.match(rect(101, 70, 12, 8), [avatar]), null);
  assert.equal(R.match(rect(0, 0, 200, 180), [avatar]), null);
});

test('单块还原保留初始候选，重选与重复添加不污染撤销历史', () => {
  const edits = new R.Edits([avatar, name]);
  edits.remove(avatar);
  assert.deepEqual(edits.active, [name]);
  assert.equal(edits.add(R.match(rect(60, 70, 12, 8), edits.candidates)), true);
  assert.equal(edits.add({ ...avatar }), false);
  assert.equal(edits.add(rect(60, 70, 12, 8)), false);
  edits.undo();
  assert.deepEqual(edits.active, [name]);
  edits.undo();
  assert.deepEqual(edits.active, [avatar, name]);
  edits.redo();
  assert.deepEqual(edits.active, [name]);
  edits.add(rect(300, 10, 30, 50));
  assert.equal(edits.future.length, 0);
  assert.deepEqual(edits.candidates, [avatar, name]);
});

test('单块还原只重绘与其他打码块的交集，不相交的区域不参与重绘', () => {
  const bounds = { width: 960, height: 500 };
  const patch = R.padded(avatar, 32, bounds);
  assert.deepEqual(R.intersect(patch, R.padded(name, 32, bounds)), rect(94, 14, 40, 84));
  assert.equal(R.intersect(patch, rect(134, 50, 60, 20)), null);
  assert.equal(R.intersect(avatar, name), null);
});

test('重新分离粘住底部分隔线的截断头像', () => {
  const image = fixture(960, 500, [rect(850, 55, 72, 72), rect(850, 440, 72, 52)]);
  for (let x = 0; x < image.width; x++) {
    const k = (492 * image.width + x) * 4;
    image.data.fill(235, k, k + 3);
  }
  assert.deepEqual(R.detect(image, image), [
    { ...rect(850, 55, 72, 72), kind: 'avatar' },
    { ...rect(850, 440, 72, 52), kind: 'avatar' }
  ]);
});

test('重叠区域独立保留，撤销记录有上限', () => {
  const edits = new R.Edits([avatar]);
  const partial = rect(60, 80, 90, 90);
  assert.equal(edits.add(partial), true);
  edits.remove(avatar);
  assert.deepEqual(edits.active, [partial]);
  for (let i = 0; i < 60; i++) {
    edits.remove(partial);
    edits.add(partial);
  }
  assert.equal(edits.past.length, 100);
});
