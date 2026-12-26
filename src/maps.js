import * as THREE from 'three';

function makeCanvasTex(drawFn, repeatX = 1, repeatY = 1) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  drawFn(ctx, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.userData.canvas = c;
  return tex;
}

const textures = {
  wood: () => makeCanvasTex((ctx, w, h) => {
    ctx.fillStyle = '#a47148';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#8b5a34';
    for (let y = 0; y < h; y += 32) {
      ctx.fillRect(0, y, w, 3);
      ctx.fillRect((y * 3) % w, y, 2, 32);
    }
  }, 6, 6),
  checker: (c1 = '#f1f5f9', c2 = '#334155') => makeCanvasTex((ctx, w, h) => {
    const s = 64;
    for (let y = 0; y < h; y += s) {
      for (let x = 0; x < w; x += s) {
        ctx.fillStyle = ((x / s + y / s) % 2 === 0) ? c1 : c2;
        ctx.fillRect(x, y, s, s);
      }
    }
  }, 5, 5),
  stripes: (c1 = '#ef4444', c2 = '#fef3c7') => makeCanvasTex((ctx, w, h) => {
    ctx.fillStyle = c2;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = c1;
    for (let y = 0; y < h; y += 32) ctx.fillRect(0, y, w, 16);
  }, 2, 2),
  backroomsWall: () => makeCanvasTex((ctx, w, h) => {
    ctx.fillStyle = '#e6d27a';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#cbb354';
    for (let x = 0; x < w; x += 32) ctx.fillRect(x, 0, 12, h);
    ctx.fillStyle = '#9e8836';
    ctx.fillRect(0, h - 22, w, 22);
  }, 4, 1),
  backroomsFloor: () => makeCanvasTex((ctx, w, h) => {
    ctx.fillStyle = '#b9a356';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#a38d42';
    for (let i = 0; i < 180; i++) {
      ctx.fillRect((i * 37) % w, (i * 53) % h, 6, 6);
    }
  }, 6, 6),
  brick: () => makeCanvasTex((ctx, w, h) => {
    ctx.fillStyle = '#b4533c';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#e2d5c8';
    for (let y = 0; y < h; y += 32) {
      ctx.fillRect(0, y, w, 4);
      const off = ((y / 32) % 2) * 32;
      for (let x = off; x < w; x += 64) ctx.fillRect(x, y, 4, 32);
    }
  }, 3, 2),
  dots: (bg = '#ec4899', dot = '#fde047') => makeCanvasTex((ctx, w, h) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = dot;
    for (let y = 24; y < h; y += 48) {
      for (let x = 24; x < w; x += 48) {
        ctx.beginPath();
        ctx.arc(x, y, 12, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, 2, 2),
  books: () => makeCanvasTex((ctx, w, h) => {
    ctx.fillStyle = '#5c3d2e';
    ctx.fillRect(0, 0, w, h);
    const colors = ['#ef4444', '#3b82f6', '#10b981', '#f59e0b', '#a855f7', '#ec4899'];
    for (let shelf = 0; shelf < 4; shelf++) {
      const sy = shelf * 64;
      ctx.fillStyle = '#3e2723';
      ctx.fillRect(0, sy + 56, w, 8);
      for (let x = 8; x < w - 16; x += 18) {
        ctx.fillStyle = colors[(x + shelf * 7) % colors.length];
        ctx.fillRect(x, sy + 12 + (x % 10), 14, 44 - (x % 10));
      }
    }
  }, 1, 1),
  art: (c1 = '#38bdf8', c2 = '#f43f5e') => makeCanvasTex((ctx, w, h) => {
    ctx.fillStyle = '#fefce8';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = c1;
    ctx.beginPath();
    ctx.arc(90, 100, 55, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = c2;
    ctx.fillRect(110, 110, 100, 95);
  }, 1, 1)
};

export function buildMap(scene, mapId = 'living_room') {
  const group = new THREE.Group();
  const colliders = [];
  const propMeshes = [];

  const ROOM_W = 24;
  const ROOM_D = 24;
  const WALL_H = 6.5;

  function addBox(w, h, d, x, y, z, matOpts, collide = true) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.75, ...matOpts });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    propMeshes.push(mesh);
    if (collide) {
      colliders.push({
        minX: x - w / 2,
        maxX: x + w / 2,
        minZ: z - d / 2,
        maxZ: z + d / 2,
        maxY: y + h / 2
      });
    }
    return mesh;
  }

  // Floor
  const floorTex = mapId === 'art_studio'
    ? textures.checker('#f8fafc', '#1e293b')
    : mapId === 'backrooms'
      ? textures.backroomsFloor()
      : textures.wood();

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(ROOM_W, ROOM_D),
    new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.85 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);
  propMeshes.push(floor);

  // Ceiling (allows ceiling-sticking!)
  const ceilingTex = mapId === 'backrooms' ? textures.checker('#f8fafc', '#cbd5e1') : null;
  const ceiling = new THREE.Mesh(
    new THREE.PlaneGeometry(ROOM_W, ROOM_D),
    new THREE.MeshStandardMaterial({
      color: mapId === 'backrooms' ? 0xf8fafc : 0xe2e8f0,
      map: ceilingTex,
      roughness: 0.9
    })
  );
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = WALL_H;
  group.add(ceiling);
  propMeshes.push(ceiling);

  // Outer Walls
  if (mapId === 'backrooms') {
    const brWall = { map: textures.backroomsWall() };
    addBox(ROOM_W, WALL_H, 0.5, 0, WALL_H / 2, -ROOM_D / 2, brWall);
    addBox(ROOM_W, WALL_H, 0.5, 0, WALL_H / 2, ROOM_D / 2, brWall);
    addBox(0.5, WALL_H, ROOM_D, -ROOM_W / 2, WALL_H / 2, 0, brWall);
    addBox(0.5, WALL_H, ROOM_D, ROOM_W / 2, WALL_H / 2, 0, brWall);
  } else {
    const wallMat = mapId === 'art_studio' ? { color: 0xe2e8f0 } : { color: 0xfef3c7 };
    addBox(ROOM_W, WALL_H, 0.5, 0, WALL_H / 2, -ROOM_D / 2, { map: textures.brick() });
    addBox(ROOM_W, WALL_H, 0.5, 0, WALL_H / 2, ROOM_D / 2, wallMat);
    addBox(0.5, WALL_H, ROOM_D, -ROOM_W / 2, WALL_H / 2, 0, wallMat);
    addBox(0.5, WALL_H, ROOM_D, ROOM_W / 2, WALL_H / 2, 0, wallMat);
  }

  // Seeker waiting booth (corner -9.5, -9.5)
  addBox(0.3, 3.2, 4.2, -7.4, 1.6, -9.8, { color: 0x1e293b });
  const cageDoor = addBox(4.2, 3.2, 0.3, -9.5, 1.6, -7.6, { color: 0xef4444 });

  const jitter = () => (Math.random() - 0.5) * 1.4;

  if (mapId === 'living_room') {
    const rugColors = ['#dc2626', '#2563eb', '#059669'];
    const rc = rugColors[Math.floor(Math.random() * rugColors.length)];
    addBox(8.5, 0.06, 6.0, 0, 0.03, 1.0, { map: textures.stripes(rc, '#fef3c7') }, false);
    addBox(5.2, 1.0, 2.0, 0, 0.5, 5.2, { color: 0x2563eb });
    addBox(5.2, 1.2, 0.5, 0, 1.1, 6.0, { color: 0x1d4ed8 });
    addBox(0.6, 0.9, 2.0, -2.3, 0.95, 5.2, { color: 0x1d4ed8 });
    addBox(0.6, 0.9, 2.0, 2.3, 0.95, 5.2, { color: 0x1d4ed8 });
    addBox(0.9, 0.7, 0.4, -1.3 + jitter() * 0.3, 1.35, 5.5, { map: textures.stripes('#f59e0b', '#ffffff') });
    addBox(0.9, 0.7, 0.4, 1.3 + jitter() * 0.3, 1.35, 5.5, { map: textures.dots('#ec4899', '#ffffff') });
    addBox(3.4, 0.75, 1.8, jitter() * 0.5, 0.38, 1.2 + jitter() * 0.4, { color: 0x78350f });
    addBox(4.8, 1.1, 1.2, 0, 0.55, -5.5, { color: 0x1f2937 });
    addBox(3.8, 2.2, 0.25, 0, 2.2, -5.7, { color: 0x0f172a });
    addBox(3.2, 4.4, 1.1, -9.8, 2.2, 2.5 + jitter(), { map: textures.books() });
    addBox(3.2, 4.4, 1.1, 9.8, 2.2, -3.0 + jitter(), { map: textures.books() });
    addBox(1.2, 1.1, 1.2, 8.8, 0.55, 7.8, { color: 0xc2410c });
    addBox(1.7, 1.9, 1.7, 8.8, 2.0, 7.8, { color: 0x16a34a });
    addBox(1.2, 1.1, 1.2, -8.8, 0.55, 8.2, { color: 0xc2410c });
    addBox(1.6, 1.7, 1.6, -8.8, 1.9, 8.2, { color: 0x22c55e });
    addBox(3.0, 2.4, 0.12, -4.5, 2.0, -11.68, { map: textures.art('#38bdf8', '#f43f5e') }, false);
    addBox(3.0, 2.4, 0.12, 4.5, 2.0, -11.68, { map: textures.art('#a855f7', '#facc15') }, false);
    addBox(0.12, 2.6, 3.2, 11.68, 2.0, 3.5, { map: textures.stripes('#10b981', '#ecfdf5') }, false);
  } else if (mapId === 'art_studio') {
    addBox(7.0, 0.06, 7.0, 0, 0.03, 0, { map: textures.dots('#8b5cf6', '#fde047') }, false);
    addBox(2.2, 2.2, 2.2, -4.5 + jitter(), 1.1, 3.5 + jitter(), { color: 0xef4444, metalness: 0.4, roughness: 0.35 });
    addBox(2.0, 2.0, 2.0, -4.5, 3.2, 3.5, { color: 0xfacc15 });
    addBox(2.4, 2.4, 2.4, 5.2 + jitter(), 1.2, 4.0 + jitter(), { color: 0x3b82f6, metalness: 0.3, roughness: 0.35 });
    addBox(2.2, 2.2, 2.2, 5.2, 1.1, -4.5, { map: textures.stripes('#10b981', '#ffffff') });
    addBox(2.6, 2.0, 2.6, -6.5, 1.0, -3.5, { map: textures.stripes('#f97316', '#fef3c7') });
    addBox(2.0, 3.2, 2.0, jitter(), 1.6, 6.8, { map: textures.checker('#ec4899', '#fdf2f8') });
    for (let i = -1; i <= 1; i++) {
      addBox(1.4, 4.2, 2.2, 10.6, 2.1, i * 2.4, { color: i === 0 ? 0x0ea5e9 : 0x64748b, metalness: 0.5, roughness: 0.35 });
    }
    addBox(3.4, 2.8, 0.14, 0, 2.0, -11.68, { map: textures.art('#22c55e', '#f97316') }, false);
    addBox(0.14, 2.8, 3.6, -11.68, 2.0, 1.5, { map: textures.dots('#ef4444', '#ffffff') }, false);
  } else {
    const brMat = { map: textures.backroomsWall() };
    addBox(1.4, WALL_H, 7.5, -3.2 + jitter() * 0.4, WALL_H / 2, 1.5, brMat);
    addBox(7.0, WALL_H, 1.4, 3.5, WALL_H / 2, -2.8 + jitter() * 0.4, brMat);
    addBox(1.4, WALL_H, 6.5, 5.5, WALL_H / 2, 5.2, brMat);
    addBox(5.5, WALL_H, 1.4, -5.5, WALL_H / 2, 6.5, brMat);
    addBox(1.6, WALL_H, 1.6, 0, WALL_H / 2, -6.5, brMat);
    addBox(1.6, WALL_H, 1.6, 8.2, WALL_H / 2, 1.2, brMat);
    addBox(1.6, 0.7, 0.2, 0, 4.6, -11.6, { color: 0x16a34a, emissive: 0x16a34a, emissiveIntensity: 0.5 }, false);
    addBox(1.8, 1.6, 1.8, -8.5, 0.8, 1.5 + jitter(), { color: 0xca8a04 });
  }

  const spawns = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(4, 0, 2),
    new THREE.Vector3(-4, 0, -2),
    new THREE.Vector3(3, 0, -6),
    new THREE.Vector3(-6, 0, 6),
    new THREE.Vector3(7, 0, 6)
  ].sort(() => Math.random() - 0.5);

  scene.add(group);

  return {
    group,
    colliders,
    propMeshes,
    cageDoor,
    wallHeight: WALL_H,
    hiderSpawns: spawns,
    seekerCage: new THREE.Vector3(-9.5, 0, -9.5),
    seekerRelease: new THREE.Vector3(-5.0, 0, -6.0)
  };
}
