import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

let cachedSoftwareGl: boolean | null = null;

/**
 * Detects software WebGL rasterizers (e.g. SwiftShader, llvmpipe) via the GL renderer string,
 * never via User-Agent. Cached after a single probe so we do not leak probe contexts.
 */
export function detectSoftwareGl(): boolean {
  if (cachedSoftwareGl !== null) return cachedSoftwareGl;
  if (typeof document === 'undefined') {
    cachedSoftwareGl = false;
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) {
      cachedSoftwareGl = true;
      return true;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER));
    const isSoft = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    cachedSoftwareGl = isSoft;
    return isSoft;
  } catch {
    cachedSoftwareGl = true;
    return true;
  }
}

export interface StudioRendererResult {
  renderer: THREE.WebGLRenderer;
  isSoftwareGl: boolean;
  maxAnisotropy: number;
}

/**
 * Creates a color-accurate ACES Filmic WebGLRenderer sized to its container with safe software-GL flags.
 */
export function createStudioRenderer(
  container: HTMLElement,
  options: { alpha?: boolean; preserveDrawingBuffer?: boolean } = {}
): StudioRendererResult | null {
  const isSoftwareGl = detectSoftwareGl();
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: options.alpha ?? false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
    });
  } catch {
    return null;
  }

  const width = Math.max(1, container.clientWidth);
  const height = Math.max(1, container.clientHeight);
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = !isSoftwareGl;
  if (!isSoftwareGl) {
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.display = 'block';
  container.appendChild(renderer.domElement);

  const maxAnisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return { renderer, isSoftwareGl, maxAnisotropy };
}

/**
 * Attaches Three.js RoomEnvironment via PMREMGenerator on ALL devices so lighting/reflections match.
 */
export function attachRoomEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  intensity = 0.55
): () => void {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = new RoomEnvironment();
  const rt = pmrem.fromScene(env, 0.04);
  scene.environment = rt.texture;
  scene.environmentIntensity = intensity;
  env.dispose();
  pmrem.dispose();

  return () => {
    if (scene.environment === rt.texture) {
      scene.environment = null;
    }
    rt.dispose();
  };
}

/**
 * Schedules the next animation tick cleanly:
 * - On GPU WebGL: standard requestAnimationFrame.
 * - On software WebGL: waits on a WebGL2 fenceSync + brief 80ms pause so Chromium never starves UI/CDP.
 */
export function createFrameScheduler(renderer: THREE.WebGLRenderer, isSoftwareGl: boolean) {
  let cancelled = false;
  let rafId = 0;
  let timerId = 0;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const canFence = isSoftwareGl && typeof gl.fenceSync === 'function';

  const schedule = (fn: () => void) => {
    if (cancelled) return;
    if (!isSoftwareGl) {
      rafId = window.requestAnimationFrame(fn);
      return;
    }
    if (canFence) {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (cancelled) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        if (!sync) {
          timerId = window.setTimeout(fn, 80);
          return;
        }
        const status = gl.clientWaitSync(sync, 0, 0);
        if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED || status === gl.WAIT_FAILED) {
          gl.deleteSync(sync);
          timerId = window.setTimeout(fn, 80);
        } else {
          timerId = window.setTimeout(poll, 16);
        }
      };
      timerId = window.setTimeout(poll, 16);
      return;
    }
    gl.flush();
    timerId = window.setTimeout(fn, 96);
  };

  const cancel = () => {
    cancelled = true;
    if (rafId) window.cancelAnimationFrame(rafId);
    if (timerId) window.clearTimeout(timerId);
  };

  return { schedule, cancel, isCancelled: () => cancelled };
}

/**
 * Recursively disposes geometries, materials, and attached textures inside an Object3D tree.
 */
export function disposeObjectTree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh & { geometry?: THREE.BufferGeometry; material?: THREE.Material | THREE.Material[] };
    if (mesh.geometry) geometries.add(mesh.geometry);
    if (mesh.material) {
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of list) {
        materials.add(mat);
        const rec = mat as unknown as Record<string, unknown>;
        for (const key of Object.keys(rec)) {
          const val = rec[key];
          if (val && typeof val === 'object' && (val as THREE.Texture).isTexture) {
            textures.add(val as THREE.Texture);
          }
        }
      }
    }
  });

  textures.forEach((t) => t.dispose());
  materials.forEach((m) => m.dispose());
  geometries.forEach((g) => g.dispose());
}

/**
 * Procedural mown cricket outfield stripes texture (color + subtle roughness variation).
 */
export function createTurfTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d')!;

  const stripeCount = 12;
  const stripeW = size / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#114d2e' : '#0d3e24';
    ctx.fillRect(i * stripeW, 0, stripeW, size);
  }
  // Subtle micro blades noise
  for (let i = 0; i < 6500; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(42,128,74,0.16)' : 'rgba(6,24,14,0.18)';
    ctx.fillRect(x, y, 2, 4);
  }

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = 256;
  roughCanvas.height = 256;
  const rctx = roughCanvas.getContext('2d')!;
  rctx.fillStyle = '#cfcfcf';
  rctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < stripeCount; i++) {
    rctx.fillStyle = i % 2 === 0 ? '#c4c4c4' : '#d8d8d8';
    rctx.fillRect((i * 256) / stripeCount, 0, 256 / stripeCount, 256);
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, roughnessMap };
}

