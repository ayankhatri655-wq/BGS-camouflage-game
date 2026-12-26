import * as THREE from 'three';

export const POSES = [
  { id: 'stand', label: 'Stand' },
  { id: 'crouch', label: 'Crouch' },
  { id: 'ball', label: 'Ball' },
  { id: 'loaf', label: 'Loaf' },
  { id: 'wall_flat', label: 'T-Pose' },
  { id: 'star', label: 'Starfish' },
  { id: 'pillar', label: 'Pillar' },
  { id: 'sit', label: 'Sit' },
  { id: 'plank', label: 'Plank' },
  { id: 'hee_hee', label: 'Lean' },
  { id: 'handstand', label: 'Handstand' },
  { id: 'bridge', label: 'Arch' },
  { id: 'kneel', label: 'Kneel' },
  { id: 'lunge', label: 'Lunge' },
  { id: 'salute', label: 'Salute' },
  { id: 'hug', label: 'Hug' }
];

function remapUVs(geometry, u0, v0, u1, v1) {
  const uv = geometry.attributes.uv;
  if (!uv) return;
  const du = u1 - u0;
  const dv = v1 - v0;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, u0 + uv.getX(i) * du, v0 + uv.getY(i) * dv);
  }
  uv.needsUpdate = true;
}

export class ChameleonCharacter {
  constructor(id, name = 'Player') {
    this.id = id;
    this.name = name;
    this.pose = 'stand';
    this.isSeeker = false;
    this.caught = false;
    this.walkPhase = 0;

    // 512x512 paintable body texture
    this.canvas = document.createElement('canvas');
    this.canvas.width = 512;
    this.canvas.height = 512;
    this.ctx = this.canvas.getContext('2d');
    this.undoStack = [];
    this.resetWhite();

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.magFilter = THREE.LinearFilter;

    this.bodyMaterial = new THREE.MeshStandardMaterial({
      map: this.texture,
      roughness: 0.72,
      metalness: 0.04
    });

    this.outlineMaterial = new THREE.MeshBasicMaterial({
      color: 0xff2e63,
      wireframe: true,
      depthTest: false,
      transparent: true,
      opacity: 0.85
    });

    this.root = new THREE.Group();
    this.root.userData.playerId = id;

    this.bodyPivot = new THREE.Group();
    this.baseScale = 0.52;
    this.bodyPivot.scale.setScalar(this.baseScale);
    this.root.add(this.bodyPivot);

    this.paintableMeshes = [];
    this.outlineMeshes = [];
    this._buildRig();
    this._buildNameplate(name);
    this._buildWhistleRing();
  }

  _addPart(geo, u0, v0, u1, v1, parent, pos = [0, 0, 0]) {
    remapUVs(geo, u0, v0, u1, v1);
    const mesh = new THREE.Mesh(geo, this.bodyMaterial);
    mesh.position.set(...pos);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.playerId = this.id;
    parent.add(mesh);
    this.paintableMeshes.push(mesh);

    // X-Ray outline overlay mesh (for Seeker outline vision)
    const outMesh = new THREE.Mesh(geo, this.outlineMaterial);
    outMesh.scale.setScalar(1.06);
    outMesh.visible = false;
    outMesh.renderOrder = 999;
    mesh.add(outMesh);
    this.outlineMeshes.push(outMesh);

    return mesh;
  }

  _buildRig() {
    // Torso [0.5..1.0, 0.5..1.0]
    this.torso = this._addPart(
      new THREE.BoxGeometry(0.56, 0.72, 0.34),
      0.5, 0.5, 1.0, 1.0,
      this.bodyPivot,
      [0, 1.06, 0]
    );

    // Head group [0.0..0.5, 0.5..1.0]
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 1.62, 0);
    this.bodyPivot.add(this.headGroup);

