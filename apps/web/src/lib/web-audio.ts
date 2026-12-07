/**
 * Synthesizes a crisp, pleasant iOS-style two-tone completion chime using Web Audio API
 * with zero external audio assets.
 */

let sharedAudioContext: AudioContext | null = null;

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return ctor ?? null;
}

function getOrCreateAudioContext(): AudioContext | null {
  if (sharedAudioContext && sharedAudioContext.state !== 'closed') {
    return sharedAudioContext;
  }
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;
  try {
    sharedAudioContext = new Ctor();
    return sharedAudioContext;
  } catch {
    return null;
  }
}

/**
 * Unlocks / resumes the shared AudioContext during a user gesture (e.g. checking off a set
 * or tapping a timer button) so iOS Safari allows playing the chime when the timer ends.
 */
export function unlockAudioContext(): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

/**
 * Plays a gentle, crisp two-note chime (A5 -> E6) with fast attack and exponential decay.
 */
export function playRestCompleteChime(): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  const triggerNotes = () => {
    const now = ctx.currentTime;
    const notes = [
      { freq: 880, start: 0, duration: 0.24, peakGain: 0.18 }, // A5
      { freq: 1318.51, start: 0.14, duration: 0.42, peakGain: 0.22 }, // E6
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.linearRampToValueAtTime(note.peakGain, now + note.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }
  };

  if (ctx.state === 'suspended') {
    void ctx
      .resume()
      .then(triggerNotes)
      .catch(() => {});
  } else {
    triggerNotes();
  }
}
