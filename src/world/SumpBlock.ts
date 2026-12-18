import * as THREE from 'three';
import {
  createAsphaltWetTexture,
  createConcreteGritTexture,
  createCorrugatedMetalTexture,
  createGlowPlane,
  createGlowSprite,
  createInkedMesh,
  createNeonSignTexture,
  createToonMaterial,
  getSharedInkMaterial
} from '../graphics/ToonOutline';

export interface WorldCollider {
  id: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface GrappleAnchor {
  id: string;
  position: THREE.Vector3;
  kind: 'rail' | 'drone';
  radius: number;
  active: boolean;
  lockRing?: THREE.Mesh;
}

export interface PylonPlacement {
  id: string;
  position: THREE.Vector3;
  conduitGroup: THREE.Group;
}

export interface SumpWorld {
  root: THREE.Group;
  colliders: WorldCollider[];
  raycastTargets: THREE.Object3D[];
  grappleAnchors: GrappleAnchor[];
  pylonPlacements: PylonPlacement[];
  signalNodeAnchor: THREE.Vector3;
  terminalMesh: THREE.Mesh;
  terminalPosition: THREE.Vector3;
  dronePatrolPoints: THREE.Vector3[];
  turretPlacements: Array<{ position: THREE.Vector3; yaw: number }>;
  update: (dt: number, elapsed: number, playerPos: THREE.Vector3) => void;
}

export const ARENA_HALF_EXTENT = 22.0;

export function buildSumpWorld(scene: THREE.Scene): SumpWorld {
  const root = new THREE.Group();
  root.name = 'sump_world';
  scene.add(root);

  // Dark cyberpunk smog fog & backdrop
  scene.background = new THREE.Color(0x060711);
  scene.fog = new THREE.FogExp2(0x070814, 0.0115);

  // Quest-optimized lighting: Hemisphere + 1 Key Directional + <= 3 PointLights (no expensive shadow maps)
  const hemi = new THREE.HemisphereLight(0x4b62b8, 0x160a22, 0.95);
  root.add(hemi);

  const keyDir = new THREE.DirectionalLight(0xb2d8ff, 1.25);
  keyDir.position.set(18, 34, 20);
  root.add(keyDir);

  const bazaarLight = new THREE.PointLight(0x00f0ff, 18, 32, 1.4);
  bazaarLight.position.set(0, 6.5, 10);
  root.add(bazaarLight);

  const relayLight = new THREE.PointLight(0xff2288, 22, 34, 1.4);
  relayLight.position.set(0, 20.5, -2);
  root.add(relayLight);

  const alleyAmberLight = new THREE.PointLight(0xff9900, 14, 26, 1.5);
  alleyAmberLight.position.set(-11, 5.5, -5);
  root.add(alleyAmberLight);

  const colliders: WorldCollider[] = [];
  const raycastTargets: THREE.Object3D[] = [];
  const grappleAnchors: GrappleAnchor[] = [];

  // Shared procedural textures & toon materials
  const asphaltTex = createAsphaltWetTexture();
  const concreteTex = createConcreteGritTexture('#2a3146', '#1c2132', 2, 2);
  const darkConcreteTex = createConcreteGritTexture('#1b2030', '#121521', 3, 3);
  const containerCyanTex = createCorrugatedMetalTexture('#1f384d', '#00f0ff');
  const containerRustTex = createCorrugatedMetalTexture('#44262b', '#ffb800');
  const containerPurpleTex = createCorrugatedMetalTexture('#2a2042', '#ff2288');

  const matAsphalt = createToonMaterial({
    color: 0xffffff,
    map: asphaltTex.map,
    bumpMap: asphaltTex.bumpMap,
    bumpScale: 0.05,
    emissive: 0xffffff,
    emissiveMap: asphaltTex.emissiveMap,
    emissiveIntensity: 0.75
  });
  const matConcrete = createToonMaterial({ map: concreteTex, color: 0xd0d8ee });
  const matDarkConcrete = createToonMaterial({ map: darkConcreteTex, color: 0x9aa4c4 });
  const matContainerCyan = createToonMaterial({ map: containerCyanTex, color: 0xe2f5ff });
  const matContainerRust = createToonMaterial({ map: containerRustTex, color: 0xffe8d6 });
  const matContainerPurple = createToonMaterial({ map: containerPurpleTex, color: 0xf4dcff });
  const matSteel = createToonMaterial({ color: 0x262e45 });
  const matCyanNeon = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
  const matMagentaNeon = new THREE.MeshBasicMaterial({ color: 0xff2288 });
  const matAmberNeon = new THREE.MeshBasicMaterial({ color: 0xffb800 });

  // Helper to create an inked solid box + register AABB collider + hitscan target
  const addSolidBox = (
    id: string,
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    material: THREE.Material,
    outlineThickness = 0.055,
    registerCollider = true
  ): THREE.Mesh => {
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    const mesh = createInkedMesh(geo, material, outlineThickness, 'box');
    mesh.position.set(cx, cy, cz);
    mesh.name = id;
    root.add(mesh);
    if (registerCollider) {
      colliders.push({
        id,
        minX: cx - sx / 2,
        maxX: cx + sx / 2,
        minY: cy - sy / 2,
        maxY: cy + sy / 2,
        minZ: cz - sz / 2,
        maxZ: cz + sz / 2
      });
      raycastTargets.push(mesh);
    }
    return mesh;
  };

  // Helper to create a high-visibility cyan Grapple Anchor Rail
  const addGrappleRail = (id: string, x: number, y: number, z: number, yaw = 0, length = 2.6) => {
    const railGroup = new THREE.Group();
    railGroup.position.set(x, y, z);
    railGroup.rotation.y = yaw;

    const barGeo = new THREE.CylinderGeometry(0.11, 0.11, length, 8);
    barGeo.rotateZ(Math.PI / 2);
    const barMesh = createInkedMesh(barGeo, matCyanNeon, 0.035, 'uniform');
    railGroup.add(barMesh);

    // Inked mounting brackets
    const bracketGeo = new THREE.BoxGeometry(0.24, 0.36, 0.34);
    const bLeft = createInkedMesh(bracketGeo, matSteel, 0.03, 'box');
    bLeft.position.x = -length * 0.48;
    const bRight = createInkedMesh(bracketGeo, matSteel, 0.03, 'box');
    bRight.position.x = length * 0.48;
    railGroup.add(bLeft, bRight);

    // Additive cyan halo sprite
    const glow = createGlowSprite(0x00f0ff, 2.5, 0.72);
    railGroup.add(glow);

    // Target lock diamond ring (lights up when aimed)
    const lockGeo = new THREE.TorusGeometry(0.55, 0.045, 6, 4);
    const lockMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const lockRing = new THREE.Mesh(lockGeo, lockMat);
    lockRing.raycast = () => {};
    railGroup.add(lockRing);

    root.add(railGroup);
    grappleAnchors.push({
      id,
      position: new THREE.Vector3(x, y, z),
      kind: 'rail',
      radius: 1.45,
      active: true,
      lockRing
    });
  };

  // Helper to mount neon kanji / cyber billboards with additive glow aura
  const addNeonSign = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    yaw: number,
    headline: string,
    subtitle: string,
    neonHex: string,
    glowColor: number
  ) => {
    const tex = createNeonSignTexture(headline, subtitle, neonHex);
    const signMat = new THREE.MeshBasicMaterial({ map: tex });
    const signGeo = new THREE.BoxGeometry(w, h, 0.16);
    const signMesh = createInkedMesh(signGeo, signMat, 0.04, 'box');
    signMesh.position.set(x, y, z);
    signMesh.rotation.y = yaw;

    const glow = createGlowPlane(glowColor, w * 1.4, h * 1.5, 0.34);
    glow.position.z = 0.14;
    signMesh.add(glow);

    root.add(signMesh);
  };

