import React, { useEffect, useRef, useState } from 'react';
import { GameEngine } from './engine/GameEngine.js';
import LobbyScreen from './components/LobbyScreen.jsx';
import WaitingRoom from './components/WaitingRoom.jsx';
import GameHUD from './components/GameHUD.jsx';
import PaintStudioModal from './components/PaintStudioModal.jsx';
import GameOverModal from './components/GameOverModal.jsx';

export default function App() {
  const canvasRef = useRef(null);
  const engineRef = useRef(null);
  const [state, setState] = useState(null);

  useEffect(() => {
    const engine = new GameEngine(canvasRef.current, (nextState) => {
      setState(nextState);
    });
    engineRef.current = engine;
    return () => engine.destroy();
  }, []);

  const engine = engineRef.current;

  return (
    <div id="app">
      <canvas ref={canvasRef} id="game-canvas" />
      {state && engine && (
        <>
          {state.screen === 'lobby' && <LobbyScreen state={state} engine={engine} />}
          {state.screen === 'waiting' && <WaitingRoom state={state} engine={engine} />}
          {state.screen === 'game' && <GameHUD state={state} engine={engine} />}
          {state.paintOpen && <PaintStudioModal state={state} engine={engine} />}
          {state.screen === 'gameover' && <GameOverModal state={state} engine={engine} />}
        </>
      )}
    </div>
  );
}
