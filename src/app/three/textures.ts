import * as THREE from 'three';

export interface ProceduralPbrTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  emissiveMap?: THREE.CanvasTexture;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function configureTexture(
  tex: THREE.CanvasTexture,
  isColor: boolean,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.max(1, anisotropy);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Computes a seamless tangent-space normal map from a grayscale height canvas using
 * wrap-around Sobel gradients so rock & stone seams never reveal tile borders.
 */
function createNormalCanvasFromHeight(
  heightCanvas: HTMLCanvasElement,
  strength: number
): HTMLCanvasElement {
  const size = heightCanvas.width;
  const hCtx = heightCanvas.getContext('2d')!;
  const src = hCtx.getImageData(0, 0, size, size).data;

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const nCtx = normalCanvas.getContext('2d')!;
  const out = nCtx.createImageData(size, size);
  const dst = out.data;

  const sample = (x: number, y: number): number => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return src[(wy * size + wx) * 4] / 255;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      dst[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  nCtx.putImageData(out, 0, 0);
  return normalCanvas;
}

function drawWrappedRect(
  ctx: CanvasRenderingContext2D,
  size: number,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  for (let ox = -size; ox <= size; ox += size) {
    for (let oy = -size; oy <= size; oy += size) {
      const rx = x + ox;
      const ry = y + oy;
      if (rx + w >= 0 && rx <= size && ry + h >= 0 && ry <= size) {
        ctx.fillRect(rx, ry, w, h);
      }
    }
  }
}

function drawWrappedCircle(
  ctx: CanvasRenderingContext2D,
  size: number,
  x: number,
  y: number,
  r: number
): void {
  for (let ox = -size; ox <= size; ox += size) {
    for (let oy = -size; oy <= size; oy += size) {
      const cx = x + ox;
      const cy = y + oy;
      if (cx + r >= 0 && cx - r <= size && cy + r >= 0 && cy - r <= size) {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

/**
 * Generates seamless stratified basalt & iron-ochre cliff PBR maps (albedo, normal, roughness).
 */
export function createBasaltTextureSet(anisotropy: number): ProceduralPbrTextureSet {
  const size = 256;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = size;
  heightCanvas.height = size;
  const hCtx = heightCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  cCtx.fillStyle = '#292e3a';
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#dadada';
  rCtx.fillRect(0, 0, size, size);

  const rand = seededRand(4109);
  for (let i = 0; i < 460; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 16 + rand() * 56;
    const h = 3 + rand() * 11;
    const shade = Math.floor(32 + rand() * 44);
    const warm = rand() > 0.7 ? 14 : 0;
    cCtx.fillStyle = `rgb(${shade + warm}, ${shade + Math.floor(warm * 0.45)}, ${shade + 9})`;
    drawWrappedRect(cCtx, size, x, y, w, h);

    const hVal = Math.floor(82 + rand() * 112);
    hCtx.fillStyle = `rgb(${hVal}, ${hVal}, ${hVal})`;
    drawWrappedRect(hCtx, size, x, y, w, h);

    const rVal = Math.floor(175 + (200 - hVal) * 0.45);
    rCtx.fillStyle = `rgb(${rVal}, ${rVal}, ${rVal})`;
    drawWrappedRect(rCtx, size, x, y, w, h);
  }

  // Sedimentary fracture lines
  cCtx.strokeStyle = 'rgba(14, 17, 24, 0.58)';
  hCtx.strokeStyle = 'rgba(30, 30, 30, 0.72)';
  rCtx.strokeStyle = 'rgba(240, 240, 240, 0.65)';
  for (let y = 16; y < size; y += 26) {
    const dy = (rand() - 0.5) * 6;
    for (const ctx of [cCtx, hCtx, rCtx]) {
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(size * 0.33, y + dy, size * 0.66, y - dy, size, y);
      ctx.stroke();
    }
  }

  const normalCanvas = createNormalCanvasFromHeight(heightCanvas, 2.6);

  return {
    map: configureTexture(new THREE.CanvasTexture(colorCanvas), true, anisotropy, 6, 4),
    normalMap: configureTexture(new THREE.CanvasTexture(normalCanvas), false, anisotropy, 6, 4),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughCanvas), false, anisotropy, 6, 4),
  };
}

/**
 * Generates carved Tartarus flagstone causeway PBR maps with bronze inlaid guide strips.
 */
export function createCausewayTextureSet(anisotropy: number): ProceduralPbrTextureSet {
  const size = 256;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = size;
  heightCanvas.height = size;
  const hCtx = heightCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  cCtx.fillStyle = '#332f2c';
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#383838';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#efefef';
  rCtx.fillRect(0, 0, size, size);

  const rand = seededRand(8831);
  const rows = 4;
  const cols = 4;
  const cellW = size / cols;
  const cellH = size / rows;

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (cellW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x = c * cellW + offset;
      const y = r * cellH;
      const tone = Math.floor(68 + rand() * 28);
      cCtx.fillStyle = `rgb(${tone + 14}, ${tone + 7}, ${tone - 3})`;
      cCtx.fillRect(x + 2, y + 2, cellW - 4, cellH - 4);

      const hVal = Math.floor(155 + rand() * 55);
      hCtx.fillStyle = `rgb(${hVal}, ${hVal}, ${hVal})`;
      hCtx.fillRect(x + 2, y + 2, cellW - 4, cellH - 4);

      const rVal = Math.floor(145 + rand() * 48);
      rCtx.fillStyle = `rgb(${rVal}, ${rVal}, ${rVal})`;
      rCtx.fillRect(x + 2, y + 2, cellW - 4, cellH - 4);
    }
  }

  // Subtle surface pitting
  for (let i = 0; i < 240; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 1 + rand() * 3.5;
    cCtx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.12)';
    drawWrappedCircle(cCtx, size, x, y, rad);
    hCtx.fillStyle = 'rgba(90,90,90,0.45)';
    drawWrappedCircle(hCtx, size, x, y, rad);
  }

  // Burnished bronze border inlay strips along track edges
  cCtx.fillStyle = 'rgba(217, 132, 26, 0.72)';
  cCtx.fillRect(0, 6, size, 6);
  cCtx.fillRect(0, size - 12, size, 6);
  hCtx.fillStyle = '#e5e5e5';
  hCtx.fillRect(0, 6, size, 6);
  hCtx.fillRect(0, size - 12, size, 6);
  rCtx.fillStyle = '#5a5a5a';
  rCtx.fillRect(0, 6, size, 6);
  rCtx.fillRect(0, size - 12, size, 6);

  const normalCanvas = createNormalCanvasFromHeight(heightCanvas, 2.4);

  return {
    map: configureTexture(new THREE.CanvasTexture(colorCanvas), true, anisotropy, 12, 1),
    normalMap: configureTexture(new THREE.CanvasTexture(normalCanvas), false, anisotropy, 12, 1),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughCanvas), false, anisotropy, 12, 1),
  };
}

