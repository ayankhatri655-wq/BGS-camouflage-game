import React, { useState } from 'react';

const MAPS = [
  { id: 'living_room', label: 'Mansion' },
  { id: 'art_studio', label: 'Art Studio' },
  { id: 'backrooms', label: 'Backrooms' }
];

const MODES = [
  { id: 'classic', label: 'Classic' },
  { id: 'infection', label: 'Infection' },
  { id: 'double', label: 'Double' },
  { id: 'reverse_chicken', label: 'Reverse Chicken' }
];

export default function LobbyScreen({ state, engine }) {
  const [name, setName] = useState('Chameleon');
  const [roomCode, setRoomCode] = useState('');

  return (
    <div className="screen active">
      <div className="lobby-card">
        <div className="brand-badge">BGS STUDIO</div>
        <h1 className="game-title">BGS CAMOUFLAGE</h1>
        <p className="game-subtitle">Paint your body. Stick to walls. Hide in plain sight.</p>

        <div className="form-group">
          <label htmlFor="player-name">Your Name</label>
          <input
            id="player-name"
            type="text"
            maxLength={14}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Chameleon"
          />
        </div>

        <div className="form-group">
          <label>Select Map</label>
          <div className="selector-grid cols-3">
            {MAPS.map((m) => (
              <button
                key={m.id}
                className={`map-btn ${state.selectedMap === m.id ? 'active' : ''}`}
                onClick={() => engine.setConfig({ map: m.id })}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="form-group">
          <label>Game Mode</label>
          <div className="selector-grid cols-2">
            {MODES.map((m) => (
              <button
                key={m.id}
                className={`mode-select-btn ${state.selectedMode === m.id ? 'active' : ''}`}
                onClick={() => engine.setConfig({ mode: m.id })}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rules-row">
          <label>
            Prep{' '}
            <select defaultValue={45} onChange={(e) => engine.setConfig({ prep: Number(e.target.value) })}>
              <option value={30}>30s</option>
              <option value={45}>45s</option>
              <option value={60}>60s</option>
            </select>
          </label>
          <label>
            Hunt{' '}
            <select defaultValue={90} onChange={(e) => engine.setConfig({ hunt: Number(e.target.value) })}>
              <option value={60}>60s</option>
              <option value={90}>90s</option>
              <option value={120}>120s</option>
            </select>
          </label>
          <label>
            Taunt{' '}
            <select defaultValue={0} onChange={(e) => engine.setConfig({ taunt: Number(e.target.value) })}>
              <option value={0}>Off</option>
              <option value={15}>15s</option>
              <option value={25}>25s</option>
            </select>
          </label>
        </div>

        <div className="lobby-actions">
          <button className="btn btn-primary" onClick={() => engine.createRoom(name)}>
            Create Online Room
          </button>
          <div className="join-row">
            <input
              type="text"
              maxLength={4}
              inputMode="numeric"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value)}
              placeholder="4-digit code"
            />
            <button className="btn btn-secondary" onClick={() => engine.joinRoom(roomCode, name)}>
              Join
            </button>
          </div>
          <div className="divider"><span>OR PRACTICE SOLO</span></div>
          <div className="solo-row">
            <button className="btn btn-accent" onClick={() => engine.startSolo('hider', name)}>
              Solo: Play Hider (vs AI)
            </button>
            <button className="btn btn-warning" onClick={() => engine.startSolo('seeker', name)}>
              Solo: Play Seeker (vs AI)
            </button>
          </div>
        </div>

        {state.lobbyStatus && <div className="status-text">{state.lobbyStatus}</div>}
      </div>
    </div>
  );
}
