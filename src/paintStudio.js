import * as THREE from 'three';
import { ChameleonCharacter } from './character.js';
import { sfx } from './sfx.js';

const DEFAULT_PALETTE = [
  '#ffffff', '#1e293b', '#ef4444', '#f97316', '#facc15',
  '#22c55e', '#10b981', '#0ea5e9', '#2563eb', '#a855f7',
  '#ec4899', '#a47148', '#78350f', '#b4533c', '#fef3c7'
];

export class PaintStudio {
  constructor(onClose) {
    this.onClose = onClose;
    this.el = document.getElementById('paint-studio');
    this.canvas = document.getElementById('paint-3d-canvas');
    this.paletteRow = document.getElementById('palette-row');
    this.brushInput = document.getElementById('brush-size');

    this.activeColor = '#2563eb';
    this.mode = 'paint'; // 'paint' | 'rotate'
    this.targetChar = null;
    this.isOpen = false;
    this.isDragging = false;
    this.lastPointer = { x: 0, y: 0 };

    this._init3D();
    this._initUI();
  }

  _init3D() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x13172b);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 30);
    this.camera.position.set(0, 1.25, 3.1);
    this.camera.lookAt(0, 1.0, 0);

    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    const amb = new THREE.AmbientLight(0xffffff, 0.85);
    const dir = new THREE.DirectionalLight(0xffffff, 0.9);
    dir.position.set(2, 4, 3);
    const back = new THREE.DirectionalLight(0x93c5fd, 0.4);
    back.position.set(-2, 2, -3);
    this.scene.add(amb, dir, back);

    this.previewChar = new ChameleonCharacter('preview', 'Preview');
    this.scene.add(this.previewChar.root);

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
  }

  _initUI() {
    this._renderPalette();

    const btnPaint = document.getElementById('btn-mode-paint');
    const btnRotate = document.getElementById('btn-mode-rotate');
    btnPaint.onclick = () => {
      this.mode = 'paint';
      btnPaint.classList.add('active');
      btnRotate.classList.remove('active');
    };
    btnRotate.onclick = () => {
      this.mode = 'rotate';
      btnRotate.classList.add('active');
      btnPaint.classList.remove('active');
    };

    document.getElementById('btn-close-paint').onclick = () => this.close();

    document.querySelectorAll('.pat-btn').forEach((btn) => {
      btn.onclick = () => {
        if (!this.targetChar) return;
        sfx.pop();
        this.targetChar.applyPattern(btn.dataset.pattern, this.activeColor);
      };
    });

    const onDown = (e) => {
      this.isDragging = true;
      const pt = e.touches ? e.touches[0] : e;
      this.lastPointer = { x: pt.clientX, y: pt.clientY };
      if (this.mode === 'paint') this._paintAt(pt.clientX, pt.clientY);
    };

    const onMove = (e) => {
      if (!this.isDragging) return;
      const pt = e.touches ? e.touches[0] : e;
      const dx = pt.clientX - this.lastPointer.x;
      const dy = pt.clientY - this.lastPointer.y;
      this.lastPointer = { x: pt.clientX, y: pt.clientY };

      if (this.mode === 'rotate') {
        this.previewChar.root.rotation.y += dx * 0.012;
        this.previewChar.root.rotation.x = Math.max(-0.6, Math.min(0.6, this.previewChar.root.rotation.x + dy * 0.008));
      } else {
        this._paintAt(pt.clientX, pt.clientY);
      }
    };

    const onUp = () => {
      this.isDragging = false;
    };

    this.canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  _renderPalette(extraColor = null) {
    const colors = extraColor && !DEFAULT_PALETTE.includes(extraColor)
      ? [extraColor, ...DEFAULT_PALETTE]
      : DEFAULT_PALETTE;

    this.paletteRow.innerHTML = '';
    colors.forEach((c) => {
      const chip = document.createElement('button');
      chip.className = 'color-chip' + (c === this.activeColor ? ' active' : '');
      chip.style.background = c;
      chip.onclick = () => {
        this.activeColor = c;
        this._renderPalette(extraColor);
        sfx.pop();
      };
      this.paletteRow.appendChild(chip);
    });
  }

  setSampledColor(hex) {
    this.activeColor = hex;
    this._renderPalette(hex);
  }

  _paintAt(clientX, clientY) {
    if (!this.targetChar) return;
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.previewChar.paintableMeshes, false);
    if (hits.length > 0 && hits[0].uv) {
      const radius = Number(this.brushInput.value) || 16;
      this.targetChar.paintAtUV(hits[0].uv, this.activeColor, radius);
    }
  }

  open(character) {
    this.targetChar = character;
    this.previewChar.bodyMaterial.map = character.texture;
    this.previewChar.bodyMaterial.needsUpdate = true;
    this.previewChar.root.rotation.set(0, 0, 0);
    this.isOpen = true;
    this.el.classList.remove('hidden');
    this._resize();
    this._loop();
  }

  close() {
    this.isOpen = false;
    this.el.classList.add('hidden');
    if (this.onClose) this.onClose();
  }

  _resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    this.camera.aspect = rect.width / rect.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(rect.width, rect.height, false);
  }

  _loop() {
    if (!this.isOpen) return;
    requestAnimationFrame(() => this._loop());
    this.previewChar.update(0.016, false);
    this.renderer.render(this.scene, this.camera);
  }
}
