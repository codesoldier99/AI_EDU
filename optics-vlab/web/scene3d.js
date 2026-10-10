// 第一幕 3D 场景（渲染壳）：棱镜室 + 色散共聚焦测头
// 光线不是贴图：棱镜内外每条光线都按 Snell 定律逐波长追迹；焦面锥的亮度按共聚焦轴向响应实时计算。
// 计算全部来自 core/optics.js，本文件只负责画。

import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { EffectComposer } from './vendor/postprocessing/EffectComposer.js';
import { RenderPass } from './vendor/postprocessing/RenderPass.js';
import { UnrealBloomPass } from './vendor/postprocessing/UnrealBloomPass.js';
import { OutputPass } from './vendor/postprocessing/OutputPass.js';
import { RoomEnvironment } from './vendor/environments/RoomEnvironment.js';
import * as O from './core/optics.js';

const RAY_LAMBDAS = [];
for (let l = 400; l <= 700; l += 12.5) RAY_LAMBDAS.push(l);
const CONE_LAMBDAS = [];
for (let l = 405; l <= 695; l += 14.5) CONE_LAMBDAS.push(l);

export function createScene(container, { quality = 'high' } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality === 'high' ? 2 : 1));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = quality === 'high';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0e17);
  scene.fog = new THREE.Fog(0x0a0e17, 14, 30);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.45;

  const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 100);
  camera.position.set(0.6, 3.3, 6.6);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.target.set(0, 1.2, 0);
  controls.minDistance = 2.5; controls.maxDistance = 14;
  controls.maxPolarAngle = Math.PI * 0.49;

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.55, 0.35, 0.82);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // ---------- 灯光与实验台 ----------
  scene.add(new THREE.HemisphereLight(0x8fb4ff, 0x1a1208, 0.35));
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(4, 8, 5); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  scene.add(key);
  const warm = new THREE.PointLight(0xffa860, 6, 12); warm.position.set(-4, 3, 2); scene.add(warm);

  const metal = new THREE.MeshStandardMaterial({ color: 0x2a3140, metalness: 0.85, roughness: 0.35 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x151a24, metalness: 0.7, roughness: 0.5 });
  const brass = new THREE.MeshStandardMaterial({ color: 0xb8863b, metalness: 0.9, roughness: 0.3 });
  // 不用 transmission：集成显卡上也稳定、透亮
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xdff3ff, metalness: 0, roughness: 0.04, transparent: true, opacity: 0.22, depthWrite: false, envMapIntensity: 2.2, clearcoat: 1, clearcoatRoughness: 0.02, side: THREE.DoubleSide });
  const edgeMat = new THREE.LineBasicMaterial({ color: 0xbfe9ff, transparent: true, opacity: 0.55 });

  const bench = new THREE.Mesh(new THREE.BoxGeometry(9, 0.35, 4.6), metal);
  bench.position.y = -0.175; bench.receiveShadow = true; scene.add(bench);
  // 光学平台螺纹孔阵
  const holes = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.035, 0.01, 10), new THREE.MeshBasicMaterial({ color: 0x07090d }), 17 * 8);
  let hi = 0; const m4 = new THREE.Matrix4();
  for (let i = 0; i < 17; i++) for (let j = 0; j < 8; j++) { m4.makeTranslation(-4 + i * 0.5, 0.006, -1.75 + j * 0.5); holes.setMatrixAt(hi++, m4); }
  scene.add(holes);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: 0x0d1118, roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -2.2; scene.add(floor);

  const post = (x, z, h = 1.0) => {
    const g = new THREE.Group();
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, h, 16), metal); p.position.y = h / 2; g.add(p);
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.08, 24), darkMetal); b.position.y = 0.04; g.add(b);
    g.position.set(x, 0, z); return g;
  };

  // ---------- 棱镜室 ----------
  const prismGroup = new THREE.Group(); scene.add(prismGroup);
  const BEAM_Y = 1.25;
  const S = 1.3; // 棱镜边长
  // 二维（x,z）平面内的等边三角形，顶点朝 −z
  // 顶点朝向观察者（+z），光路在棱镜前方，不被底面遮挡
  const tri = [[0, S / Math.sqrt(3)], [S / 2, -S / (2 * Math.sqrt(3))], [-S / 2, -S / (2 * Math.sqrt(3))]];
  const shape = new THREE.Shape(); shape.moveTo(tri[0][0], tri[0][1]); shape.lineTo(tri[1][0], tri[1][1]); shape.lineTo(tri[2][0], tri[2][1]); shape.closePath();
  const prismGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.9, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 2 });
  prismGeo.rotateX(Math.PI / 2); // 挤出方向变为 −y
  const prism = new THREE.Mesh(prismGeo, glass); prism.position.y = BEAM_Y + 0.45; prismGroup.add(prism);
  const prismEdges = new THREE.LineSegments(new THREE.EdgesGeometry(prismGeo, 30), edgeMat); prismEdges.position.copy(prism.position); prismGroup.add(prismEdges);
  // 由于 rotateX(+90°)，shape 的 (x,y) → 世界 (x, z)：z = y
  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.5, 0.12, 32), darkMetal); pedestal.position.y = BEAM_Y - 0.52; prismGroup.add(pedestal);
  prismGroup.add(post(0, 0, BEAM_Y - 0.55));
  const lamp = new THREE.Group();
  const lampBody = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.9, 32), darkMetal); lampBody.rotation.z = Math.PI / 2; lamp.add(lampBody);
  for (let k = 0; k < 7; k++) { const fin = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.02, 8, 32), metal); fin.rotation.y = Math.PI / 2; fin.position.x = -0.35 + k * 0.08; lamp.add(fin); }
  const lampLens = new THREE.Mesh(new THREE.CircleGeometry(0.13, 32), new THREE.MeshBasicMaterial({ color: 0xffffff })); lampLens.position.x = 0.451; lampLens.rotation.y = Math.PI / 2; lamp.add(lampLens);
  prismGroup.add(lamp);
  const lampPost = post(0, 0, BEAM_Y - 0.2); prismGroup.add(lampPost);
  const screen = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.6, 2.6), new THREE.MeshStandardMaterial({ color: 0xe8ecf2, roughness: 0.9 }));
  prismGroup.add(screen);
  const screenPost = post(0, 0, 0.5); prismGroup.add(screenPost);
  let rayLines = null;

  function refract2(d, n, eta) {
    // d 入射方向，n 法线（与 d 反向），eta = n1/n2；返回折射方向或 null（全反射）
    const cosi = -(d[0] * n[0] + d[1] * n[1]);
    const k = 1 - eta * eta * (1 - cosi * cosi);
    if (k < 0) return null;
    const a = eta * cosi - Math.sqrt(k);
    return [eta * d[0] + a * n[0], eta * d[1] + a * n[1]];
  }
  function hitSegment(p, d, a, b) {
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const den = d[0] * ez - d[1] * ex;
    if (Math.abs(den) < 1e-9) return null;
    const t = ((a[0] - p[0]) * ez - (a[1] - p[1]) * ex) / den;
    const u = ((a[0] - p[0]) * d[1] - (a[1] - p[1]) * d[0]) / den;
    if (t <= 1e-6 || u < 0 || u > 1) return null;
    return { t, pt: [p[0] + d[0] * t, p[1] + d[1] * t] };
  }
  const faceNormal = (a, b) => { const ex = b[0] - a[0], ez = b[1] - a[1]; const L = Math.hypot(ex, ez); return [ez / L, -ex / L]; }; // 朝外（顶点逆时针时）

  function setPrism({ glassKey = 'N-SF11', incDeg = 55 } = {}) {
    // 入射面：tri[2]→tri[0]（左侧面），出射面：tri[0]→tri[1]（右侧面）
    const A = tri[2], B = tri[0];
    let nOut = faceNormal(A, B);
    // 确保法线朝外（远离质心）
    if (nOut[0] * ((A[0] + B[0]) / 2) + nOut[1] * ((A[1] + B[1]) / 2) < 0) nOut = [-nOut[0], -nOut[1]];
    const mid = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
    // 入射方向：与 −nOut 成 incDeg 角，从底边一侧射入
    const th = (incDeg * Math.PI) / 180;
    const inward = [-nOut[0], -nOut[1]];
    const tang = [inward[1], -inward[0]];
    const sgn = tang[1] > 0 ? 1 : -1; // 让光从靠近底边一侧来
    const d0 = [inward[0] * Math.cos(th) + sgn * tang[0] * Math.sin(th), inward[1] * Math.cos(th) + sgn * tang[1] * Math.sin(th)];
    const src = [mid[0] - d0[0] * 2.6, mid[1] - d0[1] * 2.6];
    lamp.position.set(src[0], BEAM_Y, src[1]);
    lamp.rotation.y = -Math.atan2(d0[1], d0[0]);
    lampPost.position.set(src[0], 0, src[1]);

    if (rayLines) { prismGroup.remove(rayLines); rayLines.traverse((o) => o.geometry?.dispose()); }
    rayLines = new THREE.Group();
    const tube = (p, q, c, w = 1, r = 0.012) => {
      const a = new THREE.Vector3(p[0], BEAM_Y, p[1]), b = new THREE.Vector3(q[0], BEAM_Y, q[1]);
      const len = a.distanceTo(b); if (len < 1e-4) return;
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 6, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(c[0] * w, c[1] * w, c[2] * w), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.position.copy(a).add(b).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      rayLines.add(m);
    };
    tube(src, mid, [1, 1, 1], 1.15, 0.03);
    let screenPos = null; const ends = [];
    for (const l of RAY_LAMBDAS) {
      const n = O.refractiveIndex(glassKey, l);
      const d1 = refract2(d0, nOut, 1 / n);
      if (!d1) continue;
      const exitA = tri[0], exitB = tri[1];
      const h = hitSegment(mid, d1, exitA, exitB);
      if (!h) continue;
      let n2 = faceNormal(exitA, exitB);
      if (n2[0] * ((exitA[0] + exitB[0]) / 2) + n2[1] * ((exitA[1] + exitB[1]) / 2) < 0) n2 = [-n2[0], -n2[1]];
      const c = O.wavelengthToRGB(l);
      tube(mid, h.pt, c, 0.9, 0.008);
      const d2 = refract2(d1, [-n2[0], -n2[1]], n);
      if (!d2) continue; // 内部全反射
      const far = [h.pt[0] + d2[0] * 4.2, h.pt[1] + d2[1] * 4.2];
      if (!screenPos) screenPos = { p: far, d: d2 };
      ends.push(far);
      tube(h.pt, far, c, 0.55, 0.012);
      // 屏上光斑：光谱在屏上展开
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.05, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(c[0] * 1.6, c[1] * 1.6, c[2] * 1.6), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      dot.position.set(far[0], BEAM_Y, far[1]); dot.lookAt(new THREE.Vector3(h.pt[0], BEAM_Y, h.pt[1])); rayLines.add(dot);
    }
    if (screenPos) {
      const cx = ends.reduce((s, e) => s + e[0], 0) / ends.length, cz = ends.reduce((s, e) => s + e[1], 0) / ends.length;
      screen.position.set(cx + screenPos.d[0] * 0.05, BEAM_Y, cz + screenPos.d[1] * 0.05);
      screen.rotation.y = -Math.atan2(screenPos.d[1], screenPos.d[0]);
      screenPost.position.set(cx, 0, cz);
      screen.visible = true; screenPost.visible = true;
    } else { screen.visible = false; screenPost.visible = false; }
    prismGroup.add(rayLines);
    return { tir: ends.length === 0 };
  }

  // ---------- 色散共聚焦测头 ----------
  const probeGroup = new THREE.Group(); scene.add(probeGroup);
  const LENS_Y = 2.15, FOCUS_MID = 0.95, Z_SPAN = 1.25; // 量程映射到 1.25 个场景单位
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.5, 48), darkMetal); body.position.y = LENS_Y + 0.85; probeGroup.add(body);
  for (const y of [LENS_Y + 0.2, LENS_Y + 1.45]) { const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.12, 48), brass); ring.position.y = y; probeGroup.add(ring); }
  // 双凸透镜（车削体）
  const lensPts = [];
  for (let i = 0; i <= 20; i++) { const t = i / 20; const r = 0.36 * t; lensPts.push(new THREE.Vector2(r, 0.09 * Math.sqrt(1 - t * t))); }
  for (let i = 20; i >= 0; i--) { const t = i / 20; const r = 0.36 * t; lensPts.push(new THREE.Vector2(r, -0.09 * Math.sqrt(1 - t * t))); }
  const lens = new THREE.Mesh(new THREE.LatheGeometry(lensPts, 64), glass); lens.position.y = LENS_Y; probeGroup.add(lens);
  const fiber = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2, 12), new THREE.MeshStandardMaterial({ color: 0xffc35a, emissive: 0x553300 }));
  fiber.position.set(0, LENS_Y + 2.4, 0); probeGroup.add(fiber);
  const pinhole = new THREE.Mesh(new THREE.RingGeometry(0.02, 0.2, 48), brass); pinhole.rotation.x = -Math.PI / 2; pinhole.position.y = LENS_Y + 1.62; probeGroup.add(pinhole);
  const probeArm = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.18, 0.3), metal); probeArm.position.set(-0.9, LENS_Y + 1.2, 0); probeGroup.add(probeArm);
  const column = new THREE.Mesh(new THREE.BoxGeometry(0.3, LENS_Y + 1.6, 0.3), metal); column.position.set(-1.8, (LENS_Y + 1.6) / 2, 0); probeGroup.add(column);
  // 样品台
  const stage = new THREE.Group(); probeGroup.add(stage);
  const stageBase = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.25, 1.6), darkMetal); stageBase.position.y = 0.125; probeGroup.add(stageBase);
  const lift = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1, 16), metal); probeGroup.add(lift);
  const sampleMat = new THREE.MeshStandardMaterial({ color: 0x9fb3c8, metalness: 0.95, roughness: 0.08 });
  const sampleLow = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.18, 0.9), sampleMat); stage.add(sampleLow);
  const sampleHigh = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.18, 0.9), sampleMat); stage.add(sampleHigh);
  const spot = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 16), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  probeGroup.add(spot);
  let cones = null;

  function setProbe(p) {
    const probe = { ...O.DEFAULT_PROBE, ...p };
    const lim = O.heightLimits(probe);
    const range = lim.max - lim.min;
    const mid = (lim.max + lim.min) / 2;
    const scale = Z_SPAN / range;
    const zToY = (zUm) => FOCUS_MID + (zUm - mid) * scale;
    const h = p.h ?? 0;
    const stepUm = p.stepUm || 0;
    // 台阶片：左低右高；测点在 x=0（台阶边缘左侧低面，或 p.onHigh 时在高面）
    const surfY = zToY(h);
    const top = p.onHigh ? surfY : surfY;
    const lowTop = p.onHigh ? surfY - stepUm * scale : surfY;
    const highTop = lowTop + stepUm * scale;
    sampleLow.position.set(p.onHigh ? -0.6 : 0, lowTop - 0.09, 0);
    sampleHigh.visible = stepUm > 0;
    sampleHigh.position.set(p.onHigh ? 0 : 0.6, highTop - 0.09, 0);
    if (stepUm > 0) { sampleHigh.scale.y = 1; }
    lift.scale.y = Math.max(0.05, lowTop - 0.25); lift.position.y = 0.25 + Math.max(0.05, lowTop - 0.25) / 2 - 0.09;
    pinhole.geometry.dispose();
    pinhole.geometry = new THREE.RingGeometry(0.01 + 0.04 * (probe.pinholeAU || 0.5), 0.22, 48);

    if (cones) { probeGroup.remove(cones); cones.geometry.dispose(); }
    const pos = [], col = [];
    let bestL = null, bestI = -1;
    for (const l of CONE_LAMBDAS) {
      const fz = O.focalPlaneZ(probe.glass, l, probe.fdMm);
      const fy = zToY(fz);
      const resp = O.axialResponse(top === surfY ? h - fz : 0, l, probe.na, probe.pinholeAU) * O.sourceSpectrum(l, probe.aging || 0);
      if (resp > bestI) { bestI = resp; bestL = l; }
      const c = O.wavelengthToRGB(l);
      const w = 0.25 + 3.2 * resp; // 被选中的颜色更亮（经辉光放大）
      const nRim = 10;
      for (let k = 0; k < nRim; k++) {
        const a = (k / nRim) * Math.PI * 2 + l * 0.01;
        const rx = Math.cos(a) * 0.33, rz = Math.sin(a) * 0.33;
        // 透镜 → 焦点 → 截止于样品表面
        const endY = Math.max(fy, top);
        const t = (LENS_Y - 0.05 - endY) / (LENS_Y - 0.05 - fy);
        pos.push(rx, LENS_Y - 0.05, rz, rx * (1 - t), endY, rz * (1 - t));
        col.push(c[0] * w * 0.6, c[1] * w * 0.6, c[2] * w * 0.6, c[0] * w, c[1] * w, c[2] * w);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    cones = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    probeGroup.add(cones);
    const c = O.wavelengthToRGB(bestL || 550);
    spot.material.color.setRGB(c[0] * 3, c[1] * 3, c[2] * 3);
    spot.position.set(0, top + 0.01, 0);
    spot.scale.setScalar(0.6 + 1.5 * Math.min(1, bestI));
    return { bestLambda: bestL, inRange: h >= lim.min && h <= lim.max };
  }

  function setMode(mode) {
    prismGroup.visible = mode === 'prism';
    probeGroup.visible = mode === 'probe';
    if (mode === 'prism') { controls.target.set(0.7, 1.1, 0); camera.position.set(1.3, 3.3, 6.8); }
    else { controls.target.set(0, 1.4, 0); camera.position.set(0.6, 3.3, 6.6); }
  }

  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%';
    composer.setSize(w, h);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(container);
  resize();

  let running = true;
  (function loop() {
    if (!running) return;
    requestAnimationFrame(loop);
    controls.update();
    composer.render();
  })();

  setMode('prism');
  setPrism({ incDeg: 60 });
  setProbe({ h: 0 });
  return {
    setMode, setPrism, setProbe,
    pause() { running = false; },
    resume() { if (!running) { running = true; requestAnimationFrame(function loop() { if (!running) return; requestAnimationFrame(loop); controls.update(); composer.render(); }); } },
    dispose() { running = false; renderer.dispose(); },
  };
}
