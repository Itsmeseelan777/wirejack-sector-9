import * as THREE from 'three';

export const INK_COLOR = 0x050508;

export type ComicWord =
  | 'KRAK!'
  | 'ZAP!'
  | 'PARRY!'
  | 'SLASH!'
  | 'BREACH!'
  | 'SHATTER!'
  | 'STUN!';

let cachedGradientMap: THREE.DataTexture | null = null;
let cachedInkMaterial: THREE.MeshBasicMaterial | null = null;
let cachedRadialGlowTex: THREE.CanvasTexture | null = null;

/**
 * Shared 3-step nearest-filtered DataTexture gradient map for cel-shading:
 * shadow (dark indigo/charcoal) -> midtone (gritty slate) -> sharp highlight.
 */
export function getToonGradientMap(): THREE.DataTexture {
  if (cachedGradientMap) return cachedGradientMap;

  const data = new Uint8Array([
    42, 42, 68, 255, // step 0: deep indigo shadow
    162, 168, 190, 255, // step 1: gritty midtone
    255, 255, 255, 255 // step 2: sharp cel highlight
  ]);

  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;

  cachedGradientMap = tex;
  return tex;
}

export function getSharedInkMaterial(): THREE.MeshBasicMaterial {
  if (cachedInkMaterial) return cachedInkMaterial;
  cachedInkMaterial = new THREE.MeshBasicMaterial({
    color: INK_COLOR,
    side: THREE.BackSide
  });
  return cachedInkMaterial;
}

export interface ToonMaterialOptions {
  color?: THREE.ColorRepresentation;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  map?: THREE.Texture;
  emissiveMap?: THREE.Texture;
  bumpMap?: THREE.Texture;
  bumpScale?: number;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
}

export function createToonMaterial(options: ToonMaterialOptions): THREE.MeshToonMaterial {
  return new THREE.MeshToonMaterial({
    color: options.color ?? 0xffffff,
    gradientMap: getToonGradientMap(),
    emissive: options.emissive ?? 0x000000,
    emissiveIntensity: options.emissiveIntensity ?? 1,
    map: options.map ?? null,
    emissiveMap: options.emissiveMap ?? null,
    bumpMap: options.bumpMap ?? null,
    bumpScale: options.bumpScale ?? 0.04,
    transparent: options.transparent ?? false,
    opacity: options.opacity ?? 1,
    side: options.side ?? THREE.FrontSide
  });
}

/**
 * Wraps a mesh with a non-raycasted inverted-hull pure-black ink outline.
 * Supports world-space thickness padding per axis so large buildings and small weapons
 * share consistent heavy-ink line weights.
 */
export function createInkedMesh(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  outlineThickness = 0.045,
  mode: 'box' | 'uniform' = 'box'
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);

  if (outlineThickness > 0) {
    if (!geometry.boundingBox) {
      geometry.computeBoundingBox();
    }
    const bb = geometry.boundingBox;
    const outline = new THREE.Mesh(geometry, getSharedInkMaterial());
    outline.name = 'ink_outline';
    outline.raycast = () => {};

    if (bb && mode === 'box') {
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      bb.getSize(size);
      bb.getCenter(center);

      const sx = (Math.max(size.x, 0.06) + outlineThickness * 2) / Math.max(size.x, 0.06);
      const sy = (Math.max(size.y, 0.06) + outlineThickness * 2) / Math.max(size.y, 0.06);
      const sz = (Math.max(size.z, 0.06) + outlineThickness * 2) / Math.max(size.z, 0.06);

      outline.scale.set(sx, sy, sz);
      outline.position.set(center.x * (1 - sx), center.y * (1 - sy), center.z * (1 - sz));
    } else {
      const s = 1 + outlineThickness;
      outline.scale.set(s, s, s);
    }

    mesh.add(outline);
  }

  return mesh;
}

// Deterministic pseudo-random helper for consistent procedural textures
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface AsphaltTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
}

