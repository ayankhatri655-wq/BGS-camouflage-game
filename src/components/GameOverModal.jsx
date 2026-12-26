import React from 'react';

export default function GameOverModal({ state, engine }) {
  const data = state.gameOverData;
  if (!data) return null;

  return (
    <div className="screen active">
      <div className="lobby-card">
        <h2>{data.winner === 'hiders' ? 'HIDERS WIN!' : 'SEEKER WINS!'}</h2>
        <p className="game-subtitle">{data.reason}</p>

        <div className="analytics-box">
          <div className="analytics-title">Round Analytics &amp; Missed Spots</div>
          {data.analytics.map((row, idx) => (
            <div key={idx} className="analytics-row">
              <span>{row.name}</span>
              <span>
                <strong>{row.score} pts</strong> • Walked past {row.missedWalkbys}x
              </span>
            </div>
          ))}
        </div>

        <div className="waiting-actions">
          <button className="btn btn-primary" onClick={() => engine.playAgain()}>
            Play Again
          </button>
          <button className="btn btn-ghost" onClick={() => engine.leaveRoom()}>
            Back to Lobby
          </button>
        </div>
      </div>
    </div>
  );
}
