/**
 * Small synthesized sound effects (no audio files, no network).
 *
 * Audio is created lazily on the first sound requested while sound is enabled
 * — in practice always inside a click/keypress handler, so the browser's
 * autoplay gesture rule is satisfied. Every call is best-effort: if Web Audio
 * is unavailable or suspended, the game simply stays silent.
 */

export type SfxName =
  | 'click'
  | 'roll'
  | 'move'
  | 'bearoff'
  | 'enter'
  | 'hit'
  | 'pass'
  | 'cube'
  | 'accept'
  | 'decline'
  | 'win'
  | 'undo'
  | 'error';

type AudioContextCtor = typeof AudioContext;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let sequence = 0;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }
  if (ctx === null) {
    const Ctor: AudioContextCtor | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
    if (Ctor === undefined) {
      return null;
    }
    try {
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = 0.32;
      master.connect(ctx.destination);
    } catch {
      ctx = null;
      master = null;
      return null;
    }
  }
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined);
  }
  return ctx;
}

/** Call from a user gesture to satisfy autoplay policies (e.g. sound toggle on). */
export function unlockAudio(): void {
  getAudioContext();
}

function getNoise(context: AudioContext): AudioBuffer {
  if (noiseBuffer === null || noiseBuffer.sampleRate !== context.sampleRate) {
    const length = Math.floor(context.sampleRate * 0.4);
    noiseBuffer = context.createBuffer(1, length, context.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    let state = 0x1234567;
    for (let i = 0; i < length; i += 1) {
      // Deterministic xorshift noise (no Math.random in the audio path).
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      data[i] = ((state & 0xffff) / 0x8000 - 1) * 0.8;
    }
  }
  return noiseBuffer;
}

interface ToneOptions {
  type?: OscillatorType;
  from: number;
  to?: number;
  start: number;
  duration: number;
  gain: number;
  attack?: number;
}

function tone(context: AudioContext, out: GainNode, options: ToneOptions): void {
  const { type = 'triangle', from, to = from, start, duration, gain, attack = 0.004 } = options;
  const osc = context.createOscillator();
  const env = context.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, from), start);
  if (to !== from) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), start + duration);
  }
  env.gain.setValueAtTime(0.0001, start);
  env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(env);
  env.connect(out);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

interface NoiseOptions {
  start: number;
  duration: number;
  gain: number;
  lowpass?: number;
  highpass?: number;
}

function noise(context: AudioContext, out: GainNode, options: NoiseOptions): void {
  const { start, duration, gain, lowpass, highpass } = options;
  const source = context.createBufferSource();
  source.buffer = getNoise(context);
  const env = context.createGain();
  const filter = context.createBiquadFilter();
  filter.type = lowpass !== undefined ? 'lowpass' : 'highpass';
  filter.frequency.value = lowpass ?? highpass ?? 1200;
  env.gain.setValueAtTime(0.0001, start);
  env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + 0.006);
  env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  source.connect(filter);
  filter.connect(env);
  env.connect(out);
  source.start(start);
  source.stop(start + duration + 0.02);
}

