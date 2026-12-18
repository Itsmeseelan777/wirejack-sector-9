import * as THREE from 'three';
import { SynthAudio } from './audio/SynthAudio';
import { EnemyManager } from './entities/Enemies';
import { GameManager, overclockLabel } from './gameplay/GameManager';
import { ComicPopupManager } from './graphics/ToonOutline';
import { CombatController } from './mechanics/Combat';
import { LocomotionController } from './mechanics/Locomotion';
import './style.css';
import { buildSumpWorld } from './world/SumpBlock';
import { DesktopFallback } from './xr/DesktopFallback';
import { XRSetup } from './xr/XRSetup';

const appContainer = document.getElementById('app')!;
const entryPanel = document.getElementById('entry-panel')!;
const desktopHud = document.getElementById('desktop-hud')!;
const vrButtonSlot = document.getElementById('vr-button-slot')!;
const startDesktopBtn = document.getElementById('start-desktop-btn')!;
const audioToggleBtn = document.getElementById('audio-toggle-btn')!;
const pauseMenuBtn = document.getElementById('pause-menu-btn')!;
const endlessLaunchBtn = document.getElementById('endless-launch-btn')!;
const restartBtn = document.getElementById('restart-btn')!;

const vrStatusNote = document.getElementById('vr-status-note');

const scene = new THREE.Scene();
const xrSetup = new XRSetup(appContainer, vrButtonSlot, vrStatusNote);
scene.add(xrSetup.playerRig);

const audio = new SynthAudio();
const popups = new ComicPopupManager();
scene.add(popups.group);

const world = buildSumpWorld(scene);
const gameManager = new GameManager(scene);

let combatRef: CombatController;
let holoPanelGuardTimer = 0;
let lastHoloPhase: string = 'title';

const enemies = new EnemyManager(scene, popups, audio, world.grappleAnchors, {
  onDroneKilled: (_pos, viaParry) => {
    gameManager.state.recordKill();
    if (viaParry) gameManager.state.recordParry();
    checkEndlessWaveProgress();
  },
  onTurretKilled: () => {
    gameManager.state.recordKill();
    checkEndlessWaveProgress();
  },
  onPylonDestroyed: () => {
    const { shieldDropped } = gameManager.state.onPylonDestroyed();
    if (shieldDropped) {
      enemies.dropSignalBarrier();
      audio.setIntensity(1);
      gameManager.showBanner(
        'BARRIER SHATTERED!',
        'GRAPPLE TO THE 18M UPPER RELAY DECK AND DESTROY THE SIGNAL NODE!',
        4.5
      );
    } else {
      gameManager.showBanner(
        'SHIELD PYLON DESTROYED',
        `${gameManager.state.pylonsRemaining} PYLON${gameManager.state.pylonsRemaining === 1 ? '' : 'S'} REMAINING`,
        2.5
      );
    }
  },
  onSignalNodeDestroyed: () => {
    if (gameManager.state.onSignalNodeDestroyed()) {
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(xrSetup.camera.quaternion);
      gameManager.placeHoloPanelInFrontOf(xrSetup.playerRig.position, fwd, 'victory');
      holoPanelGuardTimer = 0.6;
      lastHoloPhase = 'victory';
      audio.setIntensity(0);
    }
  },
  onPlayerHit: (damage) => {
    gameManager.state.damageIntegrity(damage);
    xrSetup.triggerHaptics('left', 0.85, 110);
    xrSetup.triggerHaptics('right', 0.85, 110);
  },
  onSparkBurst: (pos, colorHex, count) => {
    combatRef.spawnSparkBurst(pos, colorHex, count);
  }
});

combatRef = new CombatController(scene, popups, audio, (hand, intensity, ms) => {
  xrSetup.triggerHaptics(hand, intensity, ms);
});

const locomotion = new LocomotionController(scene, xrSetup.camera, xrSetup.playerRig, (anchor) => {
  audio.playGrappleFire();
  xrSetup.triggerHaptics('left', 0.65, 55);
  if (gameManager.state.overclocks.has('chain_grapple')) {
    enemies.shockNearbyDrones(anchor.position, 6.5, 42);
  }
});

const desktopFallback = new DesktopFallback(
  xrSetup.renderer.domElement,
  xrSetup.camera,
  xrSetup.playerRig,
  () => {
    enterMenuOverlay();
  }
);

function mountHandsForMode(inVR: boolean): void {
  xrSetup.leftControllerGroup.visible = inVR;
  xrSetup.rightControllerGroup.visible = inVR;
  desktopFallback.setViewMountsVisible(!inVR && desktopFallback.enabled);

  const leftParent = inVR ? xrSetup.leftControllerGroup : desktopFallback.leftViewMount;
  const rightParent = inVR ? xrSetup.rightControllerGroup : desktopFallback.rightViewMount;

  leftParent.add(combatRef.bucklerGroup);
  leftParent.add(gameManager.wristHudMesh);
  gameManager.setWristHudPlacement(inVR);
  rightParent.add(combatRef.ripperGroup);
}

