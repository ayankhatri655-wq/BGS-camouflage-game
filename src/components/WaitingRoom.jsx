import React from 'react';
import { sfx } from '../sfx.js';

export default function WaitingRoom({ state, engine }) {
  const copyCode = () => {
    navigator.clipboard?.writeText(state.roomCode).catch(() => {});
    sfx.pop();
  };

  return (
    <div className="screen active">
      <div className="lobby-card">
        <h2>
          Room <span className="code-pill">{state.roomCode || '----'}</span>
        </h2>
        <button className="btn btn-small" onClick={copyCode}>Copy Code</button>
        <p className="waiting-sub">
          Map: {state.selectedMap} • Mode: {state.selectedMode}
        </p>

        <div className="player-list">
          {state.lobbyPlayers.map((p) => (
            <div key={p.id} className="player-item">
              <span>{p.name}</span>
              <span className="player-tag">{p.isHost ? 'HOST' : 'PLAYER'}</span>
            </div>
          ))}
        </div>

        <div className="waiting-actions">
          {state.isHost ? (
            <button className="btn btn-primary" onClick={() => engine.startMultiplayerMatch()}>
              Start Match
            </button>
          ) : (
            <p className="status-text">Waiting for host to start...</p>
          )}
          {state.lobbyStatus && <p className="status-text">{state.lobbyStatus}</p>}
          <button className="btn btn-ghost" onClick={() => engine.leaveRoom()}>
            Leave Room
          </button>
        </div>
      </div>
    </div>
  );
}
