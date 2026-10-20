// 首页 3D 背景：一块 N-SF11 棱镜把白光分成光谱。
// 光线不是贴图：每条色光都按 Snell 定律逐波长追迹（折射率来自 core/optics.js 的 Sellmeier 系数）。
// 本文件只负责画和音效，不参与任何实验计分。

import * as THREE from 'three';
import { EffectComposer } from './vendor/postprocessing/EffectComposer.js';
import { RenderPass } from './vendor/postprocessing/RenderPass.js';
import { UnrealBloomPass } from './vendor/postprocessing/UnrealBloomPass.js';
import { OutputPass } from './vendor/postprocessing/OutputPass.js';
import { RoomEnvironment } from './vendor/environments/RoomEnvironment.js';
import { refractiveIndex, wavelengthToRGB } from './core/optics.js';
import { sfx, wireGlobalSfx, muteButton } from './sfx.js';

wireGlobalSfx();
document.getElementById('muteSlot').appendChild(muteButton());

// ---------- 把实验空间带来的 ticket 等参数原样传给实验页 ----------
// 注意：ticket 是 Base64，可能含 "+"，这里不经 URLSearchParams 解码，直接拼接原始查询串
const rawQuery = location.search.replace(/^\?/, '');
if (rawQuery) {
  document.querySelectorAll('a[href^="lab.html"], a[href^="cases.html"]').forEach((a) => {
    const [base, hash = ''] = a.getAttribute('href').split('#');
    const join = base.includes('?') ? '&' : '?';
    a.setAttribute('href', base + join + rawQuery + (hash ? '#' + hash : ''));
  });
}

// ---------- 渲染器 ----------
const canvas = document.getElementById('bg');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch {
  canvas.style.background = 'radial-gradient(ellipse at 60% 40%, #10203a, #04060c 70%)';
}

