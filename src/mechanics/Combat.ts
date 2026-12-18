import * as THREE from 'three';
import {
  ComicPopupManager,
  createGlowSprite,
  createInkedMesh,
  createToonMaterial
} from '../graphics/ToonOutline';
import { SynthAudio } from '../audio/SynthAudio';
import { DamageableTarget, EnemyManager } from '../entities/Enemies';
import { XRInputFrame } from '../xr/XRSetup';

export type RipperMode = 'pistol' | 'cleaver';

/**
 * Pure velocity-scaled melee damage function for the Plasma Cleaver.
 */
export function computeMeleeDamage(
  swingSpeed: number,
  isGrappling: boolean,
  baseDamage = 48,
  minSwingSpeed = 2.6
): number {
  if (swingSpeed < minSwingSpeed) return 0;
  const normalized = THREE.MathUtils.clamp((swingSpeed - minSwingSpeed) / 8.4, 0, 1);
  const velocityScaled = baseDamage * (1 + normalized * 1.2);
  const grappleBonus = isGrappling ? 1.5 : 1.0;
  return Math.round(velocityScaled * grappleBonus);
}

/**
 * Pure Scrap Holo-Buckler projectile deflection math.
 * Returns deflected = true and reflected velocity aimed cleanly back at shooterPos
 * (or reflected across shieldNormal when no shooterPos is given).
 */
export function computeShieldDeflection(
  boltPos: THREE.Vector3,
  incomingVelocity: THREE.Vector3,
  shieldPos: THREE.Vector3,
  shieldNormal: THREE.Vector3,
  shooterPos?: THREE.Vector3,
  shieldRadius = 0.72
): { deflected: boolean; reflectedVelocity: THREE.Vector3 } {
  const dist = boltPos.distanceTo(shieldPos);
  if (dist > shieldRadius + 0.3) {
    return { deflected: false, reflectedVelocity: incomingVelocity.clone() };
  }

  const norm = shieldNormal.clone().normalize();
  const inDir = incomingVelocity.clone().normalize();
  // Must hit the front face of the Holo-Buckler (coming opposite to shield forward normal)
  if (inDir.dot(norm) > -0.1) {
    return { deflected: false, reflectedVelocity: incomingVelocity.clone() };
  }

  const returnSpeed = Math.max(incomingVelocity.length() * 1.9, 28);
  let reflectedDir: THREE.Vector3;

  if (shooterPos) {
    reflectedDir = new THREE.Vector3().subVectors(shooterPos, boltPos).normalize();
  } else {
    reflectedDir = inDir.clone().reflect(norm).normalize();
  }

  return {
    deflected: true,
    reflectedVelocity: reflectedDir.multiplyScalar(returnSpeed)
  };
}

interface TracerBeam {
  mesh: THREE.Mesh;
  life: number;
}

interface SparkParticle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  color: THREE.Color;
  life: number;
  maxLife: number;
}

export class CombatController {
  mode: RipperMode = 'pistol';
  readonly ripperGroup = new THREE.Group();
  readonly bucklerGroup = new THREE.Group();

  private readonly pistolBarrelGroup = new THREE.Group();
  private readonly cleaverBladeGroup = new THREE.Group();
  private readonly muzzleFlash: THREE.Mesh;
  private readonly bladeTipLocal = new THREE.Vector3(0, 0.04, -0.78);
  private readonly bladeBaseLocal = new THREE.Vector3(0, 0.01, -0.18);

  // Dynamic Plasma Slash Ribbon Trail
  private readonly trailPointsMax = 10;
  private readonly tipHistory: THREE.Vector3[] = [];
  private readonly baseHistory: THREE.Vector3[] = [];
  private readonly slashTrailGeo: THREE.BufferGeometry;
  private readonly slashTrailMesh: THREE.Mesh;

  // Pooled Rail-Pistol tracer beams & VR laser sight
  private readonly tracers: TracerBeam[] = [];
  private readonly parryBoltMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
  private readonly pistolAimMat: THREE.LineBasicMaterial;
  private readonly pistolAimLaser: THREE.Line;
  private readonly pistolAimDot: THREE.Mesh;

  // Pooled Instanced ink-spark debris
  private readonly sparkPool: SparkParticle[] = [];
  private readonly sparkInstanced: THREE.InstancedMesh;
  private readonly sparkDummy = new THREE.Object3D();

  private fireCooldown = 0;
  private meleeCooldown = 0;
  private muzzleFlashTimer = 0;
  private shieldWasActive = false;