export function createAsphaltWetTexture(): AsphaltTextureSet {
  const size = 512;
  const rand = mulberry32(9009);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const emissiveCanvas = document.createElement('canvas');
  emissiveCanvas.width = size;
  emissiveCanvas.height = size;
  const eCtx = emissiveCanvas.getContext('2d')!;

  cCtx.fillStyle = '#121520';
  cCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#707070';
  bCtx.fillRect(0, 0, size, size);

  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  // Asphalt grit speckle
  for (let i = 0; i < 6000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 1 + rand() * 3;
    const shade = 14 + Math.floor(rand() * 26);
    cCtx.fillStyle = `rgb(${shade}, ${shade + 3}, ${shade + 11})`;
    cCtx.fillRect(x, y, w, w);

    const bShade = 80 + Math.floor(rand() * 140);
    bCtx.fillStyle = `rgb(${bShade}, ${bShade}, ${bShade})`;
    bCtx.fillRect(x, y, w, w);
  }

  // Ink street grid cracks / pavement expansion joints
  cCtx.strokeStyle = '#07080d';
  cCtx.lineWidth = 3;
  for (let g = 0; g < size; g += 128) {
    cCtx.beginPath();
    cCtx.moveTo(g, 0);
    cCtx.lineTo(g, size);
    cCtx.stroke();
    cCtx.beginPath();
    cCtx.moveTo(0, g);
    cCtx.lineTo(size, g);
    cCtx.stroke();
  }

  // Specular wet puddles (flat in bump map + subtle cyan/magenta neon reflections)
  for (let p = 0; p < 14; p++) {
    const px = 32 + rand() * (size - 64);
    const py = 32 + rand() * (size - 64);
    const rx = 24 + rand() * 52;
    const ry = 18 + rand() * 38;
    const rot = rand() * Math.PI;

    cCtx.save();
    cCtx.translate(px, py);
    cCtx.rotate(rot);
    cCtx.fillStyle = 'rgba(10, 14, 26, 0.9)';
    cCtx.strokeStyle = '#050508';
    cCtx.lineWidth = 2;
    cCtx.beginPath();
    cCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    cCtx.fill();
    cCtx.stroke();
    cCtx.restore();

    // Smooth flat bump inside puddle
    bCtx.save();
    bCtx.translate(px, py);
    bCtx.rotate(rot);
    bCtx.fillStyle = '#202020';
    bCtx.beginPath();
    bCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    bCtx.fill();
    bCtx.restore();

    // Subtle neon reflection streaks inside puddles
    eCtx.save();
    eCtx.translate(px, py);
    eCtx.rotate(rot);
    const neonGrad = eCtx.createRadialGradient(0, 0, 2, 0, 0, rx);
    const isCyan = p % 2 === 0;
    neonGrad.addColorStop(0, isCyan ? 'rgba(0, 240, 255, 0.34)' : 'rgba(255, 34, 136, 0.32)');
    neonGrad.addColorStop(0.65, isCyan ? 'rgba(0, 110, 160, 0.14)' : 'rgba(140, 18, 90, 0.14)');
    neonGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    eCtx.fillStyle = neonGrad;
    eCtx.beginPath();
    eCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    eCtx.fill();
    eCtx.restore();
  }

  const configure = (canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 6);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: configure(colorCanvas, true),
    bumpMap: configure(bumpCanvas, false),
    emissiveMap: configure(emissiveCanvas, true)
  };
}

