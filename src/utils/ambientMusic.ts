import type { AmbientMusicMood } from '../types/story';

export const MUSIC_MOOD_OPTIONS: Array<{
  id: AmbientMusicMood;
  label: string;
  description: string;
}> = [
  {
    id: 'suspenso',
    label: 'Suspenso / Tensión',
    description: 'Drones graves y pulso suave con filtro oscuro',
  },
  {
    id: 'epico',
    label: 'Épico / Aventura',
    description: 'Acordes cinematográficos cálidos y profundos',
  },
  {
    id: 'misterio',
    label: 'Misterio Nocturno',
    description: 'Atmósfera etérea con destellos armónicos y eco',
  },
  {
    id: 'none',
    label: 'Sin música',
    description: 'Solo la voz del narrador',
  },
];

/**
 * Creates a synthetic stereo reverb impulse response buffer (zero external audio files).
 */
function createReverbImpulse(
  ctx: AudioContext,
  durationSec = 2.8,
  decay = 2.6
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * durationSec);
  const impulse = ctx.createBuffer(2, length, sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, decay);
      data[i] = (Math.random() * 2 - 1) * env;
    }
  }
  return impulse;
}

interface ActiveGraph {
  stop: () => void;
  setVolume: (vol: number) => void;
}

/**
 * Starts a procedural ambient Web Audio music graph connected to any AudioNode destination
 * (speakers for live preview OR MediaStreamAudioDestinationNode for .webm video export).
 */
