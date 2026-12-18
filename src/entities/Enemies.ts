import * as THREE from 'three';
import {
  ComicPopupManager,
  createGlowSprite,
  createInkedMesh,
  createToonMaterial
} from '../graphics/ToonOutline';
import { SynthAudio } from '../audio/SynthAudio';
import { GrappleAnchor, PylonPlacement } from '../world/SumpBlock';

export type EnemyKind = 'drone' | 'turret' | 'pylon' | 'node';

export interface DamageableTarget {
  id: string;
  kind: EnemyKind;
  alive: boolean;
  hp: number;
  maxHp: number;
  hitRadius: number;
  mesh: THREE.Object3D;
  getWorldCenter: (out: THREE.Vector3) => THREE.Vector3;
}

export interface DroneEntity extends DamageableTarget {
  kind: 'drone';
  homePos: THREE.Vector3;
  phaseOffset: number;
  stunTimer: number;
  fireCooldown: number;
  telegraphTimer: number;
  hitStopTimer: number;
  punchScale: number;
  laserLine: THREE.Line;
  grappleAnchor: GrappleAnchor;
  ringMesh: THREE.Mesh;
}

export interface TurretEntity extends DamageableTarget {
  kind: 'turret';
  headGroup: THREE.Group;
  fireCooldown: number;
  telegraphTimer: number;
  burstRemaining: number;
  burstDelay: number;
  hitStopTimer: number;
  punchScale: number;
  laserLine: THREE.Line;
}

export interface PylonEntity extends DamageableTarget {
  kind: 'pylon';
  conduitGroup: THREE.Group;
  coreMesh: THREE.Mesh;
  hitStopTimer: number;
  punchScale: number;
}

export interface SignalNodeEntity extends DamageableTarget {
  kind: 'node';
  barrierActive: boolean;
  barrierMesh: THREE.Mesh;
  coreMesh: THREE.Mesh;
  hitStopTimer: number;
  punchScale: number;
}

export interface PlasmaBolt {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  shooterPos: THREE.Vector3;
  reflected: boolean;
  damage: number;
  life: number;
  active: boolean;
}

export interface EnemyEventCallbacks {
  onDroneKilled: (pos: THREE.Vector3, viaParry: boolean) => void;
  onTurretKilled: (pos: THREE.Vector3) => void;
  onPylonDestroyed: (pos: THREE.Vector3) => void;
  onSignalNodeDestroyed: (pos: THREE.Vector3) => void;
  onPlayerHit: (damage: number) => void;
  onSparkBurst: (pos: THREE.Vector3, colorHex: number, count: number) => void;
}

export class EnemyManager {
  readonly root = new THREE.Group();
  readonly drones: DroneEntity[] = [];
  readonly turrets: TurretEntity[] = [];
  readonly pylons: PylonEntity[] = [];
  readonly bolts: PlasmaBolt[] = [];
  signalNode: SignalNodeEntity | null = null;

  private readonly droneGeo = new THREE.OctahedronGeometry(0.55, 0);
  private readonly droneRingGeo = new THREE.TorusGeometry(0.76, 0.055, 6, 12);
  private readonly droneMat = createToonMaterial({ color: 0x262f4a });
  private readonly droneStunMat = createToonMaterial({
    color: 0x00f0ff,
    emissive: 0x0088aa,
    emissiveIntensity: 0.9
  });
  private readonly magentaNeonMat = new THREE.MeshBasicMaterial({ color: 0xff2288 });
  private readonly cyanNeonMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
  private readonly amberNeonMat = new THREE.MeshBasicMaterial({ color: 0xffb800 });

  private readonly boltGeo = new THREE.SphereGeometry(0.22, 8, 8);
  private readonly enemyBoltMat = new THREE.MeshBasicMaterial({ color: 0xff2288 });

  private readonly telegraphMat = new THREE.LineBasicMaterial({
    color: 0xff2288,
    transparent: true,
    opacity: 0.85
  });

  private entityCounter = 0;

  constructor(
    scene: THREE.Scene,
    private readonly popups: ComicPopupManager,
    private readonly audio: SynthAudio,
    private readonly dynamicGrappleAnchors: GrappleAnchor[],
    private readonly callbacks: EnemyEventCallbacks
  ) {
    this.root.name = 'enemy_manager';
    scene.add(this.root);

    // Pre-allocate plasma bolt pool
    for (let i = 0; i < 36; i++) {
      const mesh = createInkedMesh(this.boltGeo, this.enemyBoltMat, 0.04, 'uniform');
      mesh.visible = false;
      mesh.raycast = () => {};
      const glow = createGlowSprite(0xff2288, 1.1, 0.65);
      mesh.add(glow);
      this.root.add(mesh);

      this.bolts.push({
        mesh,
        velocity: new THREE.Vector3(),
        shooterPos: new THREE.Vector3(),
        reflected: false,
        damage: 12,
        life: 0,
        active: false
      });
    }
  }

