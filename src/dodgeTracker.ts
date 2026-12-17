import {
  FilesetResolver,
  PoseLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';
import {
  type DodgerState,
  type HitCircle,
  type InputSource,
  type NeoBodyPose,
  type TrackingMode,
  createNeutralNeoPose,
} from './types';

const LM = {
  NOSE: 0,
  LEFT_EAR: 7,
  RIGHT_EAR: 8,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
} as const;

export class DodgeTracker {
  private landmarker: PoseLandmarker | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private initializing = false;
  private delegate: 'GPU' | 'CPU' = 'GPU';
  private lastVideoTime = -1;
  private lastInferMs = 0;
  private hasNewVideoFrame = false;
  private vfcHandle: number | null = null;
  private slowGpuFrames = 0;
  private lastTs = 0;
  private consecutiveErrors = 0;

  private source: InputSource = 'webcam';
  private mode: TrackingMode = 'upper-body';
  private pose: NeoBodyPose = createNeutralNeoPose();

  // Keyboard fallback controls (WASD / Arrows)
  private keys = new Set<string>();
  private kbOffset = { x: 0, duck: 0, lean: 0 };

  private cal = {
    initialized: false,
    normPerMeter: 0.44,
    floorY: 0.9,
    neutralNeckY: 0.42,
    centerAx: 0,
  };

  private state: DodgerState = {
    source: 'webcam',
    mode: 'upper-body',
    cameraActive: false,
    personDetected: false,
    pose: createNeutralNeoPose(),
    hitboxes: [],
    handsOverhead: false,
    stopGesture: false,
    rawMirroredLandmarks: null,
    statusText: 'Enable webcam to dodge bullets with your body (or use WASD / Arrows)!',
    error: null,
  };

  constructor() {
    this.state.hitboxes = this.computeHitboxes(this.pose);
    window.addEventListener('keydown', (e) => this.keys.add(e.code));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
  }

  public getState(): DodgerState {
    return this.state;
  }

  public getSource(): InputSource {
    return this.source;
  }

  public getMode(): TrackingMode {
    return this.mode;
  }

  public setSource(source: InputSource): void {
    this.source = source;
    this.state.source = source;
    if (source === 'keyboard') {
      this.state.personDetected = true;
      this.state.statusText = 'Keyboard Mode: WASD / Arrows to weave & duck • E for Bullet-Stop';
    } else {
      this.state.statusText = this.state.cameraActive
        ? 'Tracking live — dodge the incoming bullets!'
        : 'Camera off — enable webcam or use Keyboard';
    }
  }

  public setMode(mode: TrackingMode): void {
    this.mode = mode;
    this.state.mode = mode;
    this.cal.initialized = false;
  }

  public recenter(): void {
    this.cal.initialized = false;
  }

  public async ensureModelLoaded(forceCpu = false): Promise<void> {
    if ((this.landmarker && !forceCpu) || this.initializing) return;
    this.initializing = true;
    this.state.statusText = forceCpu ? 'Switching Pose AI to CPU...' : 'Loading 60fps Pose AI...';

    try {
      if (this.landmarker) {
        try {
          this.landmarker.close();
        } catch {
          // ignore
        }
        this.landmarker = null;
      }

      const base = import.meta.env.BASE_URL;
      const vision = await FilesetResolver.forVisionTasks(`${base}wasm`);
      const build = async (d: 'GPU' | 'CPU') => {
        this.delegate = d;
        return PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: `${base}models/pose_landmarker_lite.task`,
            delegate: d,
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.34,
          minPosePresenceConfidence: 0.34,
          minTrackingConfidence: 0.32,
        });
      };

      const isFirefox = /firefox/i.test(navigator.userAgent);
      if (forceCpu || isFirefox) {
        this.landmarker = await build('CPU');
      } else {
        try {
          this.landmarker = await build('GPU');
        } catch {
          this.landmarker = await build('CPU');
        }
      }
      this.consecutiveErrors = 0;
      this.slowGpuFrames = 0;
      this.state.error = null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.state.error = `Pose AI failed: ${msg}`;
      this.state.statusText = this.state.error;
      throw err;
    } finally {
      this.initializing = false;
    }
  }

  public async startWebcam(videoEl: HTMLVideoElement): Promise<boolean> {
    this.videoEl = videoEl;
    this.source = 'webcam';
    this.state.source = 'webcam';
    this.state.error = null;
    this.state.statusText = 'Starting 60fps low-latency camera...';

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Webcam API unavailable in this browser.');
      }

      // 640x360 @ 60fps maximizes framerate & minimizes motion blur for MediaPipe Pose!
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 360 },
          frameRate: { ideal: 60 },
          facingMode: 'user',
        },
        audio: false,
      });

      this.stream = stream;
      videoEl.srcObject = stream;
      videoEl.playsInline = true;
      videoEl.muted = true;
      await videoEl.play();
      this.startVideoFramePump(videoEl);
      this.state.cameraActive = true;

      await this.ensureModelLoaded();
      this.recenter();
      this.state.statusText = 'Matrix link active — weave, duck, and lean to dodge!';
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.state.cameraActive = false;
      this.state.error = msg;
      this.state.statusText = `Camera unavailable: ${msg}`;
      return false;
    }
  }

  private startVideoFramePump(videoEl: HTMLVideoElement): void {
    this.stopVideoFramePump();
    this.hasNewVideoFrame = true;
    const vAny = videoEl as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
    };
    if (typeof vAny.requestVideoFrameCallback === 'function') {
      const onFrame = () => {
        this.hasNewVideoFrame = true;
        if (this.videoEl === videoEl && this.stream) {
          this.vfcHandle = vAny.requestVideoFrameCallback!(onFrame);
        }
      };
      this.vfcHandle = vAny.requestVideoFrameCallback(onFrame);
    }
  }

  private stopVideoFramePump(): void {
    if (this.vfcHandle !== null && this.videoEl) {
      const vAny = this.videoEl as HTMLVideoElement & {
        cancelVideoFrameCallback?: (handle: number) => void;
      };
      if (typeof vAny.cancelVideoFrameCallback === 'function') {
        try {
          vAny.cancelVideoFrameCallback(this.vfcHandle);
        } catch {
          // ignore
        }
      }
    }
    this.vfcHandle = null;
    this.hasNewVideoFrame = false;
  }

  public stopWebcam(): void {
    this.stopVideoFramePump();
    if (this.stream) {
      for (const t of this.stream.getTracks()) t.stop();
      this.stream = null;
    }
    if (this.videoEl) this.videoEl.srcObject = null;
    this.state.cameraActive = false;
    this.state.personDetected = false;
    this.state.rawMirroredLandmarks = null;
    this.state.handsOverhead = false;
    this.state.stopGesture = false;
  }

  public update(dt: number, nowMs: number): DodgerState {
    if (this.source === 'keyboard') {
      this.updateKeyboardPose(dt);
      this.state.pose = this.pose;
      this.state.hitboxes = this.computeHitboxes(this.pose);
      this.state.handsOverhead = false;
      this.state.stopGesture = this.keys.has('KeyE');
      return this.state;
    }

    if (
      !this.landmarker ||
      !this.videoEl ||
      !this.state.cameraActive ||
      this.videoEl.readyState < 2 ||
      this.videoEl.videoWidth <= 0 ||
      this.videoEl.videoHeight <= 0
    ) {
      this.state.pose = this.pose;
      this.state.hitboxes = this.computeHitboxes(this.pose);
      return this.state;
    }

    const vTime = this.videoEl.currentTime;
    const usesVfc = this.vfcHandle !== null;
    const shouldInfer = usesVfc
      ? this.hasNewVideoFrame || nowMs - this.lastInferMs >= 45
      : vTime !== this.lastVideoTime || nowMs - this.lastInferMs >= 33;

    if (shouldInfer) {
      this.hasNewVideoFrame = false;
      this.lastVideoTime = vTime;
      this.lastInferMs = nowMs;
      const ts = Math.max(this.lastTs + 1, Math.floor(nowMs));
      this.lastTs = ts;

      try {
        const t0 = performance.now();
        const res = this.landmarker.detectForVideo(this.videoEl, ts);
        const inferMs = performance.now() - t0;
        this.consecutiveErrors = 0;

        if (this.delegate === 'GPU') {
          if (inferMs > 140) {
            this.slowGpuFrames += 1;
            if (this.slowGpuFrames >= 25) {
              this.slowGpuFrames = 0;
              void this.ensureModelLoaded(true);
            }
          } else {
            this.slowGpuFrames = 0;
          }
        }

        if (res.landmarks && res.landmarks.length > 0) {
          this.processLandmarks(res.landmarks[0], dt);
        } else {
          this.state.personDetected = false;
          this.state.rawMirroredLandmarks = null;
          this.state.handsOverhead = false;
          this.state.stopGesture = false;
          this.state.statusText = 'Step into camera view!';
        }
      } catch (err) {
        this.consecutiveErrors += 1;
        console.warn('DodgeTracker error:', err);
        if (this.consecutiveErrors >= 3 && this.delegate === 'GPU') {
          void this.ensureModelLoaded(true);
        }
      }
    }

    this.state.pose = this.pose;
    this.state.hitboxes = this.computeHitboxes(this.pose);
    return this.state;
  }

  private updateKeyboardPose(dt: number): void {
    const moveX =
      (this.keys.has('ArrowRight') || this.keys.has('KeyD') ? 1 : 0) -
      (this.keys.has('ArrowLeft') || this.keys.has('KeyA') ? 1 : 0);
    const duckTarget = this.keys.has('ArrowDown') || this.keys.has('KeyS') ? 0.56 : 0;
    const blend = 1 - Math.exp(-12 * dt);

    this.kbOffset.x = clamp(this.kbOffset.x + moveX * 2.8 * dt, -1.5, 1.5);
    this.kbOffset.lean += (moveX * 0.25 - this.kbOffset.lean) * blend;
    this.kbOffset.duck += (duckTarget - this.kbOffset.duck) * blend;

    const base = createNeutralNeoPose();
    const ox = this.kbOffset.x;
    const d = this.kbOffset.duck;
    const l = this.kbOffset.lean;

    this.pose.head = { x: ox + l * 1.1, y: base.head.y - d };
    this.pose.neck = { x: ox + l * 0.85, y: base.neck.y - d * 0.92 };
    this.pose.chest = { x: ox + l * 0.55, y: base.chest.y - d * 0.82 };
    this.pose.pelvis = { x: ox, y: base.pelvis.y - d * 0.65 };
    this.pose.leftShoulder = { x: this.pose.neck.x - 0.23, y: this.pose.neck.y - 0.02 };
    this.pose.rightShoulder = { x: this.pose.neck.x + 0.23, y: this.pose.neck.y - 0.02 };

    const stopping = this.keys.has('KeyE');
    if (stopping) {
      this.pose.leftElbow = { x: this.pose.leftShoulder.x - 0.08, y: this.pose.chest.y + 0.04 };
      this.pose.rightElbow = { x: this.pose.rightShoulder.x + 0.08, y: this.pose.chest.y + 0.04 };
      this.pose.leftWrist = { x: this.pose.chest.x - 0.14, y: this.pose.neck.y - 0.05 };
      this.pose.rightWrist = { x: this.pose.chest.x + 0.14, y: this.pose.neck.y - 0.05 };
    } else {
      this.pose.leftElbow = { x: this.pose.leftShoulder.x - 0.12, y: this.pose.chest.y - 0.06 };
      this.pose.rightElbow = { x: this.pose.rightShoulder.x + 0.12, y: this.pose.chest.y - 0.06 };
      this.pose.leftWrist = { x: this.pose.leftElbow.x - 0.08, y: this.pose.pelvis.y };
      this.pose.rightWrist = { x: this.pose.rightElbow.x + 0.08, y: this.pose.pelvis.y };
    }

    this.pose.leftHip = { x: ox - 0.14, y: this.pose.pelvis.y - 0.02 };
    this.pose.rightHip = { x: ox + 0.14, y: this.pose.pelvis.y - 0.02 };
    this.pose.leftKnee = { x: ox - 0.18 - d * 0.2, y: Math.max(0.28, this.pose.pelvis.y * 0.52) };
    this.pose.rightKnee = { x: ox + 0.18 + d * 0.2, y: Math.max(0.28, this.pose.pelvis.y * 0.52) };
    this.pose.leftAnkle = { x: ox - 0.18, y: 0.08 };
    this.pose.rightAnkle = { x: ox + 0.18, y: 0.08 };
  }

  private processLandmarks(lms: NormalizedLandmark[], dt: number): void {
    const vw = this.videoEl?.videoWidth || 640;
    const vh = this.videoEl?.videoHeight || 360;
    const aspect = vw / vh;

    this.state.rawMirroredLandmarks = lms.map((p) => ({
      x: 1 - p.x,
      y: p.y,
      visibility: p.visibility ?? 0.9,
    }));

    const pt = (idx: number) => {
      const p = lms[idx];
      return { ax: (1 - p.x - 0.5) * aspect, y: p.y, vis: p.visibility ?? 0.9 };
    };

    const nose = pt(LM.NOSE);
    const lEar = pt(LM.LEFT_EAR);
    const rEar = pt(LM.RIGHT_EAR);
    const lSh = pt(LM.LEFT_SHOULDER);
    const rSh = pt(LM.RIGHT_SHOULDER);
    const lEl = pt(LM.LEFT_ELBOW);
    const rEl = pt(LM.RIGHT_ELBOW);
    const lWr = pt(LM.LEFT_WRIST);
    const rWr = pt(LM.RIGHT_WRIST);
    const lHip = pt(LM.LEFT_HIP);
    const rHip = pt(LM.RIGHT_HIP);
    const lKn = pt(LM.LEFT_KNEE);
    const rKn = pt(LM.RIGHT_KNEE);
    const lAn = pt(LM.LEFT_ANKLE);
    const rAn = pt(LM.RIGHT_ANKLE);

    const upperVis = (nose.vis + lSh.vis + rSh.vis) / 3;
    this.state.personDetected = upperVis > 0.35;
    if (!this.state.personDetected) return;

    const neckRaw = { ax: (lSh.ax + rSh.ax) * 0.5, y: (lSh.y + rSh.y) * 0.5 };
    const pelvisRaw = { ax: (lHip.ax + rHip.ax) * 0.5, y: (lHip.y + rHip.y) * 0.5 };
    const shoulderW = Math.hypot(rSh.ax - lSh.ax, rSh.y - lSh.y);
    const torsoLen = Math.hypot(neckRaw.ax - pelvisRaw.ax, neckRaw.y - pelvisRaw.y);
    const anklesVis = lAn.vis > 0.42 && rAn.vis > 0.42 && lAn.y < 0.99 && rAn.y < 0.99;

    // Auto-calibrate & continuously adapt scale/center when player walks back from laptop to TV!
    const calBlend = 1 - Math.exp(-1.4 * Math.max(dt, 0.008));
    if (this.mode === 'full-body') {
      if (anklesVis && torsoLen > 0.055 && shoulderW < 0.62) {
        const lowestAnkleY = Math.max(lAn.y, rAn.y);
        const span = Math.max(0.18, lowestAnkleY - neckRaw.y);
        const tgtScale = clamp(span / 1.42, 0.13, 0.85);
        const tgtFloor = clamp(lowestAnkleY, 0.52, 0.98);
        if (!this.cal.initialized) {
          this.cal.normPerMeter = tgtScale;
          this.cal.floorY = tgtFloor;
          this.cal.centerAx = 0;
          this.cal.initialized = true;
        } else {
          this.cal.normPerMeter += (tgtScale - this.cal.normPerMeter) * calBlend;
          this.cal.floorY += (tgtFloor - this.cal.floorY) * calBlend;
        }
      } else if (torsoLen > 0.055) {
        const tgtScale = clamp(torsoLen / 0.52, 0.14, 0.78);
        const tgtFloor = clamp(pelvisRaw.y + torsoLen * 1.72, 0.62, 0.98);
        if (!this.cal.initialized) {
          this.cal.normPerMeter = tgtScale;
          this.cal.floorY = tgtFloor;
          this.cal.centerAx = 0;
        } else {
          this.cal.normPerMeter += (tgtScale - this.cal.normPerMeter) * calBlend * 0.5;
        }
      }
    } else {
      if (shoulderW > 0.05 && shoulderW < 0.72) {
        const tgtScale = clamp(shoulderW / 0.46, 0.13, 1.15);
        const tgtNeckY = clamp(neckRaw.y, 0.18, 0.78);
        const tgtCenterAx = clamp(neckRaw.ax, -0.35, 0.35);
        if (!this.cal.initialized) {
          this.cal.normPerMeter = tgtScale;
          this.cal.neutralNeckY = tgtNeckY;
          this.cal.centerAx = tgtCenterAx;
          this.cal.initialized = true;
        } else {
          // Continuously adapt to walking closer/farther from TV!
          this.cal.normPerMeter += (tgtScale - this.cal.normPerMeter) * calBlend;
          if (Math.abs(tgtNeckY - this.cal.neutralNeckY) < 0.14) {
            this.cal.neutralNeckY += (tgtNeckY - this.cal.neutralNeckY) * calBlend * 0.35;
          }
        }
      }
    }

    const scale = Math.max(0.12, this.cal.normPerMeter);
    const mapPt = (p: { ax: number; y: number }) =>
      this.mode === 'full-body'
        ? {
            x: clamp((p.ax - this.cal.centerAx) / scale, -1.85, 1.85),
            y: clamp((this.cal.floorY - p.y) / scale + 0.08, 0.06, 2.55),
          }
        : {
            // Amplify horizontal weave slightly in Desk Mode so leaning feels super agile!
            x: clamp(((p.ax - this.cal.centerAx) / scale) * 1.45, -1.75, 1.75),
            y: clamp(1.50 + ((this.cal.neutralNeckY - p.y) / scale) * 1.15, 0.48, 2.55),
          };

    const earMid = { ax: (lEar.ax + rEar.ax) * 0.5, y: (lEar.y + rEar.y) * 0.5 };
    const headRaw = {
      ax: nose.ax * 0.55 + earMid.ax * 0.45,
      y: nose.y * 0.5 + earMid.y * 0.5 - scale * 0.05,
    };

    const next = createNeutralNeoPose();
    next.head = mapPt(headRaw);
    next.neck = mapPt(neckRaw);
    next.leftShoulder = mapPt(lSh);
    next.rightShoulder = mapPt(rSh);
    next.leftElbow = mapPt(lEl);
    next.rightElbow = mapPt(rEl);
    next.leftWrist = mapPt(lWr);
    next.rightWrist = mapPt(rWr);

    if (this.mode === 'full-body') {
      next.pelvis = mapPt(pelvisRaw);
      next.leftHip = mapPt(lHip);
      next.rightHip = mapPt(rHip);
      next.leftKnee = lKn.vis > 0.35 ? mapPt(lKn) : { x: next.leftHip.x - 0.04, y: Math.max(0.3, next.leftHip.y * 0.52) };
      next.rightKnee = rKn.vis > 0.35 ? mapPt(rKn) : { x: next.rightHip.x + 0.04, y: Math.max(0.3, next.rightHip.y * 0.52) };
      next.leftAnkle = lAn.vis > 0.3 ? mapPt(lAn) : { x: next.leftHip.x - 0.04, y: 0.08 };
      next.rightAnkle = rAn.vis > 0.3 ? mapPt(rAn) : { x: next.rightHip.x + 0.04, y: 0.08 };
    } else {
      const swayX = clamp(next.neck.x * 0.72, -1.4, 1.4);
      const duckDrop = Math.max(0, 1.5 - next.neck.y);
      const pelY = clamp(0.98 - duckDrop * 0.78, 0.44, 1.06);
      next.pelvis = { x: swayX, y: pelY };
      next.leftHip = { x: swayX - 0.14, y: pelY - 0.02 };
      next.rightHip = { x: swayX + 0.14, y: pelY - 0.02 };
      next.leftKnee = { x: swayX - 0.18 - duckDrop * 0.2, y: clamp(pelY * 0.52, 0.24, 0.55) };
      next.rightKnee = { x: swayX + 0.18 + duckDrop * 0.2, y: clamp(pelY * 0.52, 0.24, 0.55) };
      next.leftAnkle = { x: swayX - 0.18, y: 0.08 };
      next.rightAnkle = { x: swayX + 0.18, y: 0.08 };
    }
    next.chest = {
      x: (next.neck.x + next.pelvis.x) * 0.5,
      y: next.pelvis.y + (next.neck.y - next.pelvis.y) * 0.58,
    };

    // Fast velocity-adaptive smoothing (snappy during quick bullet dodges!)
    for (const k of Object.keys(next) as Array<keyof NeoBodyPose>) {
      const c = this.pose[k];
      const n = next[k];
      if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) continue;
      const dist = Math.hypot(n.x - c.x, n.y - c.y);
      const spd = dist / Math.max(dt, 0.008);
      const alpha = spd > 1.8 ? 0.85 : 1 - Math.exp(-(10 + spd * 12) * Math.max(dt, 0.008));
      c.x += (n.x - c.x) * alpha;
      c.y += (n.y - c.y) * alpha;
    }

    // Gesture 1: Hands high overhead -> hands-free start / rematch
    const wristsVis = lWr.vis > 0.3 && rWr.vis > 0.3;
    this.state.handsOverhead =
      wristsVis && this.pose.leftWrist.y > this.pose.head.y - 0.03 && this.pose.rightWrist.y > this.pose.head.y - 0.03;

    // Gesture 2: "THE ONE" Bullet-Stop! Both palms held up near chest/shoulder height in front of you
    const bothChestHigh =
      wristsVis &&
      this.pose.leftWrist.y > this.pose.pelvis.y + 0.12 &&
      this.pose.rightWrist.y > this.pose.pelvis.y + 0.12 &&
      this.pose.leftWrist.y < this.pose.head.y + 0.12 &&
      this.pose.rightWrist.y < this.pose.head.y + 0.12 &&
      Math.abs(this.pose.leftWrist.x - this.pose.chest.x) < 0.55 &&
      Math.abs(this.pose.rightWrist.x - this.pose.chest.x) < 0.55;
    this.state.stopGesture = bothChestHigh;

    this.state.statusText =
      this.mode === 'upper-body'
        ? 'Desk Neo Tracking live — lean & duck to dodge!'
        : 'Full-Body Matrix Tracking live — weave, squat & lean!';
  }

  private computeHitboxes(p: NeoBodyPose): HitCircle[] {
    const boxes: HitCircle[] = [
      { x: p.head.x, y: p.head.y, r: 0.145, label: 'head' },
      { x: p.neck.x, y: p.neck.y - 0.05, r: 0.17, label: 'torso' },
      { x: p.chest.x, y: p.chest.y, r: 0.19, label: 'torso' },
      { x: p.pelvis.x, y: p.pelvis.y + 0.04, r: 0.17, label: 'torso' },
    ];
    if (this.mode === 'full-body') {
      boxes.push(
        { x: (p.leftHip.x + p.leftKnee.x) * 0.5, y: (p.leftHip.y + p.leftKnee.y) * 0.5, r: 0.12, label: 'legs' },
        { x: (p.rightHip.x + p.rightKnee.x) * 0.5, y: (p.rightHip.y + p.rightKnee.y) * 0.5, r: 0.12, label: 'legs' }
      );
    }
    return boxes;
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
