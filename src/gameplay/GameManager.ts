import * as THREE from 'three';
import { createInkedMesh } from '../graphics/ToonOutline';
import { RipperMode } from '../mechanics/Combat';

export type GamePhase =
  | 'title'
  | 'campaign_pylons'
  | 'campaign_node'
  | 'victory'
  | 'endless'
  | 'game_over';

export type OverclockBuff = 'chain_grapple' | 'double_parry' | 'rapid_rail';

const ALL_OVERCLOCKS: OverclockBuff[] = ['chain_grapple', 'double_parry', 'rapid_rail'];

export function overclockLabel(buff: OverclockBuff): string {
  switch (buff) {
    case 'chain_grapple':
      return 'CHAIN-LIGHTNING GRAPPLE';
    case 'double_parry':
      return 'DOUBLE PARRY DMG';
    case 'rapid_rail':
      return 'RAPID RAIL';
  }
}

/**
 * Pure unit-testable state machine for WIREJACK: SECTOR 9 campaign & Endless Blackout Protocol.
 */
export class CampaignState {
  phase: GamePhase = 'title';
  integrity = 100;
  pylonsRemaining = 3;
  score = 0;
  scoreMultiplier = 1.0;
  endlessWave = 0;
  parries = 0;
  kills = 0;
  elapsedTime = 0;
  readonly overclocks = new Set<OverclockBuff>();

  startCampaign(): void {
    this.phase = 'campaign_pylons';
    this.integrity = 100;
    this.pylonsRemaining = 3;
    this.score = 0;
    this.scoreMultiplier = 1.0;
    this.endlessWave = 0;
    this.parries = 0;
    this.kills = 0;
    this.elapsedTime = 0;
    this.overclocks.clear();
  }

  onPylonDestroyed(): { shieldDropped: boolean } {
    if (this.phase !== 'campaign_pylons') {
      return { shieldDropped: false };
    }
    this.pylonsRemaining = Math.max(0, this.pylonsRemaining - 1);
    this.addScore(350);
    this.restoreIntegrity(14);

    if (this.pylonsRemaining === 0) {
      this.phase = 'campaign_node';
      return { shieldDropped: true };
    }
    return { shieldDropped: false };
  }

  onSignalNodeDestroyed(): boolean {
    if (this.phase !== 'campaign_node') {
      return false;
    }
    this.addScore(1200);
    this.phase = 'victory';
    return true;
  }

  launchBlackoutProtocol(randomRoll = Math.random()): OverclockBuff {
    this.phase = 'endless';
    this.endlessWave = 1;
    this.scoreMultiplier = 1.5;
    this.restoreIntegrity(45);
    return this.grantRandomOverclock(randomRoll);
  }

  advanceEndlessWave(randomRoll = Math.random()): OverclockBuff | null {
    if (this.phase !== 'endless') return null;
    this.endlessWave += 1;
    this.scoreMultiplier = Number((1.0 + this.endlessWave * 0.5).toFixed(1));
    this.restoreIntegrity(18);
    return this.grantRandomOverclock(randomRoll);
  }

  private grantRandomOverclock(randomRoll: number): OverclockBuff {
    const missing = ALL_OVERCLOCKS.filter((b) => !this.overclocks.has(b));
    const pool = missing.length > 0 ? missing : ALL_OVERCLOCKS;
    const clamped = Math.min(0.9999, Math.max(0, randomRoll));
    const chosen = pool[Math.floor(clamped * pool.length)];
    this.overclocks.add(chosen);
    return chosen;
  }

  addScore(basePoints: number): void {
    this.score += Math.round(basePoints * this.scoreMultiplier);
  }

  recordParry(): void {
    this.parries += 1;
    this.addScore(150);
    this.restoreIntegrity(5);
  }

  recordKill(): void {
    this.kills += 1;
    this.addScore(200);
    this.restoreIntegrity(6);
  }

  damageIntegrity(amount: number): void {
    if (
      this.phase !== 'campaign_pylons' &&
      this.phase !== 'campaign_node' &&
      this.phase !== 'endless'
    ) {
      return;
    }
    this.integrity = Math.max(0, this.integrity - amount);
    if (this.integrity <= 0) {
      this.phase = 'game_over';
    }
  }

