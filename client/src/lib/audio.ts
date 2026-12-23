// Lightweight tactile Web Audio API synthesizer — zero external audio assets needed

class SoundEngine {
  private ctx: AudioContext | null = null;
  public enabled = true;

  constructor() {
    try {
      const saved = localStorage.getItem('stack_sound');
      if (saved === '0') this.enabled = false;
    } catch {
      // ignore
    }
  }

  public toggle(): boolean {
    this.enabled = !this.enabled;
    try {
      localStorage.setItem('stack_sound', this.enabled ? '1' : '0');
    } catch {
      // ignore
    }
    if (this.enabled) this.chip();
    return this.enabled;
  }

  private ensureCtx(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private tone(
    freq: number,
    endFreq: number,
    duration: number,
    gainVal: number,
    type: OscillatorType = 'sine',
    delay = 0
  ): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainVal, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public haptic(kind: 'light' | 'medium' | 'success' | 'error' = 'light'): void {
    try {
      const hf = window.Telegram?.WebApp?.HapticFeedback;
      if (!hf) return;
      if (kind === 'success' || kind === 'error') hf.notificationOccurred(kind);
      else hf.impactOccurred(kind);
    } catch {
      // ignore
    }
  }

  public chip(): void {
    this.tone(980, 520, 0.045, 0.05, 'triangle');
    this.haptic('light');
  }

  public card(): void {
    this.tone(420, 180, 0.07, 0.045, 'triangle');
    this.haptic('light');
  }

  public peg(): void {
    const jitter = 0.94 + Math.random() * 0.14;
    this.tone(1120 * jitter, 820 * jitter, 0.035, 0.028, 'sine');
  }

  public flip(): void {
    this.tone(1600, 900, 0.12, 0.045, 'triangle');
    this.tone(2400, 1500, 0.1, 0.02, 'sine', 0.04);
  }

  public cashout(): void {
    this.tone(523.25, 523.25, 0.14, 0.06, 'triangle', 0);
    this.tone(659.25, 659.25, 0.16, 0.06, 'triangle', 0.06);
    this.tone(783.99, 1046.5, 0.28, 0.07, 'sine', 0.12);
    this.haptic('success');
  }

  public win(): void {
    this.tone(587.33, 587.33, 0.13, 0.055, 'triangle', 0);
    this.tone(880, 880, 0.24, 0.065, 'sine', 0.07);
    this.haptic('success');
  }

  public bigWin(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => this.tone(f, f, 0.28, 0.065, 'triangle', i * 0.065));
    this.haptic('success');
  }

  public bust(): void {
    this.tone(185, 62, 0.26, 0.09, 'sawtooth');
    this.haptic('error');
  }

  public tick(): void {
    this.tone(660, 480, 0.022, 0.018, 'square');
  }
}

export const sound = new SoundEngine();
