export interface Vec2 {
  x: number;
  y: number;
}

export type TrackingMode = 'upper-body' | 'full-body';
export type InputSource = 'webcam' | 'keyboard';

export interface NeoBodyPose {
  head: Vec2;
  neck: Vec2;
  chest: Vec2;
  pelvis: Vec2;
  leftShoulder: Vec2;
  rightShoulder: Vec2;
  leftElbow: Vec2;
  rightElbow: Vec2;
  leftWrist: Vec2;
  rightWrist: Vec2;
  leftHip: Vec2;
  rightHip: Vec2;
  leftKnee: Vec2;
  rightKnee: Vec2;
  leftAnkle: Vec2;
  rightAnkle: Vec2;
}

export interface HitCircle {
  x: number;
  y: number;
  r: number;
  label: 'head' | 'torso' | 'legs';
}

export interface DodgerState {
  source: InputSource;
  mode: TrackingMode;
  cameraActive: boolean;
  personDetected: boolean;
  pose: NeoBodyPose;
  /** Vital hitbox circles checked against incoming bullets at z = 0 */
  hitboxes: HitCircle[];
  /** True when both hands raised high overhead (hands-free start/rematch!) */
  handsOverhead: boolean;
  /** True when holding both palms up in front of chest ("THE ONE" bullet-stop gesture!) */
  stopGesture: boolean;
  /** Normalized mirrored raw landmarks for PiP skeleton */
  rawMirroredLandmarks: Array<{ x: number; y: number; visibility: number }> | null;
  statusText: string;
  error: string | null;
}

export function createNeutralNeoPose(): NeoBodyPose {
  return {
    head: { x: 0, y: 1.72 },
    neck: { x: 0, y: 1.50 },
    chest: { x: 0, y: 1.26 },
    pelvis: { x: 0, y: 0.98 },
    leftShoulder: { x: -0.23, y: 1.48 },
    rightShoulder: { x: 0.23, y: 1.48 },
    leftElbow: { x: -0.32, y: 1.18 },
    rightElbow: { x: 0.32, y: 1.18 },
    leftWrist: { x: -0.35, y: 0.88 },
    rightWrist: { x: 0.35, y: 0.88 },
    leftHip: { x: -0.14, y: 0.96 },
    rightHip: { x: 0.14, y: 0.96 },
    leftKnee: { x: -0.17, y: 0.52 },
    rightKnee: { x: 0.17, y: 0.52 },
    leftAnkle: { x: -0.17, y: 0.08 },
    rightAnkle: { x: 0.17, y: 0.08 },
  };
}
