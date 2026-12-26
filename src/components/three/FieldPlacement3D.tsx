import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  attachRoomEnvironment,
  createFrameScheduler,
  createStudioRenderer,
  createTurfTextures,
  disposeObjectTree,
} from './webglUtils';

type FieldPhase = 'powerplay' | 'middle' | 'death';

const FIELD_POSITIONS: Record<FieldPhase, Array<[number, number]>> = {
  powerplay: [
    [0.5, -2.5], [1.8, -1.8], [2.4, -0.2], [2.0, 1.5], [0.8, 2.2],
    [-1.1, 2.1], [-2.2, 0.8], [-2.3, -1.0], [-4.8, 3.6],
  ],
  middle: [
    [0.8, -2.4], [2.3, -1.1], [2.6, 1.2], [-2.1, -1.4], [-2.5, 0.9],
    [4.4, 3.2], [-4.6, 3.4], [4.9, -2.8], [-4.4, -3.5],
  ],
  death: [
    [1.6, -2.2], [-1.9, -1.9], [2.4, 1.6], [5.4, 2.4], [-5.2, 2.6],
    [4.8, -3.6], [-4.8, -3.6], [0.4, -5.6], [-0.4, 5.4],
  ],
};

export function FieldPlacement3D({ currentOver }: { currentOver: number }) {
  const autoPhase: FieldPhase = currentOver <= 6 ? 'powerplay' : currentOver <= 15 ? 'middle' : 'death';
  const [manualPhase, setManualPhase] = useState<FieldPhase | null>(null);
  const phase = manualPhase ?? autoPhase;

  const mountRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const targetRef = useRef<Array<[number, number]>>(FIELD_POSITIONS[phase]);

  useEffect(() => {
    targetRef.current = FIELD_POSITIONS[phase];
  }, [phase]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const studio = createStudioRenderer(container, { alpha: false });
    if (!studio) {
      setFallback(true);
      return;
    }
    const { renderer, isSoftwareGl, maxAnisotropy } = studio;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#081018');
    const detachEnv = attachRoomEnvironment(renderer, scene, 0.5);

    const camera = new THREE.PerspectiveCamera(
      38,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      40
    );
    camera.position.set(0, 15.6, 11.4);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0, 0);
    controls.enableDamping = false;
    controls.enablePan = false;
    controls.minDistance = 8;
    controls.maxDistance = 20;
    controls.maxPolarAngle = Math.PI * 0.42;
    controls.update();

    scene.add(new THREE.HemisphereLight(0xd2e7f5, 0x0b2214, 0.85));
    const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.5);
    keyLight.position.set(6, 12, 6);
    scene.add(keyLight);

    const { map: turfMap } = createTurfTextures(maxAnisotropy);
    turfMap.repeat.set(2, 2);
    const oval = new THREE.Mesh(
      new THREE.CircleGeometry(6.3, 48),
      new THREE.MeshStandardMaterial({ map: turfMap, roughness: 0.92 })
    );
    oval.rotation.x = -Math.PI / 2;
    scene.add(oval);

    // Boundary & 30-yard circle rings
    const outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(6.1, 0.055, 8, 64),
      new THREE.MeshBasicMaterial({ color: 0xe2e8f0 })
    );
    outerRing.rotation.x = Math.PI / 2;
    outerRing.position.y = 0.04;
    scene.add(outerRing);

    const innerRing = new THREE.Mesh(
      new THREE.RingGeometry(2.85, 2.95, 48),
      new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.72 })
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.02;
    scene.add(innerRing);

    // Center clay pitch strip
    const pitch = new THREE.Mesh(
      new THREE.PlaneGeometry(0.68, 2.4),
      new THREE.MeshBasicMaterial({ color: 0xb6986d })
    );
    pitch.rotation.x = -Math.PI / 2;
    pitch.position.y = 0.025;
    scene.add(pitch);

    // Batter marker (amber) & bowler/WK marker (slate)
    const keeper = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.22, 0.26, 12),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.4 })
    );
    keeper.position.set(0, 0.13, -1.65);
    scene.add(keeper);

    const batter = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.22, 0.34, 12),
      new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: new THREE.Color('#f59e0b'),
        emissiveIntensity: 0.35,
      })
    );
    batter.position.set(0, 0.17, -0.82);
    scene.add(batter);

    // 9 animated fielder beacon pins
    const pinGeo = new THREE.CylinderGeometry(0.17, 0.24, 0.38, 12);
    const pinMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: new THREE.Color('#0284c7'),
      emissiveIntensity: 0.4,
      roughness: 0.28,
    });
    const fielders: THREE.Mesh[] = targetRef.current.map(([fx, fz]) => {
      const m = new THREE.Mesh(pinGeo, pinMat);
      m.position.set(fx, 0.19, fz);
      scene.add(m);
      return m;
    });

    const scheduler = createFrameScheduler(renderer, isSoftwareGl);
    let lastTime = performance.now();

    const tick = () => {
      if (scheduler.isCancelled()) return;
      const now = performance.now();
      const dt = Math.min(0.08, (now - lastTime) / 1000);
      lastTime = now;

      const goals = targetRef.current;
      for (let i = 0; i < fielders.length; i++) {
        const g = goals[i];
        fielders[i].position.x += (g[0] - fielders[i].position.x) * Math.min(1, dt * 4.5);
        fielders[i].position.z += (g[1] - fielders[i].position.z) * Math.min(1, dt * 4.5);
      }

      controls.update();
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
      controls.dispose();
      detachEnv();
      disposeObjectTree(scene);
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div className="flex h-[228px] flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#081018]">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-2">
        <span className="text-xs font-semibold text-white">Field Placement Radar</span>
        <div className="flex items-center gap-0.5 rounded-md bg-[#0B0F17] p-0.5">
          {(['powerplay', 'middle', 'death'] as FieldPhase[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setManualPhase(p)}
              className={`rounded px-1.5 py-0.5 text-[10px] font-medium capitalize cursor-pointer ${
                phase === p ? 'bg-sky-500/25 text-sky-200' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {p === 'powerplay' ? 'PP' : p === 'middle' ? 'Mid' : 'Death'}
            </button>
          ))}
        </div>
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
            aria-label="Interactive 3D cricket field placement radar"
            className="h-full w-full cursor-grab active:cursor-grabbing"
          />
        )}
      </div>
    </div>
  );
}