function resetCampaign(): void {
  gameManager.hideVictoryPanel();
  lastHoloPhase = 'campaign_pylons';
  holoPanelGuardTimer = 0;
  gameManager.state.startCampaign();
  audio.setIntensity(0);
  combatRef.setMode('pistol', true);
  locomotion.reset(new THREE.Vector3(0, 0, 15.5));
  desktopFallback.yaw = 0;
  desktopFallback.pitch = 0.08;
  desktopFallback.setPointerLockAllowed(true);
  enemies.setupCampaign(
    world.pylonPlacements,
    world.signalNodeAnchor,
    world.dronePatrolPoints,
    world.turretPlacements
  );
  gameManager.showBanner(
    'WIREJACK // SECTOR 9',
    'DESTROY 3 SHIELD PYLONS TO EXPOSE THE 18M SIGNAL NODE',
    3.6
  );
}

function launchEndlessBlackout(): void {
  gameManager.hideVictoryPanel();
  lastHoloPhase = 'endless';
  holoPanelGuardTimer = 0;
  const buff = gameManager.state.launchBlackoutProtocol();
  desktopFallback.setPointerLockAllowed(true);
  audio.setIntensity(2);
  enemies.clearAll();
  enemies.spawnEndlessWave(1, world.dronePatrolPoints, world.turretPlacements);
  gameManager.showBanner(
    'BLACKOUT PROTOCOL // WAVE 1',
    `OVERCLOCK GRANTED: ${overclockLabel(buff)}`,
    3.8
  );
}

function checkEndlessWaveProgress(): void {
  if (gameManager.state.phase !== 'endless') return;
  const aliveEnemies =
    enemies.drones.filter((d) => d.alive).length + enemies.turrets.filter((t) => t.alive).length;
  if (aliveEnemies === 0) {
    const buff = gameManager.state.advanceEndlessWave();
    const wave = gameManager.state.endlessWave;
    enemies.spawnEndlessWave(wave, world.dronePatrolPoints, world.turretPlacements);
    gameManager.showBanner(
      `BLACKOUT PROTOCOL // WAVE ${wave}`,
      buff ? `OVERCLOCK: ${overclockLabel(buff)}` : 'MULTIPLIER INCREASED!',
      3.5
    );
  }
}

function enterDesktopMode(): void {
  audio.ensureStarted();
  entryPanel.classList.add('hidden');
  desktopHud.classList.remove('hidden');
  desktopFallback.setEnabled(true);
  mountHandsForMode(false);
  if (gameManager.state.phase === 'title') {
    resetCampaign();
  }
}

function enterMenuOverlay(): void {
  desktopFallback.setEnabled(false);
  desktopHud.classList.add('hidden');
  entryPanel.classList.remove('hidden');
}

startDesktopBtn.addEventListener('click', () => {
  enterDesktopMode();
});

audioToggleBtn.addEventListener('click', () => {
  audio.ensureStarted();
  const nextMuted = !audio.isMuted();
  audio.setMuted(nextMuted);
  audioToggleBtn.textContent = nextMuted ? 'AUDIO: OFF' : 'AUDIO: ON';
});

pauseMenuBtn.addEventListener('click', () => {
  enterMenuOverlay();
});

endlessLaunchBtn.addEventListener('click', () => {
  audio.ensureStarted();
  launchEndlessBlackout();
});

restartBtn.addEventListener('click', () => {
  audio.ensureStarted();
  resetCampaign();
});

xrSetup.renderer.xr.addEventListener('sessionstart', () => {
  audio.ensureStarted();
  entryPanel.classList.add('hidden');
  desktopHud.classList.add('hidden');
  desktopFallback.setEnabled(false);
  xrSetup.resetHeadPoseForXR();
  mountHandsForMode(true);
  if (gameManager.state.phase === 'title') {
    resetCampaign();
  } else if (gameManager.state.phase === 'game_over' || gameManager.state.phase === 'victory') {
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(xrSetup.camera.quaternion);
    gameManager.placeHoloPanelInFrontOf(xrSetup.playerRig.position, fwd, gameManager.state.phase);
    holoPanelGuardTimer = 0.6;
  }
});

xrSetup.renderer.xr.addEventListener('sessionend', () => {
  mountHandsForMode(false);
  entryPanel.classList.remove('hidden');
});

// Initialize world preview state before player clicks Start
resetCampaign();
gameManager.state.phase = 'title';
mountHandsForMode(false);

let lastTime = performance.now();
let elapsed = 0;

