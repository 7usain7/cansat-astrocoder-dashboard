import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

interface CanSat3DProps {
  rollDeg: number;
  pitchDeg: number;
  yawDeg: number;
  nadirTiltDeg: number;
  hasImuSignal?: boolean;
  compact?: boolean;
}

type CameraPreset = 'chase' | 'top' | 'nadir';

export function CanSat3D({
  rollDeg,
  pitchDeg,
  yawDeg,
  nadirTiltDeg,
  hasImuSignal = true,
  compact = false,
}: CanSat3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const canGroupRef = useRef<THREE.Group | null>(null);
  const warningRingRef = useRef<THREE.Mesh | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const [preset, setPreset] = useState<CameraPreset>('chase');

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = container.clientWidth || 360;
    const height = container.clientHeight || (compact ? 240 : 340);
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 50);
    camera.position.set(2.4, 1.55, 2.7);
    camera.lookAt(0, -0.1, 0);
    cameraRef.current = camera;

    // Lighting
    scene.add(new THREE.AmbientLight(0xdce6f7, 0.9));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.25);
    keyLight.position.set(3, 5, 4);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0xff3750, 0.45);
    rimLight.position.set(-4, -2, -3);
    scene.add(rimLight);

    // Coastal ground grid reference
    const grid = new THREE.GridHelper(6, 12, 0x2dd4bf, 0x223048);
    grid.position.y = -1.45;
    scene.add(grid);

    // Revision D.1 CanSat proportions: Ø64.8 x 114.5 mm -> scaled 0.648 x 1.145
    const canGroup = new THREE.Group();
    canGroupRef.current = canGroup;

    const radius = 0.324;
    const heightBody = 1.145;

    const shellMat = new THREE.MeshStandardMaterial({
      color: 0xeaf0fa,
      roughness: 0.35,
      metalness: 0.35,
    });
    const shell = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, heightBody, 32),
      shellMat,
    );
    canGroup.add(shell);

    // Bahraini crimson telemetry/service band + lower foam ring
    const crimsonBand = new THREE.Mesh(
      new THREE.CylinderGeometry(radius + 0.005, radius + 0.005, 0.24, 32),
      new THREE.MeshStandardMaterial({ color: 0xe92742, roughness: 0.4 }),
    );
    crimsonBand.position.y = 0.28;
    canGroup.add(crimsonBand);

    const foamRing = new THREE.Mesh(
      new THREE.CylinderGeometry(radius + 0.012, radius + 0.012, 0.08, 32),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.9 }),
    );
    foamRing.position.y = -heightBody / 2 + 0.03;
    canGroup.add(foamRing);

    // Downward Ø7.6mm lens throat
    const lens = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.075, 0.08, 20),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, metalness: 0.7, roughness: 0.2 }),
    );
    lens.position.set(0.06, -heightBody / 2 - 0.02, 0);
    canGroup.add(lens);

    // Translucent downward camera FOV cone
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(0.75, 1.45, 24, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x2dd4bf,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        wireframe: false,
      }),
    );
    cone.position.set(0.06, -heightBody / 2 - 0.72, 0);
    canGroup.add(cone);

    // Top two-bolt M5 recovery arch + SMA antenna whip
    const archMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.7 });
    const arch = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.028, 12, 24, Math.PI), archMat);
    arch.position.y = heightBody / 2;
    canGroup.add(arch);

    const whip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.01, 0.014, 0.45, 10),
      new THREE.MeshStandardMaterial({ color: 0xfbbf24 }),
    );
    whip.position.set(-0.16, heightBody / 2 + 0.22, 0.08);
    canGroup.add(whip);

    // Body axes indicator
    const axes = new THREE.AxesHelper(0.72);
    canGroup.add(axes);

    scene.add(canGroup);

    // Tilt warning halo (>15 deg nadir off-vertical)
    const warningRing = new THREE.Mesh(
      new THREE.RingGeometry(0.72, 0.82, 36),
      new THREE.MeshBasicMaterial({
        color: 0xff3750,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      }),
    );
    warningRing.rotation.x = -Math.PI / 2;
    warningRing.position.y = -1.42;
    warningRing.visible = false;
    warningRingRef.current = warningRing;
    scene.add(warningRing);

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth || 360;
      const h = container.clientHeight || (compact ? 240 : 340);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    const renderLoop = () => {
      rafId = window.requestAnimationFrame(renderLoop);
      renderer.render(scene, camera);
    };
    renderLoop();

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.dispose();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material.dispose();
          }
        }
      });
    };
  }, [compact]);

  useEffect(() => {
    const can = canGroupRef.current;
    if (!can) return;
    const toRad = Math.PI / 180;
    can.rotation.set(pitchDeg * toRad, yawDeg * toRad, rollDeg * toRad, 'YXZ');

    if (warningRingRef.current) {
      warningRingRef.current.visible = hasImuSignal && nadirTiltDeg > 15;
    }
  }, [rollDeg, pitchDeg, yawDeg, nadirTiltDeg, hasImuSignal]);

  useEffect(() => {
    const cam = cameraRef.current;
    if (!cam) return;
    if (preset === 'chase') {
      cam.position.set(2.4, 1.55, 2.7);
      cam.lookAt(0, -0.15, 0);
    } else if (preset === 'top') {
      cam.position.set(0.05, 3.6, 0.25);
      cam.lookAt(0, 0, 0);
    } else {
      cam.position.set(1.6, -0.7, 1.8);
      cam.lookAt(0, -0.5, 0);
    }
  }, [preset]);

  return (
    <div>
      {!compact && (
        <div style={{ display: 'flex', gap: '6px', marginBottom: '10px', flexWrap: 'wrap' }}>
          {(['chase', 'top', 'nadir'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className="btn sm"
              aria-pressed={preset === mode}
              onClick={() => setPreset(mode)}
            >
              {mode === 'chase' ? 'Chase View' : mode === 'top' ? 'Top Recovery' : 'Nadir Lens Cone'}
            </button>
          ))}
        </div>
      )}

      <div className={`cansat-canvas-wrap ${compact ? 'compact' : ''}`}>
        {webglFailed ? (
          <div
            style={{
              height: '100%',
              display: 'grid',
              placeItems: 'center',
              textAlign: 'center',
              padding: '20px',
            }}
          >
            <div>
              <div className="eyebrow">3D Fallback · Attitude Horizon</div>
              <p className="mono" style={{ marginTop: '8px', fontSize: '0.95rem' }}>
                Roll {rollDeg.toFixed(1)}° · Pitch {pitchDeg.toFixed(1)}° · Yaw {yawDeg.toFixed(0)}°
              </p>
              <p className="muted" style={{ fontSize: '0.82rem', marginTop: '4px' }}>
                Nadir Tilt: {nadirTiltDeg.toFixed(1)}° ({nadirTiltDeg <= 15 ? 'Assessable' : 'High Sway'})
              </p>
            </div>
          </div>
        ) : (
          <div ref={mountRef} style={{ width: '100%', height: '100%' }} aria-label="3D CanSat Revision D.1 attitude model" />
        )}

        <div className="cansat-overlay-hud">
          <span className="cansat-hud-chip">
            {hasImuSignal
              ? `R ${rollDeg.toFixed(1)}° · P ${pitchDeg.toFixed(1)}° · Y ${yawDeg.toFixed(0)}°`
              : 'IMU: STANDBY (0.00 g)'}
          </span>
          <span
            className="cansat-hud-chip"
            style={{
              color: !hasImuSignal ? '#a8b5ca' : nadirTiltDeg > 15 ? '#ff8293' : '#2dd4bf',
            }}
          >
            {!hasImuSignal
              ? 'Nadir Tilt: --'
              : `Nadir Tilt ${nadirTiltDeg.toFixed(1)}° ${nadirTiltDeg > 15 ? '(>15° WARN)' : '(OK)'}`}
          </span>
        </div>
      </div>
    </div>
  );
}
