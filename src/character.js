import * as THREE from 'three';

export const POSES = [
  { id: 'stand', label: 'Stand' },
  { id: 'crouch', label: 'Crouch' },
  { id: 'wall_flat', label: 'Wall Flat' },
  { id: 'sit', label: 'Sit' },
  { id: 'plank', label: 'Plank' },
  { id: 'peek', label: 'Peek' }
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
    this.resetWhite();

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.magFilter = THREE.LinearFilter;

    this.bodyMaterial = new THREE.MeshStandardMaterial({
      map: this.texture,
      roughness: 0.72,
      metalness: 0.04
    });

    this.root = new THREE.Group();
    this.root.userData.playerId = id;

    this.bodyPivot = new THREE.Group();
    this.root.add(this.bodyPivot);

    this.paintableMeshes = [];
    this._buildRig();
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
    // Chameleon crest
    this._addPart(new THREE.BoxGeometry(0.14, 0.14, 0.36), 0.0, 0.5, 0.5, 1.0, this.headGroup, [0, 0.24, -0.04]);
    // Subtle eye bumps (also paintable so you can hide!)
    this._addPart(new THREE.SphereGeometry(0.085, 12, 10), 0.0, 0.5, 0.5, 1.0, this.headGroup, [-0.18, 0.06, 0.18]);
    this._addPart(new THREE.SphereGeometry(0.085, 12, 10), 0.0, 0.5, 0.5, 1.0, this.headGroup, [0.18, 0.06, 0.18]);

    // Seeker visor (hidden unless seeker)
    const visorGeo = new THREE.BoxGeometry(0.5, 0.14, 0.22);
    const visorMat = new THREE.MeshStandardMaterial({ color: 0x111827, emissive: 0xef4444, emissiveIntensity: 0.65 });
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

    // Legs & Tail [0.5..1.0, 0.0..0.5]
    this.legL = new THREE.Group();
    this.legL.position.set(-0.16, 0.7, 0);
    this.bodyPivot.add(this.legL);
    this._addPart(new THREE.BoxGeometry(0.2, 0.68, 0.22), 0.5, 0.0, 1.0, 0.5, this.legL, [0, -0.34, 0]);

    this.legR = new THREE.Group();
    this.legR.position.set(0.16, 0.7, 0);
    this.bodyPivot.add(this.legR);
    this._addPart(new THREE.BoxGeometry(0.2, 0.68, 0.22), 0.5, 0.0, 1.0, 0.5, this.legR, [0, -0.34, 0]);

    // Cute Chameleon Tail
    this.tail = this._addPart(
      new THREE.BoxGeometry(0.14, 0.14, 0.44),
      0.5, 0.0, 1.0, 0.5,
      this.bodyPivot,
      [0, 0.76, -0.34]
    );
    this.tail.rotation.x = -0.35;
  }

  setSeeker(isSeeker) {
    this.isSeeker = isSeeker;
    this.visor.visible = isSeeker;
    if (isSeeker) {
      this.applyPattern('solid', '#1e293b');
    }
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
    let targetPivotY = 0;
    let targetPivotRx = 0;
    let targetPivotRz = 0;
    let armLz = 0, armRz = 0, armLx = 0, armRx = 0;
    let legLx = 0, legRx = 0;

    if (this.pose === 'crouch') {
      targetPivotY = -0.36;
      armLx = -0.4; armRx = -0.4;
      legLx = -0.8; legRx = -0.8;
    } else if (this.pose === 'wall_flat') {
      armLz = 1.45; armRz = -1.45;
    } else if (this.pose === 'sit') {
      targetPivotY = -0.48;
      legLx = -1.45; legRx = -1.45;
      armLx = -0.3; armRx = -0.3;
    } else if (this.pose === 'plank') {
      targetPivotY = 0.22;
      targetPivotRx = -1.52;
      armLx = -3.0; armRx = -3.0;
    } else if (this.pose === 'peek') {
      targetPivotRz = 0.35;
      armRz = -2.4;
    }

    if (isMoving && (this.pose === 'stand' || this.pose === 'crouch')) {
      this.walkPhase += dt * 11;
      const swing = Math.sin(this.walkPhase) * 0.55;
      legLx += swing;
      legRx -= swing;
      armLx -= swing * 0.8;
      armRx += swing * 0.8;
    }

    const k = Math.min(1, dt * 14);
    this.bodyPivot.position.y += (targetPivotY - this.bodyPivot.position.y) * k;
    this.bodyPivot.rotation.x += (targetPivotRx - this.bodyPivot.rotation.x) * k;
    this.bodyPivot.rotation.z += (targetPivotRz - this.bodyPivot.rotation.z) * k;

    this.armL.rotation.z += (armLz - this.armL.rotation.z) * k;
    this.armR.rotation.z += (armRz - this.armR.rotation.z) * k;
    this.armL.rotation.x += (armLx - this.armL.rotation.x) * k;
    this.armR.rotation.x += (armRx - this.armR.rotation.x) * k;
    this.legL.rotation.x += (legLx - this.legL.rotation.x) * k;
    this.legR.rotation.x += (legRx - this.legR.rotation.x) * k;
  }
}