xrSetup.renderer.setAnimationLoop((now: number) => {
  const rawDt = (now - lastTime) / 1000;
  lastTime = now;
  const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
  elapsed += dt;
  holoPanelGuardTimer = Math.max(0, holoPanelGuardTimer - dt);

  const inVR = xrSetup.isPresenting();

  // Attract orbit on Title Screen when neither VR nor Desktop play is active
  if (!inVR && !desktopFallback.enabled) {
    if (gameManager.state.phase === 'title') {
      xrSetup.playerRig.position.set(
        Math.sin(elapsed * 0.18) * 10,
        2.6 + Math.sin(elapsed * 0.32) * 0.9,
        14.5
      );
      xrSetup.camera.position.set(0, 1.65, 0);
      xrSetup.camera.lookAt(0, 9.5, -3.5);
    }
    world.update(dt, elapsed, xrSetup.playerRig.position);
    enemies.update(dt, elapsed, xrSetup.playerRig.position, false);
    popups.update(dt);
    xrSetup.renderer.render(scene, xrSetup.camera);
    return;
  }

  // Handle Desktop R / E shortcuts
  if (!inVR && desktopFallback.consumeRestart()) {
    if (gameManager.state.phase === 'victory') {
      launchEndlessBlackout();
    } else {
      resetCampaign();
    }
  }

  if (!inVR && desktopFallback.consumeInteract()) {
    const distToTerminal = xrSetup.playerRig.position.distanceTo(world.terminalPosition);
    if (distToTerminal < 3.5) {
      combatRef.toggleMode();
      gameManager.showBanner(
        'RIPPER TERMINAL LINKED',
        `ACTIVE TOOL: ${combatRef.mode === 'pistol' ? 'RAIL-PISTOL' : 'PLASMA CLEAVER'}`,
        2.0
      );
    }
  }

  const input = inVR
    ? xrSetup.pollXRInput(dt)
    : desktopFallback.pollInput(dt, combatRef.mode);

  // In-VR X / Y confirm on Victory or Game Over panel
  if (inVR && input.vrConfirmJustPressed && holoPanelGuardTimer <= 0) {
    if (gameManager.state.phase === 'victory') {
      launchEndlessBlackout();
    } else if (gameManager.state.phase === 'game_over') {
      resetCampaign();
    }
  }

  locomotion.update(dt, elapsed, input, world.colliders, world.grappleAnchors);

  combatRef.update(dt, input, locomotion.isGrappling, enemies, world.raycastTargets, {
    rapidRail: gameManager.state.overclocks.has('rapid_rail'),
    doubleParry: gameManager.state.overclocks.has('double_parry'),
    onRailShotVisual: () => {
      if (!inVR) desktopFallback.triggerDesktopRecoil();
    },
    onParrySuccess: () => {
      gameManager.state.recordParry();
    },
    victoryPanelMesh: gameManager.victoryPanelMesh,
    onVictoryPanelHit: () => {
      if (holoPanelGuardTimer > 0) return;
      if (gameManager.state.phase === 'victory') {
        launchEndlessBlackout();
      } else if (gameManager.state.phase === 'game_over') {
        resetCampaign();
      }
    },
    terminalMesh: world.terminalMesh,
    onTerminalHit: () => {
      combatRef.toggleMode();
      gameManager.showBanner(
        'RIPPER TERMINAL LINKED',
        `TOOL: ${combatRef.mode === 'pistol' ? 'RAIL-PISTOL' : 'PLASMA CLEAVER'}`,
        2.0
      );
    }
  });

  const combatActive =
    gameManager.state.phase === 'campaign_pylons' ||
    gameManager.state.phase === 'campaign_node' ||
    gameManager.state.phase === 'endless';

  world.update(dt, elapsed, xrSetup.playerRig.position);
  enemies.update(dt, elapsed, input.headWorldPos, combatActive);
  popups.update(dt);
  gameManager.update(
    dt,
    combatRef.mode,
    Boolean(locomotion.aimedAnchor || locomotion.isGrappling),
    input.leftGrip
  );

  // Spawn 3D Holo Panel on transition into Victory or Game Over (for VR & Desktop)
  if (
    (gameManager.state.phase === 'victory' || gameManager.state.phase === 'game_over') &&
    lastHoloPhase !== gameManager.state.phase
  ) {
    lastHoloPhase = gameManager.state.phase;
    holoPanelGuardTimer = 0.6;
    gameManager.placeHoloPanelInFrontOf(
      xrSetup.playerRig.position,
      input.headWorldForward,
      gameManager.state.phase
    );
  }

  if (!inVR && (gameManager.state.phase === 'victory' || gameManager.state.phase === 'game_over')) {
    desktopFallback.setPointerLockAllowed(false);
  }

  xrSetup.renderer.render(scene, xrSetup.camera);
});
