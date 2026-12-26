import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import * as THREE from 'three';
import {
  attachRoomEnvironment,
  createFrameScheduler,
  createStudioRenderer,
  createTextSprite,
  disposeObjectTree,
} from './webglUtils';

export interface MilestonePayload {
  badge: string; // "50" | "100" | "5W"
  title: string;
  subtitle: string;
  tone: 'amber' | 'emerald' | 'rose';
}

export function MilestoneEmblem3D({
  milestone,
  onClose,
}: {
  milestone: MilestonePayload;
  onClose: () => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);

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
    const detachEnv = attachRoomEnvironment(renderer, scene, 0.85);

    const camera = new THREE.PerspectiveCamera(
      36,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      20
    );
    camera.position.set(0, 0, 4.2);

    scene.add(new THREE.HemisphereLight(0xfff8e7, 0x0f172a, 0.8));
    const keyLight = new THREE.DirectionalLight(0xfff1c9, 2.4);
    keyLight.position.set(3, 4, 5);
    scene.add(keyLight);

    const accent =
      milestone.tone === 'amber' ? 0xfbbf24 : milestone.tone === 'emerald' ? 0x34d399 : 0xfb7185;

    const emblem = new THREE.Group();
    const outerRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.08, 0.085, 16, 48),
      new THREE.MeshStandardMaterial({
        color: accent,
        emissive: new THREE.Color(accent),
        emissiveIntensity: 0.35,
        roughness: 0.18,
        metalness: 0.88,
      })
    );
    emblem.add(outerRing);

    const innerDisk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.94, 0.94, 0.12, 36),
      new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        roughness: 0.32,
        metalness: 0.65,
      })
    );
    innerDisk.rotation.x = Math.PI / 2;
    emblem.add(innerDisk);

    const txtFront = createTextSprite(
      milestone.badge,
      milestone.tone === 'amber' ? '#fde68a' : milestone.tone === 'emerald' ? '#6ee7b7' : '#fda4af',
      '800 84px "Barlow Condensed", sans-serif',
      0.95
    );
    txtFront.position.z = 0.12;
    emblem.add(txtFront);

    scene.add(emblem);

    const scheduler = createFrameScheduler(renderer, isSoftwareGl);
    let t = 0;

    const tick = () => {
      if (scheduler.isCancelled()) return;
      t += 0.03;
      emblem.rotation.y = Math.sin(t) * 0.42;
      outerRing.rotation.z += 0.008;
      renderer.render(scene, camera);
      scheduler.schedule(tick);
    };

    renderer.render(scene, camera);
    scheduler.schedule(tick);

    return () => {
      scheduler.cancel();
      detachEnv();
      disposeObjectTree(scene);
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [milestone.badge, milestone.tone]);

  return (
    <div className="fixed inset-x-4 bottom-20 z-50 overflow-hidden rounded-2xl border border-amber-400/35 bg-[#0B0F17]/95 shadow-2xl sm:inset-x-auto sm:right-5 sm:bottom-20 sm:w-[260px]">
      <div className="flex items-center justify-between border-b border-white/[0.08] px-3.5 py-2">
        <span className="text-xs font-semibold text-amber-200">{milestone.title}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Dismiss milestone"
          className="rounded p-1 text-slate-400 hover:bg-white/[0.08] hover:text-white cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="h-[148px] w-full">
        {fallback ? (
          <div className="flex h-full items-center justify-center font-display text-4xl font-extrabold text-amber-300">
            {milestone.badge}
          </div>
        ) : (
          <div ref={mountRef} className="h-full w-full" />
        )}
      </div>
      <div className="px-3.5 pb-3 text-center text-xs text-slate-300">{milestone.subtitle}</div>
    </div>
  );
}
