// 案例二 · 自动驾驶：街景 + 三维汽车 + 车顶激光雷达（渲染壳；计算全部在 core/cases/lidar.js）
// 坐标换算：内核用 x 前 / y 左 / z 上；three.js 用 x 前 / y 上 / z 右，所以 three = (x, z, −y)

import * as Lr from '../core/cases/lidar.js';
import { createStage, glowMat, clear2d } from './stage3d.js';
import { buildCar } from './car-model.js';

const SIDE = `
  <div class="en">AUTONOMOUS DRIVING · LiDAR</div>
  <h3>自动驾驶 · 激光雷达</h3>
  <p>激光雷达每秒向外发射几十万个激光脉冲，按回波时间算出距离，拼成周围世界的三维点云。它要看得远、看得密，还要在雨雪、灰尘、阳光下不“看花眼”。</p>
  <div class="wedge"><b>楔角片在这里：</b>一类经典扫描方案是<b>旋转双楔棱镜（Risley 棱镜）</b>——两片楔形片各自把光束偏折一个小角度 δ = (n−1)α，以不同转速旋转，两个偏折矢量相加，扫出花瓣形、不重复的轨迹，没有机械摆镜。<b>视窗</b>常做成轻微楔形或倾斜安装，防止发射光在窗内反射直接打进接收器。</div>
  <h4>三个动手实验</h4>
  <ul>
    <li><b>扫描头剖视</b>：看两片楔形片怎么转、光怎么折。</li>
    <li><b>双楔扫描</b>：调楔角、玻璃、转速比、积分时间，看视场、中心盲区与覆盖率。</li>
    <li><b>视窗瑕疵</b>：视窗划伤后，近处凭空出现“幽灵点”，远处看不见了。</li>
  </ul>
  <h4>关键数字</h4>
  <div class="facts"><span>波长</span><b>905 nm</b><span>N-BK7 n(905)</span><b>≈ 1.509</b><span>18° 楔角偏折</span><b>≈ 9.2°</b><span>点频</span><b>10 万点/秒</b></div>
  <div class="q"><div class="t">想一想：</div>转速比取 −1 时，轨迹 0.01 秒就闭合重复，积分再久也不会更密；取 −0.913 时为什么越扫越满？这对“看清远处的小目标”意味着什么？</div>`;

const KIND_COLOR = { ground: 0x334155, building: 0x38bdf8, car: 0xfbbf24, ped: 0xf472b6, tree: 0x4ade80, ghost: 0xff2d2d };