  // ===========================================================================
  // TIER 1: ALLEY FLOOR (NEON BAZAAR, y = 0)
  // ===========================================================================
  const floorGeo = new THREE.PlaneGeometry(46, 46);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMesh = new THREE.Mesh(floorGeo, matAsphalt);
  floorMesh.name = 'bazaar_asphalt';
  root.add(floorMesh);
  raycastTargets.push(floorMesh);

  // Perimeter mega-slum enclosure walls (keep playspace sealed 45m x 45m)
  addSolidBox('wall_north', 0, 13, -23.5, 48, 26, 2, matDarkConcrete, 0.08);
  addSolidBox('wall_south', 0, 13, 23.5, 48, 26, 2, matDarkConcrete, 0.08);
  addSolidBox('wall_west', -23.5, 13, 0, 2, 26, 48, matDarkConcrete, 0.08);
  addSolidBox('wall_east', 23.5, 13, 0, 2, 26, 48, matDarkConcrete, 0.08);

  // Bazaar Street Cover: Dumpsters, Shipping Crates, Market Stalls
  addSolidBox('crate_spawn_left', -5.4, 0.75, 10.5, 2.2, 1.5, 2.2, matContainerRust);
  addSolidBox('crate_spawn_left_top', -5.8, 2.0, 10.2, 1.2, 1.0, 1.2, matContainerCyan);
  addSolidBox('dumpster_center', -1.8, 0.7, 5.2, 2.8, 1.4, 1.6, matContainerCyan);
  addSolidBox('crate_east_step1', 8.8, 1.0, 6.2, 2.4, 2.0, 2.4, matContainerRust);
  addSolidBox('crate_east_step2', 11.2, 2.0, 3.8, 2.4, 4.0, 2.4, matContainerPurple);