  restoreIntegrity(amount: number): void {
    this.integrity = Math.min(100, this.integrity + amount);
  }

  tick(dt: number): void {
    if (
      this.phase !== 'campaign_pylons' &&
      this.phase !== 'campaign_node' &&
      this.phase !== 'endless'
    ) {
      return;
    }
    this.elapsedTime += dt;
    // Gentle neural integrity drain (~6 minutes total without kills/pylon restores)
    this.damageIntegrity(dt * 0.28);
  }
}

interface HudDomRefs {
  integrityVal: HTMLElement | null;
  integrityBar: HTMLElement | null;
  weapon: HTMLElement | null;
  pylons: HTMLElement | null;
  score: HTMLElement | null;
  phase: HTMLElement | null;
  objective: HTMLElement | null;
  overclocks: HTMLElement | null;
  reticleGrapple: HTMLElement | null;
  reticleShield: HTMLElement | null;
  banner: HTMLElement | null;
  bannerTitle: HTMLElement | null;
  bannerSub: HTMLElement | null;
  bannerActions: HTMLElement | null;
}

export class GameManager {
  readonly state = new CampaignState();
  readonly wristHudMesh: THREE.Mesh;
  readonly victoryPanelMesh: THREE.Mesh;

  private readonly wristCanvas: HTMLCanvasElement;
  private readonly wristCtx: CanvasRenderingContext2D;
  private readonly wristTex: THREE.CanvasTexture;

  private readonly victoryCanvas: HTMLCanvasElement;
  private readonly victoryCtx: CanvasRenderingContext2D;
  private readonly victoryTex: THREE.CanvasTexture;

  private readonly dom: HudDomRefs;
  private wristRedrawTimer = 0;
  private transientBannerTimer = 0;
  private transientTitle = '';
  private transientSub = '';

  constructor(scene: THREE.Scene) {
    // 1. Left-Wrist Diegetic 3D HUD
    this.wristCanvas = document.createElement('canvas');
    this.wristCanvas.width = 512;
    this.wristCanvas.height = 256;
    this.wristCtx = this.wristCanvas.getContext('2d')!;
    this.wristTex = new THREE.CanvasTexture(this.wristCanvas);
    this.wristTex.colorSpace = THREE.SRGBColorSpace;

    const wristMat = new THREE.MeshBasicMaterial({
      map: this.wristTex,
      transparent: true,
      opacity: 0.96
    });
    this.wristHudMesh = createInkedMesh(new THREE.PlaneGeometry(0.21, 0.105), wristMat, 0.008);
    this.wristHudMesh.name = 'left_wrist_hud';
    this.wristHudMesh.position.set(0.02, 0.068, 0.02);
    this.wristHudMesh.rotation.set(-0.95, 0.25, 0.1);
    this.wristHudMesh.raycast = () => {};

    // 2. Floating 3D Holographic Victory Panel (in-world for VR + Desktop)
    this.victoryCanvas = document.createElement('canvas');
    this.victoryCanvas.width = 768;
    this.victoryCanvas.height = 440;
    this.victoryCtx = this.victoryCanvas.getContext('2d')!;
    this.victoryTex = new THREE.CanvasTexture(this.victoryCanvas);
    this.victoryTex.colorSpace = THREE.SRGBColorSpace;

    this.victoryPanelMesh = createInkedMesh(
      new THREE.PlaneGeometry(2.6, 1.48),
      new THREE.MeshBasicMaterial({ map: this.victoryTex, side: THREE.DoubleSide }),
      0.04
    );
    this.victoryPanelMesh.name = 'victory_holo_panel';
    this.victoryPanelMesh.visible = false;
    scene.add(this.victoryPanelMesh);

    this.dom = {
      integrityVal: document.getElementById('hud-integrity-val'),
      integrityBar: document.getElementById('hud-integrity-bar'),
      weapon: document.getElementById('hud-weapon'),
      pylons: document.getElementById('hud-pylons'),
      score: document.getElementById('hud-score'),
      phase: document.getElementById('hud-phase'),
      objective: document.getElementById('hud-objective'),
      overclocks: document.getElementById('hud-overclocks'),
      reticleGrapple: document.getElementById('reticle-grapple'),
      reticleShield: document.getElementById('reticle-shield-ind'),
      banner: document.getElementById('hud-banner'),
      bannerTitle: document.getElementById('hud-banner-title'),
      bannerSub: document.getElementById('hud-banner-sub'),
      bannerActions: document.getElementById('hud-banner-actions')
    };

    this.redrawWristHud('pistol');
  }

