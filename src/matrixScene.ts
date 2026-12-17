import * as THREE from 'three';
import { type HitCircle, type NeoBodyPose } from './types';

export interface IncomingBullet {
  uid: number;
  mesh: THREE.Group;
  aimDot: THREE.Mesh;
  /** World trajectory target at z = 0 */
  targetX: number;
  targetY: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  radius: number;
  state: 'flying' | 'frozen' | 'dropping' | 'passed' | 'hit';
  freezeTimer: number;
  rippleTimer: number;
  evaluated: boolean;
  isLaserSweep?: boolean;
}

interface RippleRing {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
}

const NEO_SEGMENTS: Array<[keyof NeoBodyPose, keyof NeoBodyPose, number]> = [
  ['neck', 'head', 0.075],
  ['leftHip', 'rightHip', 0.095],
  ['pelvis', 'chest', 0.16],
  ['chest', 'neck', 0.155],
  ['leftShoulder', 'rightShoulder', 0.105],
  ['leftShoulder', 'leftElbow', 0.068],
  ['leftElbow', 'leftWrist', 0.058],
  ['rightShoulder', 'rightElbow', 0.068],
  ['rightElbow', 'rightWrist', 0.058],
  ['leftHip', 'leftKnee', 0.088],
  ['leftKnee', 'leftAnkle', 0.072],
  ['rightHip', 'rightKnee', 0.088],
  ['rightKnee', 'rightAnkle', 0.072],
];