  // Alley Market Stalls with glowing awnings
  addSolidBox('stall_west', -8.8, 1.4, 12.8, 3.4, 2.8, 2.6, matConcrete);
  const awningW = createInkedMesh(new THREE.BoxGeometry(3.8, 0.16, 1.6), matMagentaNeon, 0.03);
  awningW.position.set(-8.8, 2.75, 11.0);
  awningW.rotation.x = 0.28;
  root.add(awningW);

  // Pylon #1 raised Bazaar Overlook Pad (East Bazaar)
  addSolidBox('pylon1_pad', 14.5, 0.7, 8.5, 5.2, 1.4, 5.2, matConcrete);

  // Ripper Upgrade / Mode Terminal near Spawn (front-right of player)
  const terminalPos = new THREE.Vector3(4.2, 0, 11.2);
  const terminalMesh = addSolidBox(
    'ripper_terminal',
    terminalPos.x,
    1.15,
    terminalPos.z,
    1.4,
    2.3,
    0.9,
    matSteel,
    0.045
  );
  const termScreen = createInkedMesh(
    new THREE.PlaneGeometry(1.05, 0.8),
    new THREE.MeshBasicMaterial({
      map: createNeonSignTexture('RIPPER OS', 'MODE TERMINAL', '#00f0ff', '#07101f')
    }),
    0.02
  );
  termScreen.position.set(0, 0.35, 0.47);
  terminalMesh.add(termScreen);
  const termGlow = createGlowSprite(0x00f0ff, 2.4, 0.55);
  termGlow.position.set(0, 0.55, 0.65);
  terminalMesh.add(termGlow);

  // ===========================================================================
  // TIER 2: MID-TIER ROOFTOPS (6m - 14m) & STEPPED CLIMB ROUTES
  // ===========================================================================
  // West Container Apartments (y = 6.0m -> y = 8.8m -> y = 11.6m)
  addSolidBox('west_block_base', -15.0, 3.0, 6.0, 9.0, 6.0, 9.0, matConcrete);
  addSolidBox('west_step_ledge', -9.8, 1.6, 8.2, 2.2, 3.2, 2.8, matContainerCyan);
  addSolidBox('west_step_ledge2', -10.2, 3.8, 5.0, 2.0, 1.4, 2.4, matContainerRust);

  addSolidBox('west_mid_container', -15.5, 4.4, -4.5, 8.2, 8.8, 9.6, matContainerPurple);
  addSolidBox('west_nw_tower', -15.5, 5.8, -14.2, 8.2, 11.6, 7.6, matContainerCyan);

