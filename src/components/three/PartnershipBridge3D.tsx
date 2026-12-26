import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  attachRoomEnvironment,
  createStudioRenderer,
  createTextSprite,
  disposeObjectTree,
} from './webglUtils';

export function PartnershipBridge3D({
  strikerName,
  strikerRuns,
  nonStrikerName,
  nonStrikerRuns,
}: {
  strikerName: string;
  strikerRuns: number;
  nonStrikerName: string;
  nonStrikerRuns: number;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const dataRef = useRef({ strikerName, strikerRuns, nonStrikerName, nonStrikerRuns });
  const rebuildRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    dataRef.current = { strikerName, strikerRuns, nonStrikerName, nonStrikerRuns };
    rebuildRef.current?.();
  }, [strikerName, strikerRuns, nonStrikerName, nonStrikerRuns]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const studio = createStudioRenderer(container, { alpha: false });
    if (!studio) {
      setFallback(true);
      return;
    }
    const { renderer } = studio;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#090f18');
    const detachEnv = attachRoomEnvironment(renderer, scene, 0.58);

    const camera = new THREE.PerspectiveCamera(
      34,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      40
    );
    camera.position.set(0, 2.2, 6.2);
    camera.lookAt(0, 1.0, 0);

    scene.add(new THREE.HemisphereLight(0xd2e7f5, 0x0f172a, 0.75));
    const keyLight = new THREE.DirectionalLight(0xfff5e4, 2.0);
    keyLight.position.set(4, 6, 5);
    scene.add(keyLight);

    // Subtle ground crease line
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(5.8, 0.08, 1.6),
      new THREE.MeshStandardMaterial({ color: 0x111a28, roughness: 0.8 })
    );
    base.position.y = -0.04;
    scene.add(base);

    const archGroup = new THREE.Group();
    scene.add(archGroup);

    const renderNow = () => renderer.render(scene, camera);

    const rebuild = () => {
      disposeObjectTree(archGroup);
      archGroup.clear();

      const { strikerName: sName, strikerRuns: sRuns, nonStrikerName: nsName, nonStrikerRuns: nsRuns } =
        dataRef.current;
      const total = Math.max(0, sRuns + nsRuns);
      const colorHex = total >= 50 ? 0xfbbf24 : total >= 20 ? 0x34d399 : 0x38bdf8;
      const tubeRadius = Math.min(0.24, 0.075 + total * 0.0028);
      const archHeight = Math.min(2.35, 1.15 + total * 0.018);

      // Left & right batter plinth towers
      const leftH = Math.min(1.6, 0.45 + sRuns * 0.025);
      const rightH = Math.min(1.6, 0.45 + nsRuns * 0.025);

      const leftTower = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32, 0.42, leftH, 16),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.45 })
      );
      leftTower.position.set(-1.9, leftH / 2, 0);
      archGroup.add(leftTower);

      const rightTower = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32, 0.42, rightH, 16),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.45 })
      );
      rightTower.position.set(1.9, rightH / 2, 0);
      archGroup.add(rightTower);

      // Glowing partnership arch connecting the two batters
      const start = new THREE.Vector3(-1.9, leftH, 0);
      const end = new THREE.Vector3(1.9, rightH, 0);
      const mid = new THREE.Vector3(0, Math.max(leftH, rightH) + archHeight * 0.68, 0);
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const bridge = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 36, tubeRadius, 12, false),
        new THREE.MeshStandardMaterial({
          color: colorHex,
          emissive: new THREE.Color(colorHex),
          emissiveIntensity: 0.38,
          roughness: 0.25,
          metalness: 0.35,
        })
      );
      archGroup.add(bridge);

      // Center floating total badge
      const totalSprite = createTextSprite(
        `${total}`,
        total >= 50 ? '#fde68a' : total >= 20 ? '#6ee7b7' : '#bae6fd',
        '800 58px "JetBrains Mono", monospace',
        0.58
      );
      totalSprite.position.set(0, mid.y + 0.12, 0.25);
      archGroup.add(totalSprite);

      const shortLeft = sName ? sName.split(' ').pop() ?? sName : 'Bat 1';
      const shortRight = nsName ? nsName.split(' ').pop() ?? nsName : 'Bat 2';

      const lSprite = createTextSprite(
        `${shortLeft} (${sRuns})`,
        '#e2e8f0',
        '600 32px "JetBrains Mono", monospace',
        0.34
      );
      lSprite.position.set(-1.9, leftH + 0.42, 0.1);
      archGroup.add(lSprite);

      const rSprite = createTextSprite(
        `${shortRight} (${nsRuns})`,
        '#e2e8f0',
        '600 32px "JetBrains Mono", monospace',
        0.34
      );
      rSprite.position.set(1.9, rightH + 0.42, 0.1);
      archGroup.add(rSprite);

      renderNow();
    };

    rebuildRef.current = rebuild;
    rebuild();

    // Subtle pointer tilt for tactile depth
    const onMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      archGroup.rotation.y = nx * 0.26;
      renderNow();
    };
    const onLeave = () => {
      archGroup.rotation.y = 0;
      renderNow();
    };
    container.addEventListener('pointermove', onMove);
    container.addEventListener('pointerleave', onLeave);

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      renderNow();
    });
    resizeObserver.observe(container);

    return () => {
      container.removeEventListener('pointermove', onMove);
      container.removeEventListener('pointerleave', onLeave);
      resizeObserver.disconnect();
      detachEnv();
      disposeObjectTree(scene);
      renderer.dispose();
      rebuildRef.current = null;
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const total = Math.max(0, strikerRuns + nonStrikerRuns);

  return (
    <div className="flex h-[228px] flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#090f18]">
      <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-2">
        <span className="text-xs font-semibold text-white">Partnership Bridge</span>
        <span className="font-mono text-[11px] text-emerald-300">{total} runs combined</span>
      </div>
      <div className="relative flex-1 min-h-0">
        {fallback ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            WebGL unavailable
          </div>
        ) : (
          <div
            ref={mountRef}
            role="img"
            aria-label="3D batter partnership bridge arch"
            className="h-full w-full"
          />
        )}
      </div>
    </div>
  );
}
