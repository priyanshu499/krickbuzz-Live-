import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { BallRecord, MotionMode } from '../../types/krikbuzz';
import {
  attachRoomEnvironment,
  createFrameScheduler,
  createPitchTexture,
  createStudioRenderer,
  createTurfTextures,
  disposeObjectTree,
} from './webglUtils';

type CamPreset = 'tv' | 'top' | 'boundary';

const CAM_PRESETS: Record<CamPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  tv: { pos: [0, 12.2, 18.6], target: [0, 0.8, 0] },
  top: { pos: [0, 29, 0.1], target: [0, 0, 0] },
  boundary: { pos: [15.2, 6.8, -12.4], target: [0, 1.2, 0] },
};

interface ShotArc {
  group: THREE.Group;
  tube: THREE.Mesh;
  ballMarker: THREE.Mesh;
  ripple: THREE.Mesh | null;
  curve: THREE.QuadraticBezierCurve3;
  color: number;
  progress: number;
  seq: number;
  isLatest: boolean;
}

function getShotSpec(ball: BallRecord): {
  color: number;
  peakY: number;
  distance: number;
  label: string;
} {
  // Deterministic angle from seq/batter so shots spread convincingly around the wagon wheel
  if (ball.isWicket) {
    return { color: 0xfb7185, peakY: 2.2, distance: 3.4, label: 'WICKET' };
  }
  if (ball.runsBatter === 6) {
    return { color: 0xfbbf24, peakY: 9.8, distance: 11.4, label: 'SIX' };
  }
  if (ball.runsBatter === 4) {
    return { color: 0x34d399, peakY: 2.1, distance: 9.95, label: 'FOUR' };
  }
  if (ball.runsBatter >= 1) {
    return { color: 0x38bdf8, peakY: 2.8, distance: 4.5 + ball.runsBatter * 1.4, label: `${ball.runsBatter} run${ball.runsBatter > 1 ? 's' : ''}` };
  }
  return { color: 0x94a3b8, peakY: 1.0, distance: 2.4, label: 'Dot ball' };
}

function buildFloodlightTower(
  x: number,
  z: number,
  poleMat: THREE.Material,
  headMat: THREE.Material,
  ledMat: THREE.Material
): THREE.Group {
  const tower = new THREE.Group();
  tower.position.set(x, 0, z);

  // Concrete plinth base
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.58, 0.65, 8), poleMat);
  base.position.y = 0.325;
  tower.add(base);

  // Tapered steel mast
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.32, 9.8, 8), poleMat);
  mast.position.y = 5.4;
  tower.add(mast);

  // Crosshead rack aimed toward center pitch
  const head = new THREE.Group();
  head.position.set(0, 10.35, 0);
  head.lookAt(0, 0, 0);

  const frame = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.35, 0.28), headMat);
  head.add(frame);

  // Emissive LED bank facing inward
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 1.05), ledMat);
  panel.position.z = 0.16;
  head.add(panel);

  tower.add(head);
  return tower;
}

