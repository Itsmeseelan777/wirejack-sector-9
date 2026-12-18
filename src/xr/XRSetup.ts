import * as THREE from 'three';
import { createInkedMesh, createToonMaterial } from '../graphics/ToonOutline';

export type HandednessValue = 'left' | 'right' | 'none';

export interface XRInputFrame {
  isXRActive: boolean;
  moveX: number;
  moveY: number;
  snapTurnX: number;
  jumpPressed: boolean;
  leftTrigger: boolean;
  leftGrip: boolean;
  rightTrigger: boolean;
  rightTriggerJustPressed: boolean;
  toggleToolJustPressed: boolean;
  vrConfirmJustPressed: boolean;
  rightHandWorldPos: THREE.Vector3;
  rightHandWorldQuat: THREE.Quaternion;
  rightHandForward: THREE.Vector3;
  rightHandVelocity: THREE.Vector3;
  rightHandSpeed: number;
  leftHandWorldPos: THREE.Vector3;
  leftHandWorldQuat: THREE.Quaternion;
  leftHandForward: THREE.Vector3;
  headWorldPos: THREE.Vector3;
  headWorldForward: THREE.Vector3;
}

export interface QuestButtonState {
  rightTrigger: boolean;
  rightTriggerJustPressed: boolean;
  toggleToolJustPressed: boolean;
  jumpPressed: boolean;
  vrConfirmJustPressed: boolean;
  leftTrigger: boolean;
  leftGrip: boolean;
}

/**
 * Resolves controller array indices to non-colliding left and right slots
 * even if only one controller is connected or Meta Quest assigns right first.
 */
export function resolveHandednessSlots(
  handednesses: readonly [HandednessValue, HandednessValue]
): { leftIdx: 0 | 1; rightIdx: 0 | 1 } {
  const [h0, h1] = handednesses;
  if (h0 === 'left' && h1 === 'right') return { leftIdx: 0, rightIdx: 1 };
  if (h0 === 'right' && h1 === 'left') return { leftIdx: 1, rightIdx: 0 };
  if (h0 === 'left') return { leftIdx: 0, rightIdx: 1 };
  if (h1 === 'left') return { leftIdx: 1, rightIdx: 0 };
  if (h0 === 'right') return { leftIdx: 1, rightIdx: 0 };
  if (h1 === 'right') return { leftIdx: 0, rightIdx: 1 };
  return { leftIdx: 0, rightIdx: 1 };
}

/**
 * Reads Meta Quest Touch / xr-standard thumbstick axes (indices 2 & 3)
 * with clean fallback to 2-axis WebXR emulators (indices 0 & 1).
 */
export function readQuestGamepadAxes(axes?: readonly number[]): [number, number] {
  if (!axes || axes.length === 0) return [0, 0];
  if (axes.length >= 4) {
    const stickX = axes[2] ?? 0;
    const stickY = axes[3] ?? 0;
    const padX = axes[0] ?? 0;
    const padY = axes[1] ?? 0;
    if (
      Math.abs(stickX) > 0.001 ||
      Math.abs(stickY) > 0.001 ||
      (Math.abs(padX) < 0.001 && Math.abs(padY) < 0.001)
    ) {
      return [stickX, stickY];
    }
    return [padX, padY];
  }
  return [axes[0] ?? 0, axes[1] ?? 0];
}

interface TrackedController {
  targetRay: THREE.XRTargetRaySpace;
  grip: THREE.XRGripSpace;
  inputSource: XRInputSource | null;
  handedness: HandednessValue;
}

export class XRSetup {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  readonly playerRig: THREE.Group;
  readonly leftControllerGroup = new THREE.Group();
  readonly rightControllerGroup = new THREE.Group();
  readonly vrButtonElement: HTMLButtonElement;

  private readonly tracked: TrackedController[] = [];
  private leftSource: XRInputSource | null = null;
  private rightSource: XRInputSource | null = null;
  private currentSession: XRSession | null = null;

  private prevRightPos = new THREE.Vector3();
  private prevRightQuat = new THREE.Quaternion();
  private rightVelocity = new THREE.Vector3();
  private hasPrevPose = false;

  private prevRightTrigger = false;
  private prevToggleBtn = false;
  private prevJumpBtn = false;
  private prevConfirmBtn = false;
  private flickCooldown = 0;

  constructor(
    container: HTMLElement,
    vrButtonSlot: HTMLElement,
    private readonly statusLabel?: HTMLElement | null
  ) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType('local-floor');
    this.renderer.xr.setFramebufferScaleFactor(1.0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;

    container.appendChild(this.renderer.domElement);

    this.vrButtonElement = this.buildQuestXRButton();
    vrButtonSlot.appendChild(this.vrButtonElement);

    this.camera = new THREE.PerspectiveCamera(
      76,
      window.innerWidth / Math.max(window.innerHeight, 1),
      0.08,
      260
    );

    this.playerRig = new THREE.Group();
    this.playerRig.name = 'player_rig';
    this.playerRig.position.set(0, 0, 15.5);
    this.playerRig.add(this.camera);

    this.setupControllers();
    this.probeQuestWebXR();

    window.addEventListener('resize', this.onResize);
  }