if (renderer) {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x04060c);
  scene.fog = new THREE.FogExp2(0x04060c, 0.03);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.6;
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
  camera.position.set(2.5, 1.2, 13);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.7, 0.45, 0.3);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  scene.add(new THREE.AmbientLight(0x6080ff, 0.35));
  const key = new THREE.PointLight(0x5eead4, 40, 30); key.position.set(-4, 5, 6); scene.add(key);
  const rim = new THREE.PointLight(0xa78bfa, 30, 30); rim.position.set(6, -2, 4); scene.add(rim);

  // 整个装置放在一个组里，便于拖动旋转与鼠标视差
  const rig = new THREE.Group();
  rig.position.set(4.2, 0.4, -1);
  scene.add(rig);

  // ---------- 棱镜（等边三角形截面，顶角 60°） ----------
  const S = 2.6; // 边长
  const H = (S * Math.sqrt(3)) / 2;
  const V = [new THREE.Vector2(-S / 2, -H / 3), new THREE.Vector2(S / 2, -H / 3), new THREE.Vector2(0, (2 * H) / 3)];
  const shape = new THREE.Shape(V);
  const depth = 2.2;
  const prismGeo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 2 });
  prismGeo.translate(0, 0, -depth / 2);
  const prismMat = new THREE.MeshPhysicalMaterial({
    color: 0xcfe9ff, metalness: 0, roughness: 0.04, transmission: 1, thickness: 1.2, ior: 1.78,
    iridescence: 0.6, iridescenceIOR: 1.3, clearcoat: 1, transparent: true, opacity: 0.7, envMapIntensity: 1.4, attenuationColor: new THREE.Color(0x9fdcff), attenuationDistance: 3,
  });
  const prism = new THREE.Mesh(prismGeo, prismMat);
  rig.add(prism);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(prismGeo, 30), new THREE.LineBasicMaterial({ color: 0x9ff7ea, transparent: true, opacity: 0.85 }));
  rig.add(edges);

  // ---------- 2D 光线追迹（棱镜截面平面内） ----------
  const faces = [[V[2], V[0]], [V[1], V[2]], [V[0], V[1]]]; // 左面、右面、底面
  const sub = (a, b) => new THREE.Vector2(a.x - b.x, a.y - b.y);
  function hit(o, d, [a, b]) {
    const e = sub(b, a);
    const den = d.x * e.y - d.y * e.x;
    if (Math.abs(den) < 1e-9) return null;
    const t = ((a.x - o.x) * e.y - (a.y - o.y) * e.x) / den;
    const u = ((a.x - o.x) * d.y - (a.y - o.y) * d.x) / den;
    if (t <= 1e-6 || u < 0 || u > 1) return null;
    return { t, p: new THREE.Vector2(o.x + d.x * t, o.y + d.y * t), n: new THREE.Vector2(e.y, -e.x).normalize() };
  }
  function refract(d, n, n1, n2) {
    let nn = n.clone(); let cosi = -d.dot(nn);
    if (cosi < 0) { nn.negate(); cosi = -cosi; }
    const eta = n1 / n2; const k = 1 - eta * eta * (1 - cosi * cosi);
    if (k < 0) return null;
    return d.clone().multiplyScalar(eta).add(nn.multiplyScalar(eta * cosi - Math.sqrt(k))).normalize();
  }
  // 入射点在左面中部，入射角 64°（N-SF11 折射率高，小于约 58° 时紫光会在出射面全反射）
  const entry = new THREE.Vector2().lerpVectors(V[0], V[2], 0.48);
  const nLeft = new THREE.Vector2(V[2].y - V[0].y, -(V[2].x - V[0].x)).normalize().negate();
  const inc = THREE.MathUtils.degToRad(64);
  const dirIn = nLeft.clone().negate().rotateAround(new THREE.Vector2(), inc);
  const src = entry.clone().addScaledVector(dirIn, -7);

  const beamGroup = new THREE.Group(); rig.add(beamGroup);
  const tube = (pts, color, r, opacity = 1) => {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p.x, p.y, 0)), false, 'catmullrom', 0);
    const m = new THREE.Mesh(new THREE.TubeGeometry(curve, pts.length * 8, r, 8, false),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }));
    beamGroup.add(m); return m;
  };
  const white = tube([src, entry], new THREE.Color(1.3, 1.3, 1.3), 0.028);
  const rays = [];
  for (let l = 405; l <= 695; l += 14.5) {
    const n = refractiveIndex('N-SF11', l);
    const d1 = refract(dirIn, nLeft, 1, n) || dirIn;
    const h2 = hit(entry, d1, faces[1]) || hit(entry, d1, faces[2]);
    if (!h2) continue;
    const d2 = refract(d1, h2.n, n, 1);
    if (!d2) continue;
    const end = h2.p.clone().addScaledVector(d2, 16);
    const [r, g, b] = wavelengthToRGB(l);
    const col = new THREE.Color(r * 1.15, g * 1.15, b * 1.15);
    tube([entry, h2.p], col, 0.01, 0.5);
    const outer = tube([h2.p, end], col, 0.012, 0.8);
    rays.push({ from: h2.p.clone(), dir: d2.clone(), col, mesh: outer });
  }

  // 光子：沿每条色光飞行的小亮点
  const photonGeo = new THREE.BufferGeometry();
  const PH = rays.length * 14;
  const pPos = new Float32Array(PH * 3), pCol = new Float32Array(PH * 3), pT = new Float32Array(PH);
  for (let i = 0; i < PH; i++) { const ray = rays[i % rays.length]; pT[i] = Math.random(); pCol.set([ray.col.r, ray.col.g, ray.col.b], i * 3); }
  photonGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  photonGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const photons = new THREE.Points(photonGeo, new THREE.PointsMaterial({ size: 0.09, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  rig.add(photons);

  // 远处的接收屏：光谱落点
  const screenX = rays.length ? rays[0].from.x + rays[0].dir.x * 16 : 14;
  const specStrip = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 6), new THREE.MeshBasicMaterial({ color: 0x1b2a44 }));
  specStrip.position.set(screenX, 0, -0.2); rig.add(specStrip);

  // ---------- 环境：星尘、地网、光环 ----------
  const starGeo = new THREE.BufferGeometry();
  const NS = 2600; const sp = new Float32Array(NS * 3);
  for (let i = 0; i < NS; i++) { sp[i * 3] = (Math.random() - 0.5) * 90; sp[i * 3 + 1] = (Math.random() - 0.5) * 50; sp[i * 3 + 2] = -Math.random() * 60 + 8; }
  starGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ size: 0.06, color: 0x9fd8ff, transparent: true, opacity: 0.7, depthWrite: false }));
  scene.add(stars);

  const gridMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0x2dd4bf) } },
    vertexShader: 'varying vec2 vUv; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }',
    fragmentShader: `uniform float uTime; uniform vec3 uColor; varying vec3 vW;
      float line(float x){ float f=abs(fract(x)-.5); return smoothstep(.5,.47,f)*0.+smoothstep(.03,.0,.5-f); }
      void main(){ vec2 p=vW.xz; float g=max(line(p.x*.5),line(p.y*.5+uTime*.15));
        float d=length(p-vec2(3.,0.)); float fade=exp(-d*.07);
        float ring=smoothstep(.12,.0,abs(d-mod(uTime*2.2,26.)))*.8;
        gl_FragColor=vec4(uColor*(g*.4+ring), (g*.28+ring*.5)*fade); }`,
  });
  const grid = new THREE.Mesh(new THREE.PlaneGeometry(120, 120), gridMat);
  grid.rotation.x = -Math.PI / 2; grid.position.y = -2.6; scene.add(grid);

  const rings = [];
  for (let i = 0; i < 3; i++) {
    const r = new THREE.Mesh(new THREE.TorusGeometry(2.4 + i * 0.55, 0.006, 6, 160),
      new THREE.MeshBasicMaterial({ color: i === 1 ? 0xa78bfa : 0x5eead4, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending }));
    r.rotation.set(Math.PI / 2.4 + i * 0.3, i * 0.6, 0); rig.add(r); rings.push(r);
  }
  // 冲击波：点击棱镜时扩散
  const shock = new THREE.Mesh(new THREE.RingGeometry(0.98, 1, 96), new THREE.MeshBasicMaterial({ color: 0x9ff7ea, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  rig.add(shock);

  // ---------- 交互：拖动旋转、鼠标视差、点击棱镜 ----------
  const pointer = new THREE.Vector2(); let drag = null; let yaw = 0.75, pitch = 0.16, yawT = yaw, pitchT = pitch;
  let pulse = 0, warp = 0;
  const ray = new THREE.Raycaster();
  let baseYaw = yaw;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, yaw: yawT, pitch: pitchT, moved: 0 }; });
  addEventListener('pointermove', (e) => {
    pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
      yawT = drag.yaw + dx * 0.006; pitchT = THREE.MathUtils.clamp(drag.pitch + dy * 0.004, -0.6, 0.7);
    }
  });
  addEventListener('pointerup', (e) => {
    if (drag && drag.moved < 5 && e.target === canvas) {
      ray.setFromCamera(pointer, camera);
      if (ray.intersectObject(prism).length) { pulse = 1; sfx.scan(); setTimeout(() => sfx.ok(), 160); }
      else sfx.click();
    }
    if (drag) baseYaw = yawT;
    drag = null;
  });

  // ---------- 页面跳转：先“跃迁”再离开，让音效和动画走完 ----------
  document.querySelectorAll('a.card-link, #go, .btn-line').forEach((a) => {
    a.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || reduced) return;
      e.preventDefault(); warp = 0.001;
      document.body.classList.add('warping');
      setTimeout(() => { location.href = a.href; }, 520);
    });
  });

  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false); composer.setSize(w, h); bloom.setSize(w, h);
    camera.aspect = w / h;
    // 窄屏时把装置挪到中间偏下，避免压住标题
    if (w < 900) { rig.position.set(1.2, -4.6, -6); camera.fov = 55; } else { rig.position.set(4.2, 0.4, -1); camera.fov = 42; }
    camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize); resize();

  const clock = new THREE.Clock();
  let visible = true;
  document.addEventListener('visibilitychange', () => { visible = !document.hidden; if (visible) loop(); });
  function loop() {
    if (!visible) return;
    const dt = Math.min(0.05, clock.getDelta()); const t = clock.elapsedTime;
    const scrollF = Math.min(1, scrollY / innerHeight);
    // 缓慢摆动（不整圈旋转），让入射白光始终来自画面深处、不压住左侧文字
    if (!reduced && !drag) yawT = baseYaw + Math.sin(t * 0.12) * 0.25;
    yaw += (yawT - yaw) * 0.06; pitch += (pitchT - pitch) * 0.06;
    rig.rotation.y = yaw + pointer.x * 0.12; rig.rotation.x = pitch - pointer.y * 0.06;
    camera.position.x = 2.5 + pointer.x * 0.6; camera.position.y = 1.2 + pointer.y * 0.4 + scrollF * 2;
    camera.position.z = 13 + scrollF * 4 - warp * 9;
    camera.lookAt(rig.position.x * 0.55, rig.position.y * 0.6 - scrollF, 0);

    // 光子流
    for (let i = 0; i < PH; i++) {
      const r0 = rays[i % rays.length]; if (!r0) continue;
      pT[i] = (pT[i] + dt * (0.08 + 0.4 * warp + pulse * 0.3)) % 1;
      const s = pT[i] * 16;
      pPos[i * 3] = r0.from.x + r0.dir.x * s; pPos[i * 3 + 1] = r0.from.y + r0.dir.y * s; pPos[i * 3 + 2] = 0;
    }
    photonGeo.attributes.position.needsUpdate = true;

    // 呼吸与脉冲
    const breath = 0.85 + 0.15 * Math.sin(t * 1.7);
    white.material.opacity = Math.min(1, breath + pulse);
    rays.forEach((r, i) => { r.mesh.material.opacity = 0.55 + 0.3 * Math.sin(t * 2 + i * 0.4) + pulse * 0.4; });
    bloom.strength = 0.7 + pulse * 1.2 + warp * 2;
    edges.material.opacity = 0.6 + 0.3 * Math.sin(t * 2.3) + pulse * 0.4;
    rings.forEach((r, i) => { r.rotation.z += dt * (0.12 + i * 0.07) * (1 + pulse * 4); });
    if (pulse > 0) {
      const k = 1 - pulse; shock.scale.setScalar(0.5 + k * 9); shock.material.opacity = pulse * 0.8; shock.lookAt(camera.position);
      pulse = Math.max(0, pulse - dt * 0.9);
    } else shock.material.opacity = 0;
    if (warp > 0) warp = Math.min(1, warp + dt * 2.4);
    stars.rotation.y = t * 0.004; stars.position.z = warp * 20;
    gridMat.uniforms.uTime.value = t;

    composer.render();
    requestAnimationFrame(loop);
  }
  loop();
}

// ---------- 数字滚动 ----------
const io = new IntersectionObserver((ents) => {
  for (const e of ents) {
    if (!e.isIntersecting) continue;
    e.target.querySelectorAll('b[data-to]').forEach((b, i) => {
      const to = +b.dataset.to; const t0 = performance.now() + 900 + i * 120;
      const step = (now) => {
        const k = Math.max(0, Math.min(1, (now - t0) / 1100));
        b.textContent = Math.round(to * (1 - Math.pow(1 - k, 3)));
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    io.unobserve(e.target);
  }
});
io.observe(document.getElementById('stats'));

// ---------- 卡片：鼠标跟随的 3D 倾斜 ----------
document.querySelectorAll('.card, .case').forEach((c) => {
  c.addEventListener('pointermove', (e) => {
    const r = c.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
    c.style.transform = `perspective(900px) rotateY(${x * 8}deg) rotateX(${-y * 8}deg) translateY(-4px)`;
  });
  c.addEventListener('pointerleave', () => { c.style.transform = ''; });
});