  constructor(
    scene: THREE.Scene,
    private readonly popups: ComicPopupManager,
    private readonly audio: SynthAudio,
    private readonly onTriggerHaptics: (hand: 'left' | 'right', intensity: number, ms: number) => void
  ) {
    // =========================================================================
    // BUILD RIGHT-HAND DUAL-MODE RIPPER TOOL
    // =========================================================================
    this.ripperGroup.name = 'ripper_tool';
    const bodyMat = createToonMaterial({ color: 0x20263a });
    const cyanMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
    const magentaMat = new THREE.MeshBasicMaterial({ color: 0xff2288 });

    const chassis = createInkedMesh(new THREE.BoxGeometry(0.065, 0.085, 0.22), bodyMat, 0.01);
    chassis.position.set(0, 0, -0.02);
    const grip = createInkedMesh(new THREE.BoxGeometry(0.045, 0.11, 0.06), bodyMat, 0.008);
    grip.position.set(0, -0.075, 0.04);
    grip.rotation.x = 0.25;
    this.ripperGroup.add(chassis, grip);

    // Rail-Pistol Barrel
    const railUpper = createInkedMesh(new THREE.BoxGeometry(0.036, 0.028, 0.26), bodyMat, 0.008);
    railUpper.position.set(0, 0.024, -0.2);
    const railCore = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.016, 0.24), cyanMat);
    railCore.position.set(0, 0.004, -0.2);
    this.muzzleFlash = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.07, 0),
      new THREE.MeshBasicMaterial({ color: 0x00f0ff })
    );
    this.muzzleFlash.position.set(0, 0.012, -0.36);
    this.muzzleFlash.visible = false;
    this.pistolBarrelGroup.add(railUpper, railCore, this.muzzleFlash);
    this.ripperGroup.add(this.pistolBarrelGroup);

    // Neon Plasma Cleaver Blade
    const bladeEdgeGeo = new THREE.BoxGeometry(0.016, 0.09, 0.62);
    const bladeEdge = createInkedMesh(bladeEdgeGeo, magentaMat, 0.008);
    bladeEdge.position.set(0, 0.02, -0.46);
    const bladeGlow = createGlowSprite(0xff2288, 0.52, 0.72);
    bladeGlow.position.set(0, 0.02, -0.48);
    this.cleaverBladeGroup.add(bladeEdge, bladeGlow);
    this.cleaverBladeGroup.visible = false;
    this.ripperGroup.add(this.cleaverBladeGroup);

    // Dynamic Slash Ribbon Trail
    this.slashTrailGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(this.trailPointsMax * 2 * 3);
    const indices: number[] = [];
    for (let i = 0; i < this.trailPointsMax - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
    this.slashTrailGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.slashTrailGeo.setIndex(indices);
    this.slashTrailMesh = new THREE.Mesh(
      this.slashTrailGeo,
      new THREE.MeshBasicMaterial({
        color: 0xff2288,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    this.slashTrailMesh.frustumCulled = false;
    this.slashTrailMesh.raycast = () => {};
    this.slashTrailMesh.visible = false;
    scene.add(this.slashTrailMesh);

    // =========================================================================
    // BUILD LEFT-HAND SCRAP HOLO-BUCKLER
    // =========================================================================
    this.bucklerGroup.name = 'holo_buckler';
    const emitter = createInkedMesh(new THREE.BoxGeometry(0.1, 0.04, 0.14), bodyMat, 0.01);
    const hexShieldGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.018, 6);
    hexShieldGeo.rotateX(Math.PI / 2);
    const hexShieldMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const hexShield = new THREE.Mesh(hexShieldGeo, hexShieldMat);
    hexShield.position.set(0, 0.06, -0.1);
    hexShield.raycast = () => {};

    const shieldRim = new THREE.Mesh(
      new THREE.TorusGeometry(0.46, 0.018, 4, 6),
      new THREE.MeshBasicMaterial({ color: 0x00f0ff })
    );
    shieldRim.position.copy(hexShield.position);
    shieldRim.raycast = () => {};

    this.bucklerGroup.add(emitter, hexShield, shieldRim);
    this.bucklerGroup.visible = false;

    // =========================================================================
    // POOLED RAIL TRACERS & INSTANCED INK-SPARKS
    // =========================================================================
    const tracerGeo = new THREE.CylinderGeometry(0.025, 0.025, 1, 5);
    tracerGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 10; i++) {
      const mesh = new THREE.Mesh(tracerGeo, new THREE.MeshBasicMaterial({ color: 0x00f0ff }));
      mesh.visible = false;
      mesh.raycast = () => {};
      scene.add(mesh);
      this.tracers.push({ mesh, life: 0 });
    }

    const sparkGeo = new THREE.OctahedronGeometry(0.075, 0);
    const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.sparkInstanced = new THREE.InstancedMesh(sparkGeo, sparkMat, 120);
    this.sparkInstanced.frustumCulled = false;
    this.sparkInstanced.raycast = () => {};
    scene.add(this.sparkInstanced);

    for (let i = 0; i < 120; i++) {
      this.sparkPool.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        color: new THREE.Color(0x00f0ff),
        life: 0,
        maxLife: 0.4
      });
      this.sparkDummy.scale.set(0, 0, 0);
      this.sparkDummy.updateMatrix();
      this.sparkInstanced.setMatrixAt(i, this.sparkDummy.matrix);
      this.sparkInstanced.setColorAt(i, new THREE.Color(0x00f0ff));
    }
    this.sparkInstanced.instanceMatrix.needsUpdate = true;

    this.pistolAimMat = new THREE.LineBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.55
    });
    const laserGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(0, 0, -1)
    ]);
    this.pistolAimLaser = new THREE.Line(laserGeo, this.pistolAimMat);
    this.pistolAimLaser.visible = false;
    this.pistolAimLaser.frustumCulled = false;
    this.pistolAimLaser.raycast = () => {};

    this.pistolAimDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.065, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0x00f0ff })
    );
    this.pistolAimDot.visible = false;
    this.pistolAimDot.raycast = () => {};
    scene.add(this.pistolAimLaser, this.pistolAimDot);
  }

  setMode(nextMode: RipperMode, silent = false): RipperMode {
    this.mode = nextMode;
    const isCleaver = this.mode === 'cleaver';
    this.pistolBarrelGroup.visible = !isCleaver;
    this.cleaverBladeGroup.visible = isCleaver;
    if (!isCleaver) {
      this.slashTrailMesh.visible = false;
      this.tipHistory.length = 0;
      this.baseHistory.length = 0;
    }
    if (!silent) {
      this.audio.playCleaverToggle(isCleaver);
      this.onTriggerHaptics('right', 0.45, 35);
    }
    return this.mode;
  }

  toggleMode(): RipperMode {
    return this.setMode(this.mode === 'pistol' ? 'cleaver' : 'pistol', false);
  }

  spawnSparkBurst(origin: THREE.Vector3, colorHex: number, count: number): void {
    let spawned = 0;
    for (const p of this.sparkPool) {
      if (p.life > 0) continue;
      p.pos.copy(origin);
      p.vel.set(
        (Math.random() - 0.5) * 9.5,
        Math.random() * 6.5 + 1.2,
        (Math.random() - 0.5) * 9.5
      );
      p.color.setHex(colorHex);
      p.maxLife = 0.28 + Math.random() * 0.24;
      p.life = p.maxLife;
      spawned++;
      if (spawned >= count) break;
    }
  }

  update(
    dt: number,
    input: XRInputFrame,
    isGrappling: boolean,
    enemies: EnemyManager,
    worldRayTargets: THREE.Object3D[],
    options: {
      rapidRail: boolean;
      doubleParry: boolean;
      onRailShotVisual?: () => void;
      onParrySuccess?: () => void;
      onVictoryPanelHit?: (hitPoint: THREE.Vector3) => void;
      victoryPanelMesh?: THREE.Object3D | null;
      terminalMesh?: THREE.Object3D | null;
      onTerminalHit?: () => void;
    }
  ): void {
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.meleeCooldown = Math.max(0, this.meleeCooldown - dt);
    this.muzzleFlashTimer = Math.max(0, this.muzzleFlashTimer - dt);
    this.muzzleFlash.visible = this.muzzleFlashTimer > 0;

    if (input.toggleToolJustPressed) {
      this.toggleMode();
    }

    // 1. Left-Hand Scrap Holo-Buckler
    const shieldActive = input.leftGrip;
    this.bucklerGroup.visible = shieldActive;
    if (shieldActive && !this.shieldWasActive) {
      this.audio.playShieldUp();
      this.onTriggerHaptics('left', 0.35, 30);
    }
    this.shieldWasActive = shieldActive;

    if (shieldActive) {
      const shieldWorldPos = new THREE.Vector3();
      const shieldWorldQuat = new THREE.Quaternion();
      this.bucklerGroup.getWorldPosition(shieldWorldPos);
      this.bucklerGroup.getWorldQuaternion(shieldWorldQuat);
      const shieldForward = input.isXRActive
        ? new THREE.Vector3(0, 0, -1).applyQuaternion(shieldWorldQuat).normalize()
        : input.headWorldForward.clone();

      for (const bolt of enemies.bolts) {
        if (!bolt.active || bolt.reflected) continue;
        const result = computeShieldDeflection(
          bolt.mesh.position,
          bolt.velocity,
          shieldWorldPos,
          shieldForward,
          bolt.shooterPos,
          0.85
        );
        if (result.deflected) {
          bolt.reflected = true;
          bolt.velocity.copy(result.reflectedVelocity);
          bolt.damage = options.doubleParry ? 110 : 58;
          bolt.life = 2.6;
          bolt.mesh.material = this.parryBoltMat;
          this.audio.playParry();
          this.onTriggerHaptics('left', 0.92, 80);
          this.spawnSparkBurst(bolt.mesh.position, 0x00f0ff, 18);
          this.popups.spawn('PARRY!', bolt.mesh.position, 1.85);
          options.onParrySuccess?.();
        }
      }
    }

    // 1b. VR Right-Hand Rail-Pistol Laser Sight
    if (input.isXRActive && this.mode === 'pistol') {
      this.updatePistolAimSight(
        input.rightHandWorldPos,
        input.rightHandForward,
        enemies,
        worldRayTargets,
        options.victoryPanelMesh
      );
    } else {
      this.pistolAimLaser.visible = false;
      this.pistolAimDot.visible = false;
    }

    // 2. Right-Hand Rail-Pistol Firing
    if (this.mode === 'pistol' && input.rightTrigger && this.fireCooldown <= 0) {
      const cooldown = options.rapidRail ? 0.14 : 0.24;
      this.fireCooldown = cooldown;
      this.muzzleFlashTimer = 0.055;
      this.audio.playRailShot();
      this.onTriggerHaptics('right', 0.6, 40);
      options.onRailShotVisual?.();

      const rayOrigin = input.isXRActive ? input.rightHandWorldPos : input.headWorldPos;
      const rayDir = input.isXRActive ? input.rightHandForward : input.headWorldForward;
      this.fireRailRay(
        rayOrigin,
        rayDir,
        enemies,
        worldRayTargets,
        options.victoryPanelMesh,
        options.onVictoryPanelHit,
        options.terminalMesh,
        options.onTerminalHit
      );
    }

    // 3. Right-Hand Plasma Cleaver Melee Slicing & Ribbon Trail
    if (this.mode === 'cleaver') {
      const speed = input.rightHandSpeed;
      const damage = computeMeleeDamage(speed, isGrappling, 52, 2.5);

      const tipWorld = this.bladeTipLocal.clone();
      const baseWorld = this.bladeBaseLocal.clone();
      this.ripperGroup.localToWorld(tipWorld);
      this.ripperGroup.localToWorld(baseWorld);

      if (damage > 0) {
        this.tipHistory.unshift(tipWorld.clone());
        this.baseHistory.unshift(baseWorld.clone());
        if (this.tipHistory.length > this.trailPointsMax) this.tipHistory.pop();
        if (this.baseHistory.length > this.trailPointsMax) this.baseHistory.pop();
        this.updateSlashRibbon();

        if (this.meleeCooldown <= 0) {
          let hitAny = false;
          const targetCenter = new THREE.Vector3();
          const bladeMid = tipWorld.clone().add(baseWorld).multiplyScalar(0.5);

          // Allow cleaving floating Holo Panel in VR
          if (
            options.victoryPanelMesh &&
            options.victoryPanelMesh.visible &&
            options.onVictoryPanelHit &&
            tipWorld.distanceTo(options.victoryPanelMesh.position) <= 1.65
          ) {
            options.onVictoryPanelHit(tipWorld.clone());
            this.meleeCooldown = 0.3;
          }

          // Allow cleaving Ripper Terminal in VR
          if (
            options.terminalMesh &&
            options.onTerminalHit &&
            tipWorld.distanceTo(options.terminalMesh.position) <= 1.6
          ) {
            options.onTerminalHit();
            this.meleeCooldown = 0.35;
          }

          for (const target of enemies.getAllTargets()) {
            target.getWorldCenter(targetCenter);
            const reach = target.hitRadius + (input.isXRActive ? 0.85 : 2.35);
            const distFromTip = tipWorld.distanceTo(targetCenter);
            const distFromMid = bladeMid.distanceTo(targetCenter);
            const distFromPlayer = input.headWorldPos.distanceTo(targetCenter);

            if (
              distFromTip <= reach ||
              distFromMid <= reach ||
              (!input.isXRActive && distFromPlayer <= reach + 1.4)
            ) {
              enemies.applyDamage(target, damage, targetCenter, 'cleaver');
              hitAny = true;
            }
          }

          if (hitAny) {
            this.meleeCooldown = 0.24;
            this.audio.playMeleeHit(isGrappling || damage > 80);
            this.onTriggerHaptics('right', 0.95, 75);
          } else if (input.rightTriggerJustPressed) {
            this.meleeCooldown = 0.22;
            this.audio.playCleaverSwing(speed);
          }
        }
      } else {
        if (this.tipHistory.length > 0) {
          this.tipHistory.pop();
          this.baseHistory.pop();
          this.updateSlashRibbon();
        }
      }
    }

    // 4. Update Tracer Beams
    for (const t of this.tracers) {
      if (t.life <= 0) continue;
      t.life -= dt;
      if (t.life <= 0) {
        t.mesh.visible = false;
      }
    }

    // 5. Update Instanced Ink-Sparks
    let anySpark = false;
    for (let i = 0; i < this.sparkPool.length; i++) {
      const p = this.sparkPool[i];
      if (p.life <= 0) {
        this.sparkDummy.scale.set(0, 0, 0);
        this.sparkDummy.updateMatrix();
        this.sparkInstanced.setMatrixAt(i, this.sparkDummy.matrix);
        continue;
      }
      anySpark = true;
      p.life -= dt;
      p.vel.y -= 15 * dt;
      p.pos.addScaledVector(p.vel, dt);

      const s = Math.max(0, p.life / p.maxLife);
      this.sparkDummy.position.copy(p.pos);
      this.sparkDummy.rotation.set(p.life * 8, p.life * 11, 0);
      this.sparkDummy.scale.setScalar(s);
      this.sparkDummy.updateMatrix();
      this.sparkInstanced.setMatrixAt(i, this.sparkDummy.matrix);
      this.sparkInstanced.setColorAt(i, p.color);
    }
    if (anySpark || this.sparkPool.some((p) => p.life <= 0)) {
      this.sparkInstanced.instanceMatrix.needsUpdate = true;
      if (this.sparkInstanced.instanceColor) {
        this.sparkInstanced.instanceColor.needsUpdate = true;
      }
    }
  }

  private updatePistolAimSight(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    enemies: EnemyManager,
    worldRayTargets: THREE.Object3D[],
    victoryPanelMesh?: THREE.Object3D | null
  ): void {
    const normDir = dir.clone().normalize();
    const raycaster = new THREE.Raycaster(origin, normDir, 0.2, 45);
    const worldHits = raycaster.intersectObjects(worldRayTargets, false);
    let minDist = worldHits.length > 0 ? worldHits[0].distance : 36;
    let lockedEnemy = false;

    if (victoryPanelMesh && victoryPanelMesh.visible) {
      const pHits = raycaster.intersectObject(victoryPanelMesh, true);
      if (pHits.length > 0 && pHits[0].distance < minDist) {
        minDist = pHits[0].distance;
        lockedEnemy = true;
      }
    }

    const targetCenter = new THREE.Vector3();
    for (const target of enemies.getAllTargets()) {
      target.getWorldCenter(targetCenter);
      const proj = targetCenter.clone().sub(origin).dot(normDir);
      if (proj < 0.2 || proj > minDist) continue;
      const closest = origin.clone().addScaledVector(normDir, proj);
      if (closest.distanceTo(targetCenter) <= target.hitRadius + 0.16) {
        minDist = proj;
        lockedEnemy = true;
      }
    }

    const muzzleWorld = new THREE.Vector3();
    this.muzzleFlash.getWorldPosition(muzzleWorld);
    const endPoint = origin.clone().addScaledVector(normDir, minDist);

    const posAttr = this.pistolAimLaser.geometry.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setXYZ(0, muzzleWorld.x, muzzleWorld.y, muzzleWorld.z);
    posAttr.setXYZ(1, endPoint.x, endPoint.y, endPoint.z);
    posAttr.needsUpdate = true;

    this.pistolAimMat.color.setHex(lockedEnemy ? 0xffb800 : 0x00f0ff);
    (this.pistolAimDot.material as THREE.MeshBasicMaterial).color.setHex(
      lockedEnemy ? 0xffb800 : 0x00f0ff
    );
    this.pistolAimDot.position.copy(endPoint);
    this.pistolAimLaser.visible = true;
    this.pistolAimDot.visible = true;
  }

  private fireRailRay(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    enemies: EnemyManager,
    worldRayTargets: THREE.Object3D[],
    victoryPanelMesh?: THREE.Object3D | null,
    onVictoryPanelHit?: (hitPoint: THREE.Vector3) => void,
    terminalMesh?: THREE.Object3D | null,
    onTerminalHit?: () => void
  ): void {
    const raycaster = new THREE.Raycaster(origin, dir.clone().normalize(), 0.2, 65);

    // Check Victory / Reboot Holo panel shot in VR/Desktop
    if (victoryPanelMesh && victoryPanelMesh.visible && onVictoryPanelHit) {
      const panelHits = raycaster.intersectObject(victoryPanelMesh, true);
      if (panelHits.length > 0) {
        onVictoryPanelHit(panelHits[0].point);
      }
    }

    // Check Ripper Terminal shot in VR
    if (terminalMesh && onTerminalHit) {
      const termHits = raycaster.intersectObject(terminalMesh, true);
      if (termHits.length > 0 && termHits[0].distance <= 24) {
        onTerminalHit();
      }
    }

    // Closest world wall distance
    const worldHits = raycaster.intersectObjects(worldRayTargets, false);
    let maxDist = worldHits.length > 0 ? worldHits[0].distance : 55;
    let endPoint = origin.clone().addScaledVector(dir, maxDist);

    // Sphere-ray intersection against live damageable enemies
    let closestTarget: DamageableTarget | null = null;
    let closestDist = maxDist;
    const hitPoint = new THREE.Vector3();
    const targetCenter = new THREE.Vector3();
    const normDir = dir.clone().normalize();

    for (const target of enemies.getAllTargets()) {
      target.getWorldCenter(targetCenter);
      const toCenter = targetCenter.clone().sub(origin);
      const proj = toCenter.dot(normDir);
      if (proj < 0.2 || proj > closestDist) continue;
      const closestOnRay = origin.clone().addScaledVector(normDir, proj);
      const perpDist = closestOnRay.distanceTo(targetCenter);
      if (perpDist <= target.hitRadius + 0.16) {
        closestDist = proj;
        closestTarget = target;
        hitPoint.copy(closestOnRay);
      }
    }

    if (closestTarget) {
      endPoint.copy(hitPoint);
      enemies.applyDamage(closestTarget, 28, hitPoint, 'rail');
    } else if (worldHits.length > 0) {
      this.spawnSparkBurst(endPoint, 0x00f0ff, 6);
    }

    // Visual tracer from ripper muzzle to impact point
    const muzzleWorld = new THREE.Vector3();
    this.muzzleFlash.getWorldPosition(muzzleWorld);
    this.spawnTracer(muzzleWorld, endPoint);
  }

  private spawnTracer(from: THREE.Vector3, to: THREE.Vector3): void {
    const slot = this.tracers.find((t) => t.life <= 0) ?? this.tracers[0];
    const delta = new THREE.Vector3().subVectors(to, from);
    const len = Math.max(delta.length(), 0.2);

    slot.mesh.position.copy(from).add(to).multiplyScalar(0.5);
    slot.mesh.scale.set(1, 1, len);
    slot.mesh.lookAt(to);
    slot.mesh.visible = true;
    slot.life = 0.085;
  }

  private updateSlashRibbon(): void {
    if (this.tipHistory.length < 2) {
      this.slashTrailMesh.visible = false;
      return;
    }

    const posAttr = this.slashTrailGeo.getAttribute('position') as THREE.BufferAttribute;
    const count = this.tipHistory.length;

    for (let i = 0; i < this.trailPointsMax; i++) {
      const idx = Math.min(i, count - 1);
      const tip = this.tipHistory[idx];
      const base = this.baseHistory[idx];
      posAttr.setXYZ(i * 2, tip.x, tip.y, tip.z);
      posAttr.setXYZ(i * 2 + 1, base.x, base.y, base.z);
    }
    posAttr.needsUpdate = true;
    this.slashTrailMesh.visible = true;
  }
}
