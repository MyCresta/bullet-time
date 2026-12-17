export class MatrixSoundFx {
  private ctx: AudioContext | null = null;
  private muted = false;

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  private ensure(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private tone(
    freq: number,
    delay: number,
    dur: number,
    type: OscillatorType,
    gainPeak: number,
    endFreq?: number
  ): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(25, endFreq), t0 + dur);
    }
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainPeak, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }

  /** Agent distant muffled shot */
  public playAgentShot(): void {
    this.tone(240, 0, 0.14, 'sawtooth', 0.14, 58);
    this.tone(110, 0.01, 0.18, 'triangle', 0.16, 40);
  }

  /** Iconic deep Matrix Bullet-Time bass drop slow-mo dive */
  public playBulletTimeEnter(): void {
    this.tone(140, 0, 0.55, 'sine', 0.22, 42);
    this.tone(280, 0, 0.4, 'triangle', 0.09, 75);
  }

  /** Close-call Neo Graze — supersonic zip + emerald chime! */
  public playNeoGraze(streak = 1): void {
    const boost = Math.min(1.4, 1 + streak * 0.05);
    this.tone(1400 * boost, 0, 0.14, 'sine', 0.11, 320);
    this.tone(880 * boost, 0.04, 0.16, 'triangle', 0.14);
    this.tone(1318.5 * boost, 0.09, 0.22, 'sine', 0.15);
  }

  /** "THE ONE" — freeze every bullet in mid-air with resonant harmonic power chord! */
  public playTheOneStop(): void {
    this.tone(110, 0, 1.1, 'sawtooth', 0.16, 55);
    this.tone(440, 0.02, 0.85, 'sine', 0.16);
    this.tone(659.25, 0.05, 0.85, 'sine', 0.14);
    this.tone(880, 0.08, 0.95, 'triangle', 0.14);
  }

  /** Hit by bullet — glitch buzz + heavy thud */
  public playHit(): void {
    this.tone(175, 0, 0.22, 'sawtooth', 0.22, 55);
    this.tone(95, 0.05, 0.35, 'square', 0.16, 36);
  }

  /** Bullets clinking onto rooftop after being frozen */
  public playBulletsDrop(): void {
    for (let i = 0; i < 4; i++) {
      this.tone(1900 + i * 220, i * 0.06, 0.08, 'sine', 0.07, 1100);
    }
  }
}
