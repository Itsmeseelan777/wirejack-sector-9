import { describe, expect, it } from 'vitest';
import { CampaignState } from '../src/gameplay/GameManager';

describe('CampaignState progression & Blackout Protocol Endless mode', () => {
  it('progresses through 3 shield pylons -> barrier drop -> node destroy -> victory', () => {
    const state = new CampaignState();
    state.startCampaign();

    expect(state.phase).toBe('campaign_pylons');
    expect(state.pylonsRemaining).toBe(3);
    expect(state.integrity).toBe(100);

    // Cannot destroy Signal Node early
    expect(state.onSignalNodeDestroyed()).toBe(false);

    // Destroy Pylons 1 & 2
    expect(state.onPylonDestroyed().shieldDropped).toBe(false);
    expect(state.pylonsRemaining).toBe(2);
    expect(state.phase).toBe('campaign_pylons');

    expect(state.onPylonDestroyed().shieldDropped).toBe(false);
    expect(state.pylonsRemaining).toBe(1);

    // Destroy Pylon 3 -> Barrier drops!
    expect(state.onPylonDestroyed().shieldDropped).toBe(true);
    expect(state.pylonsRemaining).toBe(0);
    expect(state.phase).toBe('campaign_node');

    // Destroy Signal Node -> Victory!
    expect(state.onSignalNodeDestroyed()).toBe(true);
    expect(state.phase).toBe('victory');
    expect(state.score).toBeGreaterThan(2000);
  });

  it('unlocks Endless Blackout Protocol with escalating waves & distinct overclocks', () => {
    const state = new CampaignState();
    state.startCampaign();
    state.onPylonDestroyed();
    state.onPylonDestroyed();
    state.onPylonDestroyed();
    state.onSignalNodeDestroyed();

    const firstBuff = state.launchBlackoutProtocol(0.0);
    expect(state.phase).toBe('endless');
    expect(state.endlessWave).toBe(1);
    expect(state.scoreMultiplier).toBe(1.5);
    expect(state.overclocks.has(firstBuff)).toBe(true);

    const secondBuff = state.advanceEndlessWave(0.0);
    expect(state.endlessWave).toBe(2);
    expect(state.scoreMultiplier).toBe(2.0);
    expect(secondBuff).not.toBeNull();
    expect(secondBuff).not.toBe(firstBuff);
    expect(state.overclocks.size).toBe(2);
  });

  it('transitions to game_over when neural integrity reaches 0 and resets cleanly', () => {
    const state = new CampaignState();
    state.startCampaign();
    state.damageIntegrity(120);

    expect(state.integrity).toBe(0);
    expect(state.phase).toBe('game_over');

    state.startCampaign();
    expect(state.phase).toBe('campaign_pylons');
    expect(state.integrity).toBe(100);
    expect(state.pylonsRemaining).toBe(3);
  });
});