/**
 * Generates weathered granite boulder PBR maps with glowing amber fissure emissive mask.
 */
export function createBoulderTextureSet(anisotropy: number): ProceduralPbrTextureSet {
  const size = 256;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = size;
  heightCanvas.height = size;
  const hCtx = heightCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const emissiveCanvas = document.createElement('canvas');
  emissiveCanvas.width = size;
  emissiveCanvas.height = size;
  const eCtx = emissiveCanvas.getContext('2d')!;

  cCtx.fillStyle = '#5c5852';
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#8c8c8c';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#cfcfcf';
  rCtx.fillRect(0, 0, size, size);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  const rand = seededRand(1973);
  for (let i = 0; i < 680; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const radius = 2 + rand() * 10;
    const base = Math.floor(64 + rand() * 72);
    cCtx.fillStyle = `rgba(${base + 9}, ${base + 3}, ${base - 4}, 0.56)`;
    drawWrappedCircle(cCtx, size, x, y, radius);

    const hVal = Math.floor(78 + rand() * 124);
    hCtx.fillStyle = `rgba(${hVal}, ${hVal}, ${hVal}, 0.68)`;
    drawWrappedCircle(hCtx, size, x, y, radius);

    const rVal = Math.floor(150 + rand() * 85);
    rCtx.fillStyle = `rgba(${rVal}, ${rVal}, ${rVal}, 0.65)`;
    drawWrappedCircle(rCtx, size, x, y, radius);
  }

  // Deep glowing mineral fissures
  cCtx.strokeStyle = 'rgba(245, 158, 11, 0.48)';
  hCtx.strokeStyle = 'rgba(22, 22, 22, 0.88)';
  rCtx.strokeStyle = 'rgba(72, 72, 72, 0.9)';
  eCtx.strokeStyle = 'rgba(255, 178, 46, 0.92)';
  for (let i = 0; i < 18; i++) {
    const sx = rand() * size;
    const sy = rand() * size;
    const mx = sx + (rand() - 0.5) * 48;
    const my = sy + (rand() - 0.5) * 48;
    const ex = mx + (rand() - 0.5) * 52;
    const ey = my + (rand() - 0.5) * 52;

    cCtx.lineWidth = 1.8;
    hCtx.lineWidth = 3.0;
    rCtx.lineWidth = 2.0;
    eCtx.lineWidth = 2.2;

    for (const ctx of [cCtx, hCtx, rCtx, eCtx]) {
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(mx, my);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    }
  }

  const normalCanvas = createNormalCanvasFromHeight(heightCanvas, 2.8);

  return {
    map: configureTexture(new THREE.CanvasTexture(colorCanvas), true, anisotropy, 2, 2),
    normalMap: configureTexture(new THREE.CanvasTexture(normalCanvas), false, anisotropy, 2, 2),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughCanvas), false, anisotropy, 2, 2),
    emissiveMap: configureTexture(new THREE.CanvasTexture(emissiveCanvas), true, anisotropy, 2, 2),
  };
}

