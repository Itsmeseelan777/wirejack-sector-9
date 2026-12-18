import * as THREE from 'three';
import { XRInputFrame } from './XRSetup';

export class DesktopFallback {
  readonly leftViewMount = new THREE.Group();
  readonly rightViewMount = new THREE.Group();

  enabled = false;
  allowPointerLock = true;
  yaw = 0;
  pitch = 0;

  private readonly keys = new Set<string>();
  private readonly domElement: HTMLElement;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly playerRig: THREE.Group;

  private isPointerLocked = false;
  private isDraggingLook = false;
  private prevMouseX = 0;
  private prevMouseY = 0;

  private lmbDown = false;
  private lmbJustPressed = false;
  private rmbDown = false;
  private togglePressed = false;
  private jumpQueued = false;
  private restartQueued = false;
  private interactQueued = false;

  // Desktop animated swing state for Plasma Cleaver
  private slashAnimTimer = 0;
  private recoilAmount = 0;

  constructor(
    domElement: HTMLElement,
    camera: THREE.PerspectiveCamera,
    playerRig: THREE.Group,
    onEscapeToMenu?: () => void
  ) {
    this.domElement = domElement;
    this.camera = camera;
    this.playerRig = playerRig;

    this.leftViewMount.name = 'desktop_left_mount';
    this.leftViewMount.position.set(-0.34, -0.24, -0.48);
    this.rightViewMount.name = 'desktop_right_mount';
    this.rightViewMount.position.set(0.32, -0.22, -0.46);

    this.camera.add(this.leftViewMount, this.rightViewMount);
    this.setViewMountsVisible(false);

    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      const code = e.code;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) {
        e.preventDefault();
      }
      if (!this.keys.has(code)) {
        if (code === 'KeyQ') this.togglePressed = true;
        if (code === 'Space') this.jumpQueued = true;
        if (code === 'KeyR') this.restartQueued = true;
        if (code === 'KeyE') this.interactQueued = true;
        if (code === 'Escape' && !this.isPointerLocked && onEscapeToMenu) {
          onEscapeToMenu();
        }
      }
      this.keys.add(code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = document.pointerLockElement === this.domElement;
    });

    this.domElement.addEventListener('contextmenu', (e) => {
      if (this.enabled) e.preventDefault();
    });

    this.domElement.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      if (this.allowPointerLock && !this.isPointerLocked) {
        this.requestPointerLockSafe();
      }
      if (e.button === 0) {
        this.lmbDown = true;
        this.lmbJustPressed = true;
        this.isDraggingLook = true;
        this.prevMouseX = e.clientX;
        this.prevMouseY = e.clientY;
      } else if (e.button === 2) {
        this.rmbDown = true;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) {
        this.lmbDown = false;
        this.isDraggingLook = false;
      } else if (e.button === 2) {
        this.rmbDown = false;
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.enabled) return;
      const sensitivity = 0.0023;

      if (this.isPointerLocked) {
        this.yaw -= e.movementX * sensitivity;
        this.pitch = THREE.MathUtils.clamp(
          this.pitch - e.movementY * sensitivity,
          -Math.PI * 0.46,
          Math.PI * 0.46
        );
      } else if (this.isDraggingLook) {
        const dx = e.clientX - this.prevMouseX;
        const dy = e.clientY - this.prevMouseY;
        this.prevMouseX = e.clientX;
        this.prevMouseY = e.clientY;
        this.yaw -= dx * sensitivity * 1.4;
        this.pitch = THREE.MathUtils.clamp(
          this.pitch - dy * sensitivity * 1.4,
          -Math.PI * 0.46,
          Math.PI * 0.46
        );
      }
    });
  }

  setPointerLockAllowed(allowed: boolean): void {
    this.allowPointerLock = allowed;
    if (!allowed && document.pointerLockElement === this.domElement) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore exitPointerLock failures
      }
    }
  }

  setEnabled(active: boolean): void {
    this.enabled = active;
    this.setViewMountsVisible(active);
    if (active) {
      this.camera.position.set(0, 1.65, 0);
      if (this.allowPointerLock) {
        this.requestPointerLockSafe();
      }
    } else {
      this.keys.clear();
      this.lmbDown = false;
      this.rmbDown = false;
      if (document.pointerLockElement === this.domElement) {
        try {
          document.exitPointerLock();
        } catch {
          // Ignore exitPointerLock failures
        }
      }
    }
  }

  setViewMountsVisible(visible: boolean): void {
    this.leftViewMount.visible = visible;
    this.rightViewMount.visible = visible;
  }

  triggerDesktopSlash(): void {
    this.slashAnimTimer = 0.24;
  }

  triggerDesktopRecoil(): void {
    this.recoilAmount = 0.09;
  }

  consumeRestart(): boolean {
    const v = this.restartQueued;
    this.restartQueued = false;
    return v;
  }

  consumeInteract(): boolean {
    const v = this.interactQueued;
    this.interactQueued = false;
    return v;
  }

  private requestPointerLockSafe(): void {
    try {
      const maybePromise = this.domElement.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {
          // Fallback mouse-drag look remains active in headless/restricted browsers
        });
      }
    } catch {
      // Ignore PointerLock errors in restricted environments
    }
  }

  pollInput(dt: number, activeTool: 'pistol' | 'cleaver'): XRInputFrame {
    // Sync camera eye height & orientation inside playerRig
    this.camera.position.set(0, 1.65, 0);
    const euler = new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(euler);
    this.playerRig.updateMatrixWorld(true);

    // Move axes matching XR stick convention (+X right, -Y forward)
    let moveX = 0;
    let moveY = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveY -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveY += 1;

    const len = Math.hypot(moveX, moveY);
    if (len > 1) {
      moveX /= len;
      moveY /= len;
    }

    const leftGrip = this.keys.has('KeyF');
    const leftTrigger = this.rmbDown;
    const rightTrigger = this.lmbDown;
    const rightTriggerJustPressed = this.lmbJustPressed;
    this.lmbJustPressed = false;

    const toggleToolJustPressed = this.togglePressed;
    this.togglePressed = false;

    const jumpPressed = this.jumpQueued;
    this.jumpQueued = false;

    // Animate left shield guard mount
    const targetLeftX = leftGrip ? -0.14 : -0.34;
    const targetLeftY = leftGrip ? -0.06 : -0.25;
    const targetLeftZ = leftGrip ? -0.5 : -0.46;
    this.leftViewMount.position.lerp(new THREE.Vector3(targetLeftX, targetLeftY, targetLeftZ), Math.min(1, dt * 16));
    this.leftViewMount.rotation.set(leftGrip ? 0.08 : 0.35, leftGrip ? 0.15 : 0.55, 0);

    // Animate right ripper view-model (pistol recoil vs diagonal plasma slash)
    this.recoilAmount = Math.max(0, this.recoilAmount - dt * 0.55);
    if (this.slashAnimTimer > 0) {
      this.slashAnimTimer = Math.max(0, this.slashAnimTimer - dt);
    }
    if (activeTool === 'cleaver' && rightTriggerJustPressed && this.slashAnimTimer <= 0.04) {
      this.triggerDesktopSlash();
    }

    if (activeTool === 'cleaver' && this.slashAnimTimer > 0) {
      const p = 1 - this.slashAnimTimer / 0.24;
      const swing = Math.sin(p * Math.PI);
      this.rightViewMount.position.set(0.32 - swing * 0.36, -0.14 - swing * 0.08, -0.52 - swing * 0.16);
      this.rightViewMount.rotation.set(-0.2 - swing * 0.9, 0.15 + swing * 1.1, -0.6 + swing * 1.3);
    } else {
      this.rightViewMount.position.set(0.31, -0.22, -0.46 + this.recoilAmount);
      this.rightViewMount.rotation.set(this.recoilAmount * 1.8, 0, activeTool === 'cleaver' ? -0.25 : 0);
    }

    this.rightViewMount.updateMatrixWorld(true);
    this.leftViewMount.updateMatrixWorld(true);

    const headWorldPos = new THREE.Vector3();
    const headWorldQuat = new THREE.Quaternion();
    this.camera.getWorldPosition(headWorldPos);
    this.camera.getWorldQuaternion(headWorldQuat);
    const headWorldForward = new THREE.Vector3(0, 0, -1).applyQuaternion(headWorldQuat).normalize();

    const rightHandWorldPos = new THREE.Vector3();
    const rightHandWorldQuat = new THREE.Quaternion();
    this.rightViewMount.getWorldPosition(rightHandWorldPos);
    this.rightViewMount.getWorldQuaternion(rightHandWorldQuat);

    const leftHandWorldPos = new THREE.Vector3();
    const leftHandWorldQuat = new THREE.Quaternion();
    this.leftViewMount.getWorldPosition(leftHandWorldPos);
    this.leftViewMount.getWorldQuaternion(leftHandWorldQuat);

    // Desktop aims along center crosshair ray for crisp FPS precision
    const rightHandForward = headWorldForward.clone();
    const leftHandForward = headWorldForward.clone();

    const virtualSlashSpeed = activeTool === 'cleaver' && this.slashAnimTimer > 0.04 ? 7.4 : 0;
    const rightHandVelocity = headWorldForward.clone().multiplyScalar(virtualSlashSpeed);

    return {
      isXRActive: false,
      moveX,
      moveY,
      snapTurnX: 0,
      jumpPressed,
      leftTrigger,
      leftGrip,
      rightTrigger,
      rightTriggerJustPressed,
      toggleToolJustPressed,
      vrConfirmJustPressed: false,
      rightHandWorldPos,
      rightHandWorldQuat,
      rightHandForward,
      rightHandVelocity,
      rightHandSpeed: virtualSlashSpeed,
      leftHandWorldPos,
      leftHandWorldQuat,
      leftHandForward,
      headWorldPos,
      headWorldForward
    };
  }
}