export function startAmbientGraph(
  ctx: AudioContext,
  destination: AudioNode,
  mood: AmbientMusicMood,
  volume: number // 0..1
): ActiveGraph {
  if (mood === 'none') {
    return { stop: () => {}, setVolume: () => {} };
  }

  const now = ctx.currentTime;
  const clampedVol = Math.max(0, Math.min(1, volume));
  // Keep ambient level tasteful underneath voiceover
  const scaleVol = (v: number) => Math.max(0.0001, v * 0.22);

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.0001, now);
  masterGain.gain.linearRampToValueAtTime(scaleVol(clampedVol), now + 1.4);

  // Wet/dry reverb bus
  const dryGain = ctx.createGain();
  const wetGain = ctx.createGain();
  dryGain.gain.value = 0.62;
  wetGain.gain.value = 0.48;

  const convolver = ctx.createConvolver();
  convolver.buffer = createReverbImpulse(ctx, mood === 'misterio' ? 3.4 : 2.6, 2.5);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = mood === 'suspenso' ? 2.4 : 0.9;

  filter.connect(dryGain);
  filter.connect(convolver);
  convolver.connect(wetGain);
  dryGain.connect(masterGain);
  wetGain.connect(masterGain);
  masterGain.connect(destination);

  const oscs: OscillatorNode[] = [];
  const intervals: number[] = [];

  // Slow breathing LFO modulating the low-pass cutoff
  const lfo = ctx.createOscillator();
  const lfoGain = ctx.createGain();
  lfo.type = 'sine';

  if (mood === 'suspenso') {
    filter.frequency.setValueAtTime(240, now);
    lfo.frequency.value = 0.14;
    lfoGain.gain.value = 95;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start(now);
    oscs.push(lfo);

    // Dark tension cluster (C2, F#2 tritone subtle, C3, C#3 soft)
    const tones: Array<[number, OscillatorType, number, number]> = [
      [65.41, 'sawtooth', 0.34, -4],
      [65.41, 'triangle', 0.42, 4],
      [92.5, 'sine', 0.16, 0],
      [130.81, 'triangle', 0.2, -6],
      [138.59, 'sine', 0.09, 5],
    ];
    tones.forEach(([freq, type, gainVal, detune]) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      osc.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = gainVal;
      osc.connect(g);
      g.connect(filter);
      osc.start(now);
      oscs.push(osc);
    });

    // Subtle heartbeat low pulse every 2.4s
    const triggerPulse = () => {
      if (ctx.state !== 'running') return;
      const t = ctx.currentTime;
      const pOsc = ctx.createOscillator();
      const pGain = ctx.createGain();
      pOsc.type = 'sine';
      pOsc.frequency.setValueAtTime(58, t);
      pOsc.frequency.exponentialRampToValueAtTime(36, t + 0.55);
      pGain.gain.setValueAtTime(0.0001, t);
      pGain.gain.linearRampToValueAtTime(0.32, t + 0.06);
      pGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
      pOsc.connect(pGain);
      pGain.connect(filter);
      pOsc.start(t);
      pOsc.stop(t + 0.85);
    };
    intervals.push(window.setInterval(triggerPulse, 2600));
  } else if (mood === 'epico') {
    filter.frequency.setValueAtTime(420, now);
    lfo.frequency.value = 0.09;
    lfoGain.gain.value = 140;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start(now);
    oscs.push(lfo);

    // Cinematic warm chord progression: Dm -> Bb -> F -> C
    const chords = [
      [73.42, 110.0, 146.83, 220.0, 293.66], // Dm
      [58.27, 116.54, 146.83, 174.61, 233.08], // Bb
      [87.31, 130.81, 174.61, 220.0, 261.63], // F
      [65.41, 130.81, 164.81, 196.0, 261.63], // C
    ];
    let chordIdx = 0;

    const voiceOscs: OscillatorNode[] = chords[0].map((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = i < 2 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc.detune.value = i % 2 === 0 ? -5 : 5;
      const g = ctx.createGain();
      g.gain.value = i === 0 ? 0.34 : i === 1 ? 0.24 : 0.16;
      osc.connect(g);
      g.connect(filter);
      osc.start(now);
      oscs.push(osc);
      return osc;
    });

    intervals.push(
      window.setInterval(() => {
        if (ctx.state !== 'running') return;
        chordIdx = (chordIdx + 1) % chords.length;
        const nextChord = chords[chordIdx];
        const t = ctx.currentTime;
        voiceOscs.forEach((osc, i) => {
          osc.frequency.cancelScheduledValues(t);
          osc.frequency.setTargetAtTime(nextChord[i], t, 0.9);
        });
      }, 6500)
    );
  } else if (mood === 'misterio') {
    filter.frequency.setValueAtTime(520, now);
    lfo.frequency.value = 0.07;
    lfoGain.gain.value = 180;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start(now);
    oscs.push(lfo);

    // Ethereal E Dorian pad (E2, B2, G3, F#3, D4)
    const padTones: Array<[number, OscillatorType, number]> = [
      [82.41, 'sine', 0.38],
      [123.47, 'triangle', 0.22],
      [185.0, 'sine', 0.14],
      [196.0, 'sine', 0.14],
      [293.66, 'sine', 0.08],
    ];
    padTones.forEach(([freq, type, gainVal], i) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      osc.detune.value = (i - 2) * 3;
      const g = ctx.createGain();
      g.gain.value = gainVal;
      osc.connect(g);
      g.connect(filter);
      osc.start(now);
      oscs.push(osc);
    });

    // Soft glass harmonic notes echoing periodically
    const bellNotes = [392.0, 440.0, 493.88, 587.33, 659.25, 739.99];
    let step = 0;
    const triggerBell = () => {
      if (ctx.state !== 'running') return;
      const t = ctx.currentTime;
      const note = bellNotes[(step * 2 + Math.floor(Math.random() * 2)) % bellNotes.length];
      step++;
      const bOsc = ctx.createOscillator();
      const bGain = ctx.createGain();
      bOsc.type = 'sine';
      bOsc.frequency.setValueAtTime(note, t);
      bGain.gain.setValueAtTime(0.0001, t);
      bGain.gain.linearRampToValueAtTime(0.11, t + 0.18);
      bGain.gain.exponentialRampToValueAtTime(0.0001, t + 3.4);
      bOsc.connect(bGain);
      bGain.connect(convolver);
      bOsc.start(t);
      bOsc.stop(t + 3.5);
    };
    intervals.push(window.setInterval(triggerBell, 4200));
  }

  let stopped = false;
  return {
    setVolume(vol: number) {
      if (stopped) return;
      const t = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(t);
      masterGain.gain.setTargetAtTime(scaleVol(Math.max(0, Math.min(1, vol))), t, 0.12);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      intervals.forEach((id) => window.clearInterval(id));
      try {
        const t = ctx.currentTime;
        masterGain.gain.cancelScheduledValues(t);
        masterGain.gain.setTargetAtTime(0.0001, t, 0.15);
        window.setTimeout(() => {
          oscs.forEach((o) => {
            try {
              o.stop();
              o.disconnect();
            } catch {
              // Ignore
            }
          });
          try {
            masterGain.disconnect();
          } catch {
            // Ignore
          }
        }, 420);
      } catch {
        // Ignore teardown error
      }
    },
  };
}

/**
 * Managed controller for live playback inside CinemaPlayer.
 */
export class LiveAmbientPlayer {
  private ctx: AudioContext | null = null;
  private graph: ActiveGraph | null = null;
  private currentMood: AmbientMusicMood = 'none';
  private volume = 0.35;

  async start(mood: AmbientMusicMood, volume: number): Promise<void> {
    this.volume = volume;
    if (mood === 'none') {
      this.stop();
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        return;
      }
    }

    if (this.graph && this.currentMood === mood) {
      this.graph.setVolume(volume);
      return;
    }

    if (this.graph) {
      this.graph.stop();
      this.graph = null;
    }

    this.currentMood = mood;
    this.graph = startAmbientGraph(this.ctx, this.ctx.destination, mood, volume);
  }

  setVolume(volume: number): void {
    this.volume = volume;
    this.graph?.setVolume(volume);
  }

  stop(): void {
    this.currentMood = 'none';
    if (this.graph) {
      this.graph.stop();
      this.graph = null;
    }
  }

  dispose(): void {
    this.stop();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }
}
