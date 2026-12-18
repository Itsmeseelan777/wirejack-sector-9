import * as THREE from 'three';
import { createInkedMesh } from '../graphics/ToonOutline';
import { ARENA_HALF_EXTENT, GrappleAnchor, WorldCollider } from '../world/SumpBlock';
import { XRInputFrame } from '../xr/XRSetup';

export interface GrappleTargetMatch {
  anchor: GrappleAnchor;
  distance: number;
  angle: number;
}

/**
 * Pure grapple target selector used by both VR ray-aim and Desktop crosshair.
 */
export function findBestGrappleTarget(
  origin: THREE.Vector3,
  direction: THREE.Vector3,
  anchors: ReadonlyArray<GrappleAnchor>,
  maxRange = 28,
  maxConeRad = 0.42
): GrappleTargetMatch | null {
  const normDir = direction.clone().normalize();
  const toTarget = new THREE.Vector3();

  let best: GrappleTargetMatch | null = null;
  let bestScore = Infinity;

  for (const anchor of anchors) {
    if (!anchor.active) continue;
    toTarget.subVectors(anchor.position, origin);
    const distance = toTarget.length();
    if (distance < 1.8 || distance > maxRange) continue;

    toTarget.divideScalar(distance);
    const dot = THREE.MathUtils.clamp(normDir.dot(toTarget), -1, 1);
    const angle = Math.acos(dot);

    // Widen effective angular margin slightly using anchor radius
    const angularRadius = Math.atan2(anchor.radius, distance);
    if (angle > maxConeRad + angularRadius) continue;

    // Prioritize tight aim angle + slight preference for stunned drones
    const kindBonus = anchor.kind === 'drone' ? -0.05 : 0;
    const score = angle + distance * 0.004 + kindBonus;
    if (score < bestScore) {
      bestScore = score;
      best = { anchor, distance, angle };
    }
  }

  return best;
}

/**
 * Computes momentum-driven launch velocity vector toward a latched grapple anchor
 * with upward arc lift so releasing mid-air slingshots smoothly onto rooftops.
 */
export function computeGrappleLaunchVelocity(
  playerPos: THREE.Vector3,
  anchorPos: THREE.Vector3,
  currentVelocity: THREE.Vector3,
  pullSpeed = 23.5,
  upwardBias = 5.4
): THREE.Vector3 {
  const toAnchor = new THREE.Vector3().subVectors(anchorPos, playerPos);
  const dist = Math.max(toAnchor.length(), 0.001);
  toAnchor.divideScalar(dist);

  const desired = toAnchor.multiplyScalar(pullSpeed);
  desired.y += upwardBias;

  // Blend smoothly while quickly killing downward stall so low grapples feel crisp
  const result = currentVelocity.clone();
  if (result.y < 0) {
    result.y *= 0.35;
  }
  result.lerp(desired, 0.34);
  return result;
}

/**
 * Resolves player cylinder/AABB collisions against world platforms, rooftops,
 * crates, and perimeter walls with smooth step-up and ground detection.
 */
