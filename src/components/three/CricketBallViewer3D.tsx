import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { BallRecord, MotionMode } from '../../types/krikbuzz';
import {
  attachRoomEnvironment,
  createFrameScheduler,
  createLeatherTextures,
  createRadialSpriteTexture,
  createStudioRenderer,
  disposeObjectTree,
} from './webglUtils';

export function CricketBallViewer3D({
  lastBallEvent,
  mode,
}: {
  lastBallEvent: BallRecord | null;
  mode: MotionMode;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const modeRef = useRef<MotionMode>(mode);
  const spinBoostRef = useRef(0);
  const wobbleRef = useRef(0);
  const lastSeqRef = useRef(0);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    if (!lastBallEvent || lastBallEvent.seq <= lastSeqRef.current) return;
    lastSeqRef.current = lastBallEvent.seq;
    if (lastBallEvent.runsBatter === 6) {
      spinBoostRef.current = 4.2;
    } else if (lastBallEvent.runsBatter === 4) {
      spinBoostRef.current = 2.8;
    } else if (lastBallEvent.isWicket) {
      wobbleRef.current = 1.0;
      spinBoostRef.current = 2.1;
    } else {
      spinBoostRef.current = 1.2;
    }
  }, [lastBallEvent]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const studio = createStudioRenderer(container, { alpha: true });
    if (!studio) {
      setFallback(true);
      return;
    }
    const { renderer, isSoftwareGl, maxAnisotropy } = studio;
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const detachEnv = attachRoomEnvironment(renderer, scene, 0.72);

    const camera = new THREE.PerspectiveCamera(
      34,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      20
    );
    camera.position.set(0, 0.15, 4.15);
    camera.lookAt(0, 0, 0);

    // Three-point broadcast key lighting (calibrated so crimson leather stays rich & glossy)
    scene.add(new THREE.HemisphereLight(0xcfe9dd, 0x0b1612, 0.5));
    const keyLight = new THREE.DirectionalLight(0xfff1dc, 1.5);
    keyLight.position.set(3.2, 4.0, 4.2);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(512, 512);
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x34d399, 0.78);
    rimLight.position.set(-3.5, 1.5, -2.5);
    scene.add(rimLight);

    // Grounded soft contact shadow disc
    const shadowTex = createRadialSpriteTexture('rgba(0,0,0,0.65)', 'rgba(0,0,0,0)');
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(2.1, 2.1),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -0.96;
    scene.add(shadowPlane);

    // Composite cricket ball group
    const ballGroup = new THREE.Group();
    ballGroup.position.set(0, 0.02, 0);
    scene.add(ballGroup);

    const { map, bumpMap, roughnessMap } = createLeatherTextures(maxAnisotropy);
    const sphereGeo = new THREE.SphereGeometry(0.86, 48, 36);
    const sphereMat = new THREE.MeshPhysicalMaterial({
      map,
      bumpMap,
      bumpScale: 0.018,
      roughnessMap,
      roughness: 0.42,
      metalness: 0.04,
      clearcoat: 0.65,
      clearcoatRoughness: 0.22,
    });
    const sphere = new THREE.Mesh(sphereGeo, sphereMat);
    sphere.castShadow = true;
    ballGroup.add(sphere);

    // Raised seam welt ring (darker leather lip)
    const weltGeo = new THREE.TorusGeometry(0.858, 0.028, 12, 96);
    const weltMat = new THREE.MeshStandardMaterial({
      color: 0x690d19,
      roughness: 0.55,
      metalness: 0.02,
    });
    const weltMesh = new THREE.Mesh(weltGeo, weltMat);
    ballGroup.add(weltMesh);

    // Dual parallel cream stitch bands flanking the central seam (6 rows approximated cleanly with InstancedMesh)
    const stitchGeo = new THREE.CapsuleGeometry(0.011, 0.036, 3, 6);
    const stitchMat = new THREE.MeshStandardMaterial({
      color: 0xf4eee0,
      roughness: 0.85,
      metalness: 0.0,
    });
    const stitchesPerRow = 56;
    const rows = [-0.072, -0.042, 0.042, 0.072];
    const totalStitches = stitchesPerRow * rows.length;
    const stitches = new THREE.InstancedMesh(stitchGeo, stitchMat, totalStitches);
    const dummy = new THREE.Object3D();
    const radius = 0.862;
    let idx = 0;

    for (let r = 0; r < rows.length; r++) {
      const zOff = rows[r];
      const ringR = Math.sqrt(Math.max(0.1, radius * radius - zOff * zOff));
      const tilt = r % 2 === 0 ? 0.36 : -0.36;
      for (let i = 0; i < stitchesPerRow; i++) {
        const angle = (i / stitchesPerRow) * Math.PI * 2 + (r * 0.03);
        dummy.position.set(Math.cos(angle) * ringR, Math.sin(angle) * ringR, zOff);
        dummy.rotation.set(0, 0, angle + Math.PI / 2);
        dummy.rotateX(tilt);
        dummy.updateMatrix();
        stitches.setMatrixAt(idx++, dummy.matrix);
      }
    }
    stitches.instanceMatrix.needsUpdate = true;
    ballGroup.add(stitches);

    // Start angled so seam & stitch craftsmanship shine immediately
    ballGroup.rotation.set(0.32, 0.65, 0.42);

    // Interactive pointer tilt / drag
    const pointerTarget = { x: 0, y: 0 };
    const pointerCurrent = { x: 0, y: 0 };
    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerTarget.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerTarget.y = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    };
    const onPointerLeave = () => {
      pointerTarget.x = 0;
      pointerTarget.y = 0;
    };
    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('pointerleave', onPointerLeave);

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
    let elapsed = 0;

    const tick = () => {
      if (scheduler.isCancelled()) return;
      const now = performance.now();
      const dt = Math.min(0.08, (now - lastTime) / 1000);
      lastTime = now;
      elapsed += dt;

      const curMode = modeRef.current;
      const isReduced = curMode === 'reduced';
      const baseSpin = isReduced ? 0 : curMode === 'crisp' ? 0.35 : 0.65;

      spinBoostRef.current = Math.max(0, spinBoostRef.current - dt * 1.4);
      wobbleRef.current = Math.max(0, wobbleRef.current - dt * 1.2);

      pointerCurrent.x += (pointerTarget.x - pointerCurrent.x) * Math.min(1, dt * 6);
      pointerCurrent.y += (pointerTarget.y - pointerCurrent.y) * Math.min(1, dt * 6);

      ballGroup.rotation.y += (baseSpin + spinBoostRef.current) * dt;
      ballGroup.rotation.x =
        0.32 + pointerCurrent.y * 0.32 + (isReduced ? 0 : Math.sin(elapsed * 14) * wobbleRef.current * 0.14);
      ballGroup.rotation.z =
        0.42 + pointerCurrent.x * 0.28 + (isReduced ? 0 : Math.cos(elapsed * 11) * wobbleRef.current * 0.1);
      ballGroup.position.y = isReduced ? 0.02 : 0.02 + Math.sin(elapsed * 1.8) * 0.035;

      renderer.render(scene, camera);
      scheduler.schedule(tick);
    };

    renderer.render(scene, camera);
    scheduler.schedule(tick);

    return () => {
      scheduler.cancel();
      resizeObserver.disconnect();
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerleave', onPointerLeave);
      detachEnv();
      disposeObjectTree(scene);
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (fallback) {
    return (
      <div className="flex h-full w-full items-center justify-center rounded-xl bg-[#0B0F17]/70 text-xs text-slate-400">
        3D ball view unavailable
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      role="img"
      aria-label="Interactive 3D crimson leather cricket ball with stitched seam"
      className="h-full w-full cursor-grab select-none active:cursor-grabbing"
    />
  );
}