  showBanner(title: string, sub: string, duration = 3.2): void {
    this.transientTitle = title;
    this.transientSub = sub;
    this.transientBannerTimer = duration;
  }

  setWristHudPlacement(inVR: boolean): void {
    if (inVR) {
      this.wristHudMesh.position.set(0.055, 0.068, 0.075);
      this.wristHudMesh.rotation.set(-0.56, 0.48, 0.18);
    } else {
      this.wristHudMesh.position.set(0.02, 0.068, 0.02);
      this.wristHudMesh.rotation.set(-0.95, 0.25, 0.1);
    }
  }

  placeHoloPanelInFrontOf(
    playerPos: THREE.Vector3,
    forward: THREE.Vector3,
    kind: 'victory' | 'game_over' = 'victory'
  ): void {
    const flatFwd = forward.clone();
    flatFwd.y = 0;
    if (flatFwd.lengthSq() < 0.001) flatFwd.set(0, 0, -1);
    flatFwd.normalize();

    this.victoryPanelMesh.position.copy(playerPos).addScaledVector(flatFwd, 2.8);
    this.victoryPanelMesh.position.y = playerPos.y + 1.48;
    this.victoryPanelMesh.lookAt(playerPos.x, playerPos.y + 1.48, playerPos.z);
    this.victoryPanelMesh.visible = true;
    this.redrawHoloPanel(kind);
  }

  placeVictoryPanelInFrontOf(playerPos: THREE.Vector3, forward: THREE.Vector3): void {
    this.placeHoloPanelInFrontOf(playerPos, forward, 'victory');
  }

  hideVictoryPanel(): void {
    this.victoryPanelMesh.visible = false;
  }

  update(
    dt: number,
    weaponMode: RipperMode,
    grappleLocked: boolean,
    shieldActive: boolean
  ): void {
    this.state.tick(dt);
    this.transientBannerTimer = Math.max(0, this.transientBannerTimer - dt);
    this.wristRedrawTimer -= dt;

    if (this.wristRedrawTimer <= 0) {
      this.wristRedrawTimer = 0.1;
      this.redrawWristHud(weaponMode);
    }

    this.syncDesktopHud(weaponMode, grappleLocked, shieldActive);
  }

