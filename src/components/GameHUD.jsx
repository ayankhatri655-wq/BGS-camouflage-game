import React, { useRef, useState } from 'react';
import { POSES } from '../character.js';

const PHASE_LABELS = {
  paint_prep: 'PAINT PREP',
  showcase: 'SHOWCASE',
  hide: 'PAINT & HIDE',
  seek: 'THE HUNT'
};

export default function GameHUD({ state, engine }) {
  const joyBaseRef = useRef(null);
  const joyPointerId = useRef(null);
  const lookPointerId = useRef(null);
  const lastLook = useRef({ x: 0, y: 0 });
  const [knobOffset, setKnobOffset] = useState({ x: 0, y: 0 });
  const [poseMenuOpen, setPoseMenuOpen] = useState(false);

  const maxR = 36;
  const mins = Math.floor(state.timer / 60);
  const secs = Math.floor(state.timer % 60);
  const timerStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  const updateJoy = (clientX, clientY) => {
    const rect = joyBaseRef.current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    setKnobOffset({ x: dx, y: dy });
    engine.setJoystick(dx / maxR, dy / maxR);
  };

  const resetJoy = (e) => {
    if (e.pointerId !== joyPointerId.current) return;
    joyPointerId.current = null;
    setKnobOffset({ x: 0, y: 0 });
    engine.setJoystick(0, 0);
  };

  const roleClass = state.isSpectating ? 'spectator' : state.myRole;
  const roleLabel = state.isSpectating ? 'SPECTATOR' : state.myRole.toUpperCase();

  return (
    <div className="hud">
      {/* Danger proximity red vignette */}
      {state.dangerLevel > 0.02 && (
        <div
          className="danger-vignette"
          style={{ opacity: state.dangerLevel * 0.75 }}
        />
      )}

      {/* Top HUD Bar */}
      <div className="hud-top">
        <div className={`hud-pill role-pill ${roleClass}`}>{roleLabel}</div>
        <div className="hud-center">
          <div className="phase-label">{PHASE_LABELS[state.phase] || 'GAME'}</div>
          <div className="timer-value">{timerStr}</div>
        </div>
        <div className="hud-right-pills">
          <div className="hud-pill alive-pill">Hiders: {state.aliveHiders}</div>
          <div className="hud-pill score-pill">
            {state.score} pts{state.whistle2x ? ' (2x!)' : ''}
          </div>
        </div>
      </div>

      {state.banner && <div className="hud-banner">{state.banner}</div>}
      {state.localInSight && <div className="los-indicator">IN SEEKER SIGHT! +PTS</div>}

      {/* Crosshair + Hitmarker */}
      <div className={`crosshair ${state.hitmarker ? 'hit' : ''}`}>
        {state.hitmarker ? '✕' : '+'}
      </div>

      {/* Virtual Joystick (Left Thumb) */}
      <div
        className="joystick-zone"
        onPointerDown={(e) => {
          joyPointerId.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateJoy(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (e.pointerId === joyPointerId.current) updateJoy(e.clientX, e.clientY);
        }}
        onPointerUp={resetJoy}
        onPointerCancel={resetJoy}
      >
        <div ref={joyBaseRef} className="joystick-base">
          <div
            className="joystick-knob"
            style={{
              transform: `translate(calc(-50% + ${knobOffset.x}px), calc(-50% + ${knobOffset.y}px))`
            }}
          />
        </div>
      </div>

      {/* Touch Look Zone (Right Thumb) */}
      <div
        className="look-zone"
        onPointerDown={(e) => {
          lookPointerId.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          lastLook.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerMove={(e) => {
          if (e.pointerId !== lookPointerId.current) return;
          const dx = e.clientX - lastLook.current.x;
          const dy = e.clientY - lastLook.current.y;
          lastLook.current = { x: e.clientX, y: e.clientY };
          engine.addLookDelta(dx, dy);
        }}
        onPointerUp={(e) => {
          if (e.pointerId === lookPointerId.current) lookPointerId.current = null;
        }}
        onPointerCancel={(e) => {
          if (e.pointerId === lookPointerId.current) lookPointerId.current = null;
        }}
      />

      {/* Action Buttons (Bottom Right) */}
      <div className="action-cluster">
        {state.myRole === 'hider' && !state.isSpectating && (
          <>
            {poseMenuOpen && (
              <div className="pose-drawer">
                {POSES.map((p, idx) => (
                  <button
                    key={p.id}
                    className={`pose-chip ${state.poseLabel === p.label ? 'active' : ''}`}
                    onClick={() => {
                      engine.setPose(idx);
                      setPoseMenuOpen(false);
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            )}
            {state.isStuck && (
              <div className="nudge-cluster">
                <button className="nudge-btn" onClick={() => engine.nudgeStuck(0.22)}>▲ Slide</button>
                <button className="nudge-btn" onClick={() => engine.nudgeStuck(-0.22)}>▼ Slide</button>
              </div>
            )}
            <div className="controls-grid">
              <button className="act-btn act-sample" onClick={() => engine.sampleWorldColor()}>
                <span>Spoid</span>
                <small className="swatch-dot" style={{ background: state.sampledColor }} />
              </button>
              <button className="act-btn act-paint" onClick={() => engine.openPaint()}>
                Paint
              </button>
              <button
                className={`act-btn act-pose ${poseMenuOpen ? 'active' : ''}`}
                onClick={() => setPoseMenuOpen((v) => !v)}
              >
                <span>Pose</span>
                <small>{state.poseLabel}</small>
              </button>
              <button
                className={`act-btn act-stick ${state.isStuck ? 'active' : ''}`}
                onClick={() => engine.toggleStick()}
              >
                Stick
              </button>
              <button className="act-btn act-whistle" onClick={() => engine.triggerWhistle()}>
                <span>Whistle</span>
                <small>2x Pts</small>
              </button>
              <button
                className={`act-btn act-freeze ${state.isFrozen ? 'active' : ''}`}
                onClick={() => engine.toggleFreeze()}
              >
                Freeze
              </button>
            </div>
          </>
        )}

        {state.myRole === 'seeker' && !state.isSpectating && (
          <div className="seeker-cluster">
            <div className="seeker-tools">
              <button
                className={`act-btn act-small ${state.xrayOn ? 'active' : ''}`}
                onClick={() => engine.toggleXray()}
              >
                X-Ray
              </button>
              <button
                className={`act-btn act-small ${state.namesVisible ? 'active' : ''}`}
                onClick={() => engine.toggleNames()}
              >
                Names
              </button>
            </div>
            <button
              className="act-btn act-tag"
              disabled={state.tagCooldown > 0}
              onClick={() => engine.shoot()}
            >
              {state.tagCooldown > 0 ? `${state.tagCooldown.toFixed(1)}s` : 'SHOOT!'}
            </button>
          </div>
        )}

        {state.isSpectating && (
          <div className="nudge-cluster">
            <button
              className="nudge-btn"
              onPointerDown={() => engine.setSpecFly(1)}
              onPointerUp={() => engine.setSpecFly(0)}
              onPointerCancel={() => engine.setSpecFly(0)}
            >
              ▲ Fly Up
            </button>
            <button
              className="nudge-btn"
              onPointerDown={() => engine.setSpecFly(-1)}
              onPointerUp={() => engine.setSpecFly(0)}
              onPointerCancel={() => engine.setSpecFly(0)}
            >
              ▼ Fly Down
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
