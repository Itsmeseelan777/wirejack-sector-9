import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  computeGrappleLaunchVelocity,
  findBestGrappleTarget,
  resolveAABBCollisions
} from '../src/mechanics/Locomotion';
import { GrappleAnchor, WorldCollider } from '../src/world/SumpBlock';

describe('Locomotion grapple targeting & physics math', () => {
  const anchors: GrappleAnchor[] = [
    {
      id: 'rail_front',
      position: new THREE.Vector3(0, 8, 0),
      kind: 'rail',
      radius: 1.4,
      active: true
    },
    {
      id: 'rail_far',
      position: new THREE.Vector3(0, 8, -45),
      kind: 'rail',
      radius: 1.4,
      active: true
    },
    {
      id: 'rail_side',
      position: new THREE.Vector3(16, 4, 14),
      kind: 'rail',
      radius: 1.4,
      active: true
    },
    {
      id: 'stunned_drone',
      position: new THREE.Vector3(0.4, 7.8, 0.5),
      kind: 'drone',
      radius: 1.35,
      active: false
    }
  ];

  it('selects an active grapple anchor within range and aim cone', () => {
    const origin = new THREE.Vector3(0, 1.6, 14);
    const dir = new THREE.Vector3(0, 8 - 1.6, -14).normalize();

    const match = findBestGrappleTarget(origin, dir, anchors, 28, 0.35);
    expect(match).not.toBeNull();
    expect(match?.anchor.id).toBe('rail_front');
  });

  it('ignores out-of-range and out-of-cone anchors', () => {
    const origin = new THREE.Vector3(0, 1.6, 14);
    const dir = new THREE.Vector3(0, 0, -1);

    const outOfRangeOnly = [anchors[1]];
    expect(findBestGrappleTarget(origin, dir, outOfRangeOnly, 28, 0.35)).toBeNull();

    const offAxisOnly = [anchors[2]];
    expect(findBestGrappleTarget(origin, dir, offAxisOnly, 28, 0.25)).toBeNull();
  });

  it('prioritizes an active stunned drone when aligned', () => {
    const list = anchors.map((a) => ({ ...a, position: a.position.clone() }));
    list[3].active = true;

    const origin = new THREE.Vector3(0, 1.6, 14);
    const dir = new THREE.Vector3(0.3, 6.2, -13.5).normalize();

    const match = findBestGrappleTarget(origin, dir, list, 28, 0.4);
    expect(match?.anchor.id).toBe('stunned_drone');
  });

  it('computes upward + forward momentum launch arc toward anchor', () => {
    const playerPos = new THREE.Vector3(0, 1.2, 12);
    const anchorPos = new THREE.Vector3(0, 8.5, 0);
    const fallingVel = new THREE.Vector3(0, -9.0, 0);

    const nextVel = computeGrappleLaunchVelocity(playerPos, anchorPos, fallingVel, 24, 5.5);
    expect(nextVel.z).toBeLessThan(-4);
    expect(nextVel.y).toBeGreaterThan(0);
  });

  it('lands player on rooftop AABB and clamps to arena boundary', () => {
    const roof: WorldCollider = {
      id: 'west_roof',
      minX: -18,
      maxX: -10,
      minY: 0,
      maxY: 6.0,
      minZ: -5,
      maxZ: 5
    };

    const pos = new THREE.Vector3(-14, 5.8, 0);
    const vel = new THREE.Vector3(0, -3.0, 0);
    const res = resolveAABBCollisions(pos, vel, 0.42, 1.75, [roof], 22);

    expect(res.isGrounded).toBe(true);
    expect(pos.y).toBe(6.0);
    expect(vel.y).toBe(0);

    // Arena wall clamp
    const wallPos = new THREE.Vector3(30, 0, -28);
    const wallVel = new THREE.Vector3(5, 0, -5);
    resolveAABBCollisions(wallPos, wallVel, 0.42, 1.75, [roof], 22);
    expect(wallPos.x).toBeCloseTo(21.58, 2);
    expect(wallPos.z).toBeCloseTo(-21.58, 2);
  });
});