/**
 * Procedural clay cricket pitch strip with subtle footmark scuffs.
 */
export function createPitchTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0, '#967c56');
  grad.addColorStop(0.5, '#b6986d');
  grad.addColorStop(1, '#967c56');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 512);

  for (let i = 0; i < 4000; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 512;
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(230,210,170,0.16)' : 'rgba(90,68,42,0.14)';
    ctx.fillRect(x, y, 2, 3);
  }

  // Subtle crease scuff marks near both ends
  ctx.fillStyle = 'rgba(72, 54, 34, 0.25)';
  ctx.beginPath();
  ctx.ellipse(128, 76, 38, 16, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(128, 436, 38, 16, 0, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Procedural ash-wood grain texture for cricket stumps & bails.
 */
export function createWoodTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#dec28d';
  ctx.fillRect(0, 0, 256, 512);
  for (let x = 0; x < 256; x += 2) {
    const wave = Math.sin(x * 0.14) * 14 + Math.cos(x * 0.05) * 9;
    ctx.strokeStyle = x % 6 === 0 ? 'rgba(130, 88, 38, 0.22)' : 'rgba(176, 132, 72, 0.16)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + wave, 170, x - wave, 340, x, 512);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Procedural crimson cricket leather albedo + bump + roughness maps.
 */
export function createLeatherTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const cCtx = cCanvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;

  // Rich cherry-crimson base with subtle darker poles and slight lacquer wear on one half
  const grad = cCtx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#8f121f');
  grad.addColorStop(0.45, '#b11728');
  grad.addColorStop(0.55, '#a41424');
  grad.addColorStop(1, '#790d19');
  cCtx.fillStyle = grad;
  cCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Polished left side vs slightly scuffed right side
  const rGrad = rCtx.createLinearGradient(0, 0, size, 0);
  rGrad.addColorStop(0, '#444444');
  rGrad.addColorStop(0.5, '#525252');
  rGrad.addColorStop(1, '#7c7c7c');
  rCtx.fillStyle = rGrad;
  rCtx.fillRect(0, 0, size, size);

  // Leather pebble grain pores
  for (let i = 0; i < 16000; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const rad = 0.7 + Math.random() * 1.4;
    const bright = Math.random() > 0.5;
    cCtx.fillStyle = bright ? 'rgba(215, 58, 72, 0.14)' : 'rgba(65, 5, 12, 0.2)';
    cCtx.beginPath();
    cCtx.arc(x, y, rad, 0, Math.PI * 2);
    cCtx.fill();

    bCtx.fillStyle = bright ? 'rgba(205,205,205,0.28)' : 'rgba(40,40,40,0.32)';
    bCtx.beginPath();
    bCtx.arc(x, y, rad, 0, Math.PI * 2);
    bCtx.fill();
  }

  // Subtle scuff lines on the weathered side
  cCtx.strokeStyle = 'rgba(210, 175, 155, 0.12)';
  for (let i = 0; i < 28; i++) {
    const sx = size * 0.52 + Math.random() * size * 0.44;
    const sy = Math.random() * size;
    cCtx.lineWidth = 0.8 + Math.random() * 1.2;
    cCtx.beginPath();
    cCtx.moveTo(sx, sy);
    cCtx.lineTo(sx + (Math.random() - 0.5) * 44, sy + (Math.random() - 0.5) * 18);
    cCtx.stroke();
  }

  // Faint gold manufacturer crest band along the upper hemisphere
  cCtx.fillStyle = 'rgba(229, 189, 98, 0.78)';
  cCtx.font = '700 22px sans-serif';
  cCtx.textAlign = 'center';
  cCtx.fillText('KRIKBUZZ', size * 0.25, size * 0.28);
  cCtx.fillText('MATCH GRADE', size * 0.25, size * 0.34);

  const map = new THREE.CanvasTexture(cCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, bumpMap, roughnessMap };
}

/**
 * Soft radial sprite texture for mist dust particles and ground contact shadows.
 */
export function createRadialSpriteTexture(
  innerColor = 'rgba(255,255,255,0.95)',
  outerColor = 'rgba(255,255,255,0)'
): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, innerColor);
  grad.addColorStop(0.45, innerColor.replace(/[\d.]+\)$/, '0.35)'));
  grad.addColorStop(1, outerColor);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Crisp CanvasTexture text label sprite for 3D chart callouts (zero DOM layout jitter).
 */
export function createTextSprite(
  text: string,
  color = '#f8fafc',
  font = '600 44px "JetBrains Mono", monospace',
  scaleY = 0.55
): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(scaleY * (canvas.width / canvas.height), scaleY, 1);
  return sprite;
}
