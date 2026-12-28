import type { SoundStyle } from '../types';

export interface SoundOption {
  value: SoundStyle;
  label: string;
  desc: string;
}

export const SOUND_OPTIONS: SoundOption[] = [
  { value: 'dew', label: '晨露水滴（默认）', desc: '清透圆润的单滴上扬泛音' },
  { value: 'nori', label: '海苔轻铃', desc: '温暖柔和的日式五声双音' },
  { value: 'onigiri', label: '饭团软啾', desc: '软萌可爱的「啾~哒」小招呼' },
  { value: 'musicbox', label: '晚安八音盒', desc: '睡前轻轻拧响的摇篮曲' },
  { value: 'pillow', label: '云朵枕头', desc: '暖融融、让人想犯困的大七和弦' },
  { value: 'chime', label: '木琴轻敲', desc: '像轻轻放下瓷杯的小琶音' },
  { value: 'wind', label: '夜风风铃', desc: '夏夜微风吹动的玻璃风铃' },
  { value: 'catpurr', label: '小猫咕噜', desc: '温热轻颤的低音安眠哼鸣' },
];

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playSoftTone(
  ctx: AudioContext,
  master: GainNode,
  freq: number,
  startOffset: number,
  duration: number,
  peakGain: number,
  opts?: {
    type?: OscillatorType;
    endFreq?: number;
    attack?: number;
    cutoff?: number;
    vibratoHz?: number;
    vibratoDepth?: number;
  },
) {
  const {
    type = 'sine',
    endFreq,
    attack = 0.024,
    cutoff = 2100,
    vibratoHz = 0,
    vibratoDepth = 0,
  } = opts ?? {};

  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const filter = ctx.createBiquadFilter();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq && endFreq !== freq) {
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + Math.min(0.22, duration * 0.75));
  }

  let lfo: OscillatorNode | null = null;
  if (vibratoHz > 0 && vibratoDepth > 0) {
    lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(vibratoHz, now);
    lfoGain.gain.setValueAtTime(vibratoDepth, now);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);
    lfo.start(now);
    lfo.stop(now + duration + 0.06);
  }

  // Gentle low-pass to keep every tone velvety, never harsh or piercing
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoff, now);
  filter.Q.setValueAtTime(0.65, now);

  const safeAttack = Math.min(attack, duration * 0.45);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(peakGain, now + safeAttack);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(master);

  osc.start(now);
  osc.stop(now + duration + 0.06);
}

/**
 * Plays a unique, calm, sleepy-cute completion chime synthesized locally for NoriLess.
 * Zero audio file downloads, silky envelopes, intentionally gentle volume ceiling.
 */