  // East High-Rise Block (y = 6.4m -> y = 13.0m)
  addSolidBox('east_block_low', 15.0, 3.2, -2.5, 8.6, 6.4, 8.4, matConcrete);
  addSolidBox('east_high_stack', 15.0, 6.5, -12.0, 9.0, 13.0, 8.4, matContainerRust);
  addSolidBox('east_mid_bridge_step', 13.8, 9.6, -6.2, 3.6, 0.7, 3.8, matSteel);

  // North Elevated Catwalk Bridge (y = 10.5m)
  addSolidBox('north_catwalk', 0, 10.25, -14.5, 22.0, 0.5, 3.2, matSteel);
  // Neon trim strip along north catwalk
  const catwalkTrim = new THREE.Mesh(new THREE.BoxGeometry(22.0, 0.14, 0.14), matCyanNeon);
  catwalkTrim.position.set(0, 10.35, -12.88);
  root.add(catwalkTrim);

  // Overhead Bazaar Neon Sign Gantry Beam (spans across center alley at y = 7.6m)
  addSolidBox('bazaar_gantry_beam', 0, 7.6, 8.5, 16.0, 0.45, 0.6, matSteel, 0.04, false);
  addSolidBox('bazaar_gantry_post_w', -8.0, 3.8, 8.5, 0.5, 7.6, 0.5, matSteel);
  addSolidBox('bazaar_gantry_post_e', 8.0, 3.8, 8.5, 0.5, 7.6, 0.5, matSteel);
  for (const bx of [-8.0, 8.0]) {
    const beacon = createInkedMesh(new THREE.BoxGeometry(0.38, 0.28, 0.38), matAmberNeon, 0.025);
    beacon.position.set(bx, 7.9, 8.5);
    root.add(beacon);
  }

  // ===========================================================================
  // TIER 3: UPPER RELAY PLATFORM (y = 18m)
  // ===========================================================================
  addSolidBox('relay_platform', 0, 17.55, -2.0, 11.2, 0.9, 11.2, matConcrete, 0.06);

  // 4 Brutalist angled support legs holding up the 18m platform
  const legOffsets: Array<[number, number]> = [
    [-4.3, -6.3],
    [4.3, -6.3],
    [-4.3, 2.3],
    [4.3, 2.3]
  ];
  for (let i = 0; i < legOffsets.length; i++) {
    const [lx, lz] = legOffsets[i];
    addSolidBox(`relay_leg_${i}`, lx, 8.6, lz, 1.15, 17.2, 1.15, matDarkConcrete, 0.05);
  }

  // Relay deck perimeter safety trim & neon edge glow
  const relayEdgeTrim = createInkedMesh(
    new THREE.BoxGeometry(11.4, 0.2, 11.4),
    matMagentaNeon,
    0.03
  );
  relayEdgeTrim.position.set(0, 17.95, -2.0);
  // Hollow visual ring feel using 4 slim edge rails instead of solid plate
  relayEdgeTrim.visible = false;
  const edgeRailGeoX = new THREE.BoxGeometry(11.3, 0.16, 0.18);
  const edgeRailGeoZ = new THREE.BoxGeometry(0.18, 0.16, 11.3);
  for (const dz of [-5.55, 5.55]) {
    const r = new THREE.Mesh(edgeRailGeoX, matMagentaNeon);
    r.position.set(0, 18.02, -2.0 + dz);
    root.add(r);
  }
  for (const dx of [-5.55, 5.55]) {
    const r = new THREE.Mesh(edgeRailGeoZ, matMagentaNeon);
    r.position.set(dx, 18.02, -2.0);
    root.add(r);
  }