export async function mount(container, ui) {
  const S = createStage(container, { bg: 0x05070d, bloom: [0.6, 0.45, 0.6], fov: 42, env: 0.45, exposure: 1.0 });
  const { THREE, scene, camera, controls } = S;
  scene.fog = new THREE.Fog(0x05070d, 30, 110);
  camera.position.set(-7.5, 4.2, 7.5); controls.target.set(1.5, 1.0, 0);
  controls.maxPolarAngle = Math.PI * 0.48; controls.minDistance = 1.2; controls.maxDistance = 60;
  ui.side(SIDE);

  scene.add(new THREE.HemisphereLight(0x8fb6ff, 0x101318, 0.7));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(-10, 18, 8); scene.add(sun);

  // ---------- 道路与街景 ----------
  const T = (x, y, z) => new THREE.Vector3(x, z, -y); // 内核坐标 → three
  const road = new THREE.Mesh(new THREE.PlaneGeometry(220, 14), new THREE.MeshStandardMaterial({ color: 0x15181f, roughness: 0.92, metalness: 0.05 }));
  road.rotation.x = -Math.PI / 2; road.position.set(60, 0, 0); scene.add(road);
  const walk = new THREE.MeshStandardMaterial({ color: 0x272c36, roughness: 0.85 });
  for (const s of [-1, 1]) { const w = new THREE.Mesh(new THREE.BoxGeometry(220, 0.15, 4), walk); w.position.set(60, 0.075, s * 9); scene.add(w); }
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0x0a0d13 })); ground.rotation.x = -Math.PI / 2; ground.position.y = -0.01; scene.add(ground);
  const markMat = new THREE.MeshBasicMaterial({ color: 0xd8dde6 });
  const dash = new THREE.InstancedMesh(new THREE.PlaneGeometry(3, 0.15), markMat, 40);
  for (let i = 0; i < 40; i++) { const m = new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(-20 + i * 6, 0.01, 0); dash.setMatrixAt(i, m); }
  scene.add(dash);
  for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.PlaneGeometry(220, 0.12), markMat); e.rotation.x = -Math.PI / 2; e.position.set(60, 0.01, s * 6.6); scene.add(e); }

  // 楼房：窗户用画布纹理
  const winTex = (() => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 128; const g = c.getContext('2d');
    g.fillStyle = '#0d1320'; g.fillRect(0, 0, 64, 128);
    for (let y = 4; y < 128; y += 10) for (let x = 4; x < 64; x += 10) { const on = Math.random() < 0.35; g.fillStyle = on ? (Math.random() < 0.7 ? '#ffd58a' : '#9fe7ff') : '#162033'; g.fillRect(x, y, 6, 6); }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const street = Lr.makeStreet(3);
  const pedMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.6 });
  const carColors = [0x991b1b, 0x1e3a8a, 0x334155, 0xd4d4d8, 0x065f46];
  let ci = 0;
  const others = [];
  for (const b of street.boxes) {
    const w = b.x1 - b.x0, d = b.y1 - b.y0, h = b.z1 - b.z0;
    const c = T((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2);
    if (b.kind === 'building') {
      const tex = winTex.clone(); tex.needsUpdate = true; tex.repeat.set(Math.max(1, w / 4), Math.max(1, h / 6));
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: 0x1a2232, map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.7, metalness: 0.2 }));
      m.position.copy(c); scene.add(m);
    } else if (b.kind === 'car') {
      const o = buildCar(THREE, { color: carColors[ci++ % carColors.length], lidar: false, detail: 'low' });
      o.car.scale.set(w / 4.7, h / 1.65, d / 1.9); o.car.position.set(c.x, 0, c.z);
      if ((b.y0 + b.y1) / 2 < 0) o.car.rotation.y = 0; else o.car.rotation.y = 0;
      if ((b.y0 + b.y1) / 2 < -3) o.car.rotation.y = 0;
      if ((b.y0 + b.y1) / 2 > 0) o.car.rotation.y = Math.PI; // 对向车道
      scene.add(o.car); others.push(o);
    } else if (b.kind === 'ped') {
      const g = new THREE.Group();
      const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.9, 4, 8), pedMat); torso.position.y = 0.95; g.add(torso);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8), pedMat); head.position.y = 1.62; g.add(head);
      g.position.set(c.x, 0, c.z); scene.add(g);
    } else if (b.kind === 'tree') {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, h, 8), new THREE.MeshStandardMaterial({ color: 0x3f2d1f })); trunk.position.copy(c); scene.add(trunk);
      const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(1.3, 1), new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.9, flatShading: true })); crown.position.set(c.x, h + 0.8, c.z); scene.add(crown);
    }
  }
  // 路灯
  for (let i = 0; i < 8; i++) for (const s of [-1, 1]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 6, 8), new THREE.MeshStandardMaterial({ color: 0x4b5563, metalness: 0.6 })); pole.position.set(i * 16 + (s > 0 ? 8 : 0), 3, s * 7.4); scene.add(pole);
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.08, 0.25), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff1c1, emissiveIntensity: 2, toneMapped: false })); lamp.position.set(pole.position.x, 6, s * 7.0); scene.add(lamp);
  }

  // ---------- 主角：自车 ----------
  const ego = buildCar(THREE, { color: 0x9aa6b8, lidar: true });
  ego.paint.envMapIntensity = 0.5; ego.paint.roughness = 0.32;
  scene.add(ego.car);
  const LIDAR_H = 1.69 + 0.14;
  const lidarPos = new THREE.Vector3(0.55, LIDAR_H, 0);
  S.label(ego.lidarHead, '车顶激光雷达 · 双楔扫描', { offset: [0, 0.45, 0], visible: () => mode !== 'cut' });

  // ---------- 点云 ----------
  const MAXP = 9000;
  const pcGeo = new THREE.BufferGeometry();
  const pcPos = new Float32Array(MAXP * 3), pcCol = new Float32Array(MAXP * 3);
  pcGeo.setAttribute('position', new THREE.BufferAttribute(pcPos, 3));
  pcGeo.setAttribute('color', new THREE.BufferAttribute(pcCol, 3));
  pcGeo.setDrawRange(0, 0);
  const pcMat = new THREE.PointsMaterial({ size: 0.09, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending });
  const cloud = new THREE.Points(pcGeo, pcMat); scene.add(cloud);
  // 当前发射的几束激光
  const beamGroup = new THREE.Group(); scene.add(beamGroup);
  const beamMat = glowMat(THREE, new THREE.Color(1.4, 0.25, 0.2), 0.7);
  const beams = Array.from({ length: 6 }, () => { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 1, 4), beamMat); beamGroup.add(m); return m; });
  // 最远探测距离环
  const rangeRing = new THREE.Mesh(new THREE.RingGeometry(0.98, 1, 160), new THREE.MeshBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0.5, side: THREE.DoubleSide }));
  rangeRing.rotation.x = -Math.PI / 2; rangeRing.position.set(lidarPos.x, 0.03, 0); scene.add(rangeRing);

  // ---------- 扫描头剖视（放大 8 倍的悬浮模型） ----------
  const cut = new THREE.Group(); cut.visible = false; scene.add(cut);
  cut.position.set(0.55, 3.6, 0);
  const cutShell = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 1.5, 48, 1, true), new THREE.MeshPhysicalMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.12, roughness: 0.1, side: THREE.DoubleSide, depthWrite: false }));
  cutShell.rotation.z = Math.PI / 2; cut.add(cutShell);
  const wedgeMat = new THREE.MeshPhysicalMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.55, roughness: 0.04, metalness: 0.1, ior: 1.5, iridescence: 1, emissive: 0x0891b2, emissiveIntensity: 0.6, side: THREE.DoubleSide });
  const makeWedge = (alphaDeg) => {
    // 圆形楔片：厚度沿 y 线性变化，倾角 = 楔角（为了看得见，按真实楔角画）
    const g = new THREE.CylinderGeometry(0.75, 0.75, 0.12, 48, 1);
    const pos = g.attributes.position; const k = Math.tan((alphaDeg * Math.PI) / 180);
    for (let i = 0; i < pos.count; i++) { const y = pos.getY(i), z = pos.getZ(i); if (y > 0) pos.setY(i, y + z * k * 0.5 + 0.75 * k * 0.5); }
    g.computeVertexNormals(); g.rotateZ(Math.PI / 2);
    const holder = new THREE.Group();
    holder.add(new THREE.Mesh(g, wedgeMat));
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.77, 0.03, 8, 48), new THREE.MeshStandardMaterial({ color: 0xd4a24c, metalness: 1, roughness: 0.3 })); rim.rotation.y = Math.PI / 2; holder.add(rim);
    return holder;
  };
  let w1 = makeWedge(18), w2 = makeWedge(18);
  w1.position.x = -0.25; w2.position.x = 0.3; cut.add(w1, w2);
  const emitter = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.25, 0.25), new THREE.MeshStandardMaterial({ color: 0x111827, emissive: 0x7f1d1d, emissiveIntensity: 0.8 })); emitter.position.x = -0.95; cut.add(emitter);
  const cutBeamIn = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.7, 6).rotateZ(Math.PI / 2), beamMat); cutBeamIn.position.x = -0.6; cut.add(cutBeamIn);
  const cutBeamMid = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1, 6), beamMat); cut.add(cutBeamMid);
  const cutBeamOut = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1, 6), beamMat); cut.add(cutBeamOut);
  const cutTrail = []; const trailGeo = new THREE.BufferGeometry(); const trailPos = new Float32Array(600 * 3);
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3)); trailGeo.setDrawRange(0, 0);
  const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: 0xff6b5b, transparent: true, opacity: 0.85 })); cut.add(trail);
  const lw1 = S.label(w1, '楔形片 ①（转速 f₁）', { offset: [0, 1.0, 0], cls: 'hot', visible: () => mode === 'cut' });
  const lw2 = S.label(w2, '楔形片 ②（转速 f₂ = 比值 × f₁）', { offset: [0, -0.95, 0], cls: 'hot', visible: () => mode === 'cut' });
  const lem = S.label(emitter, '905 nm 激光器', { offset: [0, 0.35, 0], visible: () => mode === 'cut' });

  // ---------- 状态 ----------
  const st = { scan: { ...Lr.DEFAULT_SCAN }, T: 0.1, grade: 0, mode: 'cut', reveal: 0, pts: [], seed: 1 };
  let mode = 'cut';
  const turbo = (t) => { const c = new THREE.Color(); c.setHSL(0.66 - 0.66 * Math.min(1, t), 0.95, 0.55); return c; };
  function rebuildCloud() {
    st.pts = Lr.pointCloud(street, st.scan, { T: st.T, h: LIDAR_H, grade: st.grade, maxPts: MAXP, seed: st.seed++ });
    st.pts.forEach((p, i) => {
      const v = T(p.x + lidarPos.x, p.y, p.z);
      pcPos[i * 3] = v.x; pcPos[i * 3 + 1] = v.y; pcPos[i * 3 + 2] = v.z;
      const c = p.kind === 'ghost' ? new THREE.Color(KIND_COLOR.ghost).multiplyScalar(1.6) : colorMode === 'kind' ? new THREE.Color(KIND_COLOR[p.kind]) : turbo(p.r / 60);
      pcCol[i * 3] = c.r; pcCol[i * 3 + 1] = c.g; pcCol[i * 3 + 2] = c.b;
    });
    pcGeo.attributes.position.needsUpdate = true; pcGeo.attributes.color.needsUpdate = true;
    st.reveal = 0;
    const w = Lr.windowEffect(st.grade);
    rangeRing.scale.setScalar(Math.min(w.rMax, 90));
  }
  let colorMode = 'range';

  // ---------- 帧更新 ----------
  let phase = 0;
  S.onFrame((dt, t, dtR) => {
    // 点云逐步“扫出来”：每秒揭示约 1/0.8 的点，循环
    st.reveal = Math.min(st.pts.length, st.reveal + st.pts.length * dtR * 1.1);
    if (st.reveal >= st.pts.length && st.pts.length) st.reveal = st.pts.length;
    pcGeo.setDrawRange(0, Math.floor(st.reveal));
    // 当前光束：取最近揭示的几个点
    const n = Math.floor(st.reveal);
    beams.forEach((b, k) => {
      const p = st.pts[(n - 1 - k * 7 + st.pts.length) % Math.max(1, st.pts.length)];
      if (!p || mode === 'cut') { b.visible = false; return; }
      const end = T(p.x + lidarPos.x, p.y, p.z);
      const mid = lidarPos.clone().add(end).multiplyScalar(0.5);
      const len = lidarPos.distanceTo(end);
      b.visible = true; b.position.copy(mid); b.scale.set(1, len, 1);
      b.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(lidarPos).normalize());
    });
    beamMat.opacity = 0.35 + 0.35 * Math.sin(t * 20);
    ego.wheels.forEach((w) => { w.rotation.z -= dt * 0.0; });
    // 剖视：两片楔形片按真实转速比旋转（放慢 200 倍便于观察）
    if (cut.visible) {
      phase += dtR * 0.5;
      const p = Lr.scanParams(st.scan);
      const a1 = 2 * Math.PI * phase, a2 = 2 * Math.PI * phase * st.scan.ratio;
      w1.rotation.x = a1; w2.rotation.x = a2;
      // 光路：入射沿 +x；第一片后偏折 d1，第二片后再加 d2（角度放大 2 倍便于看清）
      const k = 2 * Math.PI / 180;
      const d1 = new THREE.Vector3(1, p.d1 * k * Math.sin(a1), p.d1 * k * Math.cos(a1)).normalize();
      const s1 = w1.position.clone(), e1 = w2.position.clone().setY(s1.y + d1.y / d1.x * 0.55).setZ(s1.z + d1.z / d1.x * 0.55);
      setBeam(cutBeamMid, s1, e1);
      const dirOut = new THREE.Vector3(1, p.d1 * k * Math.sin(a1) + p.d2 * k * Math.sin(a2), p.d1 * k * Math.cos(a1) + p.d2 * k * Math.cos(a2)).normalize();
      const e2 = e1.clone().addScaledVector(dirOut, 2.4);
      setBeam(cutBeamOut, e1, e2);
      cutTrail.push(e2.clone()); if (cutTrail.length > 600) cutTrail.shift();
      cutTrail.forEach((q, i) => { trailPos[i * 3] = q.x; trailPos[i * 3 + 1] = q.y; trailPos[i * 3 + 2] = q.z; });
      trailGeo.setDrawRange(0, cutTrail.length); trailGeo.attributes.position.needsUpdate = true;
    }
  });
  function setBeam(m, a, b) { const len = a.distanceTo(b); m.position.copy(a).add(b).multiplyScalar(0.5); m.scale.set(1, len, 1); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); }

  // ---------- 仪器窗：扫描花样 / 视窗与距离直方图 ----------
  function drawScan() {
    const c = ui.inst.fit(); const g = clear2d(c); const W = c.width, H = c.height;
    const p = Lr.scanParams(st.scan); const R = p.d1 + p.d2;
    const sz = Math.min(H - 20, W * 0.58), cx = 10 + sz / 2, cy = H / 2, k = (sz / 2 - 6) / Math.max(1, R);
    g.strokeStyle = 'rgba(94,234,212,.35)'; g.beginPath(); g.arc(cx, cy, R * k, 0, 7); g.stroke();
    if (p.holeDeg > 0.01) { g.strokeStyle = 'rgba(248,113,113,.6)'; g.setLineDash([4, 3]); g.beginPath(); g.arc(cx, cy, (p.holeDeg / 2) * k, 0, 7); g.stroke(); g.setLineDash([]); }
    const pts = Lr.scanPoints(st.scan, st.T, 120000);
    g.fillStyle = 'rgba(255,107,91,.55)';
    const stp = Math.max(1, Math.floor(pts.length / 2 / 40000));
    for (let i = 0; i < pts.length; i += 2 * stp) g.fillRect(cx + pts[i] * k, cy - pts[i + 1] * k, 1.2, 1.2);
    // 右侧：覆盖率随时间
    const px = 20 + sz, pw = W - px - 14, ph = H - 60, py = 30;
    g.fillStyle = '#9aa8bd'; g.font = `${Math.round(H / 22)}px system-ui`; g.fillText('视场覆盖率 vs 积分时间', px, 20);
    g.strokeStyle = 'rgba(148,163,184,.25)'; g.strokeRect(px, py, pw, ph);
    const ts = [0.01, 0.02, 0.05, 0.1, 0.2, 0.3, 0.5, 0.7, 1.0];
    const cov = ts.map((t) => Lr.coverage(st.scan, t, 0.5).frac);
    const X = (t) => px + (Math.log10(t / 0.01) / 2) * pw, Y = (f) => py + ph * (1 - f);
    g.strokeStyle = '#5eead4'; g.lineWidth = 2; g.beginPath(); ts.forEach((t, i) => (i ? g.lineTo(X(t), Y(cov[i])) : g.moveTo(X(t), Y(cov[i])))); g.stroke();
    g.fillStyle = '#fbbf24'; g.beginPath(); g.arc(X(Math.max(0.01, st.T)), Y(Lr.coverage(st.scan, st.T, 0.5).frac), 4, 0, 7); g.fill();
    g.fillStyle = '#6b7a90'; g.font = `${Math.round(H / 26)}px ui-monospace,monospace`;
    for (const t of [0.01, 0.1, 1]) g.fillText(t + 's', X(t) - 10, py + ph + 14);
    g.fillText('100%', px + 2, py + 12); g.fillText('0', px + 2, py + ph - 3);
  }
  function drawWindow() {
    const c = ui.inst.fit(); const g = clear2d(c); const W = c.width, H = c.height;
    const w = Lr.windowEffect(st.grade);
    // 左：视窗特写（划痕数量随等级增加）
    const R = Math.min(H * 0.4, W * 0.2), cx = R + 20, cy = H / 2;
    const grd = g.createRadialGradient(cx - R * 0.3, cy - R * 0.3, 0, cx, cy, R); grd.addColorStop(0, '#16324a'); grd.addColorStop(1, '#050b14');
    g.fillStyle = grd; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill();
    g.strokeStyle = '#94a3b8'; g.lineWidth = 2; g.stroke();
    let s = 7; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const n = Math.round(st.grade * 40);
    for (let i = 0; i < n; i++) { const a = rnd() * 6.28, r = rnd() * R * 0.9, L = 6 + rnd() * R * 0.6, b = rnd() * 6.28; const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r; g.strokeStyle = `rgba(230,240,255,${0.25 + rnd() * 0.5})`; g.lineWidth = 0.6 + rnd() * 1.4; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(b) * L, y + Math.sin(b) * L); g.stroke(); }
    for (let i = 0; i < n * 2; i++) { const a = rnd() * 6.28, r = rnd() * R * 0.9; g.fillStyle = 'rgba(200,180,140,.5)'; g.fillRect(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 2, 2); }
    g.fillStyle = '#9aa8bd'; g.font = `${Math.round(H / 22)}px system-ui`; g.fillText('视窗特写', cx - R, cy + R + 16);
    // 右：回波距离直方图（对数距离轴）
    const px = cx + R + 30, pw = W - px - 14, ph = H - 60, py = 28;
    g.fillText('点云距离分布（红 = 幽灵点）', px, 18);
    g.strokeStyle = 'rgba(148,163,184,.25)'; g.strokeRect(px, py, pw, ph);
    const bins = 40, hist = new Array(bins).fill(0), ghost = new Array(bins).fill(0);
    const X = (r) => Math.max(0, Math.min(bins - 1, Math.floor((Math.log10(Math.max(0.2, r) / 0.2) / Math.log10(1000)) * bins)));
    for (const p of st.pts) { const b = X(p.r); (p.kind === 'ghost' ? ghost : hist)[b]++; }
    const mx = Math.max(1, ...hist.map((v, i) => v + ghost[i]));
    for (let i = 0; i < bins; i++) {
      const x = px + (i / bins) * pw, bw = pw / bins - 1;
      const h1 = (hist[i] / mx) * ph, h2 = (ghost[i] / mx) * ph;
      g.fillStyle = '#38bdf8'; g.fillRect(x, py + ph - h1, bw, h1);
      g.fillStyle = '#ff3b3b'; g.fillRect(x, py + ph - h1 - h2, bw, h2);
    }
    g.fillStyle = '#6b7a90'; g.font = `${Math.round(H / 26)}px ui-monospace,monospace`;
    for (const r of [0.2, 1, 10, 100]) g.fillText(r + 'm', px + (Math.log10(r / 0.2) / 3) * pw - 8, py + ph + 14);
    const xr = px + (Math.log10(w.rMax / 0.2) / 3) * pw; g.strokeStyle = '#fbbf24'; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(xr, py); g.lineTo(xr, py + ph); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#fbbf24'; g.fillText(`最远 ${w.rMax.toFixed(0)} m`, Math.min(xr + 4, W - 90), py + 14);
  }

  // ---------- 模式 ----------
  function setCut(on) {
    cut.visible = on; cloud.visible = !on; rangeRing.visible = !on;
    if (on) S.flyTo([-3.4, 5.4, 6.4], [0.75, 3.4, 0], 1.4); else S.flyTo([-7.5, 4.2, 7.5], [4, 1.0, 0], 1.4);
  }
  function modeCut() {
    mode = 'cut'; setCut(true); ui.inst.hide();
    ui.task(`<div class="crumb">案例二 · 扫描头剖视</div><h3>两片楔形片如何扫出花瓣</h3><p>车顶上方悬浮的是放大 8 倍的扫描头：激光从左侧射入，第一片楔形片把光偏折 δ₁，第二片再偏折 δ₂。两片以不同转速旋转（这里放慢了约 200 倍），出射光的落点画出红色轨迹。偏折角为看清放大了 2 倍。</p>`);
    const el = ui.controls(`<div class="ctl"><label>转速比 f₂ / f₁ <b id="rv"></b></label><input type="range" id="r" min="-1.5" max="1.5" step="0.001" value="${st.scan.ratio}"></div>
      <div class="seg"><button data-r="-1">−1（反向等速）</button><button data-r="-0.913">−0.913</button><button data-r="0.5">0.5（同向）</button><button data-r="1">1（同速）</button></div>
      <div class="readout" id="ro"></div>
      <p class="muted">比值 = 1：两片像一片厚楔，光束只在一个圆上转；比值 = −1：轨迹是一条过中心的直线来回扫（再转一下整条线）；其他比值：花瓣。</p>`);
    const upd = () => {
      el.querySelector('#rv').textContent = (+st.scan.ratio).toFixed(3);
      const p = Lr.scanParams(st.scan); const rp = Lr.repeatPeriod(st.scan.f1, st.scan.ratio);
      el.querySelector('#ro').innerHTML = `<div class="ro"><small>单片偏折 δ</small><b>${p.d1.toFixed(2)}°</b></div><div class="ro"><small>视场（全角）</small><b>${p.fovDeg.toFixed(1)}°</b></div><div class="ro"><small>轨迹重复周期</small><b>${rp == null ? '> 10 s' : rp < 1 ? (rp * 1000).toFixed(0) + ' ms' : rp.toFixed(2) + ' s'}</b></div><div class="ro"><small>转速 f₁</small><b>${st.scan.f1} 转/秒</b></div>`;
      cutTrail.length = 0;
      ui.setContext({ mode: '扫描头剖视', task: '理解 Risley 双楔棱镜扫描原理', extra: { 转速比: st.scan.ratio, 偏折角: +p.d1.toFixed(2) } });
    };
    el.querySelector('#r').oninput = (e) => { st.scan.ratio = +e.target.value; upd(); };
    el.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => { st.scan.ratio = +b.dataset.r; el.querySelector('#r').value = st.scan.ratio; upd(); ui.log('car_cut_ratio', { ratio: st.scan.ratio }); }; });
    upd();
  }
  function modeScan() {
    mode = 'scan'; setCut(false);
    ui.task(`<div class="crumb">案例二 · 双楔扫描</div><h3>视场、盲区与覆盖率</h3><p>偏折角 δ = (n − 1)α：换高折射率玻璃或加大楔角，视场变大。两片楔角不同时，中心会出现<b>盲区</b>（半径 = δ₁ − δ₂）。积分时间越长、轨迹越不重复，视场覆盖越满——远处的小目标才不会从扫描线的缝里漏掉。</p>`);
    ui.inst.show('扫描花样 · 覆盖率', '红点 = 激光落点（角度空间）');
    const el = ui.controls(`<div class="ctl"><label>楔角 α₁ <b id="a1v"></b></label><input type="range" id="a1" min="5" max="25" step="0.5" value="${st.scan.alpha1}"></div>
      <div class="ctl"><label>楔角 α₂ <b id="a2v"></b></label><input type="range" id="a2" min="5" max="25" step="0.5" value="${st.scan.alpha2}"></div>
      <div class="ctl"><label>楔片玻璃</label><div class="seg" id="gl"><button data-g="N-BK7">N-BK7</button><button data-g="N-SF11">N-SF11（高折射率）</button><button data-g="F-SILICA">熔融石英</button></div></div>
      <div class="ctl"><label>转速比 f₂ / f₁ <b id="rv"></b></label><input type="range" id="r" min="-1.5" max="1.5" step="0.001" value="${st.scan.ratio}"></div>
      <div class="ctl"><label>积分时间 <b id="tv"></b></label><input type="range" id="t" min="0.02" max="1" step="0.01" value="${st.T}"></div>
      <div class="ctl"><label>点云着色</label><div class="seg" id="cm"><button data-c="range">按距离</button><button data-c="kind">按物体类别</button></div></div>
      <div class="readout" id="ro"></div>`);
    const upd = (rebuild = true) => {
      el.querySelector('#a1v').textContent = st.scan.alpha1 + '°'; el.querySelector('#a2v').textContent = st.scan.alpha2 + '°';
      el.querySelector('#rv').textContent = (+st.scan.ratio).toFixed(3); el.querySelector('#tv').textContent = st.T.toFixed(2) + ' s';
      el.querySelectorAll('#gl button').forEach((b) => b.classList.toggle('on', b.dataset.g === st.scan.glass));
      el.querySelectorAll('#cm button').forEach((b) => b.classList.toggle('on', b.dataset.c === colorMode));
      const p = Lr.scanParams(st.scan), cov = Lr.coverage(st.scan, st.T, 0.5), rp = Lr.repeatPeriod(st.scan.f1, st.scan.ratio);
      el.querySelector('#ro').innerHTML = `<div class="ro"><small>视场（全角）</small><b>${p.fovDeg.toFixed(1)}°</b></div><div class="ro ${p.holeDeg > 0.5 ? 'warn' : 'good'}"><small>中心盲区（全角）</small><b>${p.holeDeg.toFixed(1)}°</b></div>
        <div class="ro"><small>视场覆盖率</small><b>${(cov.frac * 100).toFixed(1)}%</b></div><div class="ro"><small>重复周期</small><b>${rp == null ? '> 10 s' : rp < 1 ? (rp * 1000).toFixed(0) + ' ms' : rp.toFixed(2) + ' s'}</b></div>`;
      ui.setContext({ mode: '双楔扫描', task: '调节楔角、玻璃、转速比与积分时间，分析视场、盲区与覆盖率', extra: { ...st.scan, T: st.T, 覆盖率: +cov.frac.toFixed(3) } });
      drawScan(); if (rebuild) rebuildCloud();
    };
    const bind = (id, key, obj = st.scan) => { el.querySelector('#' + id).oninput = (e) => { obj[key] = +e.target.value; upd(); }; el.querySelector('#' + id).onchange = () => ui.log('car_scan', { ...st.scan, T: st.T }); };
    bind('a1', 'alpha1'); bind('a2', 'alpha2'); bind('r', 'ratio'); bind('t', 'T', st);
    el.querySelectorAll('#gl button').forEach((b) => { b.onclick = () => { st.scan.glass = b.dataset.g; upd(); }; });
    el.querySelectorAll('#cm button').forEach((b) => { b.onclick = () => { colorMode = b.dataset.c; upd(); }; });
    ui.inst.onResize = drawScan; upd();
  }
  function modeWin() {
    mode = 'win'; setCut(false);
    ui.task(`<div class="crumb">案例二 · 视窗瑕疵</div><h3>划伤的视窗会“看见鬼”</h3><p>视窗上的划痕和污渍把一部分发射光直接散射回接收器，接收器以为“前方几十厘米有东西”——这就是<b>幽灵点</b>（红色）。同时透过率下降，回波变弱，<b>最远探测距离</b>（地面上的环）缩短。对自动驾驶，前者可能导致急刹，后者可能导致看不见远处的行人。</p>`);
    ui.inst.show('视窗 · 回波距离分布', '对数距离轴');
    const el = ui.controls(`<div class="ctl"><label>视窗划伤等级 <b id="gv"></b></label><input type="range" id="g" min="0" max="1" step="0.01" value="${st.grade}"></div>
      <div class="readout" id="ro"></div>
      <div class="q"><div class="t"><b>和前三幕的关系</b></div><p class="muted" style="font-size:13px">车规视窗与楔形片同样要做表面瑕疵检测：散射是 “划痕面积 × 位置（光斑覆盖处）” 的函数——这正是第二幕分区判级、第三幕按漏检代价签发的道理。</p></div>`);
    const upd = () => {
      el.querySelector('#gv').textContent = st.grade.toFixed(2);
      const w = Lr.windowEffect(st.grade);
      rebuildCloud();
      const ng = st.pts.filter((p) => p.kind === 'ghost').length;
      el.querySelector('#ro').innerHTML = `<div class="ro ${w.scatter > 0.05 ? 'bad' : w.scatter > 0.02 ? 'warn' : 'good'}"><small>散射损失</small><b>${(w.scatter * 100).toFixed(1)}%</b></div><div class="ro"><small>单程透过率</small><b>${(w.T * 100).toFixed(1)}%</b></div>
        <div class="ro ${w.rMax < 170 ? 'warn' : 'good'}"><small>最远探测距离</small><b>${w.rMax.toFixed(0)} m</b></div><div class="ro ${ng ? 'bad' : 'good'}"><small>幽灵点</small><b>${ng} 个（${(w.ghostRate * 100).toFixed(1)}%）</b></div>`;
      ui.setContext({ mode: '视窗瑕疵', task: '分析激光雷达视窗划伤对探测距离和幽灵点的影响', extra: { 划伤等级: st.grade, 散射: +w.scatter.toFixed(3), 最远距离m: +w.rMax.toFixed(0), 幽灵点: ng } });
      drawWindow();
    };
    el.querySelector('#g').oninput = (e) => { st.grade = +e.target.value; upd(); };
    el.querySelector('#g').onchange = () => { ui.log('car_window', { grade: st.grade }); if (st.grade > 0.5) ui.sfx.bad(); };
    ui.inst.onResize = drawWindow; upd();
    S.flyTo([-6.5, 3.8, 6.2], [3, 1.2, 0], 1.4);
  }

  rebuildCloud();
  ui.modes([{ key: 'cut', label: '① 扫描头剖视' }, { key: 'scan', label: '② 双楔扫描' }, { key: 'win', label: '③ 视窗瑕疵' }],
    (k) => ({ cut: modeCut, scan: modeScan, win: modeWin }[k])());

  return { stage: S, dispose() { lw1.el.remove(); lw2.el.remove(); lem.el.remove(); S.dispose(); } };
}