/**
 * Generates volcanic valley floor PBR maps so the surrounding terrain has crisp relief.
 */
export function createVolcanicGroundTextureSet(anisotropy: number): ProceduralPbrTextureSet {
  const size = 256;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = size;
  heightCanvas.height = size;
  const hCtx = heightCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  cCtx.fillStyle = '#181c26';
  cCtx.fillRect(0, 0, size, size);
  hCtx.fillStyle = '#787878';
  hCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#e8e8e8';
  rCtx.fillRect(0, 0, size, size);

  const rand = seededRand(6521);
  for (let i = 0; i < 360; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const radius = 3 + rand() * 14;
    const v = Math.floor(20 + rand() * 24);
    cCtx.fillStyle = `rgba(${v}, ${v + 4}, ${v + 12}, 0.52)`;
    drawWrappedCircle(cCtx, size, x, y, radius);

    const hVal = Math.floor(70 + rand() * 95);
    hCtx.fillStyle = `rgba(${hVal}, ${hVal}, ${hVal}, 0.55)`;
    drawWrappedCircle(hCtx, size, x, y, radius);
  }

  const normalCanvas = createNormalCanvasFromHeight(heightCanvas, 1.9);

  return {
    map: configureTexture(new THREE.CanvasTexture(colorCanvas), true, anisotropy, 26, 26),
    normalMap: configureTexture(new THREE.CanvasTexture(normalCanvas), false, anisotropy, 26, 26),
    roughnessMap: configureTexture(new THREE.CanvasTexture(roughCanvas), false, anisotropy, 26, 26),
  };
}

/**
 * Generates a soft radial alpha shadow map for grounded contact shadows.
 */
export function createRadialShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.08,
    size / 2,
    size / 2,
    size * 0.48
  );
  grad.addColorStop(0, 'rgba(5, 7, 11, 0.88)');
  grad.addColorStop(0.52, 'rgba(5, 7, 11, 0.44)');
  grad.addColorStop(1, 'rgba(5, 7, 11, 0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
