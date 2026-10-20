// 三个案例共用的三维舞台：渲染器、相机、轨道控制、泛光、标签投影、帧循环与清理。只负责画。

import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { EffectComposer } from '../vendor/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/postprocessing/OutputPass.js';
import { RoomEnvironment } from '../vendor/environments/RoomEnvironment.js';

export function createStage(container, { bg = 0x04060c, fog = null, bloom = [0.8, 0.5, 0.25], fov = 45, near = 0.1, far = 2000, env = 0.5, exposure = 1.0 } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;
  container.appendChild(renderer.domElement);
  renderer.domElement.style.display = 'block';

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(bg);
  if (fog) scene.fog = fog;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = env;

  const camera = new THREE.PerspectiveCamera(fov, 1, near, far);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.08;

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), ...bloom);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  const frames = new Set();
  const labels = [];
  const clock = new THREE.Clock();
  let alive = true, raf = 0, fly = null;

  function resize() {
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    renderer.setSize(w, h, false); composer.setSize(w, h); bloomPass.setSize(w, h);
    renderer.domElement.style.width = w + 'px'; renderer.domElement.style.height = h + 'px';
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(container); resize();

  const v = new THREE.Vector3();
  function placeLabels() {
    const w = container.clientWidth, h = container.clientHeight;
    for (const L of labels) {
      L.obj.getWorldPosition(v); v.add(L.offset);
      const behind = v.clone().sub(camera.position).dot(camera.getWorldDirection(new THREE.Vector3())) < 0;
      v.project(camera);
      const show = L.visible() && !behind && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
      L.el.style.display = show ? 'block' : 'none';
      if (show) { L.el.style.left = ((v.x + 1) / 2) * w + 'px'; L.el.style.top = ((1 - v.y) / 2) * h + 'px'; }
    }
  }

  function loop() {
    if (!alive) return;
    raf = requestAnimationFrame(loop);
    if (document.hidden) return;
    const raw = clock.getDelta(), dt = Math.min(0.05, raw), t = clock.elapsedTime;
    const dtReal = Math.min(0.5, raw); // 用于“趋近目标”的插值：低帧率设备上也按真实时间收敛
    if (fly) {
      // 按真实时间推进（不受单帧 dt 上限影响），低帧率设备上镜头也准时到位
      fly.k = Math.min(1, (performance.now() - fly.t0ms) / (fly.dur * 1000));
      const e = fly.k < 0.5 ? 4 * fly.k ** 3 : 1 - (-2 * fly.k + 2) ** 3 / 2;
      camera.position.lerpVectors(fly.p0, fly.p1, e); controls.target.lerpVectors(fly.t0, fly.t1, e);
      if (fly.k >= 1) { const done = fly.done; fly = null; done?.(); }
    }
    controls.update();
    for (const f of frames) f(dt, t, dtReal);
    composer.render();
    placeLabels();
  }
  loop();

  return {
    THREE, renderer, scene, camera, controls, composer, bloom: bloomPass, container,
    onFrame(fn) { frames.add(fn); return () => frames.delete(fn); },
    // 三维标签：HTML 元素跟随物体
    label(obj, text, { offset = [0, 0, 0], cls = '', visible = () => true } = {}) {
      const el = document.createElement('div'); el.className = 'tag3d ' + cls; el.innerHTML = text;
      container.parentElement.appendChild(el);
      const L = { obj, el, offset: new THREE.Vector3(...offset), visible };
      labels.push(L); return L;
    },
    flyTo(pos, target, dur = 1.4, done) { fly = { p0: camera.position.clone(), p1: new THREE.Vector3(...pos), t0: controls.target.clone(), t1: new THREE.Vector3(...target), k: 0, dur, done, t0ms: performance.now() }; },
    pick(ev, objects) {
      const r = renderer.domElement.getBoundingClientRect();
      const p = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      const rc = new THREE.Raycaster(); rc.setFromCamera(p, camera);
      return rc.intersectObjects(objects, true)[0] || null;
    },
    dispose() {
      alive = false; cancelAnimationFrame(raf); ro.disconnect(); controls.dispose();
      labels.forEach((L) => L.el.remove());
      scene.traverse((o) => { o.geometry?.dispose?.(); const m = o.material; (Array.isArray(m) ? m : m ? [m] : []).forEach((x) => { x.map?.dispose?.(); x.dispose?.(); }); });
      envTex.dispose(); pmrem.dispose(); composer.dispose?.(); renderer.dispose(); renderer.domElement.remove();
    },
  };
}

// 带辉光的发光材质（加色混合，不写深度）
export function glowMat(THREE, color, opacity = 1) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
}

// 简易二维绘图工具（仪器窗）
export function clear2d(c, bg = '#060a14') { const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height); return g; }
