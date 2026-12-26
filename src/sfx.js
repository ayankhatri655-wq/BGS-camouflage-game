// Synthesized Web Audio API sound effects (zero external assets required)
let audioCtx = null;

function ctx() {
  if (!audioCtx) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) audioCtx = new AudioContext();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function tone(freq, duration, type = 'sine', volume = 0.14, slideTo = null) {
  const c = ctx();
  if (!c) return;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, c.currentTime);
  if (slideTo) {
    osc.frequency.exponentialRampToValueAtTime(slideTo, c.currentTime + duration);
  }
  gain.gain.setValueAtTime(volume, c.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, c.currentTime + duration);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start();
  osc.stop(c.currentTime + duration);
}

function noiseBurst(duration = 0.18, volume = 0.22) {
  const c = ctx();
  if (!c) return;
  const bufferSize = Math.floor(c.sampleRate * duration);
  const buffer = c.createBuffer(1, bufferSize, c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.35));
  }
  const src = c.createBufferSource();
  src.buffer = buffer;
  const gain = c.createGain();
  gain.gain.setValueAtTime(volume, c.currentTime);
  src.connect(gain);
  gain.connect(c.destination);
  src.start();
}

export const sfx = {
  pop: () => tone(520, 0.09, 'sine', 0.15, 780),
  sample: () => tone(660, 0.12, 'triangle', 0.16, 990),
  pose: () => tone(340, 0.1, 'triangle', 0.12, 460),
  stick: () => tone(260, 0.08, 'sine', 0.15, 520),
  whistle: () => {
    tone(1150, 0.16, 'sine', 0.18, 1650);
    setTimeout(() => tone(1650, 0.22, 'sine', 0.16, 1280), 150);
  },
  shotgun: () => {
    noiseBurst(0.24, 0.28);
    tone(140, 0.16, 'sawtooth', 0.2, 45);
  },
  tagSuccess: () => {
    tone(523, 0.1, 'square', 0.15, 784);
    setTimeout(() => tone(880, 0.18, 'triangle', 0.18), 90);
  },
  tagMiss: () => tone(190, 0.25, 'sawtooth', 0.14, 110),
  points: () => tone(880, 0.07, 'sine', 0.06, 1120),
  tick: () => tone(880, 0.05, 'sine', 0.08),
  phaseChange: () => {
    tone(440, 0.14, 'triangle', 0.16);
    setTimeout(() => tone(660, 0.22, 'triangle', 0.16), 120);
  },
  win: () => {
    [523, 659, 784, 1046].forEach((f, i) => {
      setTimeout(() => tone(f, 0.18, 'triangle', 0.16), i * 100);
    });
  },
  lose: () => {
    [392, 349, 311, 261].forEach((f, i) => {
      setTimeout(() => tone(f, 0.2, 'sawtooth', 0.12), i * 120);
    });
  }
};
