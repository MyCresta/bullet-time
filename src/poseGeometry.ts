import type { NeoBodyPose, Vec2 } from './types';

// Limit stretch, while allowing limbs pointed towards the camera to look shorter.
function limitLength(parent: Vec2, joint: Vec2, max: number): void {
  const dx = joint.x - parent.x;
  const dy = joint.y - parent.y;
  const length = Math.hypot(dx, dy);
  if (length <= max) return;
  joint.x = parent.x + dx * max / length;
  joint.y = parent.y + dy * max / length;
}

function alignPair(center: Vec2, left: Vec2, right: Vec2, width: number): void {
  const angle = Math.atan2(right.y - left.y, right.x - left.x);
  const x = Math.cos(angle) * width / 2;
  const y = Math.sin(angle) * width / 2;
  left.x = center.x - x;
  left.y = center.y - y;
  right.x = center.x + x;
  right.y = center.y + y;
}

export function constrainPose(p: NeoBodyPose): void {
  const lean = Math.max(-1, Math.min(1, Math.atan2(p.head.x - p.neck.x, p.head.y - p.neck.y)));
  p.head.x = p.neck.x + Math.sin(lean) * 0.22;
  p.head.y = p.neck.y + Math.cos(lean) * 0.22;
  p.pelvis.y = Math.min(p.neck.y - 0.28, p.pelvis.y);
  limitLength(p.neck, p.pelvis, 0.62);
  p.chest.x = (p.neck.x + p.pelvis.x) / 2;
  p.chest.y = p.pelvis.y + (p.neck.y - p.pelvis.y) * 0.58;
  alignPair(p.neck, p.leftShoulder, p.rightShoulder, 0.46);
  alignPair(p.pelvis, p.leftHip, p.rightHip, 0.28);
  for (const side of ['left', 'right'] as const) {
    limitLength(p[`${side}Shoulder`], p[`${side}Elbow`], 0.36);
    limitLength(p[`${side}Elbow`], p[`${side}Wrist`], 0.34);
    limitLength(p[`${side}Hip`], p[`${side}Knee`], 0.52);
    limitLength(p[`${side}Knee`], p[`${side}Ankle`], 0.52);
  }
}