  // ===========================================================================
  // INSTANCED ARCHITECTURAL RIBS (Batch repetitive framing for 90fps)
  // ===========================================================================
  const ribGeo = new THREE.BoxGeometry(0.28, 12.0, 0.36);
  const ribPositions: Array<[number, number, number, number]> = [
    [-22.2, 6, -15, 0],
    [-22.2, 6, -7, 0],
    [-22.2, 6, 1, 0],
    [-22.2, 6, 9, 0],
    [22.2, 6, -15, 0],
    [22.2, 6, -7, 0],
    [22.2, 6, 1, 0],
    [22.2, 6, 9, 0],
    [-14, 15, -22.2, Math.PI / 2],
    [-5, 15, -22.2, Math.PI / 2],
    [5, 15, -22.2, Math.PI / 2],
    [14, 15, -22.2, Math.PI / 2]
  ];
  const ribInstanced = new THREE.InstancedMesh(ribGeo, matSteel, ribPositions.length);
  const ribInkInstanced = new THREE.InstancedMesh(ribGeo, getSharedInkMaterial(), ribPositions.length);
  ribInkInstanced.raycast = () => {};
  const dummy = new THREE.Object3D();
  ribPositions.forEach(([rx, ry, rz, rot], idx) => {
    dummy.position.set(rx, ry, rz);
    dummy.rotation.set(0, rot, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    ribInstanced.setMatrixAt(idx, dummy.matrix);

    dummy.scale.set(1.22, 1.01, 1.22);
    dummy.updateMatrix();
    ribInkInstanced.setMatrixAt(idx, dummy.matrix);
  });
  ribInstanced.instanceMatrix.needsUpdate = true;
  ribInkInstanced.instanceMatrix.needsUpdate = true;
  root.add(ribInstanced, ribInkInstanced);

  // ===========================================================================
  // NEON SIGNS & CYBERPUNK STREET DRESSING
  // ===========================================================================
  addNeonSign(0, 6.25, 8.25, 5.4, 2.0, 0, '九区 // SECTOR 9', 'WELCOME TO THE SUMP', '#00f0ff', 0x00f0ff);
  addNeonSign(-10.8, 5.4, 6.2, 4.2, 1.8, Math.PI / 2, '電脳屋 CYBER', 'BLACKMARKET MODS', '#ff2288', 0xff2288);
  addNeonSign(10.5, 5.8, -2.5, 4.4, 1.8, -Math.PI / 2, 'VEXCORP // 警告', 'RESTRICTED RELAY', '#ffb800', 0xffb800);
  addNeonSign(0, 14.5, -22.2, 8.4, 2.8, 0, '黒市 BLACK-BIZ', 'NO SIGNAL BEYOND', '#ff2288', 0xff2288);
  addNeonSign(-11.2, 10.6, -14.2, 3.8, 1.5, Math.PI / 2, 'UPLINK-02', 'GRID ACCESS', '#00f0ff', 0x00f0ff);

  // ===========================================================================
  // GRAPPLE ANCHOR RAILS (11 strategic high-visibility cyan rails)
  // ===========================================================================
  addGrappleRail('rail_gantry_center', 0, 8.1, 8.5, 0, 3.2);
  addGrappleRail('rail_west_low', -10.3, 6.55, 5.6, Math.PI / 2, 2.6);
  addGrappleRail('rail_west_mid', -11.2, 9.35, -4.5, Math.PI / 2, 2.8);
  addGrappleRail('rail_west_nw', -11.2, 12.15, -13.6, Math.PI / 2, 2.6);
  addGrappleRail('rail_east_low', 10.4, 6.95, -2.5, Math.PI / 2, 2.6);
  addGrappleRail('rail_east_high', 10.3, 13.55, -11.8, Math.PI / 2, 2.8);
  addGrappleRail('rail_north_catwalk', 0, 11.4, -13.1, 0, 3.0);
  addGrappleRail('rail_relay_sw', -5.7, 18.0, 3.6, 0, 2.4);
  addGrappleRail('rail_relay_se', 5.7, 18.0, 3.6, 0, 2.4);
  addGrappleRail('rail_relay_nw', -5.7, 18.0, -7.6, 0, 2.4);
  addGrappleRail('rail_relay_ne', 5.7, 18.0, -7.6, 0, 2.4);

  // ===========================================================================
  // 3 SHIELD PYLON PLACEMENTS + VISIBLE NEON CONDUITS TO SIGNAL NODE
  // ===========================================================================
  const signalNodeAnchor = new THREE.Vector3(0, 19.75, -2.0);

  const buildConduit = (from: THREE.Vector3, midWaypoints: THREE.Vector3[]): THREE.Group => {
    const group = new THREE.Group();
    const pts = [from, ...midWaypoints, signalNodeAnchor];
    const conduitMat = new THREE.MeshBasicMaterial({ color: 0xff2288 });

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dir = new THREE.Vector3().subVectors(b, a);
      const len = dir.length();
      const segGeo = new THREE.CylinderGeometry(0.11, 0.11, len, 6);
      const segMesh = createInkedMesh(segGeo, conduitMat, 0.03, 'uniform');
      segMesh.position.copy(a).add(b).multiplyScalar(0.5);
      segMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      group.add(segMesh);
    }
    root.add(group);
    return group;
  };

