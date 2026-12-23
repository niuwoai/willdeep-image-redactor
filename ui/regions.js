'use strict';

// 所有编辑坐标都是原图像素。只有扫描时使用缩小的副本。
const RedactionRegions = (() => {
  const ANALYSIS_WIDTH = 960;
  const MAX_ANALYSIS_PIXELS = 2400000;
  const FOREGROUND_DISTANCE = 28;
  const MIN_ALPHA = 20;
  const HISTORY_LIMIT = 100;
  const area = r => r.width * r.height;
  const right = r => r.x + r.width;
  const bottom = r => r.y + r.height;
  const center = r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
  const contains = (r, p) => p.x >= r.x && p.x < right(r) && p.y >= r.y && p.y < bottom(r);
  const overlap = (a, b) => Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y));

  function rectangle(a, b) {
    const x = Math.floor(Math.min(a.x, b.x));
    const y = Math.floor(Math.min(a.y, b.y));
    return { x, y, width: Math.ceil(Math.max(a.x, b.x)) - x, height: Math.ceil(Math.max(a.y, b.y)) - y };
  }

  function padded(r, pad, bounds) {
    return rectangle({ x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad) },
      { x: Math.min(bounds.width, right(r) + pad), y: Math.min(bounds.height, bottom(r) + pad) });
  }

  function intersect(a, b) {
    const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
    const width = Math.min(right(a), right(b)) - x;
    const height = Math.min(bottom(a), bottom(b)) - y;
    return width > 0 && height > 0 ? { x, y, width, height } : null;
  }

  function analysisSize({ width, height }) {
    const scale = Math.min(1, ANALYSIS_WIDTH / width, Math.sqrt(MAX_ANALYSIS_PIXELS / (width * height)));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
  }

  function mapRect(r, from, to) {
    const point = (x, y) => ({ x: (x - from.x) * to.width / from.width + to.x,
      y: (y - from.y) * to.height / from.height + to.y });
    return { ...rectangle(point(r.x, r.y), point(right(r), bottom(r))), kind: r.kind };
  }

  // 取稀疏采样中最常见的底色。工具栏、边框和四角可能与聊天背景不同。
  function background(data) {
    const counts = new Map();
    const step = Math.max(1, Math.floor(data.length / 4 / 8000));
    let most = 0;
    let color = [255, 255, 255];
    for (let i = 0; i < data.length; i += 4 * step) {
      if (data[i + 3] <= MIN_ALPHA) continue;
      const key = (data[i] >> 3) << 10 | (data[i + 1] >> 3) << 5 | data[i + 2] >> 3;
      const count = (counts.get(key) || 0) + 1;
      counts.set(key, count);
      if (count > most) {
        most = count;
        color = [data[i], data[i + 1], data[i + 2]];
      }
    }
    return color;
  }

  function scan({ width, height, data }, distance, visit) {
    const [r, g, b] = background(data);
    const mask = new Uint8Array(width * height);
    const queue = new Int32Array(mask.length);
    for (let i = 0; i < mask.length; i++) {
      const k = i * 4;
      const delta = (data[k] - r) ** 2 + (data[k + 1] - g) ** 2 + (data[k + 2] - b) ** 2;
      if (data[k + 3] > MIN_ALPHA && delta > distance ** 2) mask[i] = 1;
    }
    // 0 为背景，1 为待访问的前景，2 为已访问的前景。后续还要用掩码查找文字。
    for (let start = 0; start < mask.length; start++) {
      if (mask[start] !== 1) continue;
      let x = start % width, y = Math.floor(start / width), endX = x, endY = y;
      let count = 1;
      queue[0] = start;
      mask[start] = 2;
      for (let i = 0; i < count; i++) {
        const column = queue[i] % width, row = Math.floor(queue[i] / width);
        x = Math.min(x, column);
        y = Math.min(y, row);
        endX = Math.max(endX, column);
        endY = Math.max(endY, row);
        for (let j = Math.max(0, row - 1); j <= Math.min(height - 1, row + 1); j++) {
          for (let k = Math.max(0, column - 1); k <= Math.min(width - 1, column + 1); k++) {
            const next = j * width + k;
            if (mask[next] !== 1) continue;
            mask[next] = 2;
            queue[count++] = next;
          }
        }
      }
      visit({ x, y, width: endX - x + 1, height: endY - y + 1, count });
    }
    return mask;
  }

  function square(c, min, max) {
    const ratio = c.width / c.height;
    return Math.min(c.width, c.height) >= min && Math.max(c.width, c.height) <= max &&
      ratio >= 0.65 && ratio <= 1.45 && c.count >= area(c) * 0.25;
  }

  function nickname(avatar, mask, width, height) {
    const unit = avatar.width / 72;
    const left = right(avatar) + Math.round(12 * unit);
    const limit = Math.min(width, left + Math.round(220 * unit));
    const stop = Math.min(height, avatar.y + Math.round(42 * unit));
    let x = limit, y = stop, endX = -1, endY = -1;
    for (let row = avatar.y; row < stop; row++) {
      for (let col = left; col < limit; col++) {
        if (!mask[row * width + col]) continue;
        x = Math.min(x, col);
        y = Math.min(y, row);
        endX = Math.max(endX, col);
        endY = row;
      }
    }
    const w = endX - x + 1, h = endY - y + 1;
    if (w >= 10 * unit && w < (limit - left) * 0.95 && h >= 8 * unit && h <= 36 * unit && endY < stop - 1) {
      return { kind: 'nickname', x, y, width: w, height: h };
    }
    return null;
  }

  function detect(image, original) {
    const { width, height } = image;
    const edge = width * 0.18;
    const min = Math.max(16, Math.round(width / 24));
    const max = Math.max(64, Math.round(Math.min(width, height) * 0.16));
    const avatars = [];
    const isAvatar = c => (c.x <= edge || right(c) >= width - edge) && square(c, min, max);
    const nearCut = c => c.y <= min || bottom(c) >= height - min;
    let hasSeparator = false;
    const mask = scan(image, FOREGROUND_DISTANCE, c => {
      if (isAvatar(c)) avatars.push({ ...c, kind: 'avatar' });
      if (nearCut(c) && c.width > width / 2 && c.height >= min) hasSeparator = true;
    });
    // 缩放会让裁切头像与输入栏的浅色分隔线连成一片。用更高对比度剥离细线，
    // 仅接受贴近上下边界、与已有头像列对齐且没有重叠的新块。
    if (hasSeparator && avatars.length) {
      const aligned = c => avatars.some(a => Math.abs(a.x - c.x) < min / 2 && Math.abs(a.width - c.width) < min / 2);
      const separatorDistance = FOREGROUND_DISTANCE * 1.65;
      scan(image, separatorDistance, c => {
        if (nearCut(c) && isAvatar(c) && aligned(c) && !avatars.some(a => overlap(a, c))) {
          avatars.push({ ...c, kind: 'avatar' });
        }
      });
    }
    const regions = avatars.slice();
    for (const avatar of avatars) {
      if (avatar.x >= width / 2) continue;
      const text = nickname(avatar, mask, width, height);
      if (text) regions.push(text);
    }
    return regions.map(r => mapRect(r, { x: 0, y: 0, width, height },
      { x: 0, y: 0, width: original.width, height: original.height })).sort((a, b) => a.y - b.y || a.x - b.x);
  }

  // 小框必须真正落在目标上。大框可能是用户想额外遮住的内容，不能被擦边吸附缩小。
  function match(raw, candidates) {
    const point = center(raw);
    let best = null, score = 0;
    for (const candidate of candidates) {
      const coverage = overlap(raw, candidate) / area(raw);
      if (coverage >= 0.5 && contains(candidate, point) && coverage > score) {
        best = candidate;
        score = coverage;
      }
    }
    return best;
  }

  function localWindow(raw, bounds) {
    const unit = Math.max(0.5, bounds.width / ANALYSIS_WIDTH);
    const margin = Math.round(240 * unit);
    return padded(raw, margin, bounds);
  }

  function union(a, b) {
    return rectangle({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
      { x: Math.max(right(a), right(b)), y: Math.max(bottom(a), bottom(b)) });
  }

  // 从拖框附近的字形出发，合并同一行断开的笔画、字和标点，遇到行距或大空白就停。
  function textLine(raw, parts, unit) {
    const p = center(raw);
    const maxHeight = 42 * unit;
    const glyphs = parts.filter(c => c.height <= maxHeight && c.width <= maxHeight * 1.5);
    const distance = c => Math.hypot(Math.max(c.x - p.x, p.x - right(c), 0), Math.max(c.y - p.y, p.y - bottom(c), 0));
    const near = glyphs.filter(c => c.count >= 4 && (overlap(raw, c) > 0 || distance(c) <= 5 * unit));
    if (!near.length) return null;
    near.sort((a, b) => distance(a) - distance(b) || b.count - a.count);
    let line = near[0];
    const gapX = 11 * unit, gapY = 3 * unit;
    let grew;
    do {
      grew = false;
      for (const glyph of glyphs) {
        if (glyph.x > right(line) + gapX || right(glyph) < line.x - gapX ||
            glyph.y > bottom(line) + gapY || bottom(glyph) < line.y - gapY) continue;
        const next = union(line, glyph);
        if (next.height <= maxHeight && area(next) > area(line)) {
          line = next;
          grew = true;
        }
      }
    } while (grew);
    if (line.height < 7 * unit || line.width < 8 * unit || line.width > 340 * unit || !match(raw, [line])) return null;
    return { ...line, kind: 'nickname' };
  }

  function detectLocal(raw, crop, image, bounds) {
    const frame = { x: 0, y: 0, width: image.width, height: image.height };
    const selection = mapRect(raw, crop, frame);
    const unit = Math.max(0.5, bounds.width / ANALYSIS_WIDTH) * image.width / crop.width;
    const parts = [];
    // 局部重扫允许低对比度、较小的目标以及位于画面中间的头像。
    scan(image, FOREGROUND_DISTANCE * 0.65, c => {
      if (c.count < 2) return;
      if ((c.x === 0 && crop.x > 0) || (c.y === 0 && crop.y > 0) ||
          (right(c) === image.width && right(crop) < bounds.width) ||
          (bottom(c) === image.height && bottom(crop) < bounds.height)) return;
      parts.push(c);
    });
    const avatar = match(selection, parts.filter(c => square(c, 30 * unit, 200 * unit)));
    const found = avatar ? { ...avatar, kind: 'avatar' } : textLine(selection, parts, unit);
    return found ? mapRect(found, frame, crop) : null;
  }

  class Edits {
    constructor(candidates) {
      this.candidates = candidates;
      this.active = candidates.slice();
      this.past = [];
      this.future = [];
    }
    replace(next) {
      this.past.push(this.active);
      if (this.past.length > HISTORY_LIMIT) this.past.shift();
      this.active = next;
      this.future.length = 0;
    }
    add(region) {
      if (this.active.some(r => overlap(r, region) === area(region))) return false;
      this.replace([...this.active, region]);
      return true;
    }
    addBatch(regions) {
      const added = [];
      for (const region of regions) {
        if (!region || region.width < 1 || region.height < 1) continue;
        const covered = this.active.some(r => overlap(r, region) === area(region)) ||
          added.some(r => overlap(r, region) === area(region));
        if (!covered) added.push(region);
      }
      if (!added.length) return 0;
      this.replace([...this.active, ...added]);
      return added.length;
    }
    remove(region) {
      if (this.active.includes(region)) this.replace(this.active.filter(r => r !== region));
    }
    undo() {
      if (!this.past.length) return;
      this.future.push(this.active);
      this.active = this.past.pop();
    }
    redo() {
      if (!this.future.length) return;
      this.past.push(this.active);
      this.active = this.future.pop();
    }
  }

  return { rectangle, contains, padded, intersect, analysisSize, detect, match, localWindow, detectLocal, Edits };
})();

if (typeof module !== 'undefined') module.exports = RedactionRegions;
