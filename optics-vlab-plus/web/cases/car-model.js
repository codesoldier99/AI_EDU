// 程序化三维汽车：侧面轮廓挤出成车身 + 玻璃舱 + 轮毂轮胎 + 灯组 + 车顶激光雷达。
// 不加载任何模型文件（零依赖、离线可用）；尺寸按中型 SUV：长 4.7 m、宽 1.9 m、高 1.65 m。

export function buildCar(THREE, { color = 0xf2f5fa, lidar = true, detail = 'high' } = {}) {
  const car = new THREE.Group();
  const Lc = 4.7, Wc = 1.9;
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: 0.55, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.06 });
  const black = new THREE.MeshStandardMaterial({ color: 0x0b0d12, metalness: 0.4, roughness: 0.5 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0a1626, metalness: 0.1, roughness: 0.05, transmission: 0.25, transparent: true, opacity: 0.88, clearcoat: 1 });

  // ---- 车身侧面轮廓（x 向前，y 向上），单位 m ----
  const body = new THREE.Shape();
  body.moveTo(-2.35, 0.32);
  body.lineTo(-2.35, 0.78);
  body.quadraticCurveTo(-2.33, 0.98, -2.15, 1.02);         // 尾部
  body.lineTo(2.05, 0.98);
  body.quadraticCurveTo(2.33, 0.92, 2.35, 0.7);            // 车头
  body.lineTo(2.35, 0.36);
  body.quadraticCurveTo(2.33, 0.26, 2.2, 0.26);
  // 前轮拱
  body.lineTo(1.82, 0.26); body.absarc(1.42, 0.36, 0.42, 0, Math.PI, false);
  body.lineTo(-1.02, 0.26); body.absarc(-1.42, 0.36, 0.42, 0, Math.PI, false);
  body.lineTo(-2.2, 0.26);
  body.quadraticCurveTo(-2.33, 0.26, -2.35, 0.32);
  const bodyGeo = new THREE.ExtrudeGeometry(body, { depth: Wc - 0.16, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.07, bevelSegments: detail === 'high' ? 5 : 2, curveSegments: detail === 'high' ? 24 : 8 });
  bodyGeo.translate(0, 0, -(Wc - 0.16) / 2);
  const bodyMesh = new THREE.Mesh(bodyGeo, paint); car.add(bodyMesh);

  // ---- 玻璃舱（略窄、带溜背） ----
  const cab = new THREE.Shape();
  cab.moveTo(-2.05, 1.0);
  cab.lineTo(-1.92, 1.5);
  cab.quadraticCurveTo(-1.8, 1.62, -1.5, 1.63);
  cab.lineTo(0.55, 1.62);
  cab.quadraticCurveTo(0.8, 1.6, 1.0, 1.42);
  cab.lineTo(1.55, 1.0);
  cab.lineTo(-2.05, 1.0);
  const cabGeo = new THREE.ExtrudeGeometry(cab, { depth: Wc - 0.42, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 4, curveSegments: 16 });
  cabGeo.translate(0, 0, -(Wc - 0.42) / 2);
  car.add(new THREE.Mesh(cabGeo, glass));
  // 车顶（覆盖在玻璃舱上的车漆面板）与 A/B/C 柱
  const roof = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.05, Wc - 0.38), paint); roof.position.set(-0.5, 1.665, 0); car.add(roof);
  for (const [x, ang] of [[0.86, -0.78], [-0.35, 0], [-1.88, 0.25]]) for (const z of [-1, 1]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.66, 0.05), x > 0.5 || x < -1.5 ? paint : black);
    p.position.set(x, 1.32, z * (Wc - 0.42) / 2 + z * 0.04); p.rotation.z = ang; car.add(p);
  }
  // 车顶行李架
  for (const z of [-1, 1]) { const r = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.04, 0.04), black); r.position.set(-0.6, 1.71, z * 0.68); car.add(r); }

  // ---- 灯组 ----
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xdff4ff, emissiveIntensity: 3, toneMapped: false });
  const drlMat = new THREE.MeshStandardMaterial({ color: 0x5eead4, emissive: 0x5eead4, emissiveIntensity: 2.5, toneMapped: false });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0xff2030, emissive: 0xff1020, emissiveIntensity: 2.5, toneMapped: false });
  for (const z of [-1, 1]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.09, 0.42), headMat); h.position.set(2.4, 0.8, z * 0.62); car.add(h);
    const d = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.025, 0.55), drlMat); d.position.set(2.39, 0.9, z * 0.55); car.add(d);
  }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.02, 1.2), drlMat); bar.position.set(2.4, 0.95, 0); car.add(bar);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 1.75), tailMat); tail.position.set(-2.42, 0.92, 0); car.add(tail);
  // 前格栅、下护板、侧裙
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.26, 1.1), black); grille.position.set(2.43, 0.55, 0); car.add(grille);
  for (const z of [-1, 1]) { const sk = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.1, 0.05), black); sk.position.set(0, 0.32, z * (Wc / 2 - 0.0)); car.add(sk); }
  // 后视镜
  for (const z of [-1, 1]) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.2), paint); m.position.set(1.0, 1.08, z * 1.02); car.add(m); }

  // ---- 车轮 ----
  const wheels = [];
  const tireGeo = new THREE.TorusGeometry(0.29, 0.1, 16, 40);
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xc7ced9, metalness: 1, roughness: 0.25 });
  for (const x of [1.42, -1.42]) for (const z of [-1, 1]) {
    const w = new THREE.Group();
    const tire = new THREE.Mesh(tireGeo, tireMat); tire.scale.set(1, 1, 1.9); w.add(tire);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.16, 32).rotateX(Math.PI / 2), rimMat); w.add(rim);
    for (let k = 0; k < 5; k++) { const sp = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.42, 0.04), rimMat); sp.rotation.z = (k / 5) * Math.PI; sp.position.z = z * 0.09; w.add(sp); }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.2, 16).rotateX(Math.PI / 2), black); w.add(hub);
    w.position.set(x, 0.38, z * (Wc / 2 - 0.12)); car.add(w); wheels.push(w);
  }

  // ---- 车顶激光雷达 ----
  let lidarHead = null;
  if (lidar) {
    lidarHead = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.36), black); base.position.y = 0.03; lidarHead.add(base);
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 0.16, 32), new THREE.MeshStandardMaterial({ color: 0xe5e7eb, metalness: 0.6, roughness: 0.3 })); shell.position.y = 0.14; lidarHead.add(shell);
    const win = new THREE.Mesh(new THREE.CylinderGeometry(0.131, 0.141, 0.07, 32, 1, true), new THREE.MeshPhysicalMaterial({ color: 0x07121f, metalness: 0.2, roughness: 0.05, clearcoat: 1, emissive: 0x0b3b44, emissiveIntensity: 0.6, side: THREE.DoubleSide }));
    win.position.y = 0.14; lidarHead.add(win);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.136, 0.006, 8, 48), drlMat); ring.rotation.x = Math.PI / 2; ring.position.y = 0.185; lidarHead.add(ring);
    lidarHead.position.set(0.55, 1.69, 0);
    car.add(lidarHead);
    // 前保险杠两侧补盲雷达与前视摄像头
    for (const z of [-1, 1]) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 0.1), black); s.position.set(2.42, 0.45, z * 0.75); car.add(s); }
    const cam = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.16), black); cam.position.set(0.95, 1.5, 0); car.add(cam);
  }
  car.traverse((o) => { if (o.isMesh) { o.castShadow = detail === 'high'; o.receiveShadow = false; } });
  return { car, wheels, lidarHead, paint };
}
