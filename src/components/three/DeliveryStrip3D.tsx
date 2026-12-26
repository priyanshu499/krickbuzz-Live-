import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { BallRecord } from '../../types/krikbuzz';
import {
  attachRoomEnvironment,
  createStudioRenderer,
  disposeObjectTree,
} from './webglUtils';

function getBallColor(ball: BallRecord): number {
  if (ball.isWicket) return 0xfb7185;
  if (ball.runsBatter === 6) return 0xfbbf24;
  if (ball.runsBatter === 4) return 0x34d399;
  if (ball.extraType !== 'none') return 0xf59e0b;
  if (ball.runsBatter >= 1) return 0x38bdf8;
  return 0x94a3b8;
}

export function DeliveryStrip3D({ balls }: { balls: BallRecord[] }) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const ballsRef = useRef<BallRecord[]>(balls);
  const rebuildRef = useRef<((list: BallRecord[]) => void) | null>(null);

  useEffect(() => {
    ballsRef.current = balls;
    rebuildRef.current?.(balls);
  }, [balls]);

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
    const detachEnv = attachRoomEnvironment(renderer, scene, 0.55);

    const camera = new THREE.PerspectiveCamera(
      34,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      40
    );
    camera.position.set(0, 2.35, 6.2);
    camera.lookAt(0, 0.55, 0);

    scene.add(new THREE.HemisphereLight(0xd2e7f5, 0x0f172a, 0.72));
    const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.9);
    keyLight.position.set(3.5, 6, 5);
    scene.add(keyLight);

    // Pitch lane floor
    const pitch = new THREE.Mesh(
      new THREE.BoxGeometry(5.6, 0.08, 2.2),
      new THREE.MeshStandardMaterial({ color: 0x3b3328, roughness: 0.9 })
    );
    pitch.position.y = -0.04;
    scene.add(pitch);

    // Miniature stumps on right (batter end)
    const stGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.78, 8);
    const stMat = new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.4 });
    for (const z of [-0.14, 0, 0.14]) {
      const s = new THREE.Mesh(stGeo, stMat);
      s.position.set(2.35, 0.39, z);
      scene.add(s);
    }

    const arcsGroup = new THREE.Group();
    scene.add(arcsGroup);

    const rebuild = (list: BallRecord[]) => {
      disposeObjectTree(arcsGroup);
      arcsGroup.clear();

      const recent = list.slice(-6);
      recent.forEach((b, idx) => {
        const isLatest = idx === recent.length - 1;
        const color = getBallColor(b);
        const zOff = (idx - 2.5) * 0.28;
        const bounceX = -0.35 + ((b.seq * 37) % 100) / 100 * 1.45;
        const bounceZ = zOff + (((b.seq * 19) % 100) / 100 - 0.5) * 0.18;
        const endY = b.isWicket ? 0.52 : b.runsBatter === 6 ? 1.55 : b.runsBatter === 4 ? 0.88 : 0.65 + (idx % 3) * 0.14;

        // Two-segment physical flight path: release -> exact bounce dot -> batter crease
        const seg1Pts = [
          new THREE.Vector3(-2.35, 1.45, zOff),
          new THREE.Vector3(((-2.35) + bounceX) / 2, 0.92, (zOff + bounceZ) / 2),
          new THREE.Vector3(bounceX, 0.08, bounceZ),
        ];
        const seg2Pts = [
          new THREE.Vector3(bounceX, 0.08, bounceZ),
          new THREE.Vector3((bounceX + 2.35) / 2, endY * 0.65 + 0.14, (bounceZ + zOff * 0.8) / 2),
          new THREE.Vector3(2.35, endY, zOff * 0.8),
        ];
        const tubeMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: isLatest ? 1 : 0.42 });
        const preBounce = new THREE.Mesh(
          new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(seg1Pts[0], seg1Pts[1], seg1Pts[2]), 14, isLatest ? 0.048 : 0.025, 6, false),
          tubeMat
        );
        const postBounce = new THREE.Mesh(
          new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(seg2Pts[0], seg2Pts[1], seg2Pts[2]), 14, isLatest ? 0.048 : 0.025, 6, false),
          tubeMat
        );
        arcsGroup.add(preBounce, postBounce);

        const bounceDot = new THREE.Mesh(
          new THREE.SphereGeometry(isLatest ? 0.1 : 0.065, 10, 8),
          new THREE.MeshBasicMaterial({ color })
        );
        bounceDot.position.set(bounceX, 0.08, bounceZ);
        arcsGroup.add(bounceDot);
      });

      renderer.render(scene, camera);
    };

    rebuildRef.current = rebuild;
    rebuild(ballsRef.current);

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

  return (
    <div className="flex h-[228px] flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#090f18]">
      <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-2">
        <span className="text-xs font-semibold text-white">Ball Tracking Strip</span>
        <span className="font-mono text-[11px] text-slate-400">Last 6 balls</span>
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
            aria-label="3D corridor showing last 6 deliveries side by side"
            className="h-full w-full"
          />
        )}
      </div>
    </div>
  );
}
