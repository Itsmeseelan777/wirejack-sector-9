import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { computeMeleeDamage, computeShieldDeflection } from '../src/mechanics/Combat';

describe('Combat velocity-scaled melee & Holo-Buckler deflection math', () => {
  it('returns 0 melee damage below minimum swing threshold', () => {
    expect(computeMeleeDamage(1.4, false, 48, 2.6)).toBe(0);
    expect(computeMeleeDamage(2.59, true, 48, 2.6)).toBe(0);
  });

  it('scales melee damage with swing speed and boosts mid-grapple hits by 1.5x', () => {
    const slowHit = computeMeleeDamage(3.0, false, 50, 2.5);
    const fastHit = computeMeleeDamage(9.5, false, 50, 2.5);
    const grappleFastHit = computeMeleeDamage(9.5, true, 50, 2.5);

    expect(slowHit).toBeGreaterThanOrEqual(50);
    expect(fastHit).toBeGreaterThan(slowHit);
    expect(grappleFastHit).toBe(Math.round(fastHit * 1.5));
  });

  it('deflects frontal plasma bolts directly back toward the shooter', () => {
    const shieldPos = new THREE.Vector3(0, 1.4, 10);
    const shieldNormal = new THREE.Vector3(0, 0, -1);
    const shooterPos = new THREE.Vector3(4, 5, -6);
    const boltPos = new THREE.Vector3(0.1, 1.45, 9.7);
    const incomingVel = new THREE.Vector3(-4, -3.5, 16);

    const res = computeShieldDeflection(boltPos, incomingVel, shieldPos, shieldNormal, shooterPos);
    expect(res.deflected).toBe(true);

    const expectedDir = shooterPos.clone().sub(boltPos).normalize();
    const actualDir = res.reflectedVelocity.clone().normalize();
    expect(actualDir.dot(expectedDir)).toBeGreaterThan(0.999);
    expect(res.reflectedVelocity.length()).toBeGreaterThan(incomingVel.length());
  });

  it('does not deflect bolts outside shield radius or striking from behind', () => {
    const shieldPos = new THREE.Vector3(0, 1.4, 10);
    const shieldNormal = new THREE.Vector3(0, 0, -1);

    const farBolt = new THREE.Vector3(3.0, 1.4, 9.7);
    const incomingVel = new THREE.Vector3(0, 0, 16);
    expect(
      computeShieldDeflection(farBolt, incomingVel, shieldPos, shieldNormal).deflected
    ).toBe(false);

    // Bolt travelling same direction as shieldNormal (hitting from behind)
    const rearBoltPos = new THREE.Vector3(0, 1.4, 10.1);
    const rearVel = new THREE.Vector3(0, 0, -16);
    expect(
      computeShieldDeflection(rearBoltPos, rearVel, shieldPos, shieldNormal).deflected
    ).toBe(false);
  });
});