export function resolveAABBCollisions(
  position: THREE.Vector3,
  velocity: THREE.Vector3,
  radius: number,
  playerHeight: number,
  colliders: ReadonlyArray<WorldCollider>,
  arenaHalfExtent = ARENA_HALF_EXTENT
): { isGrounded: boolean } {
  let isGrounded = false;

  // Floor clamp at y = 0
  if (position.y <= 0) {
    position.y = 0;
    if (velocity.y < 0) velocity.y = 0;
    isGrounded = true;
  }

  // Arena outer perimeter safety clamp
  const bound = arenaHalfExtent - radius;
  if (position.x < -bound) {
    position.x = -bound;
    if (velocity.x < 0) velocity.x = 0;
  } else if (position.x > bound) {
    position.x = bound;
    if (velocity.x > 0) velocity.x = 0;
  }
  if (position.z < -bound) {
    position.z = -bound;
    if (velocity.z < 0) velocity.z = 0;
  } else if (position.z > bound) {
    position.z = bound;
    if (velocity.z > 0) velocity.z = 0;
  }

  const stepHeight = 0.55;

  for (const box of colliders) {
    const overlapX =
      Math.min(position.x + radius, box.maxX) - Math.max(position.x - radius, box.minX);
    if (overlapX <= 0) continue;

    const overlapZ =
      Math.min(position.z + radius, box.maxZ) - Math.max(position.z - radius, box.minZ);
    if (overlapZ <= 0) continue;

    const playerBottom = position.y;
    const playerTop = position.y + playerHeight;
    const overlapY = Math.min(playerTop, box.maxY) - Math.max(playerBottom, box.minY);
    if (overlapY <= 0) continue;

    const heightAboveBase = box.maxY - playerBottom;

    // Land on top / step up small ledges
    if (heightAboveBase >= 0 && heightAboveBase <= stepHeight && velocity.y <= 2.5) {
      position.y = box.maxY;
      if (velocity.y < 0) velocity.y = 0;
      isGrounded = true;
      continue;
    }

    // Ceiling bonk
    if (playerTop - box.minY < 0.55 && velocity.y > 0) {
      position.y = box.minY - playerHeight;
      velocity.y = 0;
      continue;
    }

    // Horizontal wall slide
    if (overlapX < overlapZ) {
      const boxCenterX = (box.minX + box.maxX) * 0.5;
      if (position.x < boxCenterX) {
        position.x -= overlapX;
        if (velocity.x > 0) velocity.x = 0;
      } else {
        position.x += overlapX;
        if (velocity.x < 0) velocity.x = 0;
      }
    } else {
      const boxCenterZ = (box.minZ + box.maxZ) * 0.5;
      if (position.z < boxCenterZ) {
        position.z -= overlapZ;
        if (velocity.z > 0) velocity.z = 0;
      } else {
        position.z += overlapZ;
        if (velocity.z < 0) velocity.z = 0;
      }
    }
  }

  return { isGrounded };
}

export class LocomotionController {
  readonly velocity = new THREE.Vector3();
  isGrounded = true;
  isGrappling = false;
  latchedAnchor: GrappleAnchor | null = null;
  aimedAnchor: GrappleAnchor | null = null;

  private snapTurnReady = true;
  private readonly tetherLine: THREE.Mesh;
  private readonly leftAimMat: THREE.LineBasicMaterial;
  private readonly leftAimLaser: THREE.Line;
  private readonly speedLinesGroup = new THREE.Group();
  private readonly speedLineMaterials: THREE.MeshBasicMaterial[] = [];