export function StadiumTrajectory3D({
  balls,
  lastBallEvent,
  chatCount = 0,
  mode,
}: {
  balls: BallRecord[];
  lastBallEvent: BallRecord | null;
  chatCount?: number;
  mode: MotionMode;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const [preset, setPreset] = useState<CamPreset>('tv');
  const [shotBadge, setShotBadge] = useState<string>('Awaiting delivery');

  const modeRef = useRef<MotionMode>(mode);
  const ballsRef = useRef<BallRecord[]>(balls);
  const presetRef = useRef<CamPreset>(preset);
  const actionsRef = useRef<{
    setCamera: (p: CamPreset) => void;
    replayLast: () => void;
    syncBalls: (list: BallRecord[], animateNewest: boolean) => void;
    triggerFanWave: () => void;
  } | null>(null);
  const lastSeqRef = useRef<number>(0);
  const prevChatCountRef = useRef<number>(chatCount);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    presetRef.current = preset;
    actionsRef.current?.setCamera(preset);
  }, [preset]);

  useEffect(() => {
    ballsRef.current = balls;
    const newest = lastBallEvent ?? (balls.length > 0 ? balls[balls.length - 1] : null);
    const shouldAnimate = Boolean(newest && newest.seq > lastSeqRef.current);
    if (newest && newest.seq > lastSeqRef.current) {
      lastSeqRef.current = newest.seq;
    }
    if (newest) {
      const spec = getShotSpec(newest);
      setShotBadge(`${spec.label} · ${newest.batter} off ${newest.bowler}`);
    }
    actionsRef.current?.syncBalls(balls, shouldAnimate);
  }, [balls, lastBallEvent]);

  useEffect(() => {
    if (chatCount > prevChatCountRef.current) {
      actionsRef.current?.triggerFanWave();
    }
    prevChatCountRef.current = chatCount;
  }, [chatCount]);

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
    scene.background = new THREE.Color('#070b12');
    scene.fog = new THREE.FogExp2('#070b12', 0.017);
    const detachEnv = attachRoomEnvironment(renderer, scene, 0.5);

    const camera = new THREE.PerspectiveCamera(
      40,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.5,
      120
    );
    camera.position.set(...CAM_PRESETS.tv.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAM_PRESETS.tv.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 10;
    controls.maxDistance = 38;
    controls.minPolarAngle = 0.08;
    controls.maxPolarAngle = Math.PI * 0.44;
    controls.update();

    // Stadium lighting
    scene.add(new THREE.HemisphereLight(0xd2e7f5, 0x0b2214, 0.78));
    const keyLight = new THREE.DirectionalLight(0xfff6e8, 2.0);
    keyLight.position.set(16, 28, 18);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      const d = 16;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x34d399, 0.55);
    rimLight.position.set(-18, 10, -14);
    scene.add(rimLight);

    // Outer dark apron so horizon blends smoothly into night fog
    const apron = new THREE.Mesh(
      new THREE.CircleGeometry(72, 48),
      new THREE.MeshStandardMaterial({ color: 0x0a1019, roughness: 0.95, metalness: 0 })
    );
    apron.rotation.x = -Math.PI / 2;
    apron.position.y = -0.05;
    scene.add(apron);

    // 3D Weather & Dew Night Sky dome + subtle drifting cloud wisps + distant skyline silhouette
    const skyCanvas = document.createElement('canvas');
    skyCanvas.width = 64;
    skyCanvas.height = 256;
    const sctx = skyCanvas.getContext('2d')!;
    const skyGrad = sctx.createLinearGradient(0, 0, 0, 256);
    skyGrad.addColorStop(0, '#04070f');
    skyGrad.addColorStop(0.45, '#0b1628');
    skyGrad.addColorStop(0.75, '#13243b');
    skyGrad.addColorStop(1, '#09101a');
    sctx.fillStyle = skyGrad;
    sctx.fillRect(0, 0, 64, 256);
    const skyTex = new THREE.CanvasTexture(skyCanvas);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(56, 24, 16),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false })
    );
    scene.add(skyDome);

    const skylineGroup = new THREE.Group();
    const bldgMat = new THREE.MeshBasicMaterial({ color: 0x0d1522, fog: true });
    for (let i = 0; i < 24; i++) {
      const angle = (i / 24) * Math.PI * 2;
      const h = 4 + ((i * 17) % 10);
      const b = new THREE.Mesh(new THREE.BoxGeometry(2.6, h, 2.2), bldgMat);
      b.position.set(Math.cos(angle) * 32, h / 2 - 0.5, Math.sin(angle) * 32);
      b.lookAt(0, h / 2 - 0.5, 0);
      skylineGroup.add(b);
    }
    scene.add(skylineGroup);

    const cloudGroup = new THREE.Group();
    const cloudMat = new THREE.MeshBasicMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.06,
      depthWrite: false,
    });
    for (let i = 0; i < 8; i++) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(4 + (i % 3) * 1.8, 10, 8), cloudMat);
      const ang = (i / 8) * Math.PI * 2;
      puff.scale.set(2.4, 0.35, 1.4);
      puff.position.set(Math.cos(ang) * 24, 15.5 + (i % 2) * 2.2, Math.sin(ang) * 24);
      cloudGroup.add(puff);
    }
    scene.add(cloudGroup);

    // 3D Fan Reaction Wave ring around grandstand bowl
    const fanWaveRing = new THREE.Mesh(
      new THREE.TorusGeometry(11.1, 0.16, 10, 72),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    );
    fanWaveRing.rotation.x = Math.PI / 2;
    fanWaveRing.position.y = 0.6;
    scene.add(fanWaveRing);
    let fanWaveProgress = 1;

    // Mown cricket oval turf
    const { map: turfMap, roughnessMap: turfRough } = createTurfTextures(maxAnisotropy);
    turfMap.repeat.set(3, 3);
    turfRough.repeat.set(3, 3);
    const oval = new THREE.Mesh(
      new THREE.CircleGeometry(10.6, 64),
      new THREE.MeshStandardMaterial({
        map: turfMap,
        roughnessMap: turfRough,
        roughness: 0.92,
        metalness: 0,
      })
    );
    oval.rotation.x = -Math.PI / 2;
    oval.receiveShadow = true;
    scene.add(oval);

    // Boundary rope (crisp white torus)
    const boundaryRope = new THREE.Mesh(
      new THREE.TorusGeometry(9.95, 0.09, 10, 96),
      new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        roughness: 0.4,
        emissive: new THREE.Color('#34d399'),
        emissiveIntensity: 0.14,
      })
    );
    boundaryRope.rotation.x = Math.PI / 2;
    boundaryRope.position.y = 0.06;
    scene.add(boundaryRope);

    // 30-yard dashed fielding circle
    const innerRing = new THREE.Mesh(
      new THREE.RingGeometry(4.92, 5.02, 72),
      new THREE.MeshBasicMaterial({ color: 0xd1fae5, transparent: true, opacity: 0.35 })
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.015;
    scene.add(innerRing);

    // Center clay pitch strip
    const pitchTex = createPitchTexture(maxAnisotropy);
    const pitch = new THREE.Mesh(
      new THREE.PlaneGeometry(1.15, 4.4),
      new THREE.MeshStandardMaterial({ map: pitchTex, roughness: 0.88 })
    );
    pitch.rotation.x = -Math.PI / 2;
    pitch.position.y = 0.02;
    scene.add(pitch);

    // Tiny stumps at both ends of pitch
    const tinyStumpGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.42, 8);
    const tinyStumpMat = new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.4 });
    for (const z of [-1.65, 1.65]) {
      for (const x of [-0.09, 0, 0.09]) {
        const s = new THREE.Mesh(tinyStumpGeo, tinyStumpMat);
        s.position.set(x, 0.21, z);
        scene.add(s);
      }
    }

    // Procedural crowd stand seating texture with tiny camera flashes & aisles
    const crowdCanvas = document.createElement('canvas');
    crowdCanvas.width = 512;
    crowdCanvas.height = 128;
    const cctx = crowdCanvas.getContext('2d')!;
    cctx.fillStyle = '#0f172a';
    cctx.fillRect(0, 0, 512, 128);
    for (let r = 0; r < 12; r++) {
      cctx.fillStyle = r % 2 === 0 ? '#162235' : '#111b2b';
      cctx.fillRect(0, r * 11, 512, 8);
    }
    for (let a = 0; a < 16; a++) {
      cctx.fillStyle = 'rgba(203, 213, 225, 0.18)';
      cctx.fillRect(a * 32 + 15, 0, 2, 128);
    }
    for (let i = 0; i < 1600; i++) {
      const px = Math.random() * 512;
      const py = Math.random() * 128;
      const roll = Math.random();
      cctx.fillStyle =
        roll > 0.96
          ? 'rgba(255,255,255,0.65)'
          : roll > 0.7
            ? 'rgba(52,211,153,0.32)'
            : roll > 0.45
              ? 'rgba(251,191,36,0.28)'
              : 'rgba(148,163,184,0.25)';
      cctx.fillRect(px, py, 2, 2);
    }
    const crowdTex = new THREE.CanvasTexture(crowdCanvas);
    crowdTex.colorSpace = THREE.SRGBColorSpace;
    crowdTex.wrapS = THREE.RepeatWrapping;
    crowdTex.repeat.set(3, 1);

    // Two-tier grandstand bowl encircling the oval
    const bowlMatLower = new THREE.MeshStandardMaterial({ map: crowdTex, roughness: 0.78, metalness: 0.1, side: THREE.DoubleSide });
    const bowlMatUpper = new THREE.MeshStandardMaterial({ map: crowdTex, roughness: 0.74, metalness: 0.15, side: THREE.DoubleSide });
    const tier1 = new THREE.Mesh(new THREE.CylinderGeometry(13.2, 11.1, 1.8, 48, 1, true), bowlMatLower);
    tier1.position.y = 0.9;
    scene.add(tier1);

    const tier2 = new THREE.Mesh(new THREE.CylinderGeometry(15.6, 13.0, 2.2, 48, 1, true), bowlMatUpper);
    tier2.position.y = 2.85;
    scene.add(tier2);

    // Roof canopy lip + glowing emerald stadium fascia LED ribbon
    const roof = new THREE.Mesh(
      new THREE.RingGeometry(12.2, 16.0, 48),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6, metalness: 0.35, side: THREE.DoubleSide })
    );
    roof.rotation.x = -Math.PI / 2;
    roof.position.y = 4.02;
    scene.add(roof);

    const ledRibbon = new THREE.Mesh(
      new THREE.TorusGeometry(10.85, 0.075, 8, 96),
      new THREE.MeshBasicMaterial({ color: 0x10b981 })
    );
    ledRibbon.rotation.x = Math.PI / 2;
    ledRibbon.position.y = 0.48;
    scene.add(ledRibbon);

    // 4 composite floodlight towers
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.75 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.8 });
    const ledMat = new THREE.MeshBasicMaterial({ color: 0xf0fdf4 });
    const towerCoords: Array<[number, number]> = [
      [-12.2, -11.4],
      [12.2, -11.4],
      [-12.2, 11.4],
      [12.2, 11.4],
    ];
    for (const [tx, tz] of towerCoords) {
      scene.add(buildFloodlightTower(tx, tz, poleMat, headMat, ledMat));
    }

    // Dynamic shot arcs container
    const arcsLayer = new THREE.Group();
    scene.add(arcsLayer);
    const activeArcs: ShotArc[] = [];
    const markerGeo = new THREE.SphereGeometry(0.22, 14, 12);
    const rippleGeo = new THREE.RingGeometry(0.25, 0.42, 28);
    rippleGeo.rotateX(-Math.PI / 2);

    const clearArcs = () => {
      for (const a of activeArcs) {
        arcsLayer.remove(a.group);
        disposeObjectTree(a.group);
      }
      activeArcs.length = 0;
    };

    const rebuildArcs = (list: BallRecord[], animateNewest: boolean) => {
      clearArcs();
      // Display the last 6 balls in the current innings/over for a clean, readable wagon wheel
      const latest = list[list.length - 1];
      if (!latest) return;
      const relevant = list
        .filter((b) => b.innings === latest.innings && b.over === latest.over)
        .slice(-6);

      relevant.forEach((ball, idx) => {
        const isLatest = idx === relevant.length - 1;
        const spec = getShotSpec(ball);
        const angle = ((ball.seq * 137.5) % 360) * (Math.PI / 180);
        const start = new THREE.Vector3(0, 0.35, 1.55);
        const end = new THREE.Vector3(
          Math.sin(angle) * spec.distance,
          0.14,
          Math.cos(angle) * spec.distance * 0.94
        );
        const mid = start.clone().lerp(end, 0.52);
        mid.y = spec.peakY;

        const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
        const group = new THREE.Group();

        const tubeGeo = new THREE.TubeGeometry(curve, 44, isLatest ? 0.13 : 0.065, 8, false);
        const tubeMat = new THREE.MeshBasicMaterial({
          color: spec.color,
          transparent: true,
          opacity: isLatest ? 0.95 : 0.34,
        });
        const tube = new THREE.Mesh(tubeGeo, tubeMat);
        group.add(tube);

        const ballMarker = new THREE.Mesh(
          markerGeo,
          new THREE.MeshBasicMaterial({
            color: isLatest ? 0xffffff : spec.color,
            transparent: true,
            opacity: isLatest ? 1 : 0.55,
          })
        );
        ballMarker.scale.setScalar(isLatest ? 1.15 : 0.65);
        group.add(ballMarker);

        let ripple: THREE.Mesh | null = null;
        if (isLatest && (ball.runsBatter === 6 || ball.runsBatter === 4 || ball.isWicket)) {
          ripple = new THREE.Mesh(
            rippleGeo,
            new THREE.MeshBasicMaterial({
              color: spec.color,
              transparent: true,
              opacity: 0.9,
              depthWrite: false,
            })
          );
          ripple.position.set(end.x, 0.04, end.z);
          group.add(ripple);
        }

        const startProgress = isLatest && animateNewest && modeRef.current !== 'reduced' ? 0.02 : 1;
        const pos = curve.getPoint(startProgress);
        ballMarker.position.copy(pos);
        if (tubeGeo.index) {
          const totalIdx = tubeGeo.index.count;
          tubeGeo.setDrawRange(0, Math.floor(totalIdx * startProgress));
        }

        arcsLayer.add(group);
        activeArcs.push({
          group,
          tube,
          ballMarker,
          ripple,
          curve,
          color: spec.color,
          progress: startProgress,
          seq: ball.seq,
          isLatest,
        });
      });

      // Tint stadium fascia ribbon briefly to match the latest outcome
      const lSpec = getShotSpec(latest);
      (ledRibbon.material as THREE.MeshBasicMaterial).color.setHex(
        latest.runsBatter === 6 || latest.runsBatter === 4 || latest.isWicket ? lSpec.color : 0x10b981
      );
    };

    // Camera transition state
    let camLerp = 1;
    const camGoalPos = new THREE.Vector3(...CAM_PRESETS.tv.pos);
    const camGoalTarget = new THREE.Vector3(...CAM_PRESETS.tv.target);

    actionsRef.current = {
      setCamera: (p: CamPreset) => {
        camGoalPos.set(...CAM_PRESETS[p].pos);
        camGoalTarget.set(...CAM_PRESETS[p].target);
        camLerp = modeRef.current === 'reduced' ? 1 : 0;
        if (camLerp === 1) {
          camera.position.copy(camGoalPos);
          controls.target.copy(camGoalTarget);
          controls.update();
        }
      },
      replayLast: () => {
        rebuildArcs(ballsRef.current, true);
      },
      syncBalls: (list, animateNewest) => {
        rebuildArcs(list, animateNewest);
      },
      triggerFanWave: () => {
        fanWaveProgress = 0;
      },
    };

    // Initial arcs from existing balls
    rebuildArcs(ballsRef.current, false);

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
    const scratchPt = new THREE.Vector3();

    const tick = () => {
      if (scheduler.isCancelled()) return;
      const now = performance.now();
      const dt = Math.min(0.06, (now - lastTime) / 1000);
      lastTime = now;
      elapsed += dt;

      if (camLerp < 1) {
        camLerp = Math.min(1, camLerp + dt * 2.2);
        camera.position.lerp(camGoalPos, Math.min(1, dt * 5.2));
        controls.target.lerp(camGoalTarget, Math.min(1, dt * 5.2));
      }

      for (const a of activeArcs) {
        if (a.progress < 1) {
          a.progress = Math.min(1, a.progress + dt * (modeRef.current === 'crisp' ? 2.4 : 1.45));
          a.curve.getPoint(a.progress, scratchPt);
          a.ballMarker.position.copy(scratchPt);
          const geo = a.tube.geometry;
          if (geo.index) {
            geo.setDrawRange(0, Math.floor(geo.index.count * a.progress));
          }
        }
        if (a.ripple && a.progress >= 0.92) {
          const cycle = ((elapsed * 1.4) % 1);
          a.ripple.scale.setScalar(1 + cycle * 2.8);
          (a.ripple.material as THREE.MeshBasicMaterial).opacity = (1 - cycle) * 0.78;
        } else if (a.ripple) {
          (a.ripple.material as THREE.MeshBasicMaterial).opacity = 0;
        }
      }

      // Drift clouds slowly in Broadcast/Crisp mode
      if (modeRef.current !== 'reduced') {
        cloudGroup.rotation.y += dt * 0.035;
      }

      // Sweep glowing Fan Reaction Wave upward through grandstand tiers
      if (fanWaveProgress < 1) {
        fanWaveProgress = Math.min(1, fanWaveProgress + dt * 0.95);
        fanWaveRing.position.y = THREE.MathUtils.lerp(0.6, 4.1, fanWaveProgress);
        const s = THREE.MathUtils.lerp(1.0, 1.38, fanWaveProgress);
        fanWaveRing.scale.set(s, s, 1);
        (fanWaveRing.material as THREE.MeshBasicMaterial).opacity = Math.sin(fanWaveProgress * Math.PI) * 0.85;
      } else {
        (fanWaveRing.material as THREE.MeshBasicMaterial).opacity = 0;
      }

      controls.update();
      renderer.render(scene, camera);
      scheduler.schedule(tick);
    };

    renderer.render(scene, camera);
    scheduler.schedule(tick);

    return () => {
      scheduler.cancel();
      resizeObserver.disconnect();
      controls.dispose();
      detachEnv();
      disposeObjectTree(scene);
      renderer.dispose();
      actionsRef.current = null;
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div className="relative flex h-[250px] flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#070b12] sm:h-[296px] lg:h-[320px]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-3.5 py-2 sm:px-4 sm:py-2.5">
        <div>
          <h3 className="text-sm font-semibold text-white">3D Stadium & Shot Arcs</h3>
          <p className="text-[11px] text-slate-400">Drag to orbit · Scroll to zoom</p>
        </div>
        <span className="max-w-[140px] truncate font-mono text-[11px] text-emerald-300 sm:max-w-[240px]">
          {shotBadge}
        </span>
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
            aria-label="Interactive 3D cricket stadium with live shot trajectory arcs"
            className="h-full w-full cursor-grab active:cursor-grabbing"
          />
        )}

        {/* Compact bottom camera preset bar — solid translucent fill (no backdrop-filter over WebGL) */}
        <div className="absolute inset-x-3 bottom-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.1] bg-[#0B0F17]/90 px-2 py-1.5">
          <div className="flex items-center gap-1">
            {(['tv', 'top', 'boundary'] as CamPreset[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPreset(p)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition-colors cursor-pointer whitespace-nowrap ${
                  preset === p
                    ? 'bg-emerald-500/20 text-emerald-200'
                    : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-100'
                }`}
              >
                {p === 'tv' ? 'TV Angle' : p === 'top' ? 'Top' : 'Boundary'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => actionsRef.current?.replayLast()}
            className="rounded-md bg-white/[0.07] px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/[0.14] cursor-pointer whitespace-nowrap"
          >
            Replay shot
          </button>
        </div>
      </div>
    </div>
  );
}