  const pylon1Pos = new THREE.Vector3(14.5, 1.4, 8.5);
  const pylon2Pos = new THREE.Vector3(-15.5, 8.8, -5.5);
  const pylon3Pos = new THREE.Vector3(15.0, 13.0, -12.0);

  const pylonPlacements: PylonPlacement[] = [
    {
      id: 'pylon_east_bazaar',
      position: pylon1Pos,
      conduitGroup: buildConduit(pylon1Pos.clone().add(new THREE.Vector3(0, 2.4, 0)), [
        new THREE.Vector3(10.5, 9.5, 5.5),
        new THREE.Vector3(4.5, 16.5, 1.5)
      ])
    },
    {
      id: 'pylon_west_roof',
      position: pylon2Pos,
      conduitGroup: buildConduit(pylon2Pos.clone().add(new THREE.Vector3(0, 2.4, 0)), [
        new THREE.Vector3(-11.0, 13.0, -4.5),
        new THREE.Vector3(-4.5, 16.8, -3.0)
      ])
    },
    {
      id: 'pylon_ne_tower',
      position: pylon3Pos,
      conduitGroup: buildConduit(pylon3Pos.clone().add(new THREE.Vector3(0, 2.4, 0)), [
        new THREE.Vector3(9.5, 16.0, -9.0),
        new THREE.Vector3(4.5, 17.5, -5.0)
      ])
    }
  ];

  // ===========================================================================
  // ENEMY PATROL & TURRET COORDINATES
  // ===========================================================================
  const dronePatrolPoints = [
    new THREE.Vector3(-4.5, 4.2, 2.5),
    new THREE.Vector3(7.5, 5.0, 4.0),
    new THREE.Vector3(-11.5, 11.4, -4.0),
    new THREE.Vector3(0.0, 13.5, -13.5),
    new THREE.Vector3(10.5, 15.2, -9.5),
    new THREE.Vector3(0.0, 21.5, 1.5)
  ];

  const turretPlacements = [
    { position: new THREE.Vector3(-12.0, 6.0, 7.5), yaw: Math.PI * 0.25 },
    { position: new THREE.Vector3(11.6, 6.4, -2.5), yaw: -Math.PI * 0.55 }
  ];

  // ===========================================================================
  // DISTANT SPIRE CROWN MONOLITH & MEGA-CITY SKYLINE
  // ===========================================================================
  const skylineGroup = new THREE.Group();
  skylineGroup.name = 'distant_skyline';

  const spireMat = createToonMaterial({ color: 0x171c34 });
  const spireMain = createInkedMesh(new THREE.BoxGeometry(24, 175, 22), spireMat, 0.45, 'box');
  spireMain.position.set(4, 87, -86);
  skylineGroup.add(spireMain);

  const spireCrown = createInkedMesh(new THREE.BoxGeometry(14, 38, 14), spireMat, 0.4, 'box');
  spireCrown.position.set(4, 185, -86);
  skylineGroup.add(spireCrown);

