import { DodgeTracker } from './dodgeTracker';
import { type IncomingBullet, MatrixScene } from './matrixScene';
import { MatrixSoundFx } from './soundFx';
import { type InputSource, type TrackingMode } from './types';

type AppPhase = 'menu' | 'playing' | 'gameover';

const BEST_SCORE_KEY = 'bullet_time_best_v1';

const SKEL_EDGES: Array<[number, number]> = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
];

class BulletTimeApp {
  private readonly stage: MatrixScene;
  private readonly tracker = new DodgeTracker();
  private readonly sfx = new MatrixSoundFx();

  // DOM
  private readonly videoEl = document.getElementById('webcam-video') as HTMLVideoElement;
  private readonly skelCanvas = document.getElementById('skel-canvas') as HTMLCanvasElement;
  private readonly skelCtx = this.skelCanvas.getContext('2d')!;
  private readonly pipPanel = document.getElementById('pip-panel')!;
  private readonly pipPlaceholder = document.getElementById('pip-placeholder')!;
  private readonly pipDot = document.getElementById('pip-dot')!;
  private readonly pipStatus = document.getElementById('pip-status')!;

  private readonly vignette = document.getElementById('slowmo-vignette')!;
  private readonly hudTop = document.getElementById('hud-top')!;
  private readonly hudScore = document.getElementById('hud-score')!;
  private readonly hudDodged = document.getElementById('hud-dodged')!;
  private readonly hudGrazePill = document.getElementById('hud-graze-pill')!;
  private readonly hudTimeBadge = document.getElementById('hud-time-badge')!;
  private readonly hudFocusLabel = document.getElementById('hud-focus-label')!;
  private readonly hudFocusFill = document.getElementById('hud-focus-fill')!;
  private readonly hudFocusHint = document.getElementById('hud-focus-hint')!;
  private readonly hudLives = document.getElementById('hud-lives')!;

  private readonly callout = document.getElementById('center-callout')!;
  private readonly calloutSub = document.getElementById('callout-sub')!;
  private readonly calloutMain = document.getElementById('callout-main')!;

  private readonly setupOverlay = document.getElementById('setup-overlay')!;
  private readonly gameoverOverlay = document.getElementById('gameover-overlay')!;
  private readonly camRow = document.getElementById('cam-row')!;
  private readonly setupCamMsg = document.getElementById('setup-cam-msg')!;
  private readonly modeHint = document.getElementById('mode-hint')!;
  private readonly setupBest = document.getElementById('setup-best')!;

  private readonly btnCamSetup = document.getElementById('btn-cam-setup') as HTMLButtonElement;
  private readonly btnCamHud = document.getElementById('btn-cam-hud') as HTMLButtonElement;
  private readonly btnMute = document.getElementById('btn-mute') as HTMLButtonElement;

  private readonly handsUpSetup = document.getElementById('hands-up-setup')!;
  private readonly handsUpSetupFill = document.getElementById('hands-up-setup-fill')!;
  private readonly handsUpGo = document.getElementById('hands-up-go')!;
  private readonly handsUpGoFill = document.getElementById('hands-up-go-fill')!;

  private readonly goScore = document.getElementById('go-score')!;
  private readonly goDodged = document.getElementById('go-dodged')!;
  private readonly goGrazes = document.getElementById('go-grazes')!;
  private readonly goBest = document.getElementById('go-best')!;

  // Game State
  private phase: AppPhase = 'menu';
  private score = 0;
  private bestScore = 0;
  private dodgedCount = 0;
  private grazeCount = 0;
  private grazeStreak = 0;
  private lives = 3;
  private focus = 0; // 0..100 — at 100, hold palms forward to STOP ALL BULLETS!
  private elapsedPlay = 0;
  private spawnTimer = 1.1;
  private timeScale = 1.0;
  private wasSlowMo = false;
  private invulnTimer = 0;
  private handsUpSec = 0;
  private handsUpCooldown = 0;
  private nextBulletUid = 1;
  private calloutTimeout: number | null = null;

  private bullets: IncomingBullet[] = [];
  private lastFrameMs = performance.now();

  constructor() {
    this.stage = new MatrixScene(document.getElementById('stage-container')!);
    this.bestScore = Number(localStorage.getItem(BEST_SCORE_KEY) || '0') || 0;
    this.setupBest.textContent = String(this.bestScore);

    this.bindUI();
    this.syncUI();
    requestAnimationFrame(this.loop);
  }

