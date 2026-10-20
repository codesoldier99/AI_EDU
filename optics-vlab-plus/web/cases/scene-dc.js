// 案例一 · AI 算力中心：机房 → 交换机 → 800G 光模块（渲染壳；计算全部在 core/cases/dc.js）

import * as D from '../core/cases/dc.js';
import { createStage, glowMat, clear2d } from './stage3d.js';

const SIDE = `
  <div class="en">AI COMPUTE CENTER · 800G OPTICS</div>
  <h3>AI 算力中心 · 光模块</h3>
  <p>万卡集群里，GPU 之间的数据靠光模块传输：一只 800G 模块有 8 路激光，每路每秒传 1000 亿比特。一个集群要用几万只，任何一路误码超标，整条训练链路都可能要重跑。</p>
  <div class="wedge"><b>楔角片在这里：</b>激光器怕回光。光隔离器用两片<b>双折射晶体楔形片</b>夹一片法拉第旋光片，光只能单向通过；激光器窗口、光纤阵列端面也都做成小角度斜面，把反射光“引开”。它们的表面瑕疵会散射，变成插损和回光噪声。</div>
  <h4>三个动手实验</h4>
  <ul>
    <li><b>拆解</b>：光模块里每个零件做什么，楔角片在哪。</li>
    <li><b>耦合对准</b>：激光要对进 9 µm 的纤芯。盲扫、爬山、AI 模型，谁更快、谁更准？</li>
    <li><b>端面判定</b>：按 IEC 61300-3-35 分区规则判光纤端面：合格、清洁后复检，还是报废？</li>
    <li><b>链路眼图</b>：对准误差和端面瑕疵如何一路传到 PAM4 眼图与误码率。</li>
  </ul>
  <h4>关键数字</h4>
  <div class="facts"><span>单模光纤模场直径</span><b>≈ 9.2 µm @1310 nm</b><span>偏 1 µm 的损耗</span><b>≈ 0.2 dB</b><span>每路速率</span><b>100 Gb/s PAM4</b><span>FEC 前误码门限</span><b>2.4 × 10⁻⁴</b></div>
  <div class="q"><div class="t">想一想：</div>端面上同样大小的一粒灰，落在纤芯上和落在包层上，后果为什么差几百倍？这和第二幕“分区判级”是不是同一个道理？</div>`;