  private buildQuestXRButton(): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.id = 'VRButton';
    btn.type = 'button';
    btn.className = 'ink-btn vr-launch-btn';
    btn.textContent = 'Checking Quest WebXR...';
    btn.disabled = true;
    return btn;
  }

  private setStatusText(text: string): void {
    if (this.statusLabel) {
      this.statusLabel.textContent = text;
    }
  }

  private probeQuestWebXR(): void {
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      this.vrButtonElement.textContent = 'WebXR Needs HTTPS';
      this.vrButtonElement.disabled = true;
      this.setStatusText(
        'QUEST WI-FI NEEDS HTTPS: run "npm run dev:quest" or connect USB with "adb reverse tcp:5173 tcp:5173".'
      );
      return;
    }

    if (typeof navigator === 'undefined' || !('xr' in navigator) || !navigator.xr) {
      this.vrButtonElement.textContent = 'VR Headset Not Detected';
      this.vrButtonElement.disabled = true;
      this.setStatusText(
        'Desktop browser has no active WebXR runtime. Open in Meta Quest Browser or click Start Desktop Test.'
      );
      return;
    }

    navigator.xr
      .isSessionSupported('immersive-vr')
      .then((supported) => {
        if (!supported) {
          this.vrButtonElement.textContent = 'VR Not Supported Here';
          this.vrButtonElement.disabled = true;
          this.setStatusText(
            'No Meta Quest / OpenXR runtime detected on this browser. Open this URL in Meta Quest Browser.'
          );
          return;
        }

        this.enableQuestEnterVR();
      })
      .catch(() => {
        this.vrButtonElement.textContent = 'VR Blocked';
        this.vrButtonElement.disabled = true;
        this.setStatusText('WebXR permission denied or blocked by browser settings.');
      });
  }

  private enableQuestEnterVR(): void {
    this.vrButtonElement.disabled = false;
    this.vrButtonElement.textContent = 'Enter Meta Quest VR';
    this.setStatusText(
      'META QUEST WEBXR READY — Put on headset and click Enter Meta Quest VR.'
    );

    const sessionOptions: XRSessionInit = {
      optionalFeatures: ['local-floor', 'bounded-floor', 'layers', 'hand-tracking']
    };

    const startSession = async (): Promise<void> => {
      if (!navigator.xr) return;
      if (this.currentSession) {
        await this.currentSession.end();
        return;
      }

      try {
        this.vrButtonElement.disabled = true;
        this.vrButtonElement.textContent = 'Launching VR...';

        let session: XRSession;
        try {
          session = await navigator.xr.requestSession('immersive-vr', sessionOptions);
        } catch {
          // Graceful fallback if local-floor/hand-tracking optional negotiation fails
          session = await navigator.xr.requestSession('immersive-vr');
        }

        await this.onXRSessionStarted(session);
      } catch (err) {
        this.vrButtonElement.disabled = false;
        this.vrButtonElement.textContent = 'Enter Meta Quest VR';
        this.setStatusText(
          `Could not enter VR session: ${err instanceof Error ? err.message : 'Unknown XR error'}`
        );
      }
    };

    this.vrButtonElement.onclick = () => {
      void startSession();
    };

    // Support Meta Quest Browser native "Enter VR" prompt integration (offerSession)
    const xrWithOffer = navigator.xr as XRSystem & {
      offerSession?: (mode: XRSessionMode, init?: XRSessionInit) => Promise<XRSession>;
    };
    if (typeof xrWithOffer.offerSession === 'function') {
      xrWithOffer
        .offerSession('immersive-vr', sessionOptions)
        .then((session) => this.onXRSessionStarted(session))
        .catch(() => {
          // Ignore rejected offerSession when user hasn't clicked headset prompt
        });
    }
  }

  private async onXRSessionStarted(session: XRSession): Promise<void> {
    this.currentSession = session;

    const onEnded = (): void => {
      session.removeEventListener('end', onEnded);
      this.currentSession = null;
      this.vrButtonElement.disabled = false;
      this.vrButtonElement.textContent = 'Enter Meta Quest VR';
      this.setStatusText('VR session ended. Ready to re-enter Meta Quest VR.');
    };

    session.addEventListener('end', onEnded);

    try {
      this.renderer.xr.setReferenceSpaceType('local-floor');
      this.renderer.xr.setFramebufferScaleFactor(1.0);
    } catch {
      // Ignore if unsupported by runtime
    }

    await this.renderer.xr.setSession(session);

    // Enable hardware Fixed Foveated Rendering on Meta Quest after session binds
    try {
      this.renderer.xr.setFoveation(1);
    } catch {
      // Ignore on runtimes without foveation extension
    }

    this.vrButtonElement.disabled = false;
    this.vrButtonElement.textContent = 'Exit VR';
  }

  private setupControllers(): void {
    const gauntletMat = createToonMaterial({ color: 0x1b2338 });
    const trimCyan = new THREE.MeshBasicMaterial({ color: 0x00f0ff });

    const buildGauntlet = (hand: 'left' | 'right'): THREE.Group => {
      const g = new THREE.Group();
      const cuff = createInkedMesh(new THREE.BoxGeometry(0.08, 0.06, 0.16), gauntletMat, 0.012);
      cuff.position.set(0, -0.01, 0.04);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.014, 0.11), trimCyan);
      stripe.position.set(0, 0.022, 0.03);
      g.add(cuff, stripe);
      g.name = `xr_gauntlet_${hand}`;
      return g;
    };

    this.leftControllerGroup.add(buildGauntlet('left'));
    this.rightControllerGroup.add(buildGauntlet('right'));

    for (let i = 0; i < 2; i++) {
      const targetRay = this.renderer.xr.getController(i);
      const grip = this.renderer.xr.getControllerGrip(i);

      const entry: TrackedController = {
        targetRay,
        grip,
        inputSource: null,
        handedness: 'none'
      };

      targetRay.addEventListener('connected', (event) => {
        const src = event.data as XRInputSource;
        entry.inputSource = src;
        entry.handedness = src.handedness;
        this.assignHands();
      });

      targetRay.addEventListener('disconnected', () => {
        entry.inputSource = null;
        entry.handedness = 'none';
        this.assignHands();
      });

      this.playerRig.add(targetRay, grip);
      this.tracked.push(entry);
    }

    this.tracked[0].targetRay.add(this.leftControllerGroup);
    this.tracked[1].targetRay.add(this.rightControllerGroup);
  }

  private assignHands(): void {
    const { leftIdx, rightIdx } = resolveHandednessSlots([
      this.tracked[0].handedness,
      this.tracked[1].handedness
    ]);

    const leftCtrl = this.tracked[leftIdx];
    const rightCtrl = this.tracked[rightIdx];

    this.leftSource = leftCtrl.inputSource;
    this.rightSource = rightCtrl.inputSource;

    leftCtrl.targetRay.add(this.leftControllerGroup);
    rightCtrl.targetRay.add(this.rightControllerGroup);
  }

  isPresenting(): boolean {
    return this.renderer.xr.isPresenting;
  }

  resetHeadPoseForXR(): void {
    this.camera.position.set(0, 0, 0);
    this.camera.quaternion.identity();
    this.hasPrevPose = false;
  }

  triggerHaptics(hand: 'left' | 'right', intensity: number, durationMs: number): void {
    const src = hand === 'left' ? this.leftSource : this.rightSource;
    const gamepad = src?.gamepad;
    if (!gamepad) return;

    const clampedIntensity = Math.min(1, Math.max(0, intensity));

    // 1. Standard WebXR Gamepad.hapticActuators (Meta Quest Touch)
    const actuators = (gamepad as Gamepad & { hapticActuators?: GamepadHapticActuator[] })
      .hapticActuators;
    if (actuators && actuators.length > 0) {
      const actuator = actuators[0] as GamepadHapticActuator & {
        pulse?: (value: number, duration: number) => Promise<boolean>;
      };
      try {
        if (typeof actuator.pulse === 'function') {
          void actuator.pulse(clampedIntensity, durationMs);
          return;
        }
      } catch {
        // Fall through to vibrationActuator
      }
    }

    // 2. Fallback dual-rumble vibrationActuator
    const vib = (
      gamepad as Gamepad & {
        vibrationActuator?: {
          playEffect?: (type: string, params: Record<string, number>) => Promise<string>;
        };
      }
    ).vibrationActuator;
    if (vib && typeof vib.playEffect === 'function') {
      try {
        void vib.playEffect('dual-rumble', {
          startDelay: 0,
          duration: durationMs,
          weakMagnitude: clampedIntensity * 0.7,
          strongMagnitude: clampedIntensity
        });
      } catch {
        // Ignore unsupported haptics
      }
    }
  }

  pollXRInput(dt: number): XRInputFrame {
    const safeDt = Math.max(dt, 0.001);
    this.flickCooldown = Math.max(0, this.flickCooldown - safeDt);

    const headWorldPos = new THREE.Vector3();
    const headWorldQuat = new THREE.Quaternion();
    this.camera.getWorldPosition(headWorldPos);
    this.camera.getWorldQuaternion(headWorldQuat);
    const headWorldForward = new THREE.Vector3(0, 0, -1).applyQuaternion(headWorldQuat).normalize();

    const leftWorldPos = new THREE.Vector3();
    const leftWorldQuat = new THREE.Quaternion();
    this.leftControllerGroup.getWorldPosition(leftWorldPos);
    this.leftControllerGroup.getWorldQuaternion(leftWorldQuat);
    const leftForward = new THREE.Vector3(0, 0, -1).applyQuaternion(leftWorldQuat).normalize();

    const rightWorldPos = new THREE.Vector3();
    const rightWorldQuat = new THREE.Quaternion();
    this.rightControllerGroup.getWorldPosition(rightWorldPos);
    this.rightControllerGroup.getWorldQuaternion(rightWorldQuat);
    const rightForward = new THREE.Vector3(0, 0, -1).applyQuaternion(rightWorldQuat).normalize();

    let rightSpeed = 0;
    let flickDetected = false;

    if (this.hasPrevPose) {
      this.rightVelocity.subVectors(rightWorldPos, this.prevRightPos).divideScalar(safeDt);
      rightSpeed = this.rightVelocity.length();

      // Wrist-flick rotation delta detection
      const dot = Math.min(1, Math.abs(this.prevRightQuat.dot(rightWorldQuat)));
      const angleRad = 2 * Math.acos(dot);
      const angularRate = angleRad / safeDt;
      if (angularRate > 11.0 && rightSpeed > 1.35 && this.flickCooldown <= 0) {
        flickDetected = true;
        this.flickCooldown = 0.48;
      }
    } else {
      this.rightVelocity.set(0, 0, 0);
      this.hasPrevPose = true;
    }

    this.prevRightPos.copy(rightWorldPos);
    this.prevRightQuat.copy(rightWorldQuat);

    const lPad = this.leftSource?.gamepad;
    const rPad = this.rightSource?.gamepad;

    const [moveX, moveY] = readQuestGamepadAxes(lPad?.axes);
    const [snapTurnX] = readQuestGamepadAxes(rPad?.axes);

    const leftTrigger = Boolean(lPad?.buttons[0]?.pressed || (lPad?.buttons[0]?.value ?? 0) > 0.45);
    const leftGrip = Boolean(lPad?.buttons[1]?.pressed || (lPad?.buttons[1]?.value ?? 0) > 0.45);

    const rightTrigger = Boolean(
      rPad?.buttons[0]?.pressed || (rPad?.buttons[0]?.value ?? 0) > 0.45
    );
    const rightTriggerJustPressed = rightTrigger && !this.prevRightTrigger;
    this.prevRightTrigger = rightTrigger;

    // Right A (buttons[4]) or wrist flick toggles Ripper Tool
    const toggleBtn = Boolean(rPad?.buttons[4]?.pressed);
    const toggleBtnJustPressed = toggleBtn && !this.prevToggleBtn;
    this.prevToggleBtn = toggleBtn;

    // Right B (buttons[5]) or Right Thumbstick Click (buttons[3]) jumps
    const jumpBtn = Boolean(rPad?.buttons[5]?.pressed || rPad?.buttons[3]?.pressed);
    const jumpPressed = jumpBtn && !this.prevJumpBtn;
    this.prevJumpBtn = jumpBtn;

    // Left X (buttons[4]) or Left Y (buttons[5]) triggers in-VR Reboot / Blackout Protocol confirm
    const confirmBtn = Boolean(lPad?.buttons[4]?.pressed || lPad?.buttons[5]?.pressed);
    const vrConfirmJustPressed = confirmBtn && !this.prevConfirmBtn;
    this.prevConfirmBtn = confirmBtn;

    return {
      isXRActive: this.isPresenting(),
      moveX: Math.abs(moveX) > 0.14 ? moveX : 0,
      moveY: Math.abs(moveY) > 0.14 ? moveY : 0,
      snapTurnX,
      jumpPressed,
      leftTrigger,
      leftGrip,
      rightTrigger,
      rightTriggerJustPressed,
      toggleToolJustPressed: toggleBtnJustPressed || flickDetected,
      vrConfirmJustPressed,
      rightHandWorldPos: rightWorldPos,
      rightHandWorldQuat: rightWorldQuat,
      rightHandForward: rightForward,
      rightHandVelocity: this.rightVelocity.clone(),
      rightHandSpeed: rightSpeed,
      leftHandWorldPos: leftWorldPos,
      leftHandWorldQuat: leftWorldQuat,
      leftHandForward: leftForward,
      headWorldPos,
      headWorldForward
    };
  }

  private onResize = (): void => {
    if (this.isPresenting()) return;
    this.camera.aspect = window.innerWidth / Math.max(window.innerHeight, 1);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };
}
