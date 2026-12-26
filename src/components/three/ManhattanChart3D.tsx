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

export function ManhattanChart3D({ overs }: { overs: OverRunSummary[] }) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const [hovered, setHovered] = useState<OverRunSummary | null>(null);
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
    scene.background = new THREE.Color('#0a1019');
    const detachEnv = attachRoomEnvironment(renderer, scene, 0.52);

    const camera = new THREE.PerspectiveCamera(
      34,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      80
    );
    camera.position.set(0, 5.2, 10.6);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1.65, 0);
    controls.enableDamping = false;
    controls.enablePan = false;
    controls.minDistance = 6.5;
    controls.maxDistance = 24;
    controls.minPolarAngle = 0.25;
    controls.maxPolarAngle = Math.PI * 0.46;
    controls.update();

    scene.add(new THREE.HemisphereLight(0xd2e7f5, 0x0f172a, 0.72));
    const keyLight = new THREE.DirectionalLight(0xfff5e4, 2.0);
    keyLight.position.set(7, 12, 9);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x34d399, 0.65);
    rimLight.position.set(-8, 5, -6);
    scene.add(rimLight);

    // Subtle matte stadium plinth
    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(12.8, 0.24, 4.2),
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.78, metalness: 0.12 })
    );
    plinth.position.y = -0.12;
    plinth.receiveShadow = true;
    scene.add(plinth);

    const baseline = new THREE.Mesh(
      new THREE.BoxGeometry(12.4, 0.03, 0.06),
      new THREE.MeshBasicMaterial({ color: 0x334155 })
    );
    baseline.position.set(0, 0.015, 1.15);
    scene.add(baseline);

    const grid = new THREE.GridHelper(12.2, 12, 0x1f2937, 0x182230);
    grid.scale.z = 0.32;
    grid.position.y = 0.008;
    scene.add(grid);

    const barsGroup = new THREE.Group();
    scene.add(barsGroup);
    let pickableMeshes: THREE.Mesh[] = [];

    let renderPending = false;
    const requestRender = () => {
      if (renderPending) return;
      renderPending = true;
      window.requestAnimationFrame(() => {
        renderPending = false;
        renderer.render(scene, camera);
      });
    };

    const rebuild = (list: OverRunSummary[]) => {
      disposeObjectTree(barsGroup);
      barsGroup.clear();
      pickableMeshes = [];

      if (list.length === 0) {
        requestRender();
        return;
      }

      const maxRuns = Math.max(12, ...list.map((o) => o.runs));
      const span = Math.min(10.8, Math.max(1, list.length - 1) * 1.15);
      const step = list.length > 1 ? span / (list.length - 1) : 0;
      const startX = -span / 2;
      const barW = Math.min(0.68, (10.6 / Math.max(1, list.length)) * 0.68);
      const maxHeight = 4.2;

      const wicketGeo = new THREE.OctahedronGeometry(0.16, 0);
      const wicketMat = new THREE.MeshStandardMaterial({
        color: 0xfb7185,
        emissive: new THREE.Color('#e11d48'),
        emissiveIntensity: 0.75,
        roughness: 0.25,
        metalness: 0.15,
      });

      list.forEach((ov, idx) => {
        const x = startX + idx * step;
        const h = Math.max(0.22, (ov.runs / maxRuns) * maxHeight);
        const colorHex = ov.runs >= 11 ? 0xfbbf24 : ov.runs >= 6 ? 0x34d399 : 0x64748b;

        const barMat = new THREE.MeshStandardMaterial({
          color: colorHex,
          roughness: 0.38,
          metalness: 0.18,
          emissive: new THREE.Color(colorHex),
          emissiveIntensity: 0.08,
        });
        const bar = new THREE.Mesh(new THREE.BoxGeometry(barW, h, barW * 1.08), barMat);
        bar.position.set(x, h / 2, 0);
        bar.castShadow = true;
        bar.receiveShadow = true;
        bar.userData.overSummary = ov;
        barsGroup.add(bar);
        pickableMeshes.push(bar);

        // Crisp metallic cap accent
        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(barW + 0.03, 0.05, barW * 1.08 + 0.03),
          new THREE.MeshBasicMaterial({ color: colorHex })
        );
        cap.position.set(x, h + 0.025, 0);
        barsGroup.add(cap);

        // Run label floating above bar
        const valSprite = createTextSprite(String(ov.runs), '#f8fafc', '700 50px "JetBrains Mono", monospace', 0.48);
        valSprite.position.set(x, h + 0.42, 0);
        barsGroup.add(valSprite);

        // Over label along front plinth edge
        const ovSprite = createTextSprite(`O${ov.over}`, '#cbd5e1', '600 44px "JetBrains Mono", monospace', 0.42);
        (ovSprite.material as THREE.SpriteMaterial).depthTest = false;
        ovSprite.position.set(x, 0.14, 1.56);
        barsGroup.add(ovSprite);

        // Floating crimson octahedron wicket markers
        if (ov.wickets > 0) {
          const count = Math.min(3, ov.wickets);
          for (let w = 0; w < count; w++) {
            const gem = new THREE.Mesh(wicketGeo, wicketMat);
            gem.position.set(x, h + 0.78 + w * 0.32, 0);
            barsGroup.add(gem);
          }
        }
      });

      requestRender();
    };

    rebuildRef.current = rebuild;
    rebuild(oversRef.current);

    controls.addEventListener('change', requestRender);

    // Throttled raycast hover tooltip
    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    let lastRaycast = 0;
    let activeBar: THREE.Mesh | null = null;

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastRaycast < 45) return;
      lastRaycast = now;

      const rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(mouse, camera);
      const hits = raycaster.intersectObjects(pickableMeshes, false);

      if (activeBar && (!hits.length || hits[0].object !== activeBar)) {
        (activeBar.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.08;
        activeBar = null;
      }

      if (hits.length > 0) {
        const hitMesh = hits[0].object as THREE.Mesh;
        if (hitMesh !== activeBar) {
          activeBar = hitMesh;
          (activeBar.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.35;
          setHovered(hitMesh.userData.overSummary as OverRunSummary);
          renderer.domElement.style.cursor = 'pointer';
          requestRender();
        }
      } else {
        setHovered(null);
        renderer.domElement.style.cursor = 'grab';
        requestRender();
      }
    };

    const onPointerLeave = () => {
      if (activeBar) {
        (activeBar.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.08;
        activeBar = null;
        requestRender();
      }
      setHovered(null);
    };

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);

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
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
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
      <div className="flex h-64 items-center justify-center rounded-xl bg-[#0a1019] text-sm text-slate-400">
        3D chart unavailable in this browser — switch to 2D view above.
      </div>
    );
  }

  return (
    <div className="relative h-64 w-full overflow-hidden rounded-xl border border-white/[0.06] bg-[#0a1019]">
      <div
        ref={mountRef}
        role="img"
        aria-label="Interactive 3D Manhattan runs per over bar chart"
        className="h-full w-full cursor-grab active:cursor-grabbing"
      />
      <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-3 text-[11px] text-slate-400">
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-amber-400" /> 11+
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-emerald-400" /> 6–10
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-sm bg-slate-400" /> 0–5
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rotate-45 bg-rose-400" /> Wicket
        </span>
      </div>
      {hovered && (
        <div className="pointer-events-none absolute top-3 right-3 rounded-lg border border-white/[0.12] bg-[#0B0F17]/95 px-3 py-1.5 font-mono text-xs text-white">
          Over {hovered.over} · {hovered.runs} runs
          {hovered.wickets > 0 ? ` · ${hovered.wickets} wk` : ''}
        </div>
      )}
    </div>
  );
}