export async function mount(container, ui) {
  const S = createStage(container, { bg: 0x03050b, bloom: [0.65, 0.45, 0.55], fov: 45, env: 0.35 });
  const { THREE, scene, camera, controls } = S;
  scene.fog = new THREE.Fog(0x03050b, 18, 60);
  camera.position.set(14, 9, 18); controls.target.set(0, 1.2, 0);
  controls.maxPolarAngle = Math.PI * 0.49; controls.minDistance = 0.4; controls.maxDistance = 45;
  ui.side(SIDE);

  scene.add(new THREE.AmbientLight(0x4466aa, 0.5));
  const dl = new THREE.DirectionalLight(0xbfd8ff, 1.2); dl.position.set(8, 14, 6); scene.add(dl);

  // ---------- 机房：架空地板、机柜阵列、冷通道封闭 ----------
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: 0x0b1220, metalness: 0.6, roughness: 0.35 }));
  floor.rotation.x = -Math.PI / 2; scene.add(floor);
  const grid = new THREE.GridHelper(80, 133, 0x1d3a52, 0x0f1d2c); grid.position.y = 0.002; scene.add(grid);

  const ROWS = [-6, -2.2, 2.2, 6], PER = 12, RW = 0.62, RH = 2.1, RD = 1.1;
  const rackGeo = new THREE.BoxGeometry(RW, RH, RD);
  const rackMat = new THREE.MeshStandardMaterial({ color: 0x151c2a, metalness: 0.8, roughness: 0.35 });
  const racks = new THREE.InstancedMesh(rackGeo, rackMat, ROWS.length * PER);
  const ledGeo = new THREE.PlaneGeometry(0.46, 0.035);
  const ledMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const LEDS_PER = 14;
  const leds = new THREE.InstancedMesh(ledGeo, ledMat, ROWS.length * PER * LEDS_PER);
  const m4 = new THREE.Matrix4(); const col = new THREE.Color();
  let ri = 0, li = 0;
  const ledInfo = [];
  ROWS.forEach((z, r) => {
    const face = r % 2 === 0 ? 1 : -1; // 两两面对面形成冷通道
    for (let i = 0; i < PER; i++) {
      const x = (i - PER / 2 + 0.5) * (RW + 0.04);
      m4.makeTranslation(x, RH / 2, z); racks.setMatrixAt(ri++, m4);
      for (let k = 0; k < LEDS_PER; k++) {
        const y = 0.25 + k * 0.125;
        const m = new THREE.Matrix4().makeRotationY(face > 0 ? 0 : Math.PI).setPosition(x, y, z + face * (RD / 2 + 0.002));
        leds.setMatrixAt(li, m);
        ledInfo.push({ hue: Math.random() < 0.82 ? 0.47 : Math.random() < 0.6 ? 0.58 : 0.08, ph: Math.random() * 10, sp: 0.5 + Math.random() * 3 });
        leds.setColorAt(li, col.setHSL(ledInfo[li].hue, 0.9, 0.55)); li++;
      }
    }
  });
  scene.add(racks, leds);
  // 冷通道顶部与端门的玻璃
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x88ccff, transparent: true, opacity: 0.08, roughness: 0.05, metalness: 0, side: THREE.DoubleSide, depthWrite: false });
  for (const zc of [-4.1, 4.1]) {
    const top = new THREE.Mesh(new THREE.PlaneGeometry(PER * (RW + 0.04), 2.6), glass); top.rotation.x = -Math.PI / 2; top.position.set(0, RH + 0.02, zc); scene.add(top);
  }

  // ---------- 头顶光纤桥架与光脉冲 ----------
  const trayMat = new THREE.MeshStandardMaterial({ color: 0x6b5a1e, metalness: 0.5, roughness: 0.7 });
  const pulseMats = [];
  const fiberShader = (color, speed) => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(color) }, uSpeed: { value: speed }, uErr: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `uniform float uTime, uSpeed, uErr; uniform vec3 uColor; varying vec2 vUv;
      void main(){ float s=fract(vUv.x*14.-uTime*uSpeed); float pulse=smoothstep(.0,.06,s)*smoothstep(.22,.06,s);
        vec3 c=mix(uColor, vec3(1.,.25,.2), uErr*step(.5,fract(uTime*3.)));
        gl_FragColor=vec4(c*(0.06+pulse*1.4), 0.12+pulse*.8); }`,
  });
  const runs = [];
  ROWS.forEach((z) => runs.push([[-8.5, 3.0, z], [8.5, 3.0, z]]));
  runs.push([[0, 3.0, -7], [0, 3.0, 7]], [[-8.5, 3.0, -6], [-8.5, 3.0, 6]], [[8.5, 3.0, -6], [8.5, 3.0, 6]]);
  runs.forEach(([a, b], i) => {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), len = A.distanceTo(B);
    const tray = new THREE.Mesh(new THREE.BoxGeometry(len, 0.08, 0.36), trayMat);
    tray.position.copy(A).add(B).multiplyScalar(0.5); tray.lookAt(B); tray.rotateY(Math.PI / 2); scene.add(tray);
    for (let f = 0; f < 3; f++) {
      const off = new THREE.Vector3(0, 0.07, (f - 1) * 0.1).applyQuaternion(tray.quaternion);
      const curve = new THREE.LineCurve3(A.clone().add(off), B.clone().add(off));
      const mat = fiberShader(f === 1 ? 0xf472b6 : 0x5eead4, 0.35 + ((i * 3 + f) % 5) * 0.12);
      pulseMats.push(mat);
      scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.012, 6, false), mat));
    }
  });
  // 桥架到机柜顶的垂直跳线
  ROWS.forEach((z) => { for (let i = 0; i < PER; i += 3) { const x = (i - PER / 2 + 0.5) * (RW + 0.04); const mat = fiberShader(0x38bdf8, 0.6); pulseMats.push(mat); scene.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(new THREE.Vector3(x, RH, z), new THREE.Vector3(x, 3.0, z)), 8, 0.01, 6, false), mat)); } });

  // ---------- 核心交换机（高亮机柜）与光模块 ----------
  const swX = (6 - PER / 2 + 0.5) * (RW + 0.04), swZ = ROWS[1];
  const swFront = swZ - (RD / 2 + 0.01); // 第二排面向 −z
  const halo = new THREE.Mesh(new THREE.BoxGeometry(RW + 0.06, RH + 0.06, RD + 0.06), new THREE.MeshBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false }));
  const haloEdge = new THREE.LineSegments(new THREE.EdgesGeometry(halo.geometry), new THREE.LineBasicMaterial({ color: 0x5eead4 })); halo.add(haloEdge);
  halo.position.set(swX, RH / 2, swZ); scene.add(halo);
  // 交换机面板上的一排端口
  const portMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, metalness: 0.9, roughness: 0.3 });
  for (let k = 0; k < 16; k++) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.012, 0.01), portMat);
    p.position.set(swX - 0.22 + (k % 8) * 0.062, 1.42 + Math.floor(k / 8) * 0.03, swFront - 0.004); scene.add(p);
  }
  const swLabel = S.label(halo, 'Spine 交换机 · 64 × 800G<br><small>双击查看光模块</small>', { offset: [0, RH / 2 + 0.15, 0] });

  // 光模块（QSFP-DD 800G），按真实比例放大 6 倍便于观察：外壳 18 × 8.5 × 89 mm
  const MOD = new THREE.Group();
  const K = 0.012; // 1 mm → 0.012 场景单位（特写时的放大比例；插在机柜上时整体缩小到 1/5）
  const modBase = new THREE.Vector3(swX - 0.22 + 3 * 0.062, 1.42, swFront - 0.004);
  MOD.position.copy(modBase); MOD.rotation.y = Math.PI; scene.add(MOD); // 模块沿 −z 方向插在面板上
  const metal = new THREE.MeshStandardMaterial({ color: 0xb8c4d6, metalness: 1, roughness: 0.28 });
  const parts = {};
  const mk = (key, geo, mat, pos, explode, label) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(...pos); MOD.add(m);
    parts[key] = { mesh: m, home: m.position.clone(), out: new THREE.Vector3(...pos).add(new THREE.Vector3(...explode).multiplyScalar(2.2)), label };
    return m;
  };
  const L = 89 * K, W = 18 * K, H = 8.5 * K;
  mk('top', new THREE.BoxGeometry(W, H * 0.18, L), metal, [0, H * 0.41, L / 2], [0, 0.16, 0], '外壳（散热）');
  mk('bottom', new THREE.BoxGeometry(W, H * 0.18, L), metal, [0, -H * 0.41, L / 2], [0, -0.12, 0], '');
  mk('pcb', new THREE.BoxGeometry(W * 0.86, H * 0.08, L * 0.8), new THREE.MeshStandardMaterial({ color: 0x0f5132, metalness: 0.2, roughness: 0.6 }), [0, -H * 0.12, L * 0.42], [0, -0.05, 0], 'PCB 电路板');
  mk('dsp', new THREE.BoxGeometry(W * 0.42, H * 0.12, W * 0.42), new THREE.MeshStandardMaterial({ color: 0x111111, metalness: 0.5, roughness: 0.3 }), [0, -H * 0.02, L * 0.62], [0, 0.04, 0], 'DSP 芯片（PAM4 编解码、均衡）');
  const laserMat = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff5533, emissiveIntensity: 2.2 });
  for (let k = 0; k < 8; k++) mk('laser' + k, new THREE.BoxGeometry(W * 0.07, H * 0.12, W * 0.12), laserMat, [(k - 3.5) * W * 0.1, -H * 0.02, L * 0.38], [0, 0.03, 0.02], k === 0 ? '8 路激光器（EML）' : '');
  const lensMat = new THREE.MeshPhysicalMaterial({ color: 0xdff6ff, transmission: 1, roughness: 0.02, thickness: 0.01, ior: 1.5 });
  for (let k = 0; k < 8; k++) mk('lens' + k, new THREE.SphereGeometry(W * 0.035, 16, 12), lensMat, [(k - 3.5) * W * 0.1, -H * 0.02, L * 0.3], [0, 0.03, 0.06], k === 0 ? '准直透镜阵列' : '');
  const wedgeMat = new THREE.MeshPhysicalMaterial({ color: 0xf0abfc, emissive: 0xc026d3, emissiveIntensity: 0.7, transmission: 0.6, roughness: 0.05, thickness: 0.02, ior: 2.2, iridescence: 1 });
  // 截面：x 方向是厚度（旋转后沿光轴），底厚顶薄——真正的楔形片
  const wedgeShape = new THREE.Shape([new THREE.Vector2(-0.5, -0.5), new THREE.Vector2(0.5, -0.5), new THREE.Vector2(0.1, 0.5), new THREE.Vector2(-0.5, 0.5)]);
  const wedgeGeo = new THREE.ExtrudeGeometry(wedgeShape, { depth: 1, bevelEnabled: false }); wedgeGeo.translate(0, 0, -0.5); wedgeGeo.rotateY(Math.PI / 2);
  const wsz = W * 0.8;
  const w1 = mk('wedge1', wedgeGeo, wedgeMat, [0, -H * 0.02, L * 0.24], [0, 0.07, 0.12], '光隔离器 · 双折射楔形片 ①（YVO₄）'); w1.scale.set(wsz * 0.9, H * 0.6, wsz * 0.3);
  mk('garnet', new THREE.CylinderGeometry(W * 0.3, W * 0.3, W * 0.06, 32).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x7c2d12, emissive: 0x9a3412, emissiveIntensity: 0.6, metalness: 0.3, roughness: 0.3 }), [0, -H * 0.02, L * 0.215], [0, 0.07, 0.17], '法拉第旋光片 + 磁环');
  const w2 = mk('wedge2', wedgeGeo, wedgeMat, [0, -H * 0.02, L * 0.19], [0, 0.07, 0.22], '双折射楔形片 ②（与 ① 光轴差 45°）'); w2.scale.set(wsz * 0.9, H * 0.6, wsz * 0.3); w2.rotation.z = Math.PI;
  mk('fa', new THREE.BoxGeometry(W * 0.86, H * 0.24, W * 0.3), new THREE.MeshPhysicalMaterial({ color: 0xe0f2fe, transmission: 0.8, roughness: 0.05, thickness: 0.02 }), [0, -H * 0.02, L * 0.12], [0, 0.04, 0.3], '光纤阵列（端面 8° 斜抛，防回光）');
  mk('mpo', new THREE.BoxGeometry(W * 0.7, H * 0.5, L * 0.12), new THREE.MeshStandardMaterial({ color: 0x1e3a8a, metalness: 0.2, roughness: 0.5 }), [0, 0, -L * 0.02], [0, 0, 0.4], 'MPO 光口');
  // 8 路光束
  const beamMat = glowMat(THREE, new THREE.Color(1.6, 0.35, 0.25), 0.9);
  const beams = new THREE.Group(); MOD.add(beams);
  for (let k = 0; k < 8; k++) {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(W * 0.008, W * 0.008, L * 0.27, 6).rotateX(Math.PI / 2), beamMat);
    b.position.set((k - 3.5) * W * 0.1, -H * 0.02, L * 0.245); beams.add(b);
  }
  // 拆解时的标签（只在拆开后显示）
  let exploded = 0, explodeT = 0, focus = 0, focusT = 0;
  const aisleZ = (ROWS[0] + RD / 2 + swFront) / 2; // 冷通道中线
  const focusPos = new THREE.Vector3(swX, 1.45, aisleZ + L / 2);
  const partLabels = Object.values(parts).filter((p) => p.label).map((p) => S.label(p.mesh, p.label, { cls: p.label.includes('楔形') ? 'hot' : '', visible: () => explodeT > 0.85 && focusT > 0.9 }));

  // ---------- 帧更新：LED 闪烁、光脉冲、拆解插值 ----------
  let frameN = 0, linkErr = 0, alignOffset = { x: 0, y: 0 };
  S.onFrame((dt, t, dtR) => {
    if (++frameN % 4 === 0) {
      for (let i = 0; i < ledInfo.length; i++) {
        const L2 = ledInfo[i]; const on = Math.sin(t * L2.sp + L2.ph) > -0.3 ? 1 : 0.15;
        leds.setColorAt(i, col.setHSL(L2.hue, 0.9, (0.18 + 0.42 * on) * (1 - 0.75 * focusT)));
      }
      leds.instanceColor.needsUpdate = true;
    }
    pulseMats.forEach((m) => { m.uniforms.uTime.value = t; m.uniforms.uErr.value = linkErr; });
    halo.material.opacity = 0.08 + 0.08 * Math.sin(t * 3);
    explodeT += (exploded - explodeT) * Math.min(1, dtR * 4);
    for (const p of Object.values(parts)) p.mesh.position.lerpVectors(p.home, p.out, explodeT);
    beams.visible = explodeT < 0.05;
    // 特写：模块从端口拔出、飞到冷通道中线、放大并转成斜视角；回到机房时插回端口并缩小到真实比例
    focusT += (focus - focusT) * Math.min(1, dtR * 3);
    MOD.position.lerpVectors(modBase, focusPos, focusT);
    MOD.scale.setScalar(0.2 + 0.8 * focusT);
    MOD.rotation.y = Math.PI + focusT * 0.7;
    halo.visible = focusT < 0.5;
    // 对准实验：光纤阵列随探针位置微移（放大显示）
    parts.fa.mesh.position.x = parts.fa.home.x + alignOffset.x * 0.0024 * (1 - explodeT);
    parts.fa.mesh.position.y = parts.fa.home.y + alignOffset.y * 0.0024 * (1 - explodeT);
    beamMat.opacity = 0.5 + 0.4 * Math.sin(t * 9);
  });

  const viewModule = (done) => { focus = 1; S.flyTo([swX + 1.25, 2.05, aisleZ - 0.55], [focusPos.x, focusPos.y, focusPos.z - L / 2], 1.6, done); };
  const viewHall = () => { focus = 0; S.flyTo([14, 9, 18], [0, 1.2, 0], 1.4); };
  const onClick = (e) => { if (S.pick(e, [halo, MOD])) { ui.sfx.whoosh(); viewModule(); } };
  S.renderer.domElement.addEventListener('dblclick', onClick);

  // ---------- 实验状态 ----------
  const st = {
    seed: 1 + Math.floor(Math.random() * 9000),
    align: { task: null, path: [], manual: 0, strategy: null, result: null, noise: 0.02 },
    face: null, faceSeed: 1, showZones: true, judged: null, tally: { right: 0, total: 0 },
    eta: 1, faceIl: 0, faceRl: 50,
  };
  st.align.task = { ...D.makeAlignTask(st.seed), noise: st.align.noise };
  const newFace = () => { st.face = D.makeEndface(st.seed * 100 + st.faceSeed, { severity: 0.5 }); st.judged = null; };
  newFace();

  // ---------- 模式 ----------
  let anim = null;
  const stopAnim = () => { if (anim) { cancelAnimationFrame(anim); anim = null; } };

  function modeExplode() {
    stopAnim(); ui.inst.hide();
    ui.task(`<div class="crumb">案例一 · 拆解</div><h3>光模块里的楔角片</h3><p>双击高亮的交换机机柜（或直接点“拆开”），镜头会飞到光模块前。点“拆开”看内部：光从 8 路激光器出发，经准直透镜、<b>光隔离器（两片双折射楔形片 + 法拉第旋光片）</b>、光纤阵列，进入 MPO 光口。</p>`);
    const el = ui.controls(`<div class="row"><button class="btn primary" id="xp">⊕ 拆开光模块</button><button class="btn" id="hall">⟲ 回到机房全景</button></div>
      <div class="q"><div class="t"><b>为什么是“楔形”而不是平板？</b></div><p class="muted" style="font-size:13px">① 双折射晶体做成楔形，o 光和 e 光的偏折角不同，正向两束光被重新合到一起进入光纤，反向回来的光则被偏折到纤芯之外——这是“偏振无关隔离器”的原理。② 两面不平行，表面反射不会原路返回激光器，也不会形成法布里–珀罗干涉条纹。</p></div>
      <div class="q"><div class="t"><b>表面瑕疵的代价</b></div><p class="muted" style="font-size:13px">楔形片上的划痕、麻点会把一部分光散射回去——绕过了隔离器，直接成为回光噪声；同时造成插损。光斑只有几十微米，所以中心区的要求最严，这正是第二幕分区判级的道理。</p></div>`);
    el.querySelector('#xp').onclick = (e) => {
      if (exploded) { exploded = 0; e.target.textContent = '⊕ 拆开光模块'; ui.sfx.toggle(false); }
      else { viewModule(() => { exploded = 1; }); e.target.textContent = '⊖ 装回光模块'; ui.sfx.whoosh(); ui.log('dc_explode', {}); }
    };
    el.querySelector('#hall').onclick = () => { exploded = 0; el.querySelector('#xp').textContent = '⊕ 拆开光模块'; viewHall(); };
    ui.setContext({ mode: '拆解光模块', task: '认识 800G 光模块内部结构，理解光隔离器中双折射楔形片的作用与表面瑕疵的影响' });
  }

  // ---- 耦合对准 ----
  const A_RANGE = 16;
  function drawAlign() {
    const c = ui.inst.fit(); const g = clear2d(c); const W2 = c.width, H2 = c.height;
    const sz = Math.min(W2 * 0.62, H2 - 30), ox = 18, oy = (H2 - sz) / 2;
    const X = (x) => ox + ((x + A_RANGE) / (2 * A_RANGE)) * sz, Y = (y) => oy + ((A_RANGE - y) / (2 * A_RANGE)) * sz;
    g.strokeStyle = 'rgba(94,234,212,.25)'; g.lineWidth = 1; g.strokeRect(ox, oy, sz, sz);
    g.fillStyle = '#6b7a90'; g.font = `${Math.round(sz / 26)}px ui-monospace,monospace`;
    for (let v = -16; v <= 16; v += 8) { g.fillText(String(v), X(v) - 6, oy + sz + 14); g.beginPath(); g.moveTo(X(v), oy); g.lineTo(X(v), oy + sz); g.moveTo(ox, Y(v)); g.lineTo(ox + sz, Y(v)); g.strokeStyle = 'rgba(148,163,184,.08)'; g.stroke(); }
    // 已读数的点：颜色 = 功率计读数（学生只能看到自己测过的点，看不到隐藏的光斑）
    const path = st.align.path;
    g.lineWidth = 1; g.strokeStyle = 'rgba(167,139,250,.5)'; g.beginPath();
    path.forEach((q, i) => (i ? g.lineTo(X(q.x), Y(q.y)) : g.moveTo(X(q.x), Y(q.y)))); g.stroke();
    for (const q of path) { const h = 0.62 - 0.62 * Math.min(1, q.p); g.fillStyle = `hsl(${h * 360},90%,${30 + q.p * 40}%)`; g.beginPath(); g.arc(X(q.x), Y(q.y), Math.max(2, sz / 110), 0, 7); g.fill(); }
    if (path.length) { const q = path[path.length - 1]; g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); g.arc(X(q.x), Y(q.y), sz / 40, 0, 7); g.stroke(); }
    if (st.align.result?.reveal) { const t = st.align.task; g.strokeStyle = '#4ade80'; g.setLineDash([4, 3]); g.beginPath(); g.arc(X(t.ox), Y(t.oy), (D.FIBER.wUm / (2 * A_RANGE)) * sz, 0, 7); g.stroke(); g.setLineDash([]); g.fillStyle = '#4ade80'; g.fillText('真实纤芯位置', X(t.ox) + 8, Y(t.oy) - 8); }
    // 右侧：读数历史
    const px = ox + sz + 26, pw = W2 - px - 14;
    g.fillStyle = '#9aa8bd'; g.font = `${Math.round(sz / 24)}px system-ui`; g.fillText('功率计读数（耦合效率）', px, oy + 12);
    g.strokeStyle = 'rgba(148,163,184,.2)'; g.strokeRect(px, oy + 22, pw, sz - 40);
    const ph = sz - 40;
    g.strokeStyle = '#fbbf24'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(px, oy + 22 + ph * 0.1); g.lineTo(px + pw, oy + 22 + ph * 0.1); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#fbbf24'; g.fillText('0.9', px + pw - 26, oy + 22 + ph * 0.1 - 4);
    g.strokeStyle = '#5eead4'; g.lineWidth = 1.6; g.beginPath();
    const n = Math.max(2, path.length);
    path.forEach((q, i) => { const xx = px + (i / (n - 1)) * pw, yy = oy + 22 + ph * (1 - Math.min(1, q.p)); i ? g.lineTo(xx, yy) : g.moveTo(xx, yy); }); g.stroke();
    g.fillStyle = '#6b7a90'; g.fillText(`${path.length} 次读数`, px, oy + sz - 6);
  }
  function modeAlign() {
    stopAnim(); exploded = 0; viewModule();
    ui.task(`<div class="crumb">案例一 · 耦合对准</div><h3>把激光对进 9 µm 的纤芯</h3><p>纤芯藏在 ±16 µm 范围内的某处（每人不同）。<b>在仪器窗里点击</b>，移动光纤并读一次功率计；也可以让三种策略自动对准。读数过 0.9 就算“对上了”——但读数有噪声，<b>读数过线 ≠ 真的对准</b>。</p>`);
    ui.inst.show('主动耦合对准台', '点击网格移动光纤 · 颜色 = 读数');
    const el = ui.controls(`<div class="ctl"><label>功率计噪声 <b id="nzv"></b></label><input type="range" id="nz" min="0" max="0.06" step="0.002" value="${st.align.noise}"></div>
      <div class="row"><button class="btn" data-s="raster">逐点扫描</button><button class="btn" data-s="hill">爬山法</button><button class="btn primary" data-s="model">AI 模型拟合</button></div>
      <div class="row" style="margin-top:6px"><button class="btn ghost" id="reset">↺ 重新开始</button><button class="btn ghost" id="reveal">揭晓真实位置</button><button class="btn ghost" id="newt">换一个模块</button></div>
      <div class="readout" id="ro"></div>
      <div id="cmp"></div>
      <p class="muted">逐点扫描：蛇形走遍网格；爬山法：四个方向试探、步长逐级减半；AI 模型：用“对数读数是二次曲面”拟合高斯光斑的中心，直接跳过去——贝叶斯优化 / 代理模型思想的最小可解释版本。</p>`);
    const hist = st.align.hist ||= [];
    const paintRo = () => {
      const path = st.align.path; const last = path[path.length - 1];
      const best = path.reduce((a, b) => (b.p > a.p ? b : a), { p: 0, x: 0, y: 0 });
      const trueEta = path.length ? D.coupling({ dx: best.x - st.align.task.ox, dy: best.y - st.align.task.oy }) : 0;
      st.eta = path.length ? trueEta : st.eta;
      el.querySelector('#ro').innerHTML = `<div class="ro"><small>读数次数</small><b>${path.length}</b></div><div class="ro ${best.p >= 0.9 ? 'good' : ''}"><small>最好读数</small><b>${best.p.toFixed(3)}</b></div>
        <div class="ro"><small>对应插损</small><b>${path.length ? D.dB(best.p).toFixed(2) + ' dB' : '—'}</b></div>
        <div class="ro ${st.align.result?.reveal ? (trueEta >= 0.9 ? 'good' : 'bad') : ''}"><small>真实耦合效率</small><b>${st.align.result?.reveal ? trueEta.toFixed(3) : '揭晓后可见'}</b></div>`;
      el.querySelector('#cmp').innerHTML = hist.length ? `<table class="cmp"><tr><th>策略</th><th>噪声</th><th>次数</th><th>读数</th><th>真实效率</th></tr>${hist.map((h) => `<tr><td>${h.name}</td><td>${h.noise}</td><td>${h.steps}</td><td>${h.read.toFixed(3)}</td><td style="color:${h.eta >= 0.9 ? '#4ade80' : '#f87171'}">${h.eta.toFixed(3)}</td></tr>`).join('')}</table>` : '';
      ui.setContext({ mode: '主动耦合对准', task: '比较逐点扫描、爬山法、AI 模型拟合三种对准策略', extra: { 读数次数: path.length, 最好读数: +best.p.toFixed(3), 噪声: st.align.noise } });
      if (last) alignOffset = { x: last.x, y: last.y };
    };
    const lbl = () => { el.querySelector('#nzv').textContent = st.align.noise.toFixed(3); };
    el.querySelector('#nz').oninput = (e) => { st.align.noise = +e.target.value; st.align.task.noise = st.align.noise; lbl(); };
    lbl();
    const reset = () => { stopAnim(); st.align.path = []; st.align.result = null; alignOffset = { x: 0, y: 0 }; paintRo(); drawAlign(); };
    el.querySelector('#reset').onclick = reset;
    el.querySelector('#newt').onclick = () => { st.seed++; st.align.task = { ...D.makeAlignTask(st.seed), noise: st.align.noise }; reset(); };
    el.querySelector('#reveal').onclick = () => { st.align.result = { ...(st.align.result || {}), reveal: true }; paintRo(); drawAlign(); ui.sfx.ok(); ui.log('dc_align_reveal', { n: st.align.path.length }); };
    el.querySelectorAll('[data-s]').forEach((b) => {
      b.onclick = () => {
        reset();
        const s = b.dataset.s; const fn = { raster: D.alignRaster, hill: D.alignHill, model: D.alignModel }[s];
        const res = fn(st.align.task);
        let i = 0; const total = res.path.length; const per = Math.max(1, Math.ceil(total / 90));
        const tick = () => {
          for (let k = 0; k < per && i < total; k++) st.align.path.push(res.path[i++]);
          ui.sfx.tick(); paintRo(); drawAlign();
          if (i < total) anim = requestAnimationFrame(tick);
          else {
            anim = null;
            const best = res.path.reduce((a, q) => (q.p > a.p ? q : a));
            const pick = res.best || best;
            const eta = D.coupling({ dx: pick.x - st.align.task.ox, dy: pick.y - st.align.task.oy });
            hist.push({ name: b.textContent, noise: st.align.noise.toFixed(3), steps: res.steps, read: best.p, eta });
            if (hist.length > 8) hist.shift();
            st.align.result = { reveal: true }; paintRo(); drawAlign();
            (eta >= 0.9 ? ui.sfx.ok : ui.sfx.bad)();
            ui.log('dc_align_auto', { strategy: s, noise: st.align.noise, steps: res.steps, read: +best.p.toFixed(4), eta: +eta.toFixed(4) });
          }
        };
        tick();
      };
    });
    ui.inst.canvas.onclick = (e) => {
      if (anim) return;
      const c = ui.inst.canvas; const r = c.getBoundingClientRect(); const k = c.width / r.width;
      const sz = Math.min(c.width * 0.62, c.height - 30), ox = 18, oy = (c.height - sz) / 2;
      const mx = (e.clientX - r.left) * k, my = (e.clientY - r.top) * k;
      if (mx < ox || mx > ox + sz || my < oy || my > oy + sz) return;
      const x = ((mx - ox) / sz) * 2 * A_RANGE - A_RANGE, y = A_RANGE - ((my - oy) / sz) * 2 * A_RANGE;
      const p = D.readPower(st.align.task, x, y, st.align.path.length);
      st.align.path.push({ x, y, p }); ui.sfx.tick(); if (p >= 0.9) ui.sfx.ok();
      paintRo(); drawAlign();
      ui.log('dc_align_probe', { x: +x.toFixed(2), y: +y.toFixed(2), p: +p.toFixed(4) });
    };
    ui.inst.onResize = drawAlign;
    paintRo(); drawAlign();
  }

  // ---- 端面判定 ----
  function drawFace() {
    const c = ui.inst.fit(); const g = clear2d(c, '#000'); const W2 = c.width, H2 = c.height;
    const R = Math.min(W2, H2) * 0.46, cx = W2 / 2, cy = H2 / 2;
    const s = R / 140; // 视场半径 140 µm
    // 插芯（陶瓷）与包层背景：显微镜同轴照明下发亮的灰
    const grd = g.createRadialGradient(cx, cy, 0, cx, cy, R * 1.05);
    grd.addColorStop(0, '#9aa3ad'); grd.addColorStop(0.45, '#8c949e'); grd.addColorStop(0.93, '#6f7781'); grd.addColorStop(1, '#000');
    g.fillStyle = grd; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill();
    g.fillStyle = '#7d858f'; g.beginPath(); g.arc(cx, cy, 62.5 * s, 0, 7); g.fill(); // 包层 125 µm
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1.5; g.beginPath(); g.arc(cx, cy, 62.5 * s, 0, 7); g.stroke();
    g.fillStyle = '#c9d2db'; g.beginPath(); g.arc(cx, cy, 4.6 * s, 0, 7); g.fill(); // 纤芯（透光发亮）
    // 对象
    for (const o of st.face.objs) {
      const x = cx + o.x * s, y = cy - o.y * s;
      if (o.cls === 'dust') {
        g.fillStyle = 'rgba(40,32,24,.78)'; g.beginPath();
        for (let k = 0; k < 9; k++) { const a = (k / 9) * 6.283, rr = (o.d / 2) * s * (0.7 + 0.5 * Math.abs(Math.sin(k * 2.1 + o.x))); k ? g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) : g.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
        g.closePath(); g.fill();
      } else if (o.cls === 'pit') {
        g.fillStyle = '#1a1d22'; g.beginPath(); g.arc(x, y, Math.max(1.2, (o.d / 2) * s), 0, 7); g.fill();
        g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 1; g.beginPath(); g.arc(x - 0.6, y - 0.6, Math.max(1.4, (o.d / 2) * s), 3.6, 5.4); g.stroke();
      } else {
        const dx = Math.cos(o.ang) * o.L * s / 2, dy = -Math.sin(o.ang) * o.L * s / 2;
        g.strokeStyle = 'rgba(25,28,34,.9)'; g.lineWidth = Math.max(1, o.w * s); g.lineCap = 'round';
        g.beginPath(); g.moveTo(x - dx, y - dy); g.lineTo(x + dx, y + dy); g.stroke();
        g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 0.8; g.beginPath(); g.moveTo(x - dx + 1, y - dy - 1); g.lineTo(x + dx + 1, y + dy - 1); g.stroke();
      }
    }
    if (st.showZones) {
      const zc = { A: '#f87171', B: '#fbbf24', C: '#a78bfa', D: '#38bdf8' };
      g.setLineDash([5, 4]); g.lineWidth = 1.2; g.font = `${Math.round(R / 14)}px system-ui`;
      for (const z of D.ZONES) { g.strokeStyle = zc[z.key]; g.beginPath(); g.arc(cx, cy, (z.d1 / 2) * s, 0, 7); g.stroke(); g.fillStyle = zc[z.key]; g.fillText(z.key, cx + (z.d1 / 2) * s * 0.72 + 3, cy - (z.d1 / 2) * s * 0.72); }
      g.setLineDash([]);
    }
    // 比例尺
    g.fillStyle = '#e6ecf5'; g.fillRect(14, H2 - 18, 50 * s, 3); g.font = `${Math.round(R / 15)}px ui-monospace,monospace`; g.fillText('50 µm', 14, H2 - 24);
  }
  function modeFace() {
    stopAnim(); exploded = 0; viewModule();
    ui.task(`<div class="crumb">案例一 · 端面判定</div><h3>光纤端面：合格、清洁，还是报废？</h3><p>数据中心链路故障里，端面脏污与损伤是最常见的原因。按 <b>IEC 61300-3-35 单模 PC 端面</b>规则（教学简化版）判定：A 纤芯区不允许任何划痕与缺陷；B 包层区划痕宽 ≤ 3 µm、缺陷 ≤ 5 µm 且 2–5 µm 的不超过 5 个；D 接触区缺陷 < 10 µm。<b>灰尘、油污是“污染”不是“损伤”：先清洁再复检。</b></p>`);
    ui.inst.show('端面显微镜 · 400×', '单模 LC/UPC');
    const el = ui.controls(`<div class="row"><button class="btn" id="zones">${st.showZones ? '隐藏' : '显示'}分区</button><button class="btn" id="clean">🧽 清洁端面</button><button class="btn ghost" id="next">下一根 →</button></div>
      <p class="muted" style="margin-top:10px">你的判定：</p>
      <div class="choice"><button class="btn" data-v="pass">✓ 合格</button><button class="btn" data-v="clean">🧽 清洁后复检</button><button class="btn" data-v="fail">✕ 报废</button></div>
      <div id="vd"></div>
      <div class="readout" id="ro"></div>`);
    const paint = () => {
      const opt = D.endfaceOptics(st.face); st.faceIl = opt.ilDb; st.faceRl = opt.rlDb;
      el.querySelector('#ro').innerHTML = `<div class="ro"><small>端面附加插损</small><b>${opt.ilDb.toFixed(3)} dB</b></div><div class="ro ${opt.rlDb < 40 ? 'bad' : opt.rlDb < 45 ? 'warn' : 'good'}"><small>回波损耗</small><b>${opt.rlDb.toFixed(1)} dB</b></div>
        <div class="ro"><small>判对 / 判过</small><b>${st.tally.right} / ${st.tally.total}</b></div><div class="ro"><small>端面上的对象</small><b>${st.face.objs.length} 处</b></div>`;
      ui.setContext({ mode: '光纤端面判定', task: '按 IEC 61300-3-35 分区规则判定光纤端面', extra: { 对象: st.face.objs.map((o) => ({ 类: o.cls, 径向µm: +Math.hypot(o.x, o.y).toFixed(1), 尺寸µm: +(o.d || o.w).toFixed(1) })) } });
      drawFace();
    };
    el.querySelector('#zones').onclick = (e) => { st.showZones = !st.showZones; e.target.textContent = st.showZones ? '隐藏分区' : '显示分区'; drawFace(); };
    el.querySelector('#clean').onclick = () => { const had = st.face.objs.some((o) => o.cls === 'dust'); st.face = D.cleanFace(st.face); st.judged = null; el.querySelector('#vd').innerHTML = had ? '<div class="verdict clean">已清洁：可清除的污染没了，剩下的才是真正的损伤。请重新判定。</div>' : '<div class="verdict">没有可清洁的污染——剩下的都是损伤，擦不掉。</div>'; ui.sfx.scan(); paint(); ui.log('dc_face_clean', { had }); };
    el.querySelector('#next').onclick = () => { st.faceSeed++; newFace(); el.querySelector('#vd').innerHTML = ''; paint(); };
    el.querySelectorAll('[data-v]').forEach((b) => {
      b.onclick = () => {
        const g = D.gradeEndface(st.face); const ok = g.verdict === b.dataset.v;
        st.tally.total++; if (ok) st.tally.right++;
        const name = { pass: '合格', clean: '清洁后复检', fail: '报废' };
        el.querySelector('#vd').innerHTML = `<div class="verdict ${g.verdict}">${ok ? '✓ 判对了' : `✕ 规范结论是「${name[g.verdict]}」`}：${g.reasons.join('；')}</div>`;
        (ok ? ui.sfx.ok : ui.sfx.bad)(); paint();
        ui.log('dc_face_judge', { seed: st.face.seed, pick: b.dataset.v, truth: g.verdict, ok });
      };
    });
    ui.inst.onResize = drawFace; ui.inst.canvas.onclick = null;
    paint();
  }

  // ---- 链路眼图 ----
  function drawEye(budget) {
    const c = ui.inst.fit(); const g = clear2d(c, '#03060c'); const W2 = c.width, H2 = c.height;
    const pad = 30, w = W2 - pad * 2, h = H2 - pad * 2;
    g.strokeStyle = 'rgba(148,163,184,.12)';
    for (let i = 0; i <= 8; i++) { g.beginPath(); g.moveTo(pad + (w * i) / 8, pad); g.lineTo(pad + (w * i) / 8, pad + h); g.stroke(); }
    for (let i = 0; i <= 6; i++) { g.beginPath(); g.moveTo(pad, pad + (h * i) / 6); g.lineTo(pad + w, pad + (h * i) / 6); g.stroke(); }
    const tr = D.eyeTraces(budget, 3, 220);
    g.globalCompositeOperation = 'lighter';
    g.strokeStyle = budget.ok ? 'rgba(94,234,212,.09)' : 'rgba(248,113,113,.10)'; g.lineWidth = 1.2;
    for (const t of tr) { g.beginPath(); t.forEach((v, i) => { const x = pad + (i / (t.length - 1)) * w, y = pad + h * (0.92 - v * 0.84); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke(); }
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = '#9aa8bd'; g.font = `${Math.round(H2 / 24)}px system-ui`;
    g.fillText(`PAM4 · 53.125 GBd · 4 电平 3 个眼`, pad, 18);
    g.fillStyle = budget.ok ? '#4ade80' : '#f87171';
    g.fillText(budget.ok ? `误码率 ${budget.ber.toExponential(1)} < FEC 门限，链路可用` : `误码率 ${budget.ber.toExponential(1)} 超过 FEC 门限 2.4e-4`, pad, H2 - 8);
  }
  function modeEye() {
    stopAnim(); exploded = 0;
    ui.task(`<div class="crumb">案例一 · 链路眼图</div><h3>从微米级误差到误码率</h3><p>接收光功率 = 发射功率 − 光纤损耗 − <b>耦合损耗</b> − <b>端面插损</b>；噪声 = 接收机热噪声 + <b>端面回波</b>造成的多径干扰。下面的初值取自你在“耦合对准”和“端面判定”里的结果，可以再拖动试试。</p>`);
    ui.inst.show('高速采样示波器 · 眼图', '100G/路 PAM4');
    const el = ui.controls(`<div class="ctl"><label>耦合效率 <b id="etv"></b></label><input type="range" id="et" min="0.2" max="1" step="0.01" value="${Math.max(0.2, st.eta).toFixed(2)}"></div>
      <div class="ctl"><label>端面附加插损 <b id="ilv"></b></label><input type="range" id="il" min="0" max="3" step="0.01" value="${Math.min(3, st.faceIl).toFixed(2)}"></div>
      <div class="ctl"><label>端面回波损耗 <b id="rlv"></b></label><input type="range" id="rl" min="20" max="55" step="0.5" value="${Math.min(55, Math.max(20, st.faceRl)).toFixed(1)}"></div>
      <div class="readout" id="ro"></div>
      <p class="muted">把回波损耗拖到 30 dB 以下看看：光功率还够，眼图却被“反射回来又反射过去”的多径干扰糊住了——这就是为什么端面要斜抛 8°、隔离器要用楔形片。</p>`);
    const upd = () => {
      const eta = +el.querySelector('#et').value, il = +el.querySelector('#il').value, rl = +el.querySelector('#rl').value;
      el.querySelector('#etv').textContent = `${eta.toFixed(2)}（${D.dB(eta).toFixed(2)} dB）`;
      el.querySelector('#ilv').textContent = il.toFixed(2) + ' dB'; el.querySelector('#rlv').textContent = rl.toFixed(1) + ' dB';
      const b = D.linkBudget({ couplingEta: eta, ilDb: il, rlDb: rl });
      linkErr = b.ok ? 0 : 1;
      el.querySelector('#ro').innerHTML = `<div class="ro"><small>接收光功率</small><b>${b.rxDbm.toFixed(2)} dBm</b></div><div class="ro"><small>Q 因子</small><b>${b.Q.toFixed(2)}</b></div>
        <div class="ro ${b.ok ? 'good' : 'bad'}"><small>误码率（FEC 前）</small><b>${b.ber < 1e-15 ? '< 1e-15' : b.ber.toExponential(1)}</b></div><div class="ro ${b.eyeOpen > 0.3 ? 'good' : b.eyeOpen > 0 ? 'warn' : 'bad'}"><small>眼图张开度</small><b>${(b.eyeOpen * 100).toFixed(0)}%</b></div>`;
      ui.setContext({ mode: '链路眼图', task: '分析耦合损耗、端面插损与回波损耗对 PAM4 误码率的影响', extra: { 耦合效率: eta, 插损dB: il, 回波dB: rl, 误码率: b.ber } });
      drawEye(b);
      return b;
    };
    let lastOk = null;
    el.querySelectorAll('input').forEach((i) => { i.oninput = () => { const b = upd(); if (lastOk !== null && b.ok !== lastOk) (b.ok ? ui.sfx.ok : ui.sfx.bad)(); lastOk = b.ok; }; i.onchange = () => ui.log('dc_eye', { eta: +el.querySelector('#et').value, il: +el.querySelector('#il').value, rl: +el.querySelector('#rl').value }); });
    ui.inst.onResize = upd; ui.inst.canvas.onclick = null;
    lastOk = upd().ok;
    S.flyTo([4, 4.2, -9.5], [1, 2.6, -3], 1.6);
  }

  ui.modes([
    { key: 'explode', label: '① 拆解' }, { key: 'align', label: '② 耦合对准' }, { key: 'face', label: '③ 端面判定' }, { key: 'eye', label: '④ 链路眼图' },
  ], (k) => ({ explode: modeExplode, align: modeAlign, face: modeFace, eye: modeEye }[k])());

  return { stage: S, dispose() { stopAnim(); swLabel.el.remove(); partLabels.forEach((p) => p.el.remove()); S.dispose(); } };
}