  private redrawWristHud(weaponMode: RipperMode): void {
    const ctx = this.wristCtx;
    const w = this.wristCanvas.width;
    const h = this.wristCanvas.height;

    ctx.fillStyle = '#090b16';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#00f0ff';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, w - 16, h - 16);

    const pct = Math.ceil(this.state.integrity);
    const barColor = pct > 55 ? '#00f0ff' : pct > 25 ? '#ffb800' : '#ff2288';

    ctx.fillStyle = '#9aa6c8';
    ctx.font = '700 20px ui-monospace, monospace';
    ctx.fillText('NEURAL INTEGRITY', 26, 40);

    ctx.fillStyle = barColor;
    ctx.textAlign = 'right';
    ctx.font = '800 28px ui-monospace, monospace';
    ctx.fillText(`${pct}%`, w - 26, 42);
    ctx.textAlign = 'left';

    ctx.fillStyle = '#161b2f';
    ctx.fillRect(26, 54, w - 52, 24);
    ctx.fillStyle = barColor;
    ctx.fillRect(28, 56, ((w - 56) * pct) / 100, 20);

    ctx.fillStyle = '#eef4ff';
    ctx.font = '700 22px ui-monospace, monospace';
    ctx.fillText(
      `TOOL: ${weaponMode === 'pistol' ? 'RAIL-PISTOL' : 'PLASMA CLEAVER'}`,
      26,
      114
    );

    const statusLine =
      this.state.phase === 'campaign_pylons'
        ? `PYLONS: ${this.state.pylonsRemaining} / 3`
        : this.state.phase === 'campaign_node'
          ? 'NODE EXPOSED — SHATTER!'
          : this.state.phase === 'endless'
            ? `BLACKOUT WAVE ${this.state.endlessWave}`
            : this.state.phase === 'victory'
              ? 'SECTOR 9 BREACHED'
              : 'NEURAL LINK SEVERED';

    ctx.fillStyle = this.state.phase === 'campaign_node' ? '#ff2288' : '#ffb800';
    ctx.fillText(statusLine, 26, 152);

    ctx.fillStyle = '#00f0ff';
    ctx.fillText(`SCORE: ${this.state.score} (${this.state.scoreMultiplier}x)`, 26, 190);

    if (this.transientBannerTimer > 0 && this.transientTitle) {
      ctx.fillStyle = '#00f0ff';
      ctx.font = '800 17px ui-monospace, monospace';
      ctx.fillText(`>> ${this.transientTitle}`, 26, 224);
    } else if (this.state.overclocks.size > 0) {
      ctx.fillStyle = '#ffb800';
      ctx.font = '700 17px ui-monospace, monospace';
      const names = Array.from(this.state.overclocks).map(overclockLabel).join(' · ');
      ctx.fillText(`OC: ${names}`, 26, 224);
    }

    this.wristTex.needsUpdate = true;
  }

  private redrawHoloPanel(kind: 'victory' | 'game_over'): void {
    const ctx = this.victoryCtx;
    const w = this.victoryCanvas.width;
    const h = this.victoryCanvas.height;
    const isVictory = kind === 'victory';

    ctx.fillStyle = '#090b16';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = isVictory ? '#00f0ff' : '#ff2288';
    ctx.lineWidth = 10;
    ctx.strokeRect(10, 10, w - 20, h - 20);

    ctx.textAlign = 'center';
    ctx.fillStyle = isVictory ? '#00f0ff' : '#ff2288';
    ctx.font = '900 44px Impact, sans-serif';
    ctx.fillText(isVictory ? 'SIGNAL NODE SHATTERED' : 'NEURAL INTEGRITY DEPLETED', w / 2, 74);

    ctx.fillStyle = '#eef4ff';
    ctx.font = '700 26px ui-monospace, monospace';
    ctx.fillText(`SCORE: ${this.state.score}`, w / 2, 146);
    ctx.fillText(
      `TIME: ${this.state.elapsedTime.toFixed(1)}s   KILLS: ${this.state.kills}   PARRIES: ${this.state.parries}`,
      w / 2,
      192
    );

    ctx.fillStyle = isVictory ? '#ffb800' : '#00f0ff';
    ctx.fillRect(64, 258, w - 128, 102);
    ctx.strokeStyle = '#050508';
    ctx.lineWidth = 6;
    ctx.strokeRect(64, 258, w - 128, 102);

    ctx.fillStyle = '#050508';
    ctx.font = '900 32px ui-monospace, monospace';
    ctx.fillText(isVictory ? 'LAUNCH BLACKOUT PROTOCOL' : 'REBOOT SECTOR 9', w / 2, 304);
    ctx.font = '700 19px ui-monospace, monospace';
    ctx.fillText('[SHOOT / SLASH PANEL  OR  PRESS X / R]', w / 2, 340);

    ctx.textAlign = 'left';
    this.victoryTex.needsUpdate = true;
  }