  clearAll(): void {
    for (const d of this.drones) {
      this.root.remove(d.mesh);
      this.root.remove(d.laserLine);
      const idx = this.dynamicGrappleAnchors.indexOf(d.grappleAnchor);
      if (idx >= 0) this.dynamicGrappleAnchors.splice(idx, 1);
    }
    this.drones.length = 0;

    for (const t of this.turrets) {
      this.root.remove(t.mesh);
      this.root.remove(t.laserLine);
    }
    this.turrets.length = 0;

    for (const p of this.pylons) {
      this.root.remove(p.mesh);
      p.conduitGroup.visible = true;
    }
    this.pylons.length = 0;

    if (this.signalNode) {
      this.root.remove(this.signalNode.mesh);
      this.signalNode = null;
    }

    for (const b of this.bolts) {
      b.active = false;
      b.mesh.visible = false;
    }
  }

  setupCampaign(
    pylonPlacements: PylonPlacement[],
    signalNodePos: THREE.Vector3,
    dronePoints: THREE.Vector3[],
    turretPlacements: Array<{ position: THREE.Vector3; yaw: number }>
  ): void {
    this.clearAll();

    for (const p of pylonPlacements) {
      p.conduitGroup.visible = true;
      this.spawnPylon(p);
    }

    this.spawnSignalNode(signalNodePos);

    for (let i = 0; i < Math.min(5, dronePoints.length); i++) {
      this.spawnDrone(dronePoints[i], i * 1.3);
    }

    for (const tp of turretPlacements) {
      this.spawnTurret(tp.position, tp.yaw);
    }
  }

  spawnEndlessWave(
    wave: number,
    dronePoints: THREE.Vector3[],
    turretPlacements: Array<{ position: THREE.Vector3; yaw: number }>
  ): void {
    // Keep existing live structures clear and spawn escalating drone/turret wave
    const droneCount = Math.min(4 + wave * 2, 12);
    for (let i = 0; i < droneCount; i++) {
      const base = dronePoints[i % dronePoints.length].clone();
      base.x += ((i % 3) - 1) * 2.4;
      base.y += Math.floor(i / dronePoints.length) * 2.2;
      this.spawnDrone(base, i * 0.9);
    }

    if (this.turrets.filter((t) => t.alive).length < 2 + Math.floor(wave / 2)) {
      for (const tp of turretPlacements) {
        this.spawnTurret(tp.position, tp.yaw);
      }
    }
  }

  private spawnPylon(placement: PylonPlacement): void {
    const group = new THREE.Group();
    group.position.copy(placement.position);

    const baseGeo = new THREE.CylinderGeometry(0.65, 0.85, 2.6, 6);
    const body = createInkedMesh(
      baseGeo,
      createToonMaterial({ color: 0x20273c }),
      0.055,
      'uniform'
    );
    body.position.y = 1.3;
    group.add(body);

    const coreGeo = new THREE.OctahedronGeometry(0.52, 0);
    const coreMesh = createInkedMesh(coreGeo, this.magentaNeonMat, 0.04, 'uniform');
    coreMesh.position.y = 2.55;
    coreMesh.add(createGlowSprite(0xff2288, 2.6, 0.85));
    group.add(coreMesh);

    this.root.add(group);

    this.pylons.push({
      id: placement.id,
      kind: 'pylon',
      alive: true,
      hp: 110,
      maxHp: 110,
      hitRadius: 1.15,
      mesh: group,
      conduitGroup: placement.conduitGroup,
      coreMesh,
      hitStopTimer: 0,
      punchScale: 1,
      getWorldCenter: (out) => out.copy(group.position).add(new THREE.Vector3(0, 1.8, 0))
    });
  }

