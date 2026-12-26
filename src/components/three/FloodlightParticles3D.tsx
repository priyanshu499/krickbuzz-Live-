import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { BallRecord, MotionMode } from '../../types/krikbuzz';
import {
  createFrameScheduler,
  createRadialSpriteTexture,
  createStudioRenderer,
  disposeObjectTree,
} from './webglUtils';

const BASE_COLOR = new THREE.Color('#d9f5e6');
const FOUR_COLOR = new THREE.Color('#34d399');
const SIX_COLOR = new THREE.Color('#fbbf24');
const WICKET_COLOR = new THREE.Color('#fb7185');
const SCRATCH_COLOR = new THREE.Color();

export function FloodlightParticles3D({
  lastBallEvent,
  mode,
}: {
  lastBallEvent: BallRecord | null;
  mode: MotionMode;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const modeRef = useRef<MotionMode>(mode);
  const pulseRef = useRef<{ strength: number; targetColor: THREE.Color }>({
    strength: 0,
    targetColor: BASE_COLOR,
  });
  const lastSeqRef = useRef<number>(0);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    if (!lastBallEvent || lastBallEvent.seq <= lastSeqRef.current) return;
    lastSeqRef.current = lastBallEvent.seq;
    if (lastBallEvent.isWicket) {
      pulseRef.current = { strength: 1, targetColor: WICKET_COLOR };
    } else if (lastBallEvent.runsBatter === 6) {
      pulseRef.current = { strength: 1, targetColor: SIX_COLOR };
    } else if (lastBallEvent.runsBatter === 4) {
      pulseRef.current = { strength: 0.9, targetColor: FOUR_COLOR };
    }
  }, [lastBallEvent]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const studio = createStudioRenderer(container, { alpha: true });
    if (!studio) return;
    const { renderer, isSoftwareGl } = studio;
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      48,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      80
    );
    camera.position.set(0, 0, 14);

    // Soft feathered atmospheric floodlight beam planes (no hard geometric cone edges)
    const beamCanvas = document.createElement('canvas');
    beamCanvas.width = 256;
    beamCanvas.height = 512;
    const bctx = beamCanvas.getContext('2d')!;
    const hGrad = bctx.createLinearGradient(0, 0, 256, 0);
    hGrad.addColorStop(0, 'rgba(220,252,231,0)');
    hGrad.addColorStop(0.28, 'rgba(220,252,231,0.32)');
    hGrad.addColorStop(0.5, 'rgba(240,255,248,0.65)');
    hGrad.addColorStop(0.72, 'rgba(220,252,231,0.32)');
    hGrad.addColorStop(1, 'rgba(220,252,231,0)');
    bctx.fillStyle = hGrad;
    bctx.fillRect(0, 0, 256, 512);
    // Multiply-fade vertically so top and bottom melt cleanly into darkness
    bctx.globalCompositeOperation = 'destination-in';
    const vGrad = bctx.createLinearGradient(0, 0, 0, 512);
    vGrad.addColorStop(0, 'rgba(255,255,255,0.85)');
    vGrad.addColorStop(0.45, 'rgba(255,255,255,0.35)');
    vGrad.addColorStop(1, 'rgba(255,255,255,0)');
    bctx.fillStyle = vGrad;
    bctx.fillRect(0, 0, 256, 512);
    const beamTex = new THREE.CanvasTexture(beamCanvas);
    beamTex.colorSpace = THREE.SRGBColorSpace;

    const beamMatLeft = new THREE.MeshBasicMaterial({
      color: 0xd9f5e6,
      map: beamTex,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beamMatRight = beamMatLeft.clone();
    const beamGeo = new THREE.PlaneGeometry(8.2, 22);
    const beamLeft = new THREE.Mesh(beamGeo, beamMatLeft);
    beamLeft.position.set(-7.8, 3.6, -5.5);
    beamLeft.rotation.z = -0.52;
    scene.add(beamLeft);

    const beamRight = new THREE.Mesh(beamGeo, beamMatRight);
    beamRight.position.set(7.8, 3.6, -5.5);
    beamRight.rotation.z = 0.52;
    scene.add(beamRight);

    // Floating illuminated dust motes
    const count = isSoftwareGl ? 90 : 150;
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 28;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 12;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 12 - 2;
      velocities[i * 3] = (Math.random() - 0.5) * 0.22;
      velocities[i * 3 + 1] = 0.08 + Math.random() * 0.2;
      velocities[i * 3 + 2] = (Math.random() - 0.5) * 0.1;
      sizes[i] = 0.5 + Math.random();
    }

    const pGeo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    pGeo.setAttribute('position', posAttr);
    pGeo.setAttribute('aScale', new THREE.BufferAttribute(sizes, 1));

    const spriteTex = createRadialSpriteTexture('rgba(240,255,248,0.95)', 'rgba(240,255,248,0)');
    const pMat = new THREE.PointsMaterial({
      color: BASE_COLOR.clone(),
      size: 0.28,
      map: spriteTex,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const points = new THREE.Points(pGeo, pMat);
    scene.add(points);

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      renderer.render(scene, camera);
    });
    resizeObserver.observe(container);

    const scheduler = createFrameScheduler(renderer, isSoftwareGl);
    let lastTime = performance.now();

    const tick = () => {
      if (scheduler.isCancelled()) return;
      const now = performance.now();
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      const curMode = modeRef.current;
      const speedScale = curMode === 'reduced' ? 0 : curMode === 'crisp' ? 0.45 : 1;

      if (speedScale > 0) {
        const arr = posAttr.array as Float32Array;
        const boost = 1 + pulseRef.current.strength * 2.1;
        for (let i = 0; i < count; i++) {
          const i3 = i * 3;
          arr[i3] += velocities[i3] * dt * speedScale * boost;
          arr[i3 + 1] += velocities[i3 + 1] * dt * speedScale * boost;
          arr[i3 + 2] += velocities[i3 + 2] * dt * speedScale;
          if (arr[i3 + 1] > 6.5) arr[i3 + 1] = -6.5;
          if (arr[i3] > 14.5) arr[i3] = -14.5;
          if (arr[i3] < -14.5) arr[i3] = 14.5;
        }
        posAttr.needsUpdate = true;
      }

      // Decay event glow pulse smoothly
      if (pulseRef.current.strength > 0.005) {
        pulseRef.current.strength = Math.max(0, pulseRef.current.strength - dt * 0.65);
      } else {
        pulseRef.current.strength = 0;
      }

      const s = pulseRef.current.strength;
      SCRATCH_COLOR.copy(BASE_COLOR).lerp(pulseRef.current.targetColor, s * 0.85);
      pMat.color.copy(SCRATCH_COLOR);
      pMat.opacity = curMode === 'reduced' ? 0.24 : 0.42 + s * 0.34;
      beamMatLeft.color.copy(SCRATCH_COLOR);
      beamMatRight.color.copy(SCRATCH_COLOR);
      beamMatLeft.opacity = 0.13 + s * 0.11;
      beamMatRight.opacity = 0.13 + s * 0.11;

      renderer.render(scene, camera);
      if (curMode !== 'reduced' || s > 0) {
        scheduler.schedule(tick);
      } else {
        scheduler.schedule(tick);
      }
    };

    renderer.render(scene, camera);
    scheduler.schedule(tick);

    return () => {
      scheduler.cancel();
      resizeObserver.disconnect();
      disposeObjectTree(scene);
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={mountRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
    />
  );
}