function render(name: SfxName, context: AudioContext, out: GainNode, now: number, variant: number): void {
  switch (name) {
    case 'click':
      tone(context, out, { type: 'sine', from: 620, to: 420, start: now, duration: 0.06, gain: 0.12 });
      break;
    case 'roll':
      // Two dice tumbling: a short run of filtered noise clacks.
      for (let i = 0; i < 5; i += 1) {
        const at = now + i * 0.045 + (i === 0 ? 0 : 0.005);
        noise(context, out, { start: at, duration: 0.05, gain: 0.2 - i * 0.025, lowpass: 1500 + i * 250 });
        tone(context, out, {
          type: 'square',
          from: 190 - i * 12,
          to: 120,
          start: at,
          duration: 0.04,
          gain: 0.05,
        });
      }
      break;
    case 'move': {
      // A checker set down on wood; vary the timbre/knock slightly per action.
      const shift = (variant % 3) * 18 - 18;
      noise(context, out, { start: now, duration: 0.05, gain: 0.22, lowpass: 900 + shift * 4 });
      tone(context, out, {
        type: 'triangle',
        from: 220 + shift,
        to: 110 + shift * 0.5,
        start: now,
        duration: 0.09,
        gain: 0.2,
      });
      break;
    }
    case 'bearoff':
      noise(context, out, { start: now, duration: 0.05, gain: 0.16, lowpass: 700 + (variant % 2) * 80 });
      tone(context, out, { type: 'sine', from: 330, to: 220, start: now, duration: 0.12, gain: 0.14 });
      tone(context, out, { type: 'sine', from: 440, to: 330, start: now + 0.07, duration: 0.14, gain: 0.12 });
      break;
    case 'enter':
      // A checker coming in from the bar: a short slide then a low set-down.
      noise(context, out, { start: now, duration: 0.09, gain: 0.2, highpass: 1200, lowpass: 3000 });
      noise(context, out, { start: now + 0.08, duration: 0.06, gain: 0.18, lowpass: 760 });
      tone(context, out, { type: 'triangle', from: 190, to: 105, start: now + 0.08, duration: 0.1, gain: 0.18 });
      break;
    case 'hit': {
      // Sharper than a normal set-down, with a little pitch fluctuation.
      const bend = (variant % 3) * 10;
      noise(context, out, { start: now, duration: 0.09, gain: 0.3, lowpass: 600 + bend * 8 });
      tone(context, out, { type: 'triangle', from: 150 + bend, to: 70, start: now, duration: 0.16, gain: 0.28 });
      noise(context, out, { start: now + 0.02, duration: 0.14, gain: 0.12, highpass: 1800 });
      break;
    }
    case 'pass':
      tone(context, out, { type: 'sine', from: 392, to: 330, start: now, duration: 0.14, gain: 0.1 });
      tone(context, out, { type: 'sine', from: 294, to: 262, start: now + 0.12, duration: 0.18, gain: 0.09 });
      break;
    case 'cube':
      // Brass cube set on felt.
      tone(context, out, { type: 'sine', from: 523, to: 523, start: now, duration: 0.3, gain: 0.12 });
      tone(context, out, { type: 'sine', from: 784, to: 784, start: now + 0.02, duration: 0.28, gain: 0.08 });
      break;
    case 'accept':
      tone(context, out, { type: 'sine', from: 523, to: 523, start: now, duration: 0.2, gain: 0.12 });
      tone(context, out, { type: 'sine', from: 698, to: 698, start: now + 0.1, duration: 0.26, gain: 0.11 });
      break;
    case 'decline':
      tone(context, out, { type: 'sine', from: 392, to: 330, start: now, duration: 0.22, gain: 0.12 });
      tone(context, out, { type: 'sine', from: 294, to: 247, start: now + 0.12, duration: 0.3, gain: 0.1 });
      break;
    case 'win':
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
        tone(context, out, {
          type: 'sine',
          from: freq,
          start: now + i * 0.11,
          duration: 0.42,
          gain: 0.13,
        });
      });
      break;
    case 'undo':
      tone(context, out, { type: 'sine', from: 440, to: 330, start: now, duration: 0.12, gain: 0.1 });
      break;
    case 'error':
      tone(context, out, { type: 'triangle', from: 180, to: 140, start: now, duration: 0.18, gain: 0.14 });
      break;
    default:
      break;
  }
}

/** Play a sound effect if `enabled`. Never throws. */
export function playSfx(name: SfxName, enabled: boolean): void {
  if (!enabled) {
    return;
  }
  try {
    const context = getAudioContext();
    if (context === null || master === null) {
      return;
    }
    render(name, context, master, context.currentTime + 0.01, sequence);
    sequence += 1;
  } catch {
    // Sound is decoration; never let it break a move.
  }
}

/** True when the browser exposes Web Audio (used only for honest labels). */
export function audioSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    (typeof window.AudioContext !== 'undefined' ||
      typeof (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext !== 'undefined')
  );
}
