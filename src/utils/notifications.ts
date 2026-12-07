/**
 * Browser Notification API + procedural Web Audio 3-note ascending completion chord.
 */

export async function requestMovieNotificationPermission(): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  try {
    if (Notification.permission === 'default') {
      await Notification.requestPermission();
    }
  } catch {
    // Ignore permission errors in restricted iframes or Safari
  }
}

/**
 * Plays a warm cinematic 3-note ascending chord (D4 -> A4 -> D5 with F#5 soft shimmer)
 * using only the native Web Audio API.
 */
export function playCompletionChord(): void {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime + 0.03;

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.24, now + 0.08);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1900, now);
    filter.frequency.exponentialRampToValueAtTime(680, now + 2.4);

    filter.connect(master);
    master.connect(ctx.destination);

    // 3 ascending notes spaced 180ms apart: D4 (293.66), F#4 (369.99), A4 (440.00) + octave lift
    const notes: Array<{ freq: number; start: number; dur: number; gain: number }> = [
      { freq: 293.66, start: 0.0, dur: 2.3, gain: 0.42 },
      { freq: 369.99, start: 0.18, dur: 2.15, gain: 0.36 },
      { freq: 440.0, start: 0.36, dur: 2.0, gain: 0.38 },
      { freq: 587.33, start: 0.42, dur: 1.9, gain: 0.18 },
    ];

    notes.forEach(({ freq, start, dur, gain }) => {
      const t = now + start;
      const osc = ctx.createOscillator();
      const sub = ctx.createOscillator();
      const env = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);

      sub.type = 'sine';
      sub.frequency.setValueAtTime(freq * 2, t);

      const subGain = ctx.createGain();
      subGain.gain.value = 0.14;

      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(gain, t + 0.06);
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      osc.connect(env);
      sub.connect(subGain);
      subGain.connect(env);
      env.connect(filter);

      osc.start(t);
      sub.start(t);
      osc.stop(t + dur + 0.08);
      sub.stop(t + dur + 0.08);
    });

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 3000);
  } catch {
    // Ignore audio context autoplay restriction
  }
}

export function notifyMovieComplete(tituloPelicula: string): void {
  // Always play the cinematic 3-note ascending chord
  playCompletionChord();

  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    const options = {
      body: `Ya podés ver o descargar: ${tituloPelicula}`,
      vibrate: [200, 100, 200],
      tag: `cinestudio-ready-${Date.now()}`,
    } as NotificationOptions;

    const notif = new Notification('¡Tu película está lista! 🎬', options);
    notif.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore
      }
      notif.close();
    };
  } catch {
    // Some mobile browsers require ServiceWorkerRegistration for notifications
  }
}