export function createConcreteGritTexture(
  baseHex = '#2a3044',
  accentHex = '#181c2b',
  repeatX = 2,
  repeatY = 2
): THREE.CanvasTexture {
  const size = 256;
  const rand = mulberry32(1337);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Brutalist panel blocks
  ctx.strokeStyle = '#07080d';
  ctx.lineWidth = 4;
  for (let y = 0; y < size; y += 64) {
    for (let x = 0; x < size; x += 128) {
      const offset = (y / 64) % 2 === 0 ? 0 : 64;
      ctx.fillStyle = (x + y) % 128 === 0 ? baseHex : accentHex;
      ctx.fillRect((x + offset) % size, y, 128, 64);
      ctx.strokeRect((x + offset) % size, y, 128, 64);
    }
  }

  // Grit & weathering drips
  for (let i = 0; i < 1600; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(0,0,0,0.22)' : 'rgba(180,200,240,0.08)';
    ctx.fillRect(x, y, 2, 2 + rand() * 5);
  }

  // Rust/grime vertical streaks
  for (let s = 0; s < 18; s++) {
    const sx = rand() * size;
    const sy = rand() * size;
    ctx.fillStyle = 'rgba(110, 58, 32, 0.24)';
    ctx.fillRect(sx, sy, 3 + rand() * 5, 18 + rand() * 44);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createCorrugatedMetalTexture(
  baseHex = '#233245',
  stripeHex = '#ff9900'
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Corrugation ribs
  for (let x = 0; x < size; x += 16) {
    ctx.fillStyle = 'rgba(5, 5, 8, 0.55)';
    ctx.fillRect(x, 0, 5, size);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.fillRect(x + 5, 0, 3, size);
  }

  // Industrial hazard band at bottom
  ctx.fillStyle = '#07080d';
  ctx.fillRect(0, size - 40, size, 40);
  ctx.fillStyle = stripeHex;
  for (let x = -32; x < size + 32; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, size - 36);
    ctx.lineTo(x + 16, size - 36);
    ctx.lineTo(x + 4, size - 4);
    ctx.lineTo(x - 12, size - 4);
    ctx.closePath();
    ctx.fill();
  }

  ctx.strokeStyle = '#050508';
  ctx.lineWidth = 6;
  ctx.strokeRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createNeonSignTexture(
  headline: string,
  subtitle: string,
  neonHex: string,
  bgHex = '#090b16'
): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, w, h);

  // Comic halftone accent corner
  ctx.fillStyle = neonHex;
  ctx.globalAlpha = 0.14;
  for (let y = 16; y < h; y += 20) {
    for (let x = 16; x < w; x += 20) {
      ctx.beginPath();
      ctx.arc(x, y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  // Heavy ink outer frame + inner neon border
  ctx.strokeStyle = '#050508';
  ctx.lineWidth = 14;
  ctx.strokeRect(7, 7, w - 14, h - 14);

  ctx.strokeStyle = neonHex;
  ctx.lineWidth = 5;
  ctx.strokeRect(18, 18, w - 36, h - 36);

  // Headline
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 58px Impact, "Bahnschrift", sans-serif';
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#050508';
  ctx.strokeText(headline, w / 2, h / 2 - 22);
  ctx.fillStyle = neonHex;
  ctx.fillText(headline, w / 2, h / 2 - 22);

  // Subtitle badge
  ctx.font = '700 24px ui-monospace, monospace';
  ctx.fillStyle = '#eef4ff';
  ctx.fillText(subtitle, w / 2, h / 2 + 44);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function getRadialGlowTexture(): THREE.CanvasTexture {
  if (cachedRadialGlowTex) return cachedRadialGlowTex;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.7)');
  grad.addColorStop(0.65, 'rgba(255, 255, 255, 0.16)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedRadialGlowTex = tex;
  return tex;
}

export function createAdditiveGlowMaterial(
  color: THREE.ColorRepresentation,
  opacity = 0.85
): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    map: getRadialGlowTexture(),
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
}

export function createGlowSprite(
  color: THREE.ColorRepresentation,
  scale: number,
  opacity = 0.78
): THREE.Sprite {
  const mat = new THREE.SpriteMaterial({
    map: getRadialGlowTexture(),
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(scale, scale, 1);
  sprite.raycast = () => {};
  return sprite;
}

export function createGlowPlane(
  color: THREE.ColorRepresentation,
  width: number,
  height: number,
  opacity = 0.55
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(width, height);
  const mat = createAdditiveGlowMaterial(color, opacity);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.raycast = () => {};
  return mesh;
}

interface ActivePopup {
  sprite: THREE.Sprite;
  age: number;
  duration: number;
  baseScale: number;
  velocityY: number;
}

/**
 * Pooled 3D floating comic-book impact popups ("KRAK!", "PARRY!", etc.)
 * avoiding runtime canvas allocations.
 */
export class ComicPopupManager {
  readonly group = new THREE.Group();
  private readonly textures = new Map<ComicWord, THREE.CanvasTexture>();
  private readonly pool: ActivePopup[] = [];

  constructor(poolSize = 18) {
    this.group.name = 'comic_popups';

    const words: Array<{ word: ComicWord; fill: string; burst: string }> = [
      { word: 'KRAK!', fill: '#ffb800', burst: '#ff2288' },
      { word: 'ZAP!', fill: '#00f0ff', burst: '#ffffff' },
      { word: 'PARRY!', fill: '#00f0ff', burst: '#ffb800' },
      { word: 'SLASH!', fill: '#ff2288', burst: '#00f0ff' },
      { word: 'BREACH!', fill: '#ffb800', burst: '#00f0ff' },
      { word: 'SHATTER!', fill: '#ff2288', burst: '#ffb800' },
      { word: 'STUN!', fill: '#00f0ff', burst: '#ff2288' }
    ];

    for (const entry of words) {
      this.textures.set(entry.word, this.buildComicWordTexture(entry.word, entry.fill, entry.burst));
    }

    for (let i = 0; i < poolSize; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.textures.get('KRAK!')!,
        transparent: true,
        depthWrite: false,
        opacity: 0
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.raycast = () => {};
      this.group.add(sprite);
      this.pool.push({
        sprite,
        age: 1,
        duration: 0.6,
        baseScale: 1.5,
        velocityY: 1.8
      });
    }
  }

  private buildComicWordTexture(word: ComicWord, fill: string, burst: string): THREE.CanvasTexture {
    const w = 256;
    const h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    // Jagged comic starburst polygon
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.beginPath();
    const spikes = 14;
    for (let i = 0; i < spikes * 2; i++) {
      const angle = (i / (spikes * 2)) * Math.PI * 2;
      const rx = i % 2 === 0 ? 116 : 74;
      const ry = i % 2 === 0 ? 54 : 34;
      const x = Math.cos(angle) * rx;
      const y = Math.sin(angle) * ry;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = burst;
    ctx.globalAlpha = 0.25;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#050508';
    ctx.stroke();
    ctx.restore();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 46px Impact, "Bahnschrift", sans-serif';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#050508';
    ctx.strokeText(word, w / 2, h / 2 + 2);
    ctx.fillStyle = fill;
    ctx.fillText(word, w / 2, h / 2 + 2);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  spawn(word: ComicWord, position: THREE.Vector3, scale = 1.65): void {
    let slot = this.pool.find((p) => !p.sprite.visible);
    if (!slot) {
      slot = this.pool.reduce((oldest, curr) => (curr.age > oldest.age ? curr : oldest), this.pool[0]);
    }

    const tex = this.textures.get(word)!;
    const mat = slot.sprite.material as THREE.SpriteMaterial;
    mat.map = tex;
    mat.opacity = 1;
    mat.rotation = (Math.random() - 0.5) * 0.26;

    slot.sprite.position.copy(position);
    slot.sprite.position.y += 0.35;
    slot.sprite.visible = true;
    slot.age = 0;
    slot.duration = 0.65;
    slot.baseScale = scale;
    slot.velocityY = 1.6;
    slot.sprite.scale.set(scale * 0.6, scale * 0.3, 1);
  }

  update(dt: number): void {
    for (const item of this.pool) {
      if (!item.sprite.visible) continue;
      item.age += dt;
      const t = item.age / item.duration;
      if (t >= 1) {
        item.sprite.visible = false;
        continue;
      }

      // Snappy pop in the first 18%, then gentle float + fade
      const pop = t < 0.18 ? 0.65 + (t / 0.18) * 0.55 : 1.2 - (t - 0.18) * 0.2;
      item.sprite.scale.set(item.baseScale * pop * 1.45, item.baseScale * pop * 0.72, 1);
      item.sprite.position.y += item.velocityY * dt * (1 - t * 0.7);

      const mat = item.sprite.material as THREE.SpriteMaterial;
      mat.opacity = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
    }
  }
}
