// 案例三 · 空间光通信：地球 + 低轨星座 + 星间激光链路（渲染壳；计算全部在 core/cases/fso.js）
// 场景单位 1 = 1000 km；地心惯性系 (x, y, z北) → three (x, z, −y)

import * as F from '../core/cases/fso.js';
import { createStage, glowMat, clear2d } from './stage3d.js';
import { plot } from '../charts.js';

const SIDE = `
  <div class="en">SPACE LASER COMMUNICATION · LEO</div>
  <h3>空间光通信 · 星间链路</h3>
  <p>低轨巨型星座在 500 多公里高度上组网，卫星之间用激光直接通信：带宽高、不占无线电频谱、难以截获。代价是光束极细——到达几千公里外时光斑只有几十米，两颗相对飞行的卫星要始终对准。</p>
  <div class="wedge"><b>楔角片在这里：</b>激光终端的粗瞄常用<b>旋转双楔棱镜</b>（与激光雷达同一原理）把光束指向任意方向；精瞄靠快反镜。收发望远镜和分光路里的楔形片、窗口，表面瑕疵会散射杂散光，把“发”的强光漏进“收”的弱光通道——收发隔离度就是被这些微米级瑕疵决定的。</div>
  <h4>三个动手实验</h4>
  <ul>
    <li><b>链路预算</b>：口径、功率、波长、距离，每一项值几个 dB？</li>
    <li><b>超前瞄准</b>：光飞过去要十几毫秒，对方已经走了几十米——要瞄准“它将要到的地方”。</li>
    <li><b>抖动与 AI 预测</b>：卫星平台在抖，快反镜跟不上时，AI 预测能少断几次链？</li>
  </ul>
  <h4>关键数字</h4>
  <div class="facts"><span>轨道高度</span><b>550 km · 周期 95.6 min</b><span>轨道速度</span><b>7.6 km/s</b><span>80 mm 口径发散角</span><b>≈ 12 µrad @1550 nm</b><span>超前瞄准角</span><b>≈ 26–40 µrad</b></div>
  <div class="q"><div class="t">想一想：</div>超前瞄准角比光束发散角还大。如果终端只会“看到哪里就打到哪里”，会发生什么？这个角度为什么不能靠 AI 去“学”，而要按 2v⊥/c 直接算？</div>`;

const SC = 1 / 1000;
const toV = (THREE, p) => new THREE.Vector3(p[0] * SC, p[2] * SC, -p[1] * SC);

