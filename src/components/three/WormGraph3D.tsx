import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { OverRunSummary } from '../../types/krikbuzz';
import {
  attachRoomEnvironment,
  createStudioRenderer,
  createTextSprite,
  disposeObjectTree,
} from './webglUtils';

export function WormGraph3D({
  overs,
  team1,
  team2,
}: {
  overs: OverRunSummary[];
  team1: string;
  team2: string;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const oversRef = useRef<OverRunSummary[]>(overs);
  const rebuildRef = useRef<((list: OverRunSummary[]) => void) | null>(null);

  useEffect(() => {
    oversRef.current = overs;
    rebuildRef.current?.(overs);
  }, [overs]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const studio = createStudioRenderer(container, { alpha: false });
    if (!studio) {
      setFallback(true);
      return;
    }
    const { renderer, isSoftwareGl } = studio;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#090f18');
    const detachEnv = attachRoomEnvironment(renderer, scene, 0.55);

    const camera = new THREE.PerspectiveCamera(
      34,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      80
    );
    camera.position.set(0, 5.4, 12.2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1.8, 0);
    controls.enableDamping = false;
    controls.enablePan = false;
    controls.minDistance = 6;
    controls.maxDistance = 24;
    controls.minPolarAngle = 0.2;
    controls.maxPolarAngle = Math.PI * 0.46;
    controls.update();

    scene.add(new THREE.HemisphereLight(0xd2e7f5, 0x0f172a, 0.72));
    const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.9);
    keyLight.position.set(7, 12, 9);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x34d399, 0.6);
    rimLight.position.set(-8, 6, -6);
    scene.add(rimLight);

    // Subtle dark deck plate
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(11.8, 0.18, 3.4),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.82, metalness: 0.15 })
    );
    deck.position.y = -0.09;
    scene.add(deck);

    const grid = new THREE.GridHelper(11.2, 10, 0x243244, 0x172130);
    grid.scale.z = 0.28;
    grid.position.y = 0.008;
    scene.add(grid);

    const dataGroup = new THREE.Group();
    scene.add(dataGroup);

    let renderPending = false;
    const requestRender = () => {
      if (renderPending) return;
      renderPending = true;
      window.requestAnimationFrame(() => {
        renderPending = false;
        renderer.render(scene, camera);
      });
    };

    const buildRibbon = (
      innOvers: OverRunSummary[],
      maxOvers: number,
      maxRuns: number,
      zOffset: number,
      colorHex: number
    ) => {
      if (innOvers.length === 0) return;
      const sorted = [...innOvers].sort((a, b) => a.over - b.over);
      const pts: THREE.Vector3[] = [new THREE.Vector3(-5.0, 0.08, zOffset)];
      let cum = 0;

      const pinGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.72, 8);
      const pinMat = new THREE.MeshBasicMaterial({ color: 0xfb7185 });
      const headGeo = new THREE.SphereGeometry(0.095, 10, 8);

      for (const ov of sorted) {
        cum += ov.runs;
        const x = -5.0 + (ov.over / maxOvers) * 10.0;
        const y = 0.1 + (cum / maxRuns) * 3.85;
        pts.push(new THREE.Vector3(x, y, zOffset));

        if (ov.wickets > 0) {
          const pin = new THREE.Mesh(pinGeo, pinMat);
          pin.position.set(x, y + 0.36, zOffset);
          dataGroup.add(pin);
          const head = new THREE.Mesh(headGeo, pinMat);
          head.position.set(x, y + 0.74, zOffset);
          dataGroup.add(head);
        }
      }

      if (pts.length >= 2) {
        const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.25);
        const tube = new THREE.Mesh(
          new THREE.TubeGeometry(curve, Math.max(24, pts.length * 10), 0.085, 10, false),
          new THREE.MeshStandardMaterial({
            color: colorHex,
            emissive: new THREE.Color(colorHex),
            emissiveIntensity: 0.32,
            roughness: 0.28,
            metalness: 0.35,
          })
        );
        dataGroup.add(tube);

        // Translucent curtain ribbon dropping down to deck
        const lastPt = pts[pts.length - 1];
        const endCap = new THREE.Mesh(
          new THREE.SphereGeometry(0.14, 14, 12),
          new THREE.MeshBasicMaterial({ color: colorHex })
        );
        endCap.position.copy(lastPt);
        dataGroup.add(endCap);

        const label = createTextSprite(
          String(cum),
          colorHex === 0x34d399 ? '#6ee7b7' : '#fcd34d',
          '700 44px "JetBrains Mono", monospace',
          0.44
        );
        label.position.set(Math.min(5.25, lastPt.x + 0.42), lastPt.y + 0.22, zOffset);
        dataGroup.add(label);
      }
    };

    const rebuild = (list: OverRunSummary[]) => {
      disposeObjectTree(dataGroup);
      dataGroup.clear();

      const inn1 = list.filter((o) => o.innings === 1).sort((a, b) => a.over - b.over);
      const inn2 = list.filter((o) => o.innings === 2).sort((a, b) => a.over - b.over);

      const tot1 = inn1.reduce((s, o) => s + o.runs, 0);
      const tot2 = inn2.reduce((s, o) => s + o.runs, 0);
      const maxRuns = Math.max(60, tot1, tot2);
      const maxOvers = Math.max(
        6,
        ...list.map((o) => o.over)
      );

      // Axis over markers
      const marks = [0, Math.round(maxOvers / 2), maxOvers];
      const uniqueMarks = Array.from(new Set(marks));
      for (const m of uniqueMarks) {
        const x = -5.0 + (m / maxOvers) * 10.0;
        const lbl = createTextSprite(`O${m}`, '#94a3b8', '600 40px "JetBrains Mono", monospace', 0.36);
        (lbl.material as THREE.SpriteMaterial).depthTest = false;
        lbl.position.set(x, 0.14, 1.48);
        dataGroup.add(lbl);
      }

      buildRibbon(inn1, maxOvers, maxRuns, -0.58, 0x34d399);
      buildRibbon(inn2, maxOvers, maxRuns, 0.58, 0xfbbf24);
      requestRender();
    };

    rebuildRef.current = rebuild;
    rebuild(oversRef.current);

    controls.addEventListener('change', requestRender);

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      requestRender();
    });
    resizeObserver.observe(container);

    return () => {
      controls.removeEventListener('change', requestRender);
      resizeObserver.disconnect();
      controls.dispose();
      detachEnv();
      disposeObjectTree(scene);
      renderer.dispose();
      rebuildRef.current = null;
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (fallback) {
    return (
      <div className="flex h-56 items-center justify-center rounded-xl bg-[#090f18] text-sm text-slate-400">
        3D Worm Graph unavailable
      </div>
    );
  }

  return (
    <div className="relative h-56 w-full overflow-hidden rounded-xl border border-white/[0.06] bg-[#090f18]">
      <div
        ref={mountRef}
        role="img"
        aria-label="Interactive 3D run-chase worm graph comparing innings progression"
        className="h-full w-full cursor-grab active:cursor-grabbing"
      />
      <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-3 rounded-sm bg-emerald-400" /> Inn 1 · {team1}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-3 rounded-sm bg-amber-400" /> Inn 2 · {team2}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-rose-400" /> Wicket pin
        </span>
      </div>
    </div>
  );
}