  private readonly playerRadius = 0.42;
  private readonly playerHeight = 1.75;
  private readonly gravity = 19.5;
  private readonly moveSpeed = 7.8;

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    private readonly playerRig: THREE.Group,
    private readonly onLatch?: (anchor: GrappleAnchor) => void
  ) {
    // Glowing cyan Mag-Grapple tether beam
    const tetherGeo = new THREE.CylinderGeometry(0.032, 0.032, 1, 6);
    const tetherMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
    this.tetherLine = createInkedMesh(tetherGeo, tetherMat, 0.014, 'uniform');
    this.tetherLine.visible = false;
    this.tetherLine.frustumCulled = false;
    this.tetherLine.raycast = () => {};
    scene.add(this.tetherLine);

    // VR Left-Hand Mag-Grapple targeting ray
    this.leftAimMat = new THREE.LineBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.4
    });
    const aimGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(0, 0, -1)
    ]);
    this.leftAimLaser = new THREE.Line(aimGeo, this.leftAimMat);
    this.leftAimLaser.visible = false;
    this.leftAimLaser.frustumCulled = false;
    this.leftAimLaser.raycast = () => {};
    scene.add(this.leftAimLaser);

    // Peripheral radial speed-lines parented to camera
    this.speedLinesGroup.name = 'peripheral_speed_lines';
    const streakGeo = new THREE.PlaneGeometry(0.022, 0.38);
    const streakCount = 24;
    for (let i = 0; i < streakCount; i++) {
      const angle = (i / streakCount) * Math.PI * 2;
      const mat = new THREE.MeshBasicMaterial({
        color: i % 3 === 0 ? 0xffffff : 0x00f0ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      const streak = new THREE.Mesh(streakGeo, mat);
      const radius = 0.72 + (i % 2) * 0.08;
      streak.position.set(Math.cos(angle) * radius, Math.sin(angle) * radius, -0.92);
      streak.rotation.z = angle + Math.PI / 2;
      streak.raycast = () => {};
      this.speedLinesGroup.add(streak);
      this.speedLineMaterials.push(mat);
    }
    camera.add(this.speedLinesGroup);
  }

  reset(spawnPos = new THREE.Vector3(0, 0, 15.5)): void {
    this.playerRig.position.copy(spawnPos);
    this.playerRig.rotation.set(0, 0, 0);
    this.velocity.set(0, 0, 0);
    this.isGrounded = true;
    this.isGrappling = false;
    this.latchedAnchor = null;
    this.tetherLine.visible = false;
  }

  update(
    dt: number,
    elapsed: number,
    input: XRInputFrame,
    colliders: ReadonlyArray<WorldCollider>,
    anchors: ReadonlyArray<GrappleAnchor>,
    onGrappleTick?: () => void
  ): void {
    // 1. 45-degree VR Snap Turn
    if (input.isXRActive) {
      if (this.snapTurnReady && Math.abs(input.snapTurnX) > 0.65) {
        const dir = input.snapTurnX > 0 ? -1 : 1;
        this.playerRig.rotation.y += dir * (Math.PI / 4);
        this.snapTurnReady = false;
      } else if (Math.abs(input.snapTurnX) < 0.35) {
        this.snapTurnReady = true;
      }
    }

    // 2. Smooth planar movement relative to headset horizontal forward
    const forward = input.headWorldForward.clone();
    forward.y = 0;
    if (forward.lengthSq() < 0.0001) forward.set(0, 0, -1);
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();

    const wishMove = new THREE.Vector3()
      .addScaledVector(right, input.moveX)
      .addScaledVector(forward, -input.moveY);

    if (wishMove.lengthSq() > 1) wishMove.normalize();

    if (!this.isGrappling) {
      const accel = this.isGrounded ? 18 : 6.5;
      this.velocity.x = THREE.MathUtils.lerp(
        this.velocity.x,
        wishMove.x * this.moveSpeed,
        Math.min(1, dt * accel)
      );
      this.velocity.z = THREE.MathUtils.lerp(
        this.velocity.z,
        wishMove.z * this.moveSpeed,
        Math.min(1, dt * accel)
      );
    }

    // 3. Jump
    if (input.jumpPressed && this.isGrounded) {
      this.velocity.y = 8.4;
      this.isGrounded = false;
    }

    // 4. Aim target detection for Left-Hand Mag-Grapple
    const aimOrigin = input.isXRActive ? input.leftHandWorldPos : input.headWorldPos;
    const aimDir = input.isXRActive ? input.leftHandForward : input.headWorldForward;
    const match = findBestGrappleTarget(aimOrigin, aimDir, anchors, 29, 0.42);
    this.aimedAnchor = match?.anchor ?? null;

    // Highlight aimed lock ring
    for (const anchor of anchors) {
      if (!anchor.lockRing) continue;
      const mat = anchor.lockRing.material as THREE.MeshBasicMaterial;
      const isTarget = anchor === this.aimedAnchor || anchor === this.latchedAnchor;
      mat.opacity = isTarget ? 0.96 : 0.35;
      mat.color.setHex(isTarget ? 0xffb800 : 0x00f0ff);
    }

    // Update VR Left-Hand Grapple Aim Laser
    if (input.isXRActive && !this.isGrappling) {
      const endPt = this.aimedAnchor
        ? this.aimedAnchor.position
        : input.leftHandWorldPos.clone().addScaledVector(input.leftHandForward, 16);
      const posAttr = this.leftAimLaser.geometry.getAttribute('position') as THREE.BufferAttribute;
      posAttr.setXYZ(0, input.leftHandWorldPos.x, input.leftHandWorldPos.y, input.leftHandWorldPos.z);
      posAttr.setXYZ(1, endPt.x, endPt.y, endPt.z);
      posAttr.needsUpdate = true;
      this.leftAimMat.color.setHex(this.aimedAnchor ? 0xffb800 : 0x00f0ff);
      this.leftAimMat.opacity = this.aimedAnchor ? 0.92 : 0.32;
      this.leftAimLaser.visible = true;
    } else {
      this.leftAimLaser.visible = false;
    }

    // 5. Mag-Grapple Latch / Reel / Release
    if (input.leftTrigger) {
      if (!this.isGrappling && this.aimedAnchor) {
        this.isGrappling = true;
        this.latchedAnchor = this.aimedAnchor;
        this.isGrounded = false;
        this.onLatch?.(this.latchedAnchor);
      }

      if (this.isGrappling && this.latchedAnchor) {
        if (!this.latchedAnchor.active) {
          this.releaseGrapple();
        } else {
          const rigCenter = this.playerRig.position.clone().add(new THREE.Vector3(0, 1.2, 0));
          const dist = rigCenter.distanceTo(this.latchedAnchor.position);
          if (dist < 1.9) {
            // Reached rail: clean upward hop so player crests onto rooftop edge
            this.velocity.y = Math.max(this.velocity.y, 4.8);
            this.releaseGrapple();
          } else {
            const nextVel = computeGrappleLaunchVelocity(
              rigCenter,
              this.latchedAnchor.position,
              this.velocity
            );
            this.velocity.copy(nextVel);
            onGrappleTick?.();
            this.updateTetherVisual(input.leftHandWorldPos, this.latchedAnchor.position);
          }
        }
      }
    } else if (this.isGrappling) {
      // Release preserves momentum mid-air!
      this.releaseGrapple();
    }

    // 6. Gravity & Position Integration
    if (!this.isGrounded && !this.isGrappling) {
      this.velocity.y -= this.gravity * dt;
    }

    this.playerRig.position.addScaledVector(this.velocity, dt);

    // 7. AABB Collisions
    const res = resolveAABBCollisions(
      this.playerRig.position,
      this.velocity,
      this.playerRadius,
      this.playerHeight,
      colliders
    );
    this.isGrounded = res.isGrounded;

    // 8. Peripheral Speed-Lines animation
    const speed = this.velocity.length();
    const lineIntensity = THREE.MathUtils.clamp((speed - 10.0) / 14.0, 0, 1);
    for (let i = 0; i < this.speedLineMaterials.length; i++) {
      const flicker = 0.65 + 0.35 * Math.sin(elapsed * 26 + i * 1.9);
      this.speedLineMaterials[i].opacity = lineIntensity * 0.72 * flicker;
    }
    this.speedLinesGroup.rotation.z = elapsed * 0.9;
  }

  private releaseGrapple(): void {
    this.isGrappling = false;
    this.latchedAnchor = null;
    this.tetherLine.visible = false;
  }

  private updateTetherVisual(from: THREE.Vector3, to: THREE.Vector3): void {
    const delta = new THREE.Vector3().subVectors(to, from);
    const len = Math.max(delta.length(), 0.01);
    this.tetherLine.visible = true;
    this.tetherLine.position.copy(from).add(to).multiplyScalar(0.5);
    this.tetherLine.scale.set(1, len, 1);
    this.tetherLine.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  }
}