export class MatrixScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  private readonly neoGroup = new THREE.Group();
  private readonly neoLimbs: Array<{
    mesh: THREE.Mesh;
    a: keyof NeoBodyPose;
    b: keyof NeoBodyPose;
    r: number;
  }> = [];
  private readonly neoHead = new THREE.Group();
  private readonly neoShield: THREE.Mesh;
  private readonly neoSuitMat: THREE.MeshStandardMaterial;

  private readonly rainCanvas: HTMLCanvasElement;
  private readonly rainCtx: CanvasRenderingContext2D;
  private readonly rainTex: THREE.CanvasTexture;
  private readonly rainDrops: number[];

  private readonly rippleGeo = new THREE.TorusGeometry(0.14, 0.014, 8, 24);
  private readonly bulletBodyGeo = new THREE.CapsuleGeometry(0.055, 0.16, 6, 12);
  private readonly aimDotGeo = new THREE.RingGeometry(0.08, 0.13, 20);
  private readonly bulletMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 0.75,
    metalness: 0.88,
    roughness: 0.18,
  });

  private readonly ripples: RippleRing[] = [];
  private time = 0;
  private shake = 0;
  private hitFlash = 0;
  private bulletTimeFactor = 1.0;

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    const cw = Math.max(1, container.clientWidth);
    const ch = Math.max(1, container.clientHeight);
    this.renderer.setPixelRatio(this.getCappedPixelRatio(cw, ch));
    this.renderer.setSize(cw, ch);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x030c08);
    this.scene.fog = new THREE.FogExp2(0x030c08, 0.032);

    // Elevated rear Matrix rooftop camera so you clearly see BOTH Neo & every incoming bullet!
    this.camera = new THREE.PerspectiveCamera(
      50,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      80
    );
    this.camera.position.set(0, 2.38, 4.95);
    this.camera.lookAt(0, 1.28, -8.5);

    // Moody Emerald Matrix Rooftop Lighting
    const hemi = new THREE.HemisphereLight(0x86efac, 0x051a10, 1.0);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xd1fae5, 1.6);
    key.position.set(3, 9, 5);
    this.scene.add(key);

    const emeraldRim = new THREE.PointLight(0x00ff88, 22, 24, 1.4);
    emeraldRim.position.set(-4.5, 3.8, -5);
    this.scene.add(emeraldRim);

    const cyanRim = new THREE.PointLight(0x00e5ff, 18, 22, 1.4);
    cyanRim.position.set(4.5, 3.8, -5);
    this.scene.add(cyanRim);

    // Animated Matrix Green Digital Code Rain Wall in the background!
    this.rainCanvas = document.createElement('canvas');
    this.rainCanvas.width = 512;
    this.rainCanvas.height = 256;
    this.rainCtx = this.rainCanvas.getContext('2d')!;
    this.rainDrops = Array.from({ length: 34 }, () => Math.random() * 256);
    this.rainTex = new THREE.CanvasTexture(this.rainCanvas);
    this.rainTex.colorSpace = THREE.SRGBColorSpace;

    this.buildRooftopSet();

    // Translucent Holographic "Neo" Avatar (doesn't block view of incoming bullets!)
    this.neoSuitMat = new THREE.MeshStandardMaterial({
      color: 0x00ff88,
      emissive: 0x00994d,
      emissiveIntensity: 0.45,
      roughness: 0.25,
      metalness: 0.55,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });
    const { shield } = this.buildNeoAvatar();
    this.neoShield = shield;
    this.scene.add(this.neoGroup);

    window.addEventListener('resize', this.handleResize);
  }

  private buildRooftopSet(): void {
    // Wet cyberpunk concrete rooftop walkway stretching from z = +3 to z = -26
    const floorCanvas = document.createElement('canvas');
    floorCanvas.width = 256;
    floorCanvas.height = 256;
    const fctx = floorCanvas.getContext('2d')!;
    fctx.fillStyle = '#07140e';
    fctx.fillRect(0, 0, 256, 256);
    fctx.strokeStyle = 'rgba(0, 255, 136, 0.22)';
    fctx.lineWidth = 3;
    fctx.strokeRect(2, 2, 252, 252);
    const floorTex = new THREE.CanvasTexture(floorCanvas);
    floorTex.wrapS = THREE.RepeatWrapping;
    floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(5, 14);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(11, 32),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.22, metalness: 0.55 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, -11);
    this.scene.add(floor);

    // Neon green rooftop side guard rails & glowing cyber pillars
    const railMat = new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.55 });
    const railGeo = new THREE.BoxGeometry(0.08, 0.08, 28);
    const lr = new THREE.Mesh(railGeo, railMat);
    lr.position.set(-2.6, 0.04, -11);
    const rr = new THREE.Mesh(railGeo, railMat);
    rr.position.set(2.6, 0.04, -11);
    this.scene.add(lr, rr);

    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x0a1c14, roughness: 0.5, metalness: 0.4 });
    const pillarGeo = new THREE.BoxGeometry(0.45, 5.5, 0.45);
    for (let z = -3; z >= -23; z -= 5) {
      for (const side of [-1, 1]) {
        const p = new THREE.Mesh(pillarGeo, pillarMat);
        p.position.set(side * 4.4, 2.75, z);
        this.scene.add(p);
      }
    }

    // Distant Matrix Code Rain backdrop wall at z = -26
    const rainWall = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 12),
      new THREE.MeshBasicMaterial({ map: this.rainTex, transparent: true, opacity: 0.85 })
    );
    rainWall.position.set(0, 4.6, -26);
    this.scene.add(rainWall);

    // Shadowy Agent Silhouette figure standing at the far end of the rooftop (z = -22)!
    const agentMat = new THREE.MeshStandardMaterial({
      color: 0x090f0c,
      emissive: 0x00331a,
      emissiveIntensity: 0.6,
    });
    const agent = new THREE.Group();
    agent.position.set(0, 0, -22.5);
    const aBody = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.3, 0.35), agentMat);
    aBody.position.y = 1.15;
    const aHead = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 12), agentMat);
    aHead.position.y = 2.02;
    const aShades = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.09, 0.12),
      new THREE.MeshBasicMaterial({ color: 0xff2458 })
    );
    aShades.position.set(0, 2.04, 0.2);
    agent.add(aBody, aHead, aShades);
    this.scene.add(agent);
  }

  private buildNeoAvatar(): { shield: THREE.Mesh } {
    // Translucent emerald Neo head + iconic dark Matrix shades
    const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.14, 20, 16), this.neoSuitMat);
    this.neoHead.add(headMesh);

    const shades = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.065, 0.08),
      new THREE.MeshBasicMaterial({ color: 0x020604 })
    );
    shades.position.set(0, 0.02, -0.11);
    this.neoHead.add(shades);

    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(0.145, 0.012, 8, 24),
      new THREE.MeshBasicMaterial({ color: 0x00ff88 })
    );
    rim.rotation.x = Math.PI / 2;
    this.neoHead.add(rim);
    this.neoGroup.add(this.neoHead);

    const cyl = new THREE.CylinderGeometry(1, 1, 1, 12);
    for (const [a, b, r] of NEO_SEGMENTS) {
      const mesh = new THREE.Mesh(cyl, this.neoSuitMat);
      this.neoGroup.add(mesh);
      this.neoLimbs.push({ mesh, a, b, r });
    }

    // "THE ONE" Glowing Emerald Forcefield Ripple Shield (flares when stopping bullets!)
    const shield = new THREE.Mesh(
      new THREE.RingGeometry(0.25, 1.35, 36),
      new THREE.MeshBasicMaterial({
        color: 0x00ff88,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    shield.position.set(0, 1.35, -0.55);
    this.neoGroup.add(shield);

    return { shield };
  }

  public createBullet(uid: number, targetX: number, targetY: number, speedZ: number, stagger: number): IncomingBullet {
    const group = new THREE.Group();

    const body = new THREE.Mesh(this.bulletBodyGeo, this.bulletMat);
    body.rotation.x = Math.PI / 2;
    group.add(body);

    // Glowing tracer tail cone behind the bullet
    const tail = new THREE.Mesh(
      new THREE.ConeGeometry(0.055, 0.72, 10, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x00ff88,
        transparent: true,
        opacity: 0.48,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    tail.rotation.x = -Math.PI / 2;
    tail.position.z = -0.44;
    group.add(tail);

    const startZ = -22 - stagger;
    const startX = (Math.random() - 0.5) * 1.4;
    const startY = 1.6 + (Math.random() - 0.5) * 0.6;
    const flightSec = Math.abs(startZ) / speedZ;

    const pos = new THREE.Vector3(startX, startY, startZ);
    const vel = new THREE.Vector3(
      (targetX - startX) / flightSec,
      (targetY - startY) / flightSec,
      speedZ
    );

    group.position.copy(pos);
    this.scene.add(group);

    // Crisp laser target ring on the player's z = 0 plane showing EXACT impact point!
    const aimDot = new THREE.Mesh(
      this.aimDotGeo,
      new THREE.MeshBasicMaterial({
        color: 0xff2458,
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    aimDot.position.set(targetX, targetY, 0.02);
    this.scene.add(aimDot);

    return {
      uid,
      mesh: group,
      aimDot,
      targetX,
      targetY,
      pos,
      vel,
      radius: 0.085,
      state: 'flying',
      freezeTimer: 0,
      rippleTimer: 0,
      evaluated: false,
    };
  }

  public removeBullet(b: IncomingBullet): void {
    this.scene.remove(b.mesh);
    this.scene.remove(b.aimDot);
  }

  public spawnShockwaveRipple(pos: THREE.Vector3, colorHex = 0x86efac): void {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.rippleGeo, mat);
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.ripples.push({ mesh, life: 0, maxLife: 0.55 });
  }

  public triggerHitEffect(): void {
    this.shake = 0.28;
    this.hitFlash = 0.9;
  }

  public triggerTheOneShield(pos: { x: number; y: number }): void {
    this.neoShield.position.set(pos.x, pos.y, -0.55);
    (this.neoShield.material as THREE.MeshBasicMaterial).opacity = 0.72;
    this.neoShield.scale.setScalar(0.35);
    this.shake = 0.16;
  }

  public setBulletTimeFactor(factor: number): void {
    this.bulletTimeFactor = factor;
  }

  public update(dt: number, pose: NeoBodyPose, hitboxes: HitCircle[], bullets: IncomingBullet[]): void {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 1.1);
    this.hitFlash = Math.max(0, this.hitFlash - dt * 2.2);

    // 1. Update digital green Matrix code rain texture
    this.updateMatrixRain(dt * (0.4 + this.bulletTimeFactor * 0.6));

    // 2. Update translucent Neo avatar
    this.neoHead.position.set(pose.head.x, pose.head.y, 0);
    const up = new THREE.Vector3(0, 1, 0);
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const mid = new THREE.Vector3();

    for (const limb of this.neoLimbs) {
      const a = pose[limb.a];
      const b = pose[limb.b];
      vA.set(a.x, a.y, 0);
      vB.set(b.x, b.y, 0);
      dir.subVectors(vB, vA);
      const len = dir.length();
      mid.addVectors(vA, vB).multiplyScalar(0.5);
      limb.mesh.position.copy(mid);
      limb.mesh.scale.set(limb.r, Math.max(0.02, len), limb.r);
      if (len > 1e-4) {
        dir.divideScalar(len);
        limb.mesh.quaternion.setFromUnitVectors(up, dir);
      }
    }

    // Hit flash tint on Neo
    if (this.hitFlash > 0.02) {
      this.neoSuitMat.color.setHex(0xff2458);
      this.neoSuitMat.emissive.setHex(0xff1e56);
    } else {
      this.neoSuitMat.color.setHex(0x00ff88);
      this.neoSuitMat.emissive.setHex(0x00994d);
    }

    // Animate "THE ONE" expanding emerald force shield
    const shMat = this.neoShield.material as THREE.MeshBasicMaterial;
    if (shMat.opacity > 0.01) {
      shMat.opacity = Math.max(0, shMat.opacity - dt * 1.1);
      this.neoShield.scale.addScalar(dt * 2.4);
    }

    // 3. Color each bullet's z=0 aim dot: RED if currently aimed at your body hitbox, GREEN if you're safely clear!
    for (const b of bullets) {
      if (b.state !== 'flying' || b.evaluated) {
        b.aimDot.visible = false;
        continue;
      }
      b.aimDot.visible = true;
      const inDanger = hitboxes.some(
        (hb) => Math.hypot(b.targetX - hb.x, b.targetY - hb.y) <= hb.r + b.radius
      );
      const dm = b.aimDot.material as THREE.MeshBasicMaterial;
      dm.color.setHex(inDanger ? 0xff2458 : 0x00ff88);
      const pulse = 0.85 + Math.sin(this.time * 16 + b.uid) * 0.22;
      b.aimDot.scale.setScalar(inDanger ? pulse * 1.2 : 0.85);
    }

    // 4. Expand & fade concentric air-ripple shockwave rings behind bullets
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      rp.life += dt;
      if (rp.life >= rp.maxLife) {
        this.scene.remove(rp.mesh);
        (rp.mesh.material as THREE.Material).dispose();
        this.ripples.splice(i, 1);
        continue;
      }
      const p = rp.life / rp.maxLife;
      rp.mesh.scale.setScalar(1 + p * 3.8);
      (rp.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.5;
    }

    // 5. Dynamic subtle Matrix Bullet-Time camera orbit sway
    const swayX = pose.chest.x * 0.25 + (1 - this.bulletTimeFactor) * Math.sin(this.time * 2.2) * 0.45;
    const camX = swayX + (this.shake > 0.002 ? (Math.random() - 0.5) * this.shake : 0);
    const camY = 2.38 + (this.shake > 0.002 ? (Math.random() - 0.5) * this.shake : 0);
    this.camera.position.lerp(new THREE.Vector3(camX, camY, 4.95), 1 - Math.exp(-7 * dt));
    this.camera.lookAt(pose.chest.x * 0.14, 1.28, -8.5);

    this.renderer.render(this.scene, this.camera);
  }

  private updateMatrixRain(dt: number): void {
    const ctx = this.rainCtx;
    ctx.fillStyle = 'rgba(3, 12, 8, 0.22)';
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = '#00ff88';
    ctx.font = 'bold 14px monospace';
    const glyphs = '01アイウエオカキクケコサシスセソタチツテトナニヌネノ';

    for (let i = 0; i < this.rainDrops.length; i++) {
      const ch = glyphs[Math.floor(Math.random() * glyphs.length)];
      ctx.fillText(ch, i * 15 + 4, this.rainDrops[i]);
      this.rainDrops[i] += dt * (110 + (i % 5) * 28);
      if (this.rainDrops[i] > 270) {
        this.rainDrops[i] = -10;
      }
    }
    this.rainTex.needsUpdate = true;
  }

  private getCappedPixelRatio(w: number, h: number): number {
    const maxPixels = 1920 * 1080;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const pixels = Math.max(1, w * h * dpr * dpr);
    return pixels <= maxPixels ? dpr : Math.max(0.5, dpr * Math.sqrt(maxPixels / pixels));
  }

  private handleResize = (): void => {
    const parent = this.renderer.domElement.parentElement;
    if (!parent) return;
    const w = Math.max(1, parent.clientWidth);
    const h = Math.max(1, parent.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.getCappedPixelRatio(w, h));
    this.renderer.setSize(w, h);
  };
}