    this._addPart(new THREE.BoxGeometry(0.46, 0.42, 0.44), 0.0, 0.5, 0.5, 1.0, this.headGroup, [0, 0, 0]);
    this._addPart(new THREE.BoxGeometry(0.14, 0.14, 0.36), 0.0, 0.5, 0.5, 1.0, this.headGroup, [0, 0.24, -0.04]);
    this._addPart(new THREE.SphereGeometry(0.085, 12, 10), 0.0, 0.5, 0.5, 1.0, this.headGroup, [-0.18, 0.06, 0.18]);
    this._addPart(new THREE.SphereGeometry(0.085, 12, 10), 0.0, 0.5, 0.5, 1.0, this.headGroup, [0.18, 0.06, 0.18]);

    // Seeker visor
    const visorGeo = new THREE.BoxGeometry(0.5, 0.14, 0.22);
    const visorMat = new THREE.MeshStandardMaterial({ color: 0x111827, emissive: 0xef4444, emissiveIntensity: 0.7 });
    this.visor = new THREE.Mesh(visorGeo, visorMat);
    this.visor.position.set(0, 0.06, 0.18);
    this.visor.visible = false;
    this.headGroup.add(this.visor);

    // Arms [0.0..0.5, 0.0..0.5]
    this.armL = new THREE.Group();
    this.armL.position.set(-0.37, 1.36, 0);
    this.bodyPivot.add(this.armL);
    this._addPart(new THREE.BoxGeometry(0.18, 0.62, 0.18), 0.0, 0.0, 0.5, 0.5, this.armL, [0, -0.26, 0]);

    this.armR = new THREE.Group();
    this.armR.position.set(0.37, 1.36, 0);
    this.bodyPivot.add(this.armR);
    this._addPart(new THREE.BoxGeometry(0.18, 0.62, 0.18), 0.0, 0.0, 0.5, 0.5, this.armR, [0, -0.26, 0]);