  // Glowing vertical magenta core slit on Spire Crown
  const spireSlit = new THREE.Mesh(
    new THREE.PlaneGeometry(1.8, 140),
    new THREE.MeshBasicMaterial({ color: 0xff2288 })
  );
  spireSlit.position.set(4, 102, -74.7);
  skylineGroup.add(spireSlit);

  const spireBeacon = createGlowSprite(0xff2288, 24, 0.9);
  spireBeacon.position.set(4, 206, -86);
  skylineGroup.add(spireBeacon);

  // Flanking distant megablocks
  const bgTowers: Array<[number, number, number, number, number]> = [
    [-68, 70, -95, 22, 140],
    [-38, 52, -105, 18, 104],
    [48, 62, -102, 20, 124],
    [82, 48, -92, 24, 96]
  ];
  for (const [tx, ty, tz, tw, th] of bgTowers) {
    const b = createInkedMesh(new THREE.BoxGeometry(tw, th, tw), spireMat, 0.3, 'box');
    b.position.set(tx, ty, tz);
    skylineGroup.add(b);
  }
  root.add(skylineGroup);

  // ===========================================================================
  // INSTANCED CYBERPUNK RAIN (720 fast vertical streaks)
  // ===========================================================================
  const rainCount = 720;
  const rainGeo = new THREE.BoxGeometry(0.025, 1.35, 0.025);
  const rainMat = new THREE.MeshBasicMaterial({
    color: 0x7ae8ff,
    transparent: true,
    opacity: 0.36,
    depthWrite: false
  });
  const rainMesh = new THREE.InstancedMesh(rainGeo, rainMat, rainCount);
  rainMesh.name = 'rain_instanced';
  rainMesh.frustumCulled = false;
  rainMesh.raycast = () => {};

  const rainOffsets = new Float32Array(rainCount * 3);
  const rainSpeeds = new Float32Array(rainCount);
  for (let i = 0; i < rainCount; i++) {
    rainOffsets[i * 3 + 0] = (Math.random() - 0.5) * 44;
    rainOffsets[i * 3 + 1] = Math.random() * 28;
    rainOffsets[i * 3 + 2] = (Math.random() - 0.5) * 44;
    rainSpeeds[i] = 24 + Math.random() * 12;
  }
  root.add(rainMesh);

  const update = (dt: number, elapsed: number, playerPos: THREE.Vector3) => {
    // Update rain wrapping around arena/player volume
    for (let i = 0; i < rainCount; i++) {
      let rx = rainOffsets[i * 3 + 0];
      let ry = rainOffsets[i * 3 + 1] - rainSpeeds[i] * dt;
      let rz = rainOffsets[i * 3 + 2];

      if (ry < 0) {
        ry += 28;
        rx = playerPos.x + (Math.random() - 0.5) * 40;
        rz = playerPos.z + (Math.random() - 0.5) * 40;
      }

      rainOffsets[i * 3 + 0] = rx;
      rainOffsets[i * 3 + 1] = ry;
      rainOffsets[i * 3 + 2] = rz;

      dummy.position.set(rx, ry, rz);
      dummy.rotation.set(0, 0, 0.04);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      rainMesh.setMatrixAt(i, dummy.matrix);
    }
    rainMesh.instanceMatrix.needsUpdate = true;

    // Pulse grapple rail lock rings subtly
    const pulse = 0.85 + Math.sin(elapsed * 5.2) * 0.14;
    for (const anchor of grappleAnchors) {
      if (anchor.lockRing) {
        anchor.lockRing.rotation.z = elapsed * 1.4;
        anchor.lockRing.scale.setScalar(pulse);
      }
    }

    // Pulse distant Spire beacon
    const beaconScale = 18 + Math.sin(elapsed * 3.0) * 6;
    spireBeacon.scale.set(beaconScale, beaconScale, 1);
  };

  return {
    root,
    colliders,
    raycastTargets,
    grappleAnchors,
    pylonPlacements,
    signalNodeAnchor,
    terminalMesh,
    terminalPosition: terminalPos,
    dronePatrolPoints,
    turretPlacements,
    update
  };
}