export async function mount(container, ui) {
  const S = createStage(container, { bg: 0x010208, bloom: [0.75, 0.5, 0.62], fov: 40, near: 0.05, far: 500, env: 0.2, exposure: 0.9 });
  const { THREE, scene, camera, controls } = S;
  camera.position.set(9, 10, 22); controls.target.set(0, 0, 0);
  controls.minDistance = 8; controls.maxDistance = 60; controls.autoRotate = true; controls.autoRotateSpeed = 0.25;
  ui.side(SIDE);
  const sunDir = new THREE.Vector3(1, 0.25, 0.6).normalize();
  const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.copy(sunDir).multiplyScalar(50); scene.add(sun);
  scene.add(new THREE.AmbientLight(0x223355, 0.4));

  // ---------- 星空 ----------
  const sg = new THREE.BufferGeometry(); const N = 5000; const sp = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { const v = new THREE.Vector3().randomDirection().multiplyScalar(180 + Math.random() * 100); sp.set([v.x, v.y, v.z], i * 3); }
  sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ size: 0.5, color: 0xcfe3ff, sizeAttenuation: true, transparent: true, opacity: 0.85 })));

  // ---------- 地球：程序化大陆、昼夜、城市灯光、大气辉光 ----------
  const R = F.RE * SC;
  const noise = `
    vec3 hash3(vec3 p){ p=vec3(dot(p,vec3(127.1,311.7,74.7)),dot(p,vec3(269.5,183.3,246.1)),dot(p,vec3(113.5,271.9,124.6))); return -1.+2.*fract(sin(p)*43758.5453); }
    float noise(vec3 p){ vec3 i=floor(p), f=fract(p); vec3 u=f*f*(3.-2.*f);
      return mix(mix(mix(dot(hash3(i),f),dot(hash3(i+vec3(1,0,0)),f-vec3(1,0,0)),u.x),mix(dot(hash3(i+vec3(0,1,0)),f-vec3(0,1,0)),dot(hash3(i+vec3(1,1,0)),f-vec3(1,1,0)),u.x),u.y),
                 mix(mix(dot(hash3(i+vec3(0,0,1)),f-vec3(0,0,1)),dot(hash3(i+vec3(1,0,1)),f-vec3(1,0,1)),u.x),mix(dot(hash3(i+vec3(0,1,1)),f-vec3(0,1,1)),dot(hash3(i+vec3(1,1,1)),f-vec3(1,1,1)),u.x),u.y),u.z); }
    float fbm(vec3 p){ float s=0., a=.5; for(int i=0;i<6;i++){ s+=a*noise(p); p*=2.03; a*=.5; } return s; }`;
  const earthMat = new THREE.ShaderMaterial({
    uniforms: { uSun: { value: sunDir }, uTime: { value: 0 } },
    vertexShader: 'varying vec3 vN; varying vec3 vP; varying vec3 vW; void main(){ vP=normalize(position); vN=normalize(normalMatrix*normal); vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }',
    fragmentShader: `uniform vec3 uSun; uniform float uTime; varying vec3 vN; varying vec3 vP; varying vec3 vW; ${noise}
      void main(){
        float h=fbm(vP*2.2)+.08*fbm(vP*9.);
        float land=smoothstep(.02,.06,h);
        float lat=abs(vP.y);
        vec3 ocean=mix(vec3(.01,.06,.16),vec3(.02,.16,.32),smoothstep(-.3,.05,h));
        vec3 ground=mix(vec3(.10,.22,.08),vec3(.38,.31,.18),smoothstep(.06,.3,h));
        ground=mix(ground,vec3(.9),smoothstep(.72,.82,lat));
        vec3 base=mix(ocean,ground,land);
        float cloud=smoothstep(.22,.55,fbm(vP*3.1+vec3(uTime*.01,0.,0.)))*.55;
        vec3 N=normalize(vW); float d=dot(N,normalize(uSun));
        float day=smoothstep(-.12,.2,d);
        vec3 V=normalize(cameraPosition-vW); vec3 Hh=normalize(normalize(uSun)+V);
        float spec=pow(max(dot(N,Hh),0.),60.)*(1.-land)*day;
        vec3 col=base*(.04+.85*max(d,0.))+vec3(.8,.85,.9)*cloud*max(d,0.)+spec*vec3(.5,.6,.8);
        float city=land*smoothstep(.55,.75,noise(vP*60.))*smoothstep(.12,.5,fbm(vP*6.))*(1.-day);
        col+=vec3(1.,.72,.35)*city*1.6;
        float rim=pow(1.-max(dot(N,V),0.),3.);
        col+=vec3(.2,.45,1.)*rim*.6*(.3+day);
        gl_FragColor=vec4(col,1.);
      }`,
  });
  const earth = new THREE.Mesh(new THREE.SphereGeometry(R, 128, 96), earthMat); scene.add(earth);
  const atm = new THREE.Mesh(new THREE.SphereGeometry(R * 1.035, 96, 64), new THREE.ShaderMaterial({
    uniforms: { uSun: { value: sunDir } }, side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: 'varying vec3 vN; varying vec3 vW; void main(){ vN=normalize(normalMatrix*normal); vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }',
    fragmentShader: 'uniform vec3 uSun; varying vec3 vN; varying vec3 vW; void main(){ float k=pow(.72-dot(vN,vec3(0,0,1.)),3.); float d=.35+.65*smoothstep(-.3,.4,dot(normalize(vW),uSun)); gl_FragColor=vec4(vec3(.3,.6,1.)*k*d*1.6,k*d); }',
  })); scene.add(atm);

  // ---------- 星座 ----------
  const C = { ...F.DEFAULT_CONST };
  const NS = C.planes * C.perPlane;
  const bodyGeo = new THREE.BoxGeometry(0.06, 0.06, 0.12);
  const panelGeo = new THREE.BoxGeometry(0.42, 0.005, 0.1);
  const bodies = new THREE.InstancedMesh(bodyGeo, new THREE.MeshStandardMaterial({ color: 0xd8dee9, metalness: 0.9, roughness: 0.3, emissive: 0x111827 }), NS);
  const panels = new THREE.InstancedMesh(panelGeo, new THREE.MeshStandardMaterial({ color: 0x1e3a8a, metalness: 0.6, roughness: 0.25, emissive: 0x0b1f5a, emissiveIntensity: 0.6 }), NS);
  scene.add(bodies, panels);
  const glowGeo = new THREE.BufferGeometry(); const gp = new Float32Array(NS * 3); glowGeo.setAttribute('position', new THREE.BufferAttribute(gp, 3));
  const glows = new THREE.Points(glowGeo, new THREE.PointsMaterial({ size: 0.16, color: 0x9ff7ea, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
  scene.add(glows);
  // 轨道线
  for (let p = 0; p < C.planes; p++) {
    const pts = []; for (let k = 0; k <= 128; k++) { const s = F.satState(p, 0, (k / 128) * F.period(C.altKm), C); pts.push(toV(THREE, s.pos)); }
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.12 })));
  }
  // 链路
  const pairs = F.linkPairs(C);
  const linkGeo = new THREE.BufferGeometry(); const lp = new Float32Array(pairs.length * 6), lc = new Float32Array(pairs.length * 6);
  linkGeo.setAttribute('position', new THREE.BufferAttribute(lp, 3)); linkGeo.setAttribute('color', new THREE.BufferAttribute(lc, 3));
  const links = new THREE.LineSegments(linkGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  scene.add(links);
  // 选中链路：粗光束 + 飞行的光脉冲
  const selBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1, 8), glowMat(THREE, new THREE.Color(2.2, 0.5, 1.6), 0.9)); scene.add(selBeam);
  const pulse = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), glowMat(THREE, new THREE.Color(3, 1.4, 2.6), 1)); scene.add(pulse);
  const selRing = (c) => { const m = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.2, 40), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false })); scene.add(m); return m; };
  const ringA = selRing(0x5eead4), ringB = selRing(0xf472b6);
  const dummyA = new THREE.Object3D(), dummyB = new THREE.Object3D(); scene.add(dummyA, dummyB);
  const labA = S.label(dummyA, '卫星 A · 发射', { offset: [0, 0.35, 0] });
  const labB = S.label(dummyB, '卫星 B · 接收', { offset: [0, 0.35, 0], cls: 'hot' });

  // ---------- 状态 ----------
  const st = { t: 0, speed: 60, kind: 'cross', sel: { a: [0, 0], b: [1, 0] }, term: { ...F.DEFAULT_TERM }, comp: false, jit: { rms: 8, bw: 120, delay: 5, ai: true } };
  const setKind = (k) => { st.kind = k; st.sel = k === 'intra' ? { a: [0, 0], b: [0, 1] } : { a: [0, 0], b: [1, 0] }; };
  let geo = F.linkGeometry(st.sel.a, st.sel.b, 0, C);

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3();
  let lastUi = 0;
  S.onFrame((dt, t, dtR) => {
    st.t += dtR * st.speed;
    earth.rotation.y = (st.t / 86164) * Math.PI * 2;
    earthMat.uniforms.uTime.value = t;
    const pos = [];
    for (let p = 0, i = 0; p < C.planes; p++) for (let s = 0; s < C.perPlane; s++, i++) {
      const stt = F.satState(p, s, st.t, C); const v = toV(THREE, stt.pos); const vel = toV(THREE, stt.vel).normalize();
      pos.push(v);
      up.copy(v).normalize();
      m4.lookAt(new THREE.Vector3(), vel, up); q.setFromRotationMatrix(m4);
      m4.compose(v, q, sc); bodies.setMatrixAt(i, m4); panels.setMatrixAt(i, m4);
      gp[i * 3] = v.x; gp[i * 3 + 1] = v.y; gp[i * 3 + 2] = v.z;
    }
    bodies.instanceMatrix.needsUpdate = true; panels.instanceMatrix.needsUpdate = true; glowGeo.attributes.position.needsUpdate = true;
    const idx = (pp) => pp[0] * C.perPlane + pp[1];
    pairs.forEach((l, k) => {
      const A = pos[idx(l.a)], B = pos[idx(l.b)];
      const vis = F.lineOfSight([A.x / SC, -A.z / SC, A.y / SC], [B.x / SC, -B.z / SC, B.y / SC]);
      const c = vis ? (l.kind === 'intra' ? [0.2, 0.75, 0.7] : [0.75, 0.25, 0.65]) : [0, 0, 0];
      const f = 0.35 + 0.25 * Math.sin(t * 3 + k);
      lp.set([A.x, A.y, A.z, B.x, B.y, B.z], k * 6); lc.set([c[0] * f, c[1] * f, c[2] * f, c[0] * f, c[1] * f, c[2] * f], k * 6);
    });
    linkGeo.attributes.position.needsUpdate = true; linkGeo.attributes.color.needsUpdate = true;
    // 选中链路
    const A = pos[idx(st.sel.a)], B = pos[idx(st.sel.b)];
    selBeam.position.copy(A).add(B).multiplyScalar(0.5); selBeam.scale.set(1, A.distanceTo(B), 1);
    selBeam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
    pulse.position.lerpVectors(A, B, (t * 0.8) % 1);
    ringA.position.copy(A); ringA.lookAt(camera.position); ringB.position.copy(B); ringB.lookAt(camera.position);
    dummyA.position.copy(A); dummyB.position.copy(B);
    if (t - lastUi > 0.25) { lastUi = t; geo = F.linkGeometry(st.sel.a, st.sel.b, st.t, C); liveUpdate?.(); }
  });
  let liveUpdate = null;
  S.renderer.domElement.addEventListener('pointerdown', () => { controls.autoRotate = false; });

  // ---------- 模式 ----------
  const kindSeg = () => `<div class="ctl"><label>选择链路</label><div class="seg" id="kind"><button data-k="intra">同轨道面相邻星</button><button data-k="cross">相邻轨道面</button></div></div>
    <div class="ctl"><label>仿真时间流速 <b id="spv"></b></label><input type="range" id="sp" min="0" max="300" step="5" value="${st.speed}"></div>`;
  const bindKind = (el, after) => {
    const paint = () => el.querySelectorAll('#kind button').forEach((b) => b.classList.toggle('on', b.dataset.k === st.kind));
    el.querySelectorAll('#kind button').forEach((b) => { b.onclick = () => { setKind(b.dataset.k); paint(); after?.(); ui.log('sat_kind', { kind: st.kind }); }; });
    el.querySelector('#sp').oninput = (e) => { st.speed = +e.target.value; el.querySelector('#spv').textContent = `× ${st.speed}`; };
    el.querySelector('#spv').textContent = `× ${st.speed}`; paint();
  };

  function drawBudget(b) {
    const c = ui.inst.fit(); const g = clear2d(c); const W = c.width, H = c.height;
    const items = [['发射', 10 * Math.log10(st.term.ptW * 1000)], ['发射增益', b.GtDb], ['空间损耗', b.fsplDb], ['接收增益', b.GrDb], ['光学', 10 * Math.log10(st.term.etaTx * st.term.etaRx)], ['指向', b.LpDb]];
    let acc = 0; const lv = [0]; items.forEach(([, v]) => { acc += v; lv.push(acc); });
    const lo = Math.min(-70, ...lv, st.term.sensDbm - 10), hi = Math.max(...lv) + 10;
    const pad = 40, w = W - pad - 16, h = H - 60, Y = (v) => 24 + h * (1 - (v - lo) / (hi - lo));
    const bw = w / (items.length + 1.6);
    g.font = `${Math.round(H / 26)}px system-ui`;
    items.forEach(([n, v], i) => {
      const x = pad + i * bw + 6; const y0 = Y(lv[i]), y1 = Y(lv[i + 1]);
      g.fillStyle = v >= 0 ? 'rgba(94,234,212,.75)' : 'rgba(244,114,182,.75)'; g.fillRect(x, Math.min(y0, y1), bw - 12, Math.max(2, Math.abs(y1 - y0)));
      g.fillStyle = '#e6ecf5'; g.fillText((v >= 0 ? '+' : '') + v.toFixed(1), x, Math.min(y0, y1) - 4);
      g.fillStyle = '#9aa8bd'; g.save(); g.translate(x + 4, H - 8); g.fillText(n, 0, 0); g.restore();
    });
    const xr = pad + items.length * bw + 6;
    g.fillStyle = b.marginDb >= 0 ? '#4ade80' : '#f87171'; g.fillRect(xr, Y(b.prDbm) - 2, bw - 12, 4);
    g.fillText(`接收 ${b.prDbm.toFixed(1)} dBm`, xr - 20, Y(b.prDbm) - 8);
    g.strokeStyle = '#fbbf24'; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(pad, Y(st.term.sensDbm)); g.lineTo(W - 10, Y(st.term.sensDbm)); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#fbbf24'; g.fillText(`灵敏度 ${st.term.sensDbm} dBm（10 Gb/s，BER 1e-9）`, pad + 4, Y(st.term.sensDbm) + 14);
    g.fillStyle = '#6b7a90'; g.fillText('dBm', 6, 20);
  }
  function modeBudget() {
    ui.task(`<div class="crumb">案例三 · 链路预算</div><h3>几千公里外的几十米光斑</h3><p>接收功率 = 发射功率 + 发射增益 + 接收增益 − 自由空间损耗 − 光学损耗 − 指向损耗（都用 dB 相加）。口径越大，光束越细、增益越高，但对准也越难。拖动下面的参数，看哪一项最“值钱”。</p>`);
    ui.inst.show('链路预算瀑布图', '单位 dB / dBm');
    const el = ui.controls(kindSeg() + `
      <div class="ctl"><label>收发口径 <b id="dv"></b></label><input type="range" id="d" min="20" max="200" step="5" value="${st.term.dTxMm}"></div>
      <div class="ctl"><label>发射功率 <b id="pv"></b></label><input type="range" id="p" min="0.1" max="5" step="0.1" value="${st.term.ptW}"></div>
      <div class="ctl"><label>波长</label><div class="seg" id="lam"><button data-l="1064">1064 nm</button><button data-l="1550">1550 nm</button></div></div>
      <div class="readout" id="ro"></div>`);
    liveUpdate = () => {
      const b = F.linkBudget(geo.R, 0, st.term);
      el.querySelector('#dv').textContent = st.term.dTxMm + ' mm'; el.querySelector('#pv').textContent = st.term.ptW.toFixed(1) + ' W';
      el.querySelectorAll('#lam button').forEach((x) => x.classList.toggle('on', +x.dataset.l === st.term.lambdaNm));
      el.querySelector('#ro').innerHTML = `<div class="ro"><small>星间距离</small><b>${geo.R.toFixed(0)} km</b></div><div class="ro"><small>光束发散角（半角）</small><b>${b.thetaUrad.toFixed(1)} µrad</b></div>
        <div class="ro"><small>到达时光斑直径</small><b>${b.spotM.toFixed(0)} m</b></div><div class="ro ${b.marginDb >= 3 ? 'good' : b.marginDb >= 0 ? 'warn' : 'bad'}"><small>链路余量</small><b>${b.marginDb.toFixed(1)} dB</b></div>
        <div class="ro"><small>接收功率</small><b>${b.prDbm.toFixed(1)} dBm</b></div><div class="ro ${geo.los ? 'good' : 'bad'}"><small>视线</small><b>${geo.los ? '畅通' : '被地球遮挡'}</b></div>`;
      ui.setContext({ mode: '链路预算', task: '分析星间激光链路预算', extra: { 距离km: +geo.R.toFixed(0), 口径mm: st.term.dTxMm, 功率W: st.term.ptW, 波长nm: st.term.lambdaNm, 余量dB: +b.marginDb.toFixed(1) } });
      drawBudget(b);
    };
    bindKind(el, liveUpdate);
    el.querySelector('#d').oninput = (e) => { st.term.dTxMm = st.term.dRxMm = +e.target.value; liveUpdate(); };
    el.querySelector('#p').oninput = (e) => { st.term.ptW = +e.target.value; liveUpdate(); };
    el.querySelectorAll('input').forEach((i) => { i.onchange = () => ui.log('sat_budget', { d: st.term.dTxMm, p: st.term.ptW, lam: st.term.lambdaNm }); });
    el.querySelectorAll('#lam button').forEach((b) => { b.onclick = () => { st.term.lambdaNm = +b.dataset.l; liveUpdate(); }; });
    ui.inst.onResize = liveUpdate; liveUpdate();
  }

  function drawPA(b, pa) {
    const c = ui.inst.fit(); const g = clear2d(c); const W = c.width, H = c.height;
    const cx = W * 0.42, cy = H / 2, k = Math.min(W, H) / 2 / Math.max(60, pa * 1.6, b.thetaUrad * 2.2);
    // 网格（µrad）
    g.strokeStyle = 'rgba(148,163,184,.1)'; for (let u = -100; u <= 100; u += 10) { g.beginPath(); g.moveTo(cx + u * k, 0); g.lineTo(cx + u * k, H); g.stroke(); g.beginPath(); g.moveTo(0, cy + u * k); g.lineTo(W, cy + u * k); g.stroke(); }
    const aim = st.comp ? pa : 0;
    // 光斑（1/e² 半径 = 发散半角）
    const grd = g.createRadialGradient(cx + aim * k, cy, 0, cx + aim * k, cy, b.thetaUrad * k);
    grd.addColorStop(0, 'rgba(244,114,182,.75)'); grd.addColorStop(1, 'rgba(244,114,182,0)');
    g.fillStyle = grd; g.beginPath(); g.arc(cx + aim * k, cy, b.thetaUrad * k * 1.3, 0, 7); g.fill();
    g.strokeStyle = '#f472b6'; g.setLineDash([4, 3]); g.beginPath(); g.arc(cx + aim * k, cy, b.thetaUrad * k, 0, 7); g.stroke(); g.setLineDash([]);
    // 看到的位置（光离开对方时）与将到的位置
    g.fillStyle = '#94a3b8'; g.beginPath(); g.arc(cx, cy, 5, 0, 7); g.fill();
    g.fillStyle = '#5eead4'; g.beginPath(); g.arc(cx + pa * k, cy, 6, 0, 7); g.fill();
    g.strokeStyle = '#5eead4'; g.beginPath(); g.moveTo(cx + 8, cy); g.lineTo(cx + pa * k - 9, cy); g.stroke();
    g.font = `${Math.round(H / 24)}px system-ui`;
    g.fillStyle = '#94a3b8'; g.fillText('看到的 B', cx - 30, cy - 12);
    g.fillStyle = '#5eead4'; g.fillText('光到达时 B 所在', cx + pa * k - 30, cy + 22);
    g.fillStyle = '#9aa8bd'; g.fillText(`超前瞄准角 ${pa.toFixed(1)} µrad = 2·v⊥/c`, 12, 22);
    g.fillText(`光束发散半角 ${b.thetaUrad.toFixed(1)} µrad`, 12, 42);
    // 比例尺
    g.fillStyle = '#e6ecf5'; g.fillRect(12, H - 16, 10 * k, 3); g.fillText('10 µrad', 12, H - 22);
  }
  function modePA() {
    ui.task(`<div class="crumb">案例三 · 超前瞄准</div><h3>瞄准“它将要到的地方”</h3><p>A 看到 B 的光，是 B 在 Δt = R/c 之前发出的；A 发出的光再飞 Δt 才到 B。所以 A 必须把光束打在 B 的“未来位置”：超前角 θ = 2·v⊥/c，v⊥ 是两星相对速度垂直于视线的分量。这个角比光束本身还宽，不补偿就断链。</p>`);
    ui.inst.show('接收面上的光斑（角度空间）', '粉 = 光斑 1/e² 范围');
    const el = ui.controls(kindSeg() + `<div class="row"><button class="btn primary" id="comp"></button></div><div class="readout" id="ro"></div>
      <p class="muted">切换“同轨 / 异轨”看看：异轨链路的相对横向速度随纬度变化，超前角在 26–40 µrad 之间来回摆——终端必须实时算、实时补。这是确定性的物理，不该交给 AI 去“猜”。</p>`);
    liveUpdate = () => {
      const b0 = F.linkBudget(geo.R, 0, st.term);
      const err = st.comp ? 0 : geo.pointAheadUrad;
      const b = F.linkBudget(geo.R, err, st.term);
      el.querySelector('#comp').textContent = st.comp ? '✓ 已补偿超前瞄准（点击关闭）' : '✕ 未补偿：看到哪里打哪里（点击开启）';
      el.querySelector('#ro').innerHTML = `<div class="ro"><small>相对横向速度</small><b>${geo.vPerpKms.toFixed(2)} km/s</b></div><div class="ro"><small>光单程飞行</small><b>${((geo.R / F.C) * 1000).toFixed(1)} ms</b></div>
        <div class="ro"><small>超前瞄准角</small><b>${geo.pointAheadUrad.toFixed(1)} µrad</b></div><div class="ro"><small>B 在这段时间走了</small><b>${(geo.vPerpKms * 1000 * (geo.R / F.C)).toFixed(0)} m</b></div>
        <div class="ro ${b.LpDb > -3 ? 'good' : 'bad'}"><small>指向损耗</small><b>${b.LpDb.toFixed(1)} dB</b></div><div class="ro ${b.marginDb >= 0 ? 'good' : 'bad'}"><small>链路余量</small><b>${b.marginDb.toFixed(1)} dB</b></div>`;
      ui.setContext({ mode: '超前瞄准', task: '理解超前瞄准角', extra: { 超前角µrad: +geo.pointAheadUrad.toFixed(1), 发散角µrad: +b0.thetaUrad.toFixed(1), 已补偿: st.comp } });
      drawPA(b0, geo.pointAheadUrad);
    };
    bindKind(el, liveUpdate);
    el.querySelector('#comp').onclick = () => { st.comp = !st.comp; (st.comp ? ui.sfx.ok : ui.sfx.bad)(); ui.log('sat_pointahead', { comp: st.comp, pa: geo.pointAheadUrad }); liveUpdate(); };
    ui.inst.onResize = liveUpdate; liveUpdate();
  }

  let jitCache = null;
  function jitterRun() {
    const key = JSON.stringify(st.jit);
    if (jitCache?.key === key) return jitCache;
    const x = F.jitterSeries({ rmsUrad: st.jit.rms, duration: 2 });
    const ar = F.fitAR(x.subarray(0, 1000), 16);
    const r0 = F.fsmResidual(x, { bwHz: st.jit.bw, delay: st.jit.delay });
    const r1 = F.fsmResidual(x, { bwHz: st.jit.bw, delay: st.jit.delay, predictor: ar });
    jitCache = { key, x, r0, r1, rms: [F.rmsOf(x, 1000), F.rmsOf(r0, 1000), F.rmsOf(r1, 1000)] };
    return jitCache;
  }
  function modeJit() {
    st.comp = true;
    ui.task(`<div class="crumb">案例三 · 抖动与 AI 预测</div><h3>平台在抖，光束要稳</h3><p>反作用轮的 37 Hz、74 Hz 谐波让卫星平台微微抖动。快反镜（FSM）闭环把光束拉回来，但测量和计算有<b>延迟</b>：延迟一大，镜子总是“慢半拍”，甚至把抖动放大。AI（自回归模型，用前 1 秒数据现场拟合）预测几毫秒后的抖动，提前把镜子摆过去。前 1 秒用于训练，只统计后 1 秒。</p>`);
    ui.inst.show('指向误差时间序列', '后 1 秒（测试段）');
    const el = ui.controls(`<div class="ctl"><label>平台抖动（RMS） <b id="jv"></b></label><input type="range" id="j" min="2" max="15" step="0.5" value="${st.jit.rms}"></div>
      <div class="ctl"><label>快反镜带宽 <b id="bv"></b></label><input type="range" id="b" min="20" max="250" step="5" value="${st.jit.bw}"></div>
      <div class="ctl"><label>控制延迟 <b id="lv"></b></label><input type="range" id="l" min="1" max="8" step="1" value="${st.jit.delay}"></div>
      <div class="row"><button class="btn" id="ai"></button></div>
      <div class="readout" id="ro"></div>`);
    const upd = () => {
      el.querySelector('#jv').textContent = st.jit.rms + ' µrad'; el.querySelector('#bv').textContent = st.jit.bw + ' Hz'; el.querySelector('#lv').textContent = st.jit.delay + ' ms';
      el.querySelector('#ai').textContent = st.jit.ai ? '🧠 AI 预测前馈：开' : '🧠 AI 预测前馈：关';
      el.querySelector('#ai').className = 'btn' + (st.jit.ai ? ' primary' : '');
      const r = jitterRun();
      const out = (res) => F.outageFraction(res, geo.R, st.term, 0, 1000);
      const o = [out(r.x), out(r.r0), out(r.r1)];
      const use = st.jit.ai ? 2 : 1;
      el.querySelector('#ro').innerHTML = `<div class="ro"><small>不控制 · 残差 RMS</small><b>${r.rms[0].toFixed(2)} µrad</b></div><div class="ro ${r.rms[1] > r.rms[0] ? 'bad' : ''}"><small>快反镜 · 残差 RMS</small><b>${r.rms[1].toFixed(2)} µrad</b></div>
        <div class="ro ${st.jit.ai ? 'good' : ''}"><small>快反镜 + AI · 残差</small><b>${r.rms[2].toFixed(2)} µrad</b></div><div class="ro"><small>光束发散半角</small><b>${F.divergenceUrad(st.term.dTxMm, st.term.lambdaNm).toFixed(1)} µrad</b></div>
        <div class="ro ${o[use] > 0.01 ? 'bad' : 'good'}"><small>断链时间占比（当前方案）</small><b>${(o[use] * 100).toFixed(2)}%</b></div><div class="ro"><small>不控制时断链</small><b>${(o[0] * 100).toFixed(2)}%</b></div>`;
      ui.setContext({ mode: '抖动与 AI 预测', task: '比较快反镜与 AI 预测前馈对指向误差和断链的影响', extra: { ...st.jit, rms: r.rms.map((v) => +v.toFixed(2)), outage: o.map((v) => +v.toFixed(4)) } });
      const c = ui.inst.fit();
      const pts = (arr) => Array.from(arr.subarray(1000, 1400), (v, i) => [i, v]);
      const m = Math.max(5, ...Array.from(r.x.subarray(1000, 1400), Math.abs)) * 1.15;
      plot(c, { x: [0, 400], y: [-m, m], xlabel: 'ms', ylabel: 'µrad', series: [
        { pts: pts(r.x), color: 'rgba(148,163,184,.55)', width: 1 },
        { pts: pts(r.r0), color: '#38bdf8', width: 1.4 },
        ...(st.jit.ai ? [{ pts: pts(r.r1), color: '#f472b6', width: 1.8 }] : []),
      ] });
    };
    const bind = (id, k) => { el.querySelector('#' + id).oninput = (e) => { st.jit[k] = +e.target.value; upd(); }; el.querySelector('#' + id).onchange = () => ui.log('sat_jitter', { ...st.jit }); };
    bind('j', 'rms'); bind('b', 'bw'); bind('l', 'delay');
    el.querySelector('#ai').onclick = () => { st.jit.ai = !st.jit.ai; (st.jit.ai ? ui.sfx.ok : ui.sfx.toggle)(false); upd(); ui.log('sat_jitter', { ...st.jit }); };
    liveUpdate = null; ui.inst.onResize = upd; upd();
  }

  ui.modes([{ key: 'budget', label: '① 链路预算' }, { key: 'pa', label: '② 超前瞄准' }, { key: 'jit', label: '③ 抖动与 AI' }],
    (k) => ({ budget: modeBudget, pa: modePA, jit: modeJit }[k])());

  return { stage: S, dispose() { labA.el.remove(); labB.el.remove(); S.dispose(); } };
}