    // Seeker Shotgun attached to right arm
    this.shotgun = new THREE.Group();
    const barrel = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, 0.09, 0.78),
      new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.75, roughness: 0.3 })
    );
    barrel.position.set(0, -0.34, 0.28);
    const stock = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.16, 0.28),
      new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.7 })
    );
    stock.position.set(0, -0.38, -0.08);
    this.shotgun.add(barrel, stock);
    this.shotgun.visible = false;
    this.armR.add(this.shotgun);

    // Legs & Tail [0.5..1.0, 0.0..0.5]
    this.legL = new THREE.Group();
    this.legL.position.set(-0.16, 0.7, 0);
    this.bodyPivot.add(this.legL);
    this._addPart(new THREE.BoxGeometry(0.2, 0.68, 0.22), 0.5, 0.0, 1.0, 0.5, this.legL, [0, -0.34, 0]);

    this.legR = new THREE.Group();
    this.legR.position.set(0.16, 0.7, 0);
    this.bodyPivot.add(this.legR);
    this._addPart(new THREE.BoxGeometry(0.2, 0.68, 0.22), 0.5, 0.0, 1.0, 0.5, this.legR, [0, -0.34, 0]);

    this.tail = this._addPart(
      new THREE.BoxGeometry(0.14, 0.14, 0.44),
      0.5, 0.0, 1.0, 0.5,
      this.bodyPivot,
      [0, 0.76, -0.34]
    );
    this.tail.rotation.x = -0.35;
  }

  _buildNameplate(name) {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.roundRect(16, 12, 224, 40, 16);
    ctx.fill();
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name.slice(0, 14), 128, 33);

    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    this.nameplate = new THREE.Sprite(mat);
    this.nameplate.position.set(0, 1.25, 0);
    this.nameplate.scale.set(1.1, 0.28, 1);
    this.root.add(this.nameplate);
  }

  _buildWhistleRing() {
    const geo = new THREE.RingGeometry(0.35, 0.52, 24);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9
    });
    this.whistleRing = new THREE.Mesh(geo, mat);
    this.whistleRing.rotation.x = -Math.PI / 2;
    this.whistleRing.position.set(0, 1.05, 0);
    this.whistleRing.visible = false;
    this.whistleTimer = 0;
    this.root.add(this.whistleRing);
  }

  triggerWhistleVisual() {
    this.whistleTimer = 1.4;
    this.whistleRing.visible = true;
    this.whistleRing.scale.setScalar(1);
  }

  setOutlineVisible(visible) {
    this.outlineMeshes.forEach((m) => { m.visible = visible; });
  }

  setNameplateVisible(visible) {
    if (this.nameplate) this.nameplate.visible = visible;
  }

  setMaterialProps(metalness, roughness) {
    this.bodyMaterial.metalness = metalness;
    this.bodyMaterial.roughness = roughness;
  }

  setSeeker(isSeeker) {
    this.isSeeker = isSeeker;
    this.visor.visible = isSeeker;
    this.shotgun.visible = isSeeker;
    if (isSeeker) {
      this.applyPattern('solid', '#1e293b');
      this.setMaterialProps(0.2, 0.5);
    }
  }

  pushUndo() {
    if (this.undoStack.length >= 12) this.undoStack.shift();
    this.undoStack.push(this.ctx.getImageData(0, 0, 512, 512));
  }

  undoPaint() {
    const snap = this.undoStack.pop();
    if (!snap) return false;
    this.ctx.putImageData(snap, 0, 0);
    this.texture.needsUpdate = true;
    return true;
  }

  resetWhite() {
    this.ctx.fillStyle = '#ffffff';
    this.ctx.fillRect(0, 0, 512, 512);
    if (this.texture) this.texture.needsUpdate = true;
  }

  paintAtUV(uv, color, radius = 16) {
    const x = uv.x * 512;
    const y = (1 - uv.y) * 512;
    this.ctx.fillStyle = color;
    this.ctx.beginPath();
    this.ctx.arc(x, y, radius, 0, Math.PI * 2);
    this.ctx.fill();
    this.texture.needsUpdate = true;
  }

  applyPattern(pattern, color, secondary = '#ffffff') {
    const ctx = this.ctx;
    if (pattern === 'reset') {
      this.resetWhite();
      return;
    }
    if (pattern === 'solid') {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 512, 512);
    } else if (pattern === 'stripes') {
      ctx.fillStyle = secondary;
      ctx.fillRect(0, 0, 512, 512);
      ctx.fillStyle = color;
      for (let y = 0; y < 512; y += 32) {
        ctx.fillRect(0, y, 512, 16);
      }
    } else if (pattern === 'dots') {
      ctx.fillStyle = secondary;
      ctx.fillRect(0, 0, 512, 512);
      ctx.fillStyle = color;
      for (let y = 16; y < 512; y += 36) {
        for (let x = 16; x < 512; x += 36) {
          ctx.beginPath();
          ctx.arc(x + ((y / 36) % 2) * 14, y, 10, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (pattern === 'camo') {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 512, 512);
      const shades = [secondary, 'rgba(0,0,0,0.28)', 'rgba(255,255,255,0.22)'];
      for (let i = 0; i < 65; i++) {
        ctx.fillStyle = shades[i % shades.length];
        ctx.beginPath();
        ctx.ellipse(
          (i * 73) % 512,
          (i * 137) % 512,
          24 + (i % 25),
          14 + (i % 18),
          (i * 0.7) % Math.PI,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
    }
    this.texture.needsUpdate = true;
  }

  exportTextureDataUrl() {
    return this.canvas.toDataURL('image/jpeg', 0.72);
  }

  importTextureDataUrl(dataUrl) {
    if (!dataUrl) return;
    const img = new Image();
    img.onload = () => {
      this.ctx.drawImage(img, 0, 0, 512, 512);
      this.texture.needsUpdate = true;
    };
    img.src = dataUrl;
  }

  setPose(poseId) {
    this.pose = poseId;
  }

  update(dt, isMoving) {
    if (this.whistleTimer > 0) {
      this.whistleTimer = Math.max(0, this.whistleTimer - dt);
      const p = 1 - this.whistleTimer / 1.4;
      this.whistleRing.scale.setScalar(1 + p * 3.5);
      this.whistleRing.material.opacity = Math.max(0, 0.9 * (1 - p));
      if (this.whistleTimer <= 0) this.whistleRing.visible = false;
    }

    let targetPivotY = 0;
    let targetPivotRx = 0;
    let targetPivotRz = 0;
    let armLz = 0, armRz = 0, armLx = 0, armRx = 0;
    let legLx = 0, legRx = 0;
    let scaleY = 1;

    if (this.pose === 'crouch') {
      targetPivotY = -0.18;
      armLx = -0.4; armRx = -0.4;
      legLx = -0.8; legRx = -0.8;
    } else if (this.pose === 'ball') {
      targetPivotY = -0.22;
      scaleY = 0.7;
      armLx = -1.5; armRx = -1.5;
      legLx = -1.6; legRx = -1.6;
    } else if (this.pose === 'loaf') {
      targetPivotY = -0.28;
      targetPivotRx = -1.4;
      scaleY = 0.65;
      armLx = -2.8; armRx = -2.8;
    } else if (this.pose === 'wall_flat') {
      armLz = 1.45; armRz = -1.45;
    } else if (this.pose === 'star') {
      armLz = 2.1; armRz = -2.1;
      legLx = 0.2; legRx = -0.2;
    } else if (this.pose === 'pillar') {
      armLz = 3.05; armRz = -3.05;
    } else if (this.pose === 'sit') {
      targetPivotY = -0.24;
      legLx = -1.45; legRx = -1.45;
      armLx = -0.3; armRx = -0.3;
    } else if (this.pose === 'plank') {
      targetPivotY = 0.12;
      targetPivotRx = -1.52;
      armLx = -3.0; armRx = -3.0;
    } else if (this.pose === 'hee_hee') {
      targetPivotRz = 0.42;
      armRz = -0.6;
      armLx = -0.8;
    } else if (this.pose === 'handstand') {
      targetPivotY = 0.95;
      targetPivotRx = Math.PI;
      armLx = -3.05; armRx = -3.05;
    } else if (this.pose === 'bridge') {
      targetPivotY = 0.15;
      targetPivotRx = 1.35;
      armLx = 0.9; armRx = 0.9;
    } else if (this.pose === 'kneel') {
      targetPivotY = -0.18;
      legLx = -1.4; legRx = -0.3;
    } else if (this.pose === 'lunge') {
      targetPivotY = -0.14;
      legLx = -0.9; legRx = 0.8;
      armLx = 0.6; armRx = -0.9;
    } else if (this.pose === 'salute') {
      armRz = -2.3;
      armLz = 0.1;
    } else if (this.pose === 'hug') {
      armLx = -1.2; armRx = -1.2;
      armLz = -0.7; armRz = 0.7;
    }

    if (this.isSeeker) {
      armRx = -1.25;
    }

    if (isMoving && (this.pose === 'stand' || this.pose === 'crouch')) {
      this.walkPhase += dt * 11;
      const swing = Math.sin(this.walkPhase) * 0.55;
      legLx += swing;
      legRx -= swing;
      armLx -= swing * 0.8;
      if (!this.isSeeker) armRx += swing * 0.8;
    }

    const k = Math.min(1, dt * 14);
    this.bodyPivot.position.y += (targetPivotY - this.bodyPivot.position.y) * k;
    this.bodyPivot.rotation.x += (targetPivotRx - this.bodyPivot.rotation.x) * k;
    this.bodyPivot.rotation.z += (targetPivotRz - this.bodyPivot.rotation.z) * k;
    this.bodyPivot.scale.y += (this.baseScale * scaleY - this.bodyPivot.scale.y) * k;

    this.armL.rotation.z += (armLz - this.armL.rotation.z) * k;
    this.armR.rotation.z += (armRz - this.armR.rotation.z) * k;
    this.armL.rotation.x += (armLx - this.armL.rotation.x) * k;
    this.armR.rotation.x += (armRx - this.armR.rotation.x) * k;
    this.legL.rotation.x += (legLx - this.legL.rotation.x) * k;
    this.legR.rotation.x += (legRx - this.legR.rotation.x) * k;
  }
}
