import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { ChameleonCharacter } from '../character.js';
import { sfx } from '../sfx.js';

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
  return {
    h,
    s: max === 0 ? 0 : Math.round((d / max) * 100),
    v: Math.round(max * 100)
  };
}

export default function PaintStudioModal({ state, engine }) {
  const canvasRef = useRef(null);
  const studioRef = useRef(null);
  const draggingRef = useRef(false);
  const lastPtr = useRef({ x: 0, y: 0 });

  const [mode, setMode] = useState('paint'); // paint | rotate
  const [color, setColor] = useState('#2563eb');
  const [hsv, setHsv] = useState({ h: 221, s: 83, v: 92 });
  const [metal, setMetal] = useState(0.04);
  const [rough, setRough] = useState(0.72);
  const [brushSize, setBrushSize] = useState(16);

  // Sync sampled Spoid color when Paint Studio opens
  useEffect(() => {
    if (state.sampledColor && state.sampledColor !== '#ffffff') {
      setColor(state.sampledColor);
      setHsv(hexToHsv(state.sampledColor));
    }
  }, [state.sampledColor]);

  // Setup Three.js preview scene
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !state.myChar) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x13172b);
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 30);
    camera.position.set(0, 0.65, 1.75);
    camera.lookAt(0, 0.52, 0);

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    scene.add(new THREE.AmbientLight(0xffffff, 0.85));
    const dir = new THREE.DirectionalLight(0xffffff, 1.0);
    dir.position.set(2, 4, 3);
    const back = new THREE.DirectionalLight(0x93c5fd, 0.45);
    back.position.set(-2, 2, -3);
    scene.add(dir, back);

    const preview = new ChameleonCharacter('preview', 'Preview');
    preview.setNameplateVisible(false);
    preview.bodyMaterial.map = state.myChar.texture;
    preview.setMaterialProps(state.myChar.bodyMaterial.metalness, state.myChar.bodyMaterial.roughness);
    scene.add(preview.root);

    setMetal(state.myChar.bodyMaterial.metalness);
    setRough(state.myChar.bodyMaterial.roughness);

    const resize = () => {
      const rect = canvas.parentElement.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      camera.aspect = rect.width / rect.height;
      camera.updateProjectionMatrix();
      renderer.setSize(rect.width, rect.height, false);
    };
    resize();
    window.addEventListener('resize', resize);

    studioRef.current = {
      scene,
      camera,
      preview,
      raycaster: new THREE.Raycaster(),
      pointer: new THREE.Vector2()
    };

    let alive = true;
    const loop = () => {
      if (!alive) return;
      requestAnimationFrame(loop);
      preview.update(0.016, false);
      renderer.render(scene, camera);
    };
    loop();

    return () => {
      alive = false;
      window.removeEventListener('resize', resize);
      renderer.dispose();
    };
  }, [state.myChar]);

  const paintAt = (clientX, clientY) => {
    const st = studioRef.current;
    const canvas = canvasRef.current;
    if (!st || !canvas || !state.myChar) return;
    const rect = canvas.getBoundingClientRect();
    st.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    st.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    st.raycaster.setFromCamera(st.pointer, st.camera);
    const hits = st.raycaster.intersectObjects(st.preview.paintableMeshes, false);
    if (hits.length > 0 && hits[0].uv) {
      state.myChar.paintAtUV(hits[0].uv, color, brushSize);
      engine.emitStroke(hits[0].uv.x, hits[0].uv.y, color, brushSize);
    }
  };

  const palette = state.sampledColor && !DEFAULT_PALETTE.includes(state.sampledColor)
    ? [state.sampledColor, ...DEFAULT_PALETTE]
    : DEFAULT_PALETTE;

  const updateHsv = (next) => {
    setHsv(next);
    setColor(hsvToHex(next.h, next.s, next.v));
  };

  const applyMat = (m, r) => {
    setMetal(m);
    setRough(r);
    if (state.myChar) state.myChar.setMaterialProps(m, r);
    if (studioRef.current) studioRef.current.preview.setMaterialProps(m, r);
    engine.emitMaterial(m, r);
  };

  const applyPat = (pat) => {
    if (!state.myChar) return;
    state.myChar.pushUndo();
    state.myChar.applyPattern(pat, color);
    engine.emitPattern(pat, color);
    sfx.pop();
  };

  return (
    <div className="paint-studio">
      <div className="paint-header">
        <h3>Meccha Paint</h3>
        <div className="paint-mode-toggle">
          <button className={`mode-btn ${mode === 'paint' ? 'active' : ''}`} onClick={() => setMode('paint')}>
            Brush
          </button>
          <button className={`mode-btn ${mode === 'rotate' ? 'active' : ''}`} onClick={() => setMode('rotate')}>
            Orbit 3D
          </button>
        </div>
        <div className="paint-header-actions">
          <button
            className="btn btn-small"
            onClick={() => { if (state.myChar?.undoPaint()) sfx.pop(); }}
          >
            Undo
          </button>
          <button className="btn btn-primary btn-small" onClick={() => engine.closePaint()}>
            Done
          </button>
        </div>
      </div>

      <div className="paint-stage">
        <canvas
          ref={canvasRef}
          className="paint-3d-canvas"
          onPointerDown={(e) => {
            draggingRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            lastPtr.current = { x: e.clientX, y: e.clientY };
            if (mode === 'paint') {
              state.myChar?.pushUndo();
              paintAt(e.clientX, e.clientY);
            }
          }}
          onPointerMove={(e) => {
            if (!draggingRef.current) return;
            const dx = e.clientX - lastPtr.current.x;
            const dy = e.clientY - lastPtr.current.y;
            lastPtr.current = { x: e.clientX, y: e.clientY };
            if (mode === 'rotate' && studioRef.current) {
              const p = studioRef.current.preview;
              p.root.rotation.y += dx * 0.012;
              p.root.rotation.x = Math.max(-0.6, Math.min(0.6, p.root.rotation.x + dy * 0.008));
            } else if (mode === 'paint') {
              paintAt(e.clientX, e.clientY);
            }
          }}
          onPointerUp={() => { draggingRef.current = false; }}
          onPointerCancel={() => { draggingRef.current = false; }}
        />
        <div className="paint-tip">Drag on body to paint • Switch to Orbit 3D to spin</div>
      </div>

      <div className="paint-toolbar">
        <div className="palette-row">
          {palette.map((c) => (
            <button
              key={c}
              className={`color-chip ${c === color ? 'active' : ''}`}
              style={{ background: c }}
              onClick={() => {
                setColor(c);
                setHsv(hexToHsv(c));
                sfx.pop();
              }}
            />
          ))}
        </div>

        <div className="sliders-grid">
          <label>H <input type="range" min={0} max={360} value={hsv.h} onChange={(e) => updateHsv({ ...hsv, h: Number(e.target.value) })} /></label>
          <label>S <input type="range" min={0} max={100} value={hsv.s} onChange={(e) => updateHsv({ ...hsv, s: Number(e.target.value) })} /></label>
          <label>V <input type="range" min={0} max={100} value={hsv.v} onChange={(e) => updateHsv({ ...hsv, v: Number(e.target.value) })} /></label>
          <span className="color-preview-box" style={{ background: color }} />
        </div>

        <div className="sliders-grid">
          <label>Metal <input type="range" min={0} max={1} step={0.05} value={metal} onChange={(e) => applyMat(Number(e.target.value), rough)} /></label>
          <label>Rough <input type="range" min={0.05} max={1} step={0.05} value={rough} onChange={(e) => applyMat(metal, Number(e.target.value))} /></label>
          <label>Brush <input type="range" min={4} max={42} value={brushSize} onChange={(e) => setBrushSize(Number(e.target.value))} /></label>
        </div>

        <div className="tools-row">
          <button className="pat-btn" onClick={() => applyPat('solid')}>Fill</button>
          <button className="pat-btn" onClick={() => applyPat('stripes')}>Stripes</button>
          <button className="pat-btn" onClick={() => applyPat('dots')}>Dots</button>
          <button className="pat-btn" onClick={() => applyPat('camo')}>Camo</button>
          <button className="pat-btn" onClick={() => applyPat('reset')}>Reset White</button>
        </div>
      </div>
    </div>
  );
}