export function playCompletionSound(style: SoundStyle = 'nori', volume = 0.35): void {
  const clampedVol = Math.min(1, Math.max(0, volume));
  if (clampedVol <= 0.001) return;

  const ctx = getAudioContext();
  if (!ctx) return;

  const master = ctx.createGain();
  master.gain.setValueAtTime(clampedVol * 0.42, ctx.currentTime);
  master.connect(ctx.destination);

  switch (style) {
    case 'dew':
      // 晨露水滴 — soft ascending droplet harmonic
      playSoftTone(ctx, master, 523.25, 0, 0.36, 0.72, { endFreq: 783.99, cutoff: 2000 });
      playSoftTone(ctx, master, 1046.5, 0.04, 0.28, 0.16, { endFreq: 1318.5, cutoff: 2400 });
      return;

    case 'chime':
      // 木琴轻敲 — warm pentatonic mini arpeggio (C5 - E5 - G5)
      playSoftTone(ctx, master, 523.25, 0, 0.52, 0.55, { type: 'triangle', cutoff: 1400 });
      playSoftTone(ctx, master, 659.25, 0.075, 0.58, 0.48, { cutoff: 1600 });
      playSoftTone(ctx, master, 783.99, 0.15, 0.72, 0.42, { cutoff: 1800 });
      return;

    case 'pillow':
      // 云朵枕头 — dreamy slow-attack Fmaj7 warm pad chord
      playSoftTone(ctx, master, 349.23, 0, 1.45, 0.32, { attack: 0.28, cutoff: 900 }); // F4
      playSoftTone(ctx, master, 440.0, 0.04, 1.4, 0.28, { attack: 0.3, cutoff: 950 }); // A4
      playSoftTone(ctx, master, 523.25, 0.08, 1.38, 0.25, { attack: 0.32, cutoff: 1000 }); // C5
      playSoftTone(ctx, master, 659.25, 0.12, 1.45, 0.2, {
        attack: 0.34,
        cutoff: 1100,
        vibratoHz: 3.2,
        vibratoDepth: 1.5,
      }); // E5 gentle float
      return;

    case 'musicbox':
      // 晚安八音盒 — delicate lullaby 4-note box chime (C6 -> G5 -> A5 -> E5)
      playSoftTone(ctx, master, 1046.5, 0, 0.65, 0.28, { attack: 0.014, cutoff: 2600 });
      playSoftTone(ctx, master, 2093.0, 0, 0.26, 0.05, { attack: 0.01, cutoff: 3200 });
      playSoftTone(ctx, master, 783.99, 0.19, 0.7, 0.27, { attack: 0.014, cutoff: 2200 });
      playSoftTone(ctx, master, 880.0, 0.38, 0.72, 0.24, { attack: 0.014, cutoff: 2200 });
      playSoftTone(ctx, master, 659.25, 0.57, 1.15, 0.28, {
        attack: 0.018,
        cutoff: 1900,
        vibratoHz: 4.0,
        vibratoDepth: 1.2,
      });
      return;

    case 'onigiri':
      // 饭团软啾 — cute cozy mascot double chirp ("ju~ da!")
      playSoftTone(ctx, master, 493.88, 0, 0.18, 0.56, {
        endFreq: 698.46,
        attack: 0.018,
        cutoff: 1900,
      });
      playSoftTone(ctx, master, 659.25, 0.16, 0.34, 0.5, {
        endFreq: 783.99,
        attack: 0.02,
        cutoff: 2100,
      });
      playSoftTone(ctx, master, 1318.5, 0.16, 0.22, 0.09, {
        attack: 0.015,
        cutoff: 2600,
      });
      return;

    case 'wind':
      // 夜风风铃 — softly swaying glass chimes (G5 - D6 - A5)
      playSoftTone(ctx, master, 783.99, 0, 1.15, 0.28, { attack: 0.03, cutoff: 2200 });
      playSoftTone(ctx, master, 1174.66, 0.17, 1.25, 0.2, { attack: 0.035, cutoff: 2600 });
      playSoftTone(ctx, master, 880.0, 0.42, 1.35, 0.24, {
        attack: 0.04,
        cutoff: 2000,
        vibratoHz: 2.8,
        vibratoDepth: 1.4,
      });
      return;

    case 'catpurr':
      // 小猫咕噜 — cozy low Dmaj warm hum with gentle slow vibrato
      playSoftTone(ctx, master, 293.66, 0, 1.25, 0.48, {
        attack: 0.22,
        cutoff: 680,
        vibratoHz: 4.5,
        vibratoDepth: 2.4,
      }); // D4
      playSoftTone(ctx, master, 369.99, 0.08, 1.15, 0.32, {
        attack: 0.24,
        cutoff: 760,
        vibratoHz: 4.2,
        vibratoDepth: 1.8,
      }); // F#4
      playSoftTone(ctx, master, 440.0, 0.16, 1.2, 0.22, {
        attack: 0.26,
        cutoff: 820,
      }); // A4
      return;

    case 'nori':
    default:
      // 默认：海苔轻铃 — serene Japanese-inspired fifth bell (E5 -> B5 + airy shimmer)
      playSoftTone(ctx, master, 659.25, 0, 0.78, 0.58, { cutoff: 2000 });
      playSoftTone(ctx, master, 1318.5, 0, 0.44, 0.1, { cutoff: 2500 });
      playSoftTone(ctx, master, 987.77, 0.14, 0.95, 0.44, { cutoff: 2200 });
      playSoftTone(ctx, master, 1975.53, 0.14, 0.48, 0.07, { cutoff: 2800 });
      return;
  }
}
