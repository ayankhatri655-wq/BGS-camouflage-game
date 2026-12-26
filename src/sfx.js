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

export const sfx = {
  pop: () => tone(520, 0.09, 'sine', 0.15, 780),
  sample: () => tone(660, 0.12, 'triangle', 0.16, 990),
  pose: () => tone(340, 0.1, 'triangle', 0.12, 460),
  tagSuccess: () => {
    tone(523, 0.1, 'square', 0.15, 784);
    setTimeout(() => tone(880, 0.18, 'triangle', 0.18), 90);
  },
  tagMiss: () => tone(190, 0.25, 'sawtooth', 0.14, 110),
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
