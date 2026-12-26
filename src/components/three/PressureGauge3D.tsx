import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  attachRoomEnvironment,
  createFrameScheduler,
  createStudioRenderer,
  disposeObjectTree,
} from './webglUtils';

export function PressureGauge3D({
  pressure,
  label,
}: {
  /** Normalized pressure 0 (tight/calm) to 1 (high-scoring explosive) */
  pressure: number;
  label: string;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const pressureRef = useRef(pressure);

  useEffect(() => {
    pressureRef.current = THREE.MathUtils.clamp(pressure, 0, 1);
  }, [pressure]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const studio = createStudioRenderer(container, { alpha: true });
    if (!studio) {
      setFallback(true);
      return;
    }
    const { renderer, isSoftwareGl } = studio;
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const detachEnv = attachRoomEnvironment(renderer, scene, 0.72);

    const camera = new THREE.PerspectiveCamera(
      34,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      20
    );
    camera.position.set(0, 0.35, 3.6);
    camera.lookAt(0, 0.12, 0);

    scene.add(new THREE.HemisphereLight(0xe2f3ff, 0x0f172a, 0.7));
    const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.9);
    keyLight.position.set(3, 4, 4);
    scene.add(keyLight);

    // Sculptural metallic half-arc bezel segmented into emerald (tight), amber (balanced), rose (explosive)
    const arcSpecs: Array<{ start: number; color: number }> = [
      { start: Math.PI * 0.66, color: 0x34d399 },
      { start: Math.PI * 0.33, color: 0xfbbf24 },
      { start: 0.0, color: 0xfb7185 },
    ];
    for (const s of arcSpecs) {
      const seg = new THREE.Mesh(
        new THREE.TorusGeometry(0.95, 0.11, 14, 28, Math.PI * 0.32),
        new THREE.MeshStandardMaterial({
          color: s.color,
          emissive: new THREE.Color(s.color),
          emissiveIntensity: 0.25,
          roughness: 0.26,
          metalness: 0.4,
        })
      );
      seg.rotation.z = s.start + 0.01;
      seg.position.y = -0.35;
      scene.add(seg);
    }

    // Pivot hub + needle
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.18, 0.18, 20),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.22, metalness: 0.85 })
    );
    hub.rotation.x = Math.PI / 2;
    hub.position.y = -0.35;
    scene.add(hub);

    const needlePivot = new THREE.Group();
    needlePivot.position.y = -0.35;
    const needle = new THREE.Mesh(
      new THREE.ConeGeometry(0.055, 0.84, 8),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: new THREE.Color('#f8fafc'),
        emissiveIntensity: 0.3,
        roughness: 0.2,
        metalness: 0.75,
      })
    );
    needle.position.y = 0.42;
    needlePivot.add(needle);
    scene.add(needlePivot);

    let current = pressureRef.current;
    const scheduler = createFrameScheduler(renderer, isSoftwareGl);

    const tick = () => {
      if (scheduler.isCancelled()) return;
      current += (pressureRef.current - current) * 0.1;
      // Map 0 -> +78 deg (left, tight) and 1 -> -78 deg (right, explosive)
      needlePivot.rotation.z = THREE.MathUtils.lerp(1.36, -1.36, current);
      renderer.render(scene, camera);
      scheduler.schedule(tick);
    };

    renderer.render(scene, camera);
    scheduler.schedule(tick);

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      renderer.render(scene, camera);
    });
    resizeObserver.observe(container);

    return () => {
      scheduler.cancel();
      resizeObserver.disconnect();
      detachEnv();
      disposeObjectTree(scene);
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const tone =
    pressure >= 0.68 ? 'text-rose-300' : pressure >= 0.38 ? 'text-amber-300' : 'text-emerald-300';

  return (
    <div className="flex flex-col items-center rounded-xl border border-white/[0.08] bg-[#0B0F17] px-3 py-2">
      <div className="h-[74px] w-[124px]">
        {fallback ? (
          <div className="flex h-full items-center justify-center text-[10px] text-slate-400">
            Gauge
          </div>
        ) : (
          <div
            ref={mountRef}
            role="img"
            aria-label={`3D over pressure gauge: ${label}`}
            className="h-full w-full"
          />
        )}
      </div>
      <div className={`font-mono text-[11px] font-semibold ${tone}`}>{label}</div>
    </div>
  );
}