  private syncDesktopHud(
    weaponMode: RipperMode,
    grappleLocked: boolean,
    shieldActive: boolean
  ): void {
    const pct = Math.ceil(this.state.integrity);
    if (this.dom.integrityVal) this.dom.integrityVal.textContent = `${pct}%`;
    if (this.dom.integrityBar) {
      this.dom.integrityBar.style.width = `${pct}%`;
      this.dom.integrityBar.style.backgroundColor =
        pct > 55 ? '#00f0ff' : pct > 25 ? '#ffb800' : '#ff2288';
    }
    if (this.dom.weapon) {
      this.dom.weapon.textContent = weaponMode === 'pistol' ? 'RAIL-PISTOL' : 'PLASMA CLEAVER';
      this.dom.weapon.className = `stat-value ${weaponMode === 'pistol' ? 'cyan' : 'magenta'}`;
    }
    if (this.dom.pylons) {
      this.dom.pylons.textContent =
        this.state.phase === 'endless'
          ? `WAVE ${this.state.endlessWave}`
          : `${this.state.pylonsRemaining} / 3`;
    }
    if (this.dom.score) {
      this.dom.score.textContent = `${this.state.score} (${this.state.scoreMultiplier}x)`;
    }
    if (this.dom.phase) {
      this.dom.phase.textContent =
        this.state.phase === 'endless'
          ? 'BLACKOUT'
          : this.state.phase === 'victory'
            ? 'CLEARED'
            : this.state.phase === 'game_over'
              ? 'FLATLINE'
              : 'BREACH';
    }
    if (this.dom.objective) {
      this.dom.objective.textContent =
        this.state.phase === 'campaign_pylons'
          ? `DESTROY ${this.state.pylonsRemaining} SHIELD PYLON${this.state.pylonsRemaining === 1 ? '' : 'S'} TO DROP BARRIER`
          : this.state.phase === 'campaign_node'
            ? 'GRAPPLE TO 18M RELAY DECK & SHATTER SIGNAL NODE!'
            : this.state.phase === 'endless'
              ? `BLACKOUT PROTOCOL WAVE ${this.state.endlessWave} — SURVIVE & PARRY`
              : this.state.phase === 'victory'
                ? 'SECTOR 9 CLEAR — LAUNCH BLACKOUT PROTOCOL!'
                : 'NEURAL LINK LOST — PRESS R TO REBOOT';
    }

    if (this.dom.overclocks) {
      if (this.state.overclocks.size > 0) {
        this.dom.overclocks.classList.remove('hidden');
        this.dom.overclocks.textContent =
          'OVERCLOCK: ' + Array.from(this.state.overclocks).map(overclockLabel).join(' | ');
      } else {
        this.dom.overclocks.classList.add('hidden');
      }
    }

    if (this.dom.reticleGrapple) {
      this.dom.reticleGrapple.classList.toggle('locked', grappleLocked);
    }
    if (this.dom.reticleShield) {
      this.dom.reticleShield.classList.toggle('active', shieldActive);
    }

    // Banner display (persistent on Victory / Game Over, or transient callouts)
    const endlessBtn = document.getElementById('endless-launch-btn');
    if (this.dom.banner && this.dom.bannerTitle && this.dom.bannerSub && this.dom.bannerActions) {
      if (this.state.phase === 'victory') {
        this.dom.banner.classList.remove('hidden');
        this.dom.bannerTitle.textContent = 'SECTOR 9 SIGNAL NODE SHATTERED!';
        this.dom.bannerSub.textContent = `FINAL SCORE: ${this.state.score} · TIME: ${this.state.elapsedTime.toFixed(1)}s · PARRIES: ${this.state.parries}`;
        this.dom.bannerActions.classList.remove('hidden');
        endlessBtn?.classList.remove('hidden');
      } else if (this.state.phase === 'game_over') {
        this.dom.banner.classList.remove('hidden');
        this.dom.bannerTitle.textContent = 'NEURAL INTEGRITY DEPLETED';
        this.dom.bannerSub.textContent = `SCORE: ${this.state.score} · PRESS R OR CLICK RESTART`;
        this.dom.bannerActions.classList.remove('hidden');
        endlessBtn?.classList.add('hidden');
      } else if (this.transientBannerTimer > 0) {
        this.dom.banner.classList.remove('hidden');
        this.dom.bannerTitle.textContent = this.transientTitle;
        this.dom.bannerSub.textContent = this.transientSub;
        this.dom.bannerActions.classList.add('hidden');
      } else {
        this.dom.banner.classList.add('hidden');
      }
    }
  }
}
