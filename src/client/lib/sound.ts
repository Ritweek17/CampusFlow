let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => undefined);
  }
  return sharedAudioCtx;
}

export function unlockAudio(): boolean {
  const ctx = getAudioContext();
  if (!ctx) return false;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => undefined);
  }
  return true;
}

/**
 * Synthesizes a warm architectural airport/clinic dual-tone chime (E5 -> G#5 -> B5)
 * with soft exponential release envelopes.
 */
export function playCallChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const notes = [
    { freq: 659.25, start: 0, duration: 0.42, gain: 0.16 }, // E5
    { freq: 880.0, start: 0.22, duration: 0.65, gain: 0.18 }, // A5
  ];

  for (const note of notes) {
    const osc = ctx.createOscillator();
    const harm = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(note.freq, now + note.start);

    harm.type = 'triangle';
    harm.frequency.setValueAtTime(note.freq * 2, now + note.start);

    const harmGain = ctx.createGain();
    harmGain.gain.setValueAtTime(0.035, now + note.start);

    env.gain.setValueAtTime(0.0001, now + note.start);
    env.gain.exponentialRampToValueAtTime(note.gain, now + note.start + 0.025);
    env.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);

    osc.connect(env);
    harm.connect(harmGain);
    harmGain.connect(env);
    env.connect(ctx.destination);

    osc.start(now + note.start);
    harm.start(now + note.start);
    osc.stop(now + note.start + note.duration + 0.04);
    harm.stop(now + note.start + note.duration + 0.04);
  }
}

/**
 * Subtle single soft chime when a student reaches position <= 2 in the queue.
 */
export function playProximityChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const env = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(587.33, now); // D5
  env.gain.setValueAtTime(0.0001, now);
  env.gain.exponentialRampToValueAtTime(0.11, now + 0.02);
  env.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);

  osc.connect(env);
  env.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.4);
}

export function triggerHapticAlert(): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([200, 100, 200]);
    } catch {
      // ignore unsupported platforms
    }
  }
}
