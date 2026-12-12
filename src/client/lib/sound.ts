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

export type DisplayAudioMode = 'voice' | 'chime';

const DIGIT_WORDS: Record<string, string> = {
  '0': 'zero',
  '1': 'one',
  '2': 'two',
  '3': 'three',
  '4': 'four',
  '5': 'five',
  '6': 'six',
  '7': 'seven',
  '8': 'eight',
  '9': 'nine',
};

interface QueuedAnnouncement {
  phrase: string;
}

const speechQueue: QueuedAnnouncement[] = [];
const speechListeners = new Set<(speaking: boolean) => void>();
let isProcessingSpeech = false;
let preRollTimerId: number | null = null;
let watchdogTimerId: number | null = null;
let activeSpeaking = false;

function setSpeakingState(next: boolean): void {
  if (activeSpeaking === next) return;
  activeSpeaking = next;
  for (const listener of speechListeners) {
    try {
      listener(next);
    } catch {
      // ignore listener errors
    }
  }
}

export function isSpeechSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

export function subscribeSpeechState(listener: (speaking: boolean) => void): () => void {
  speechListeners.add(listener);
  listener(activeSpeaking);
  return () => {
    speechListeners.delete(listener);
  };
}

/**
 * Formats a token code like "FEE-019" into crisp phonetic PA speech:
 * "F E E, zero one nine"
 */
export function formatSpokenToken(tokenCode: string): string {
  const cleaned = tokenCode.trim().toUpperCase();
  const parts = cleaned.split(/[-\s]+/).filter(Boolean);
  if (parts.length === 0) return cleaned;

  return parts
    .map((segment) => {
      if (/^\d+$/.test(segment)) {
        return segment
          .split('')
          .map((d) => DIGIT_WORDS[d] ?? d)
          .join(' ');
      }
      if (/^[A-Z]{2,5}$/.test(segment)) {
        return segment.split('').join(' ');
      }
      return segment
        .split('')
        .map((ch) => DIGIT_WORDS[ch] ?? ch)
        .join(' ');
    })
    .join(', ');
}

function scoreVoice(voice: SpeechSynthesisVoice): number {
  const lang = (voice.lang || '').toLowerCase();
  if (!lang.startsWith('en')) return -1;

  const name = (voice.name || '').toLowerCase();
  let score = 10;
  if (lang === 'en-us' || lang === 'en-gb' || lang === 'en-in') score += 8;
  if (name.includes('natural') || name.includes('neural')) score += 40;
  if (name.includes('google us english') || name.includes('google uk english')) score += 35;
  if (
    name.includes('samantha') ||
    name.includes('karen') ||
    name.includes('daniel') ||
    name.includes('aria') ||
    name.includes('jenny') ||
    name.includes('moira') ||
    name.includes('serena')
  ) {
    score += 30;
  }
  if (voice.localService) score += 4;
  return score;
}

function pickBestEnglishVoice(): SpeechSynthesisVoice | null {
  if (!isSpeechSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -1;
  for (const voice of voices) {
    const s = scoreVoice(voice);
    if (s > bestScore) {
      best = voice;
      bestScore = s;
    }
  }
  return best;
}

function clearTimers(): void {
  if (preRollTimerId !== null) {
    window.clearTimeout(preRollTimerId);
    preRollTimerId = null;
  }
  if (watchdogTimerId !== null) {
    window.clearTimeout(watchdogTimerId);
    watchdogTimerId = null;
  }
}

function processSpeechQueue(): void {
  if (isProcessingSpeech || speechQueue.length === 0) {
    if (speechQueue.length === 0 && !isProcessingSpeech) {
      setSpeakingState(false);
    }
    return;
  }

  if (!isSpeechSupported()) {
    speechQueue.length = 0;
    setSpeakingState(false);
    return;
  }

  const next = speechQueue.shift()!;
  isProcessingSpeech = true;
  setSpeakingState(true);

  const finishItem = () => {
    if (watchdogTimerId !== null) {
      window.clearTimeout(watchdogTimerId);
      watchdogTimerId = null;
    }
    isProcessingSpeech = false;
    if (speechQueue.length > 0) {
      preRollTimerId = window.setTimeout(() => {
        preRollTimerId = null;
        processSpeechQueue();
      }, 260);
    } else {
      setSpeakingState(false);
    }
  };

  try {
    const utterance = new SpeechSynthesisUtterance(next.phrase);
    const preferredVoice = pickBestEnglishVoice();
    if (preferredVoice) {
      utterance.voice = preferredVoice;
      utterance.lang = preferredVoice.lang;
    } else {
      utterance.lang = 'en-US';
    }
    utterance.rate = 0.93;
    utterance.pitch = 1.0;
    utterance.volume = 1.0;

    let settled = false;
    const settleOnce = () => {
      if (settled) return;
      settled = true;
      finishItem();
    };

    utterance.onend = settleOnce;
    utterance.onerror = settleOnce;

    watchdogTimerId = window.setTimeout(settleOnce, 12000);
    window.speechSynthesis.speak(utterance);
  } catch {
    finishItem();
  }
}

export function stopVoiceAnnouncements(): void {
  clearTimers();
  speechQueue.length = 0;
  isProcessingSpeech = false;
  setSpeakingState(false);
  if (isSpeechSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore cancel errors
    }
  }
}

/**
 * Announces a called token on the Lobby Display TV:
 * plays the warm dual-tone chime first, then speaks the phonetic callout
 * cleanly through a serialized FIFO speech queue.
 */
export function announceTokenCall(
  tokenCode: string,
  counterName: string,
  options?: {
    mode?: DisplayAudioMode;
    skipChime?: boolean;
  }
): void {
  const mode = options?.mode ?? 'voice';

  if (!options?.skipChime) {
    playCallChime();
  }

  if (mode !== 'voice' || !isSpeechSupported()) {
    return;
  }

  const spokenCode = formatSpokenToken(tokenCode);
  const cleanCounter = counterName.trim() || 'your counter';
  const phrase = `Token ${spokenCode}, please proceed to ${cleanCounter}.`;

  // Cap queue depth to prevent stale pileups during burst calls
  if (speechQueue.length >= 6) {
    speechQueue.shift();
  }
  speechQueue.push({ phrase });

  if (!isProcessingSpeech && preRollTimerId === null) {
    const delayMs = options?.skipChime ? 60 : 480;
    preRollTimerId = window.setTimeout(() => {
      preRollTimerId = null;
      processSpeechQueue();
    }, delayMs);
  }
}