  private bindUI(): void {
    document.querySelectorAll<HTMLButtonElement>('#input-toggle .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const src = btn.dataset.source as InputSource;
        this.tracker.setSource(src);
        document.querySelectorAll('#input-toggle .seg-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        if (src === 'keyboard') this.tracker.stopWebcam();
        this.syncUI();
      });
    });

    document.querySelectorAll<HTMLButtonElement>('#mode-toggle .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode as TrackingMode;
        this.tracker.setMode(mode);
        document.querySelectorAll('#mode-toggle .seg-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.modeHint.textContent =
          mode === 'upper-body'
            ? 'Desk Mode: Lean left/right & duck right from your chair!'
            : 'Full-Body Mode: Stand 2m back — sidestep, Neo lean, and squat!';
      });
    });

    this.btnCamSetup.addEventListener('click', () => void this.toggleWebcam());
    this.btnCamHud.addEventListener('click', () => void this.toggleWebcam());

    const recenter = () => {
      this.tracker.recenter();
      this.showCallout('CALIBRATED', 'RECENTERED', false, 0.9);
    };
    document.getElementById('btn-recenter-hud')!.addEventListener('click', recenter);
    document.getElementById('btn-recenter-pip')!.addEventListener('click', recenter);

    this.btnMute.addEventListener('click', () => {
      const m = this.sfx.toggleMute();
      this.btnMute.textContent = m ? '🔇' : '🔊';
    });

    document.getElementById('btn-start')!.addEventListener('click', () => void this.startMatch());
    document.getElementById('btn-rematch')!.addEventListener('click', () => void this.startMatch());
    document.getElementById('btn-menu')!.addEventListener('click', () => this.returnToMenu());
    document.getElementById('btn-back-setup')!.addEventListener('click', () => this.returnToMenu());

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && (this.phase === 'menu' || this.phase === 'gameover')) {
        e.preventDefault();
        void this.startMatch();
      }
    });
  }

  private syncUI(): void {
    const isKb = this.tracker.getSource() === 'keyboard';
    const camOn = this.tracker.getState().cameraActive;
    this.camRow.classList.toggle('hidden', isKb);
    this.pipPanel.classList.toggle('hidden', isKb);
    this.pipPlaceholder.classList.toggle('hidden', camOn);

    this.btnCamSetup.textContent = camOn ? '🟢 Camera: ON (Turn Off)' : '📷 Enable Webcam';
    this.btnCamHud.classList.toggle('hw-on', camOn);
    this.btnCamHud.classList.toggle('hw-off', !camOn);

    const showHandsUp = camOn && !isKb;
    this.handsUpSetup.classList.toggle('hidden', !showHandsUp);
    this.handsUpGo.classList.toggle('hidden', !showHandsUp);
  }

  private async toggleWebcam(): Promise<void> {
    if (this.tracker.getState().cameraActive) {
      this.tracker.stopWebcam();
      this.syncUI();
      this.setupCamMsg.textContent = 'Camera off. Turn on anytime or switch to Keyboard.';
      return;
    }
    this.btnCamSetup.disabled = true;
    this.btnCamSetup.textContent = 'Starting 60fps Cam...';
    const ok = await this.tracker.startWebcam(this.videoEl);
    this.btnCamSetup.disabled = false;
    this.syncUI();
    this.setupCamMsg.textContent = ok
      ? 'Live! Raise both hands overhead to enter hands-free!'
      : `${this.tracker.getState().error ?? 'Camera unavailable'} (Use Keyboard WASD!)`;
  }

  private clearBullets(): void {
    for (const b of this.bullets) {
      this.stage.removeBullet(b);
    }
    this.bullets = [];
  }

  private async startMatch(): Promise<void> {
    if (this.tracker.getSource() === 'webcam' && !this.tracker.getState().cameraActive) {
      const ok = await this.tracker.startWebcam(this.videoEl);
      this.syncUI();
      if (!ok) return;
    }

    this.clearBullets();
    this.phase = 'playing';
    this.score = 0;
    this.dodgedCount = 0;
    this.grazeCount = 0;
    this.grazeStreak = 0;
    this.lives = 3;
    this.focus = 35; // Start with some focus so players feel close to unlocking The One!
    this.elapsedPlay = 0;
    this.spawnTimer = 1.1;
    this.timeScale = 1.0;
    this.invulnTimer = 0;

    this.setupOverlay.classList.add('hidden');
    this.gameoverOverlay.classList.add('hidden');
    this.hudTop.classList.remove('hidden');
    this.updateHud();
    this.showCallout('ROOFTOP PROTOCOL', 'DODGE THIS!', false, 1.2);
  }

  private returnToMenu(): void {
    this.phase = 'menu';
    this.clearBullets();
    this.vignette.classList.remove('active');
    this.hudTop.classList.add('hidden');
    this.gameoverOverlay.classList.add('hidden');
    this.setupOverlay.classList.remove('hidden');
    this.setupBest.textContent = String(this.bestScore);
  }

  private triggerGameOver(): void {
    this.phase = 'gameover';
    this.vignette.classList.remove('active');
    this.hudTop.classList.add('hidden');
    this.goScore.textContent = String(this.score);
    this.goDodged.textContent = String(this.dodgedCount);
    this.goGrazes.textContent = String(this.grazeCount);
    this.goBest.textContent = String(this.bestScore);
    this.handsUpSec = 0;
    this.handsUpCooldown = 1.5;
    this.gameoverOverlay.classList.remove('hidden');
  }

  private showCallout(sub: string, main: string, isHit: boolean, sec: number): void {
    this.calloutSub.textContent = sub;
    this.calloutMain.textContent = main;
    this.callout.classList.remove('hidden', 'hit');
    if (isHit) this.callout.classList.add('hit');
    if (this.calloutTimeout !== null) window.clearTimeout(this.calloutTimeout);
    this.calloutTimeout = window.setTimeout(() => {
      this.callout.classList.add('hidden');
      this.calloutTimeout = null;
    }, sec * 1000);
  }

  private spawnVolley(): void {
    const p = this.tracker.getState().pose;
    const diff = Math.min(1, this.elapsedPlay / 50);
    const speedZ = 9.5 + diff * 4.2;

    // Smart Agent volley patterns: 1 aimed headshot/chest shot, or 2-3 bullet burst!
    const pattern = Math.random();
    const targets: Array<{ x: number; y: number }> = [];

    if (pattern < 0.45 || this.elapsedPlay < 5) {
      // Single aimed shot straight at Neo's head or chest!
      const aimHead = Math.random() > 0.4;
      targets.push({
        x: clamp((aimHead ? p.head.x : p.chest.x) + (Math.random() - 0.5) * 0.14, -1.25, 1.25),
        y: clamp((aimHead ? p.head.y : p.chest.y) + (Math.random() - 0.5) * 0.12, 0.72, 1.95),
      });
    } else if (pattern < 0.78) {
      // High Twin Shot — duck underneath OR weave to the side!
      const cx = clamp(p.head.x, -0.8, 0.8);
      const y = clamp(p.head.y - 0.05, 1.25, 1.85);
      targets.push({ x: cx - 0.28, y }, { x: cx + 0.28, y });
    } else {
      // Diagonal Agent Sweep (2–3 bullets stepping across so you weave between them!)
      const dir = Math.random() > 0.5 ? 1 : -1;
      const baseX = clamp(p.chest.x, -0.7, 0.7);
      const count = diff > 0.4 ? 3 : 2;
      for (let i = 0; i < count; i++) {
        targets.push({
          x: clamp(baseX + dir * (i - 0.5) * 0.36, -1.35, 1.35),
          y: clamp(1.15 + i * 0.24, 0.8, 1.92),
        });
      }
    }

    targets.forEach((t, idx) => {
      const b = this.stage.createBullet(this.nextBulletUid++, t.x, t.y, speedZ - idx * 0.55);
      b.pos.z -= idx * 2.1; // Stagger slightly in depth for dramatic Matrix volley feel!
      b.mesh.position.copy(b.pos);
      this.bullets.push(b);
    });
    this.sfx.playAgentShot();
  }

  private triggerTheOneStop(): void {
    const flying = this.bullets.filter((b) => b.state === 'flying');
    if (flying.length === 0) return;

    this.focus = 0;
    const p = this.tracker.getState().pose;
    this.stage.triggerTheOneShield(p.chest);
    this.sfx.playTheOneStop();

    let stopped = 0;
    for (const b of flying) {
      b.state = 'frozen';
      b.freezeTimer = 1.15;
      b.aimDot.visible = false;
      this.stage.spawnShockwaveRipple(b.pos, 0x00ff88);
      stopped++;
    }

    const bonus = 250 + stopped * 100;
    this.score += bonus;
    this.dodgedCount += stopped;
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      localStorage.setItem(BEST_SCORE_KEY, String(this.bestScore));
    }
    this.updateHud();
    this.showCallout(`"NO."  •  +${bonus} PTS`, 'THE ONE!', false, 1.5);
  }

  private updateHud(): void {
    this.hudScore.textContent = String(this.score);
    this.hudDodged.textContent = String(this.dodgedCount);
    this.hudLives.textContent = '🕶️'.repeat(Math.max(0, this.lives)) + '✖️'.repeat(Math.max(0, 3 - this.lives));

    const pct = Math.min(100, Math.round(this.focus));
    this.hudFocusFill.style.width = `${pct}%`;
    this.hudFocusLabel.textContent = pct >= 100 ? '⚡ THE ONE READY!' : `THE ONE FOCUS: ${pct}%`;
    this.hudFocusHint.classList.toggle('ready', pct >= 100);
    this.hudFocusHint.textContent =
      pct >= 100
        ? '✋✋ HOLD BOTH PALMS IN FRONT OF CHEST (or press E) TO STOP BULLETS!'
        : 'Lean & duck away from red rings • Close dodges charge Focus!';

    if (this.grazeStreak >= 2) {
      this.hudGrazePill.classList.remove('hidden');
      this.hudGrazePill.querySelector('.value')!.textContent = `⚡ GRAZE x${this.grazeStreak}`;
    } else {
      this.hudGrazePill.classList.add('hidden');
    }
  }

  private drawPiP(): void {
    const st = this.tracker.getState();
    const w = this.skelCanvas.width;
    const h = this.skelCanvas.height;
    this.skelCtx.clearRect(0, 0, w, h);

    this.pipDot.classList.toggle('live', st.personDetected);
    this.pipStatus.textContent = st.statusText;
    if (!st.rawMirroredLandmarks) return;

    this.skelCtx.strokeStyle = this.focus >= 100 && st.stopGesture ? '#facc15' : '#00ff88';
    this.skelCtx.lineWidth = 2.6;
    for (const [a, b] of SKEL_EDGES) {
      const pa = st.rawMirroredLandmarks[a];
      const pb = st.rawMirroredLandmarks[b];
      if (!pa || !pb || pa.visibility < 0.3 || pb.visibility < 0.3) continue;
      this.skelCtx.beginPath();
      this.skelCtx.moveTo(pa.x * w, pa.y * h);
      this.skelCtx.lineTo(pb.x * w, pb.y * h);
      this.skelCtx.stroke();
    }
  }

  private loop = (nowMs: number): void => {
    requestAnimationFrame(this.loop);

    try {
      const rawDt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;

      const state = this.tracker.update(rawDt, nowMs);

      // Hands-free overhead raise to Start / Rematch (with grace cooldown after Game Over!)
      this.handsUpCooldown = Math.max(0, this.handsUpCooldown - rawDt);
      if ((this.phase === 'menu' || this.phase === 'gameover') && state.cameraActive && state.personDetected && this.handsUpCooldown <= 0) {
        this.handsUpSec = state.handsOverhead
          ? Math.min(1.2, this.handsUpSec + rawDt)
          : Math.max(0, this.handsUpSec - rawDt * 2.2);
        const pct = Math.round((this.handsUpSec / 1.2) * 100);
        this.handsUpSetupFill.style.width = `${pct}%`;
        this.handsUpGoFill.style.width = `${pct}%`;
        if (this.handsUpSec >= 1.2) {
          this.handsUpSec = 0;
          void this.startMatch();
        }
      } else {
        this.handsUpSec = 0;
        this.handsUpSetupFill.style.width = '0%';
        this.handsUpGoFill.style.width = '0%';
      }

      if (this.phase === 'playing') {
        this.updatePlaying(rawDt, state.hitboxes, state.stopGesture);
      } else {
        this.timeScale = 1.0;
        this.stage.setBulletTimeFactor(1.0);
      }

      this.stage.update(rawDt, state.pose, state.hitboxes, this.bullets);
      this.drawPiP();
    } catch (err) {
      console.error('BulletTime frame recovered:', err);
    }
  };

  private updatePlaying(
    rawDt: number,
    hitboxes: ReturnType<DodgeTracker['getState']>['hitboxes'],
    stopGesture: boolean
  ): void {
    this.elapsedPlay += rawDt;
    this.invulnTimer = Math.max(0, this.invulnTimer - rawDt);

    // Check "THE ONE" bullet-stop power when Focus == 100%!
    if (this.focus >= 100 && stopGesture && this.bullets.some((b) => b.state === 'flying' && b.pos.z > -15)) {
      this.triggerTheOneStop();
    }

    // Dynamic Matrix Bullet-Time! Automatically bends time to 0.36x when bullets enter the close danger zone!
    const bulletInDangerZone = this.bullets.some(
      (b) => b.state === 'flying' && b.pos.z > -7.2 && b.pos.z < 0.4
    );
    const targetScale = bulletInDangerZone ? 0.36 : 1.0;
    this.timeScale += (targetScale - this.timeScale) * (1 - Math.exp(-8 * rawDt));
    this.stage.setBulletTimeFactor(this.timeScale);

    const isSlow = this.timeScale < 0.65;
    this.vignette.classList.toggle('active', isSlow);
    this.hudTimeBadge.textContent = isSlow
      ? `${this.timeScale.toFixed(2)}× BULLET TIME`
      : '1.00× REALTIME';
    this.hudTimeBadge.classList.toggle('slow', isSlow);

    if (isSlow && !this.wasSlowMo) {
      this.sfx.playBulletTimeEnter();
    }
    this.wasSlowMo = isSlow;

    const simDt = rawDt * this.timeScale;

    // Spawn Agent volleys
    this.spawnTimer -= rawDt;
    if (this.spawnTimer <= 0) {
      this.spawnVolley();
      this.spawnTimer = Math.max(1.35, 2.55 - this.elapsedPlay * 0.018);
    }

    // Advance bullets
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];

      if (b.state === 'frozen') {
        // Vibrating suspended in mid-air ("THE ONE"!)
        b.freezeTimer -= rawDt;
        b.mesh.position.set(
          b.pos.x + (Math.random() - 0.5) * 0.025,
          b.pos.y + (Math.random() - 0.5) * 0.025,
          b.pos.z
        );
        if (b.freezeTimer <= 0) {
          b.state = 'dropping';
          b.vel.set((Math.random() - 0.5) * 0.6, 0.2, 0.2);
          this.sfx.playBulletsDrop();
        }
        continue;
      }

      if (b.state === 'dropping') {
        b.vel.y -= 9.5 * rawDt;
        b.pos.addScaledVector(b.vel, rawDt);
        b.mesh.position.copy(b.pos);
        b.mesh.rotation.x += rawDt * 6;
        if (b.pos.y <= 0.06) {
          this.stage.removeBullet(b);
          this.bullets.splice(i, 1);
        }
        continue;
      }

      // Flying bullet
      b.pos.addScaledVector(b.vel, simDt);
      b.mesh.position.copy(b.pos);
      b.mesh.rotation.z += simDt * 18;

      // Iconic concentric air-ripple shockwaves trailing behind each slow-mo bullet!
      b.rippleTimer -= rawDt;
      if (b.rippleTimer <= 0 && b.pos.z > -18 && b.pos.z < 2.2) {
        b.rippleTimer = isSlow ? 0.14 : 0.22;
        this.stage.spawnShockwaveRipple(b.pos, isSlow ? 0x00ff88 : 0x86efac);
      }

      // Evaluate HIT / NEO GRAZE / CLEAN DODGE right as the bullet crosses z = 0!
      if (!b.evaluated && b.pos.z >= -0.08) {
        b.evaluated = true;
        let minEdgeDist = Infinity;
        for (const hb of hitboxes) {
          const edgeDist = Math.hypot(b.pos.x - hb.x, b.pos.y - hb.y) - (hb.r + b.radius);
          if (edgeDist < minEdgeDist) minEdgeDist = edgeDist;
        }

        if (minEdgeDist < 0 && this.invulnTimer <= 0) {
          // HIT!
          b.state = 'hit';
          this.stage.removeBullet(b);
          this.bullets.splice(i, 1);
          this.lives -= 1;
          this.grazeStreak = 0;
          this.invulnTimer = 1.0;
          this.stage.triggerHitEffect();
          this.sfx.playHit();
          this.updateHud();
          this.showCallout(
            this.lives > 0 ? `${this.lives} LEFT` : 'SYSTEM FAILURE',
            'DIRECT HIT!',
            true,
            1.0
          );
          if (this.lives <= 0) {
            this.triggerGameOver();
            return;
          }
          continue;
        } else if (minEdgeDist < 0.24) {
          // CLOSE-CALL NEO GRAZE!
          this.grazeCount += 1;
          this.grazeStreak += 1;
          this.dodgedCount += 1;
          const pts = 150 + this.grazeStreak * 25;
          this.score += pts;
          this.focus = Math.min(100, this.focus + 24);
          this.sfx.playNeoGraze(this.grazeStreak);
          this.showCallout(`+${pts} PTS • +24% FOCUS`, 'NEO GRAZE!', false, 0.85);
        } else {
          // Clean dodge!
          this.dodgedCount += 1;
          this.score += 50;
          this.focus = Math.min(100, this.focus + 10);
        }

        if (this.score > this.bestScore) {
          this.bestScore = this.score;
          localStorage.setItem(BEST_SCORE_KEY, String(this.bestScore));
        }
        this.updateHud();
      }

      if (b.pos.z > 5.2) {
        this.stage.removeBullet(b);
        this.bullets.splice(i, 1);
      }
    }
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

new BulletTimeApp();
