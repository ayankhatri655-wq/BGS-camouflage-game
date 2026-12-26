import * as THREE from 'three';
import { ChameleonCharacter } from './character.js';
import { sfx } from './sfx.js';

const DEFAULT_PALETTE = [
  '#ffffff', '#1e293b', '#ef4444', '#f97316', '#facc15',
  '#22c55e', '#10b981', '#0ea5e9', '#2563eb', '#a855f7',
  '#ec4899', '#a47148', '#78350f', '#b4533c', '#e6d27a'
];

function hsvToHex(h, s, v) {
  s /= 100; v /= 100;
  const f = (n, k = (n + h / 60) % 6) => v - v * s * Math.max(Math.min(k, 4 - k, 1), 0);
  const toHex = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${toHex(f(5))}${toHex(f(3))}${toHex(f(1))}`;
}

function hexToHsv(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = Math.round(h * 60);
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : Math.round((d / max) * 100);
  const v = Math.round(max * 100);
  return { h, s, v };
}

export class PaintStudio {
  constructor(callbacks = {}) {
    this.onClose = callbacks.onClose;
    this.onStroke = callbacks.onStroke;
    this.onPattern = callbacks.onPattern;
    this.onMaterial = callbacks.onMaterial;

    this.el = document.getElementById('paint-studio');
    this.canvas = document.getElementById('paint-3d-canvas');
    this.paletteRow = document.getElementById('palette-row');
    this.brushInput = document.getElementById('brush-size');

    this.hueSlider = document.getElementById('hsv-h');
    this.satSlider = document.getElementById('hsv-s');
    this.valSlider = document.getElementById('hsv-v');
    this.metalSlider = document.getElementById('mat-metal');
    this.roughSlider = document.getElementById('mat-rough');
    this.colorPreview = document.getElementById('active-color-preview');

    this.activeColor = '#2563eb';
    this.mode = 'paint';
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
    const dir = new THREE.DirectionalLight(0xffffff, 1.0);
    dir.position.set(2, 4, 3);
    const back = new THREE.DirectionalLight(0x93c5fd, 0.45);
    back.position.set(-2, 2, -3);
    this.scene.add(amb, dir, back);

    this.previewChar = new ChameleonCharacter('preview', 'Preview');
    this.previewChar.setNameplateVisible(false);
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

    const updateFromHsv = () => {
      this.activeColor = hsvToHex(
        Number(this.hueSlider.value),
        Number(this.satSlider.value),
        Number(this.valSlider.value)
      );
      this.colorPreview.style.background = this.activeColor;
    };
    this.hueSlider.oninput = updateFromHsv;
    this.satSlider.oninput = updateFromHsv;
    this.valSlider.oninput = updateFromHsv;

    const updateMat = () => {
      if (!this.targetChar) return;
      const m = Number(this.metalSlider.value);
      const r = Number(this.roughSlider.value);
      this.targetChar.setMaterialProps(m, r);
      this.previewChar.setMaterialProps(m, r);
      if (this.onMaterial) this.onMaterial(m, r);
    };
    this.metalSlider.oninput = updateMat;
    this.roughSlider.oninput = updateMat;

    document.querySelectorAll('.pat-btn').forEach((btn) => {
      btn.onclick = () => {
        if (!this.targetChar) return;
        sfx.pop();
        const pat = btn.dataset.pattern;
        this.targetChar.applyPattern(pat, this.activeColor);
        if (this.onPattern) this.onPattern(pat, this.activeColor);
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

    const onUp = () => { this.isDragging = false; };

    this.canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  _syncHsvSliders(hex) {
    const { h, s, v } = hexToHsv(hex);
    this.hueSlider.value = h;
    this.satSlider.value = s;
    this.valSlider.value = v;
    this.colorPreview.style.background = hex;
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
        this._syncHsvSliders(c);
        this._renderPalette(extraColor);
        sfx.pop();
      };
      this.paletteRow.appendChild(chip);
    });
  }

  setSampledColor(hex) {
    this.activeColor = hex;
    this._syncHsvSliders(hex);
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
      if (this.onStroke) this.onStroke(hits[0].uv.x, hits[0].uv.y, this.activeColor, radius);
    }
  }

  open(character) {
    this.targetChar = character;
    this.previewChar.bodyMaterial.map = character.texture;
    this.previewChar.setMaterialProps(character.bodyMaterial.metalness, character.bodyMaterial.roughness);
    this.metalSlider.value = character.bodyMaterial.metalness;
    this.roughSlider.value = character.bodyMaterial.roughness;
    this.previewChar.bodyMaterial.needsUpdate = true;
    this.previewChar.root.rotation.set(0, 0, 0);
    this._syncHsvSliders(this.activeColor);
    this.isOpen = true;
    this.el.classList.remove('hidden');
    this._resize();
    this._loop();
  }

  close() {
    if (!this.isOpen) return;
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