  private spawnSignalNode(pos: THREE.Vector3): void {
    const group = new THREE.Group();
    group.position.copy(pos);

    const coreGeo = new THREE.OctahedronGeometry(1.45, 0);
    const coreMesh = createInkedMesh(coreGeo, this.magentaNeonMat, 0.06, 'uniform');
    coreMesh.add(createGlowSprite(0xff2288, 4.4, 0.9));
    group.add(coreMesh);

    const barrierGeo = new THREE.IcosahedronGeometry(2.45, 1);
    const barrierMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      wireframe: true,
      transparent: true,
      opacity: 0.72
    });
    const barrierMesh = new THREE.Mesh(barrierGeo, barrierMat);
    barrierMesh.raycast = () => {};
    group.add(barrierMesh);

    this.root.add(group);

    this.signalNode = {
      id: 'vexcorp_signal_node',
      kind: 'node',
      alive: true,
      hp: 240,
      maxHp: 240,
      hitRadius: 2.1,
      mesh: group,
      barrierActive: true,
      barrierMesh,
      coreMesh,
      hitStopTimer: 0,
      punchScale: 1,
      getWorldCenter: (out) => out.copy(group.position)
    };
  }

  spawnDrone(homePos: THREE.Vector3, phaseOffset = 0): DroneEntity {
    const id = `drone_${++this.entityCounter}`;
    const group = new THREE.Group();
    group.position.copy(homePos);

    const hull = createInkedMesh(this.droneGeo, this.droneMat, 0.045, 'uniform');
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), this.magentaNeonMat);
    eye.position.set(0, 0, 0.48);
    eye.add(createGlowSprite(0xff2288, 0.95, 0.8));

    const ringMesh = createInkedMesh(this.droneRingGeo, this.cyanNeonMat, 0.025, 'uniform');
    ringMesh.rotation.x = Math.PI / 2;

    // Lock-on ring used when stunned & grappleable
    const lockRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.95, 0.05, 6, 4),
      new THREE.MeshBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    lockRing.raycast = () => {};

    group.add(hull, eye, ringMesh, lockRing);
    this.root.add(group);

    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(0, 0, 1)
    ]);
    const laserLine = new THREE.Line(lineGeo, this.telegraphMat);
    laserLine.visible = false;
    laserLine.frustumCulled = false;
    this.root.add(laserLine);

    const grappleAnchor: GrappleAnchor = {
      id: `${id}_anchor`,
      position: group.position.clone(),
      kind: 'drone',
      radius: 1.35,
      active: false, // Becomes grappleable when STUNNED
      lockRing
    };
    this.dynamicGrappleAnchors.push(grappleAnchor);

    const drone: DroneEntity = {
      id,
      kind: 'drone',
      alive: true,
      hp: 75,
      maxHp: 75,
      hitRadius: 0.9,
      mesh: group,
      homePos: homePos.clone(),
      phaseOffset,
      stunTimer: 0,
      fireCooldown: 2.0 + Math.random() * 2.2,
      telegraphTimer: 0,
      hitStopTimer: 0,
      punchScale: 1,
      laserLine,
      grappleAnchor,
      ringMesh,
      getWorldCenter: (out) => out.copy(group.position)
    };

    this.drones.push(drone);
    return drone;
  }

  private spawnTurret(pos: THREE.Vector3, yaw: number): TurretEntity {
    const id = `turret_${++this.entityCounter}`;
    const group = new THREE.Group();
    group.position.copy(pos);

    const base = createInkedMesh(
      new THREE.CylinderGeometry(0.42, 0.72, 1.0, 6),
      createToonMaterial({ color: 0x22293e }),
      0.045,
      'uniform'
    );
    base.position.y = 0.5;

    const headGroup = new THREE.Group();
    headGroup.position.y = 1.25;
    headGroup.rotation.y = yaw;

    const headBox = createInkedMesh(
      new THREE.BoxGeometry(0.75, 0.52, 0.95),
      createToonMaterial({ color: 0x3b2638 }),
      0.04
    );
    const barrel = createInkedMesh(
      new THREE.CylinderGeometry(0.11, 0.14, 0.95, 8),
      this.amberNeonMat,
      0.025,
      'uniform'
    );
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0, 0.65);

    headGroup.add(headBox, barrel);
    group.add(base, headGroup);
    this.root.add(group);

    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(0, 0, 1)
    ]);
    const laserLine = new THREE.Line(lineGeo, this.telegraphMat);
    laserLine.visible = false;
    laserLine.frustumCulled = false;
    this.root.add(laserLine);

    const turret: TurretEntity = {
      id,
      kind: 'turret',
      alive: true,
      hp: 105,
      maxHp: 105,
      hitRadius: 1.0,
      mesh: group,
      headGroup,
      fireCooldown: 2.6 + Math.random() * 1.6,
      telegraphTimer: 0,
      burstRemaining: 0,
      burstDelay: 0,
      hitStopTimer: 0,
      punchScale: 1,
      laserLine,
      getWorldCenter: (out) => out.copy(group.position).add(new THREE.Vector3(0, 1.2, 0))
    };

    this.turrets.push(turret);
    return turret;
  }

  getAllTargets(): DamageableTarget[] {
    const out: DamageableTarget[] = [];
    for (const d of this.drones) if (d.alive) out.push(d);
    for (const t of this.turrets) if (t.alive) out.push(t);
    for (const p of this.pylons) if (p.alive) out.push(p);
    if (this.signalNode && this.signalNode.alive) out.push(this.signalNode);
    return out;
  }

  dropSignalBarrier(): void {
    if (!this.signalNode) return;
    this.signalNode.barrierActive = false;
    this.signalNode.barrierMesh.visible = false;
    const center = new THREE.Vector3();
    this.signalNode.getWorldCenter(center);
    this.popups.spawn('BREACH!', center, 2.2);
    this.callbacks.onSparkBurst(center, 0x00f0ff, 26);
  }

  shockNearbyDrones(center: THREE.Vector3, radius: number, damage: number): void {
    const tmp = new THREE.Vector3();
    for (const d of this.drones) {
      if (!d.alive) continue;
      d.getWorldCenter(tmp);
      if (tmp.distanceTo(center) <= radius) {
        this.applyDamage(d, damage, tmp, 'chain');
      }
    }
  }

  applyDamage(
    target: DamageableTarget,
    amount: number,
    hitPos: THREE.Vector3,
    source: 'rail' | 'cleaver' | 'parry' | 'chain'
  ): void {
    if (!target.alive) return;

    if (target.kind === 'node') {
      const node = target as SignalNodeEntity;
      if (node.barrierActive) {
        this.popups.spawn('ZAP!', hitPos, 1.3);
        this.callbacks.onSparkBurst(hitPos, 0x00f0ff, 10);
        return;
      }
    }

    target.hp -= amount;

    if (target.kind === 'drone') {
      const d = target as DroneEntity;
      d.hitStopTimer = 0.05;
      d.punchScale = 1.28;
      // Stun drone if non-lethal heavy hit or cleaver/chain strike
      if (d.hp > 0 && (source === 'cleaver' || source === 'chain' || d.hp <= d.maxHp * 0.6)) {
        if (d.stunTimer <= 0) {
          this.popups.spawn('STUN!', hitPos, 1.4);
        }
        d.stunTimer = 2.6;
        d.telegraphTimer = 0;
        d.laserLine.visible = false;
      }
    } else if (target.kind === 'turret') {
      const t = target as TurretEntity;
      t.hitStopTimer = 0.048;
      t.punchScale = 1.22;
    } else if (target.kind === 'pylon') {
      const p = target as PylonEntity;
      p.hitStopTimer = 0.05;
      p.punchScale = 1.18;
    } else if (target.kind === 'node') {
      const n = target as SignalNodeEntity;
      n.hitStopTimer = 0.05;
      n.punchScale = 1.22;
    }

    this.callbacks.onSparkBurst(hitPos, source === 'cleaver' ? 0xff2288 : 0x00f0ff, 12);

    if (source === 'cleaver') {
      this.popups.spawn('SLASH!', hitPos, 1.65);
    } else if (source === 'parry') {
      this.popups.spawn('KRAK!', hitPos, 1.7);
    } else if (source === 'chain') {
      this.popups.spawn('ZAP!', hitPos, 1.5);
    } else {
      this.popups.spawn('KRAK!', hitPos, 1.25);
    }

    if (target.hp <= 0) {
      target.alive = false;
      const center = new THREE.Vector3();
      target.getWorldCenter(center);

      if (target.kind === 'drone') {
        const d = target as DroneEntity;
        d.mesh.visible = false;
        d.laserLine.visible = false;
        d.grappleAnchor.active = false;
        this.audio.playDroneExplode();
        this.callbacks.onSparkBurst(center, 0xffb800, 22);
        this.popups.spawn('SHATTER!', center, 1.85);
        this.callbacks.onDroneKilled(center, source === 'parry');
      } else if (target.kind === 'turret') {
        const t = target as TurretEntity;
        t.mesh.visible = false;
        t.laserLine.visible = false;
        this.audio.playDroneExplode();
        this.callbacks.onSparkBurst(center, 0xffb800, 24);
        this.popups.spawn('SHATTER!', center, 1.9);
        this.callbacks.onTurretKilled(center);
      } else if (target.kind === 'pylon') {
        const p = target as PylonEntity;
        p.mesh.visible = false;
        p.conduitGroup.visible = false;
        this.audio.playDroneExplode();
        this.callbacks.onSparkBurst(center, 0xff2288, 30);
        this.popups.spawn('BREACH!', center, 2.1);
        this.callbacks.onPylonDestroyed(center);
      } else if (target.kind === 'node') {
        target.mesh.visible = false;
        this.audio.playNodeShatter();
        this.callbacks.onSparkBurst(center, 0xff2288, 45);
        this.popups.spawn('SHATTER!', center, 2.6);
        this.callbacks.onSignalNodeDestroyed(center);
      }
    }
  }

  private firePlasmaBolt(origin: THREE.Vector3, targetPos: THREE.Vector3, speed: number): void {
    const slot = this.bolts.find((b) => !b.active);
    if (!slot) return;

    const dir = new THREE.Vector3().subVectors(targetPos, origin).normalize();
    slot.active = true;
    slot.reflected = false;
    slot.damage = 11;
    slot.life = 4.0;
    slot.shooterPos.copy(origin);
    slot.velocity.copy(dir).multiplyScalar(speed);
    slot.mesh.position.copy(origin);
    slot.mesh.material = this.enemyBoltMat;
    slot.mesh.visible = true;
    this.audio.playEnemyFire();
  }

  update(dt: number, elapsed: number, playerHeadPos: THREE.Vector3, combatActive: boolean): void {
    // 1. Update Pylons
    for (const p of this.pylons) {
      if (!p.alive) continue;
      if (p.hitStopTimer > 0) {
        p.hitStopTimer -= dt;
      } else {
        p.coreMesh.rotation.y += dt * 2.2;
        p.coreMesh.position.y = 2.55 + Math.sin(elapsed * 3.5) * 0.14;
      }
      p.punchScale = THREE.MathUtils.lerp(p.punchScale, 1, Math.min(1, dt * 16));
      p.mesh.scale.setScalar(p.punchScale);
    }

    // 2. Update Central Signal Node
    if (this.signalNode && this.signalNode.alive) {
      const n = this.signalNode;
      if (n.hitStopTimer > 0) {
        n.hitStopTimer -= dt;
      } else {
        n.coreMesh.rotation.y += dt * 1.4;
        n.coreMesh.rotation.x += dt * 0.7;
        n.barrierMesh.rotation.y -= dt * 0.6;
      }
      n.punchScale = THREE.MathUtils.lerp(n.punchScale, 1, Math.min(1, dt * 16));
      n.mesh.scale.setScalar(n.punchScale);
    }

    // 3. Update Patrol Drones
    for (const d of this.drones) {
      if (!d.alive) continue;
      d.punchScale = THREE.MathUtils.lerp(d.punchScale, 1, Math.min(1, dt * 16));
      d.mesh.scale.setScalar(d.punchScale);

      if (d.hitStopTimer > 0) {
        d.hitStopTimer -= dt;
        continue;
      }

      if (d.stunTimer > 0) {
        d.stunTimer -= dt;
        d.grappleAnchor.active = true;
        d.grappleAnchor.position.copy(d.mesh.position);
        d.mesh.rotation.z = Math.sin(elapsed * 22) * 0.45;
        const hull = d.mesh.children[0] as THREE.Mesh;
        hull.material = this.droneStunMat;
        if (d.grappleAnchor.lockRing) {
          (d.grappleAnchor.lockRing.material as THREE.MeshBasicMaterial).opacity = 0.85;
          d.grappleAnchor.lockRing.rotation.z += dt * 4;
        }
        continue;
      } else {
        d.grappleAnchor.active = false;
        d.mesh.rotation.z = 0;
        const hull = d.mesh.children[0] as THREE.Mesh;
        hull.material = this.droneMat;
        if (d.grappleAnchor.lockRing) {
          (d.grappleAnchor.lockRing.material as THREE.MeshBasicMaterial).opacity = 0;
        }
      }

      // Hover figure-8 patrol
      d.mesh.position.x = d.homePos.x + Math.sin(elapsed * 1.1 + d.phaseOffset) * 2.6;
      d.mesh.position.y = d.homePos.y + Math.sin(elapsed * 2.2 + d.phaseOffset) * 0.55;
      d.mesh.position.z = d.homePos.z + Math.cos(elapsed * 0.85 + d.phaseOffset) * 2.2;
      d.ringMesh.rotation.z += dt * 2.8;
      d.mesh.lookAt(playerHeadPos);

      if (!combatActive) {
        d.laserLine.visible = false;
        continue;
      }

      const dist = d.mesh.position.distanceTo(playerHeadPos);
      if (dist < 32) {
        if (d.telegraphTimer > 0) {
          d.telegraphTimer -= dt;
          const posAttr = d.laserLine.geometry.getAttribute('position') as THREE.BufferAttribute;
          posAttr.setXYZ(0, d.mesh.position.x, d.mesh.position.y, d.mesh.position.z);
          posAttr.setXYZ(1, playerHeadPos.x, playerHeadPos.y - 0.15, playerHeadPos.z);
          posAttr.needsUpdate = true;
          d.laserLine.visible = Math.floor(d.telegraphTimer * 24) % 2 === 0;

          if (d.telegraphTimer <= 0) {
            d.laserLine.visible = false;
            this.firePlasmaBolt(d.mesh.position, playerHeadPos, 15.5);
            d.fireCooldown = 2.6 + Math.random() * 1.8;
          }
        } else {
          d.fireCooldown -= dt;
          if (d.fireCooldown <= 0) {
            d.telegraphTimer = 0.85;
          }
        }
      } else {
        d.laserLine.visible = false;
      }
    }

    // 4. Update Auto-Turrets
    for (const t of this.turrets) {
      if (!t.alive) continue;
      t.punchScale = THREE.MathUtils.lerp(t.punchScale, 1, Math.min(1, dt * 16));
      t.mesh.scale.setScalar(t.punchScale);

      if (t.hitStopTimer > 0) {
        t.hitStopTimer -= dt;
        continue;
      }

      if (!combatActive) {
        t.laserLine.visible = false;
        continue;
      }

      const muzzlePos = new THREE.Vector3();
      t.getWorldCenter(muzzlePos);
      const dist = muzzlePos.distanceTo(playerHeadPos);
      if (dist < 34) {
        const targetDir = new THREE.Vector3().subVectors(playerHeadPos, muzzlePos);
        const yaw = Math.atan2(targetDir.x, targetDir.z);
        t.headGroup.rotation.y = yaw;

        if (t.burstRemaining > 0) {
          t.burstDelay -= dt;
          if (t.burstDelay <= 0) {
            this.firePlasmaBolt(muzzlePos, playerHeadPos, 17.0);
            t.burstRemaining--;
            t.burstDelay = 0.24;
          }
        } else if (t.telegraphTimer > 0) {
          t.telegraphTimer -= dt;
          const posAttr = t.laserLine.geometry.getAttribute('position') as THREE.BufferAttribute;
          posAttr.setXYZ(0, muzzlePos.x, muzzlePos.y, muzzlePos.z);
          posAttr.setXYZ(1, playerHeadPos.x, playerHeadPos.y - 0.15, playerHeadPos.z);
          posAttr.needsUpdate = true;
          t.laserLine.visible = true;

          if (t.telegraphTimer <= 0) {
            t.laserLine.visible = false;
            t.burstRemaining = 2;
            t.burstDelay = 0;
            t.fireCooldown = 3.2 + Math.random() * 1.4;
          }
        } else {
          t.fireCooldown -= dt;
          if (t.fireCooldown <= 0) {
            t.telegraphTimer = 0.9;
          }
        }
      } else {
        t.laserLine.visible = false;
      }
    }

    // 5. Update Active Plasma Bolts
    const tmpCenter = new THREE.Vector3();
    for (const b of this.bolts) {
      if (!b.active) continue;
      b.life -= dt;
      if (b.life <= 0) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }

      b.mesh.position.addScaledVector(b.velocity, dt);

      if (!b.reflected) {
        if (b.mesh.position.distanceTo(playerHeadPos) < 0.72) {
          b.active = false;
          b.mesh.visible = false;
          this.audio.playPlayerHit();
          this.callbacks.onPlayerHit(b.damage);
        }
      } else {
        // Reflected bolt damages enemies!
        for (const target of this.getAllTargets()) {
          target.getWorldCenter(tmpCenter);
          if (b.mesh.position.distanceTo(tmpCenter) <= target.hitRadius + 0.45) {
            b.active = false;
            b.mesh.visible = false;
            this.applyDamage(target, b.damage, b.mesh.position, 'parry');
            break;
          }
        }
      }
    }
  }
}
