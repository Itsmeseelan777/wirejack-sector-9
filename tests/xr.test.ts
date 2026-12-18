import { describe, expect, it } from 'vitest';
import { readQuestGamepadAxes, resolveHandednessSlots } from '../src/xr/XRSetup';

describe('Meta Quest WebXR handedness & Touch gamepad mapping', () => {
  it('assigns non-colliding left and right slots regardless of connection order', () => {
    expect(resolveHandednessSlots(['left', 'right'])).toEqual({ leftIdx: 0, rightIdx: 1 });
    expect(resolveHandednessSlots(['right', 'left'])).toEqual({ leftIdx: 1, rightIdx: 0 });
    expect(resolveHandednessSlots(['right', 'none'])).toEqual({ leftIdx: 1, rightIdx: 0 });
    expect(resolveHandednessSlots(['none', 'left'])).toEqual({ leftIdx: 1, rightIdx: 0 });
    expect(resolveHandednessSlots(['none', 'none'])).toEqual({ leftIdx: 0, rightIdx: 1 });
  });

  it('reads Meta Quest Touch thumbstick axes [2, 3] and falls back to 2-axis pads', () => {
    // Standard xr-standard Quest Touch layout: touchpad [0, 0], thumbstick [0.62, -0.84]
    expect(readQuestGamepadAxes([0, 0, 0.62, -0.84])).toEqual([0.62, -0.84]);
    // 4-axis idle
    expect(readQuestGamepadAxes([0, 0, 0, 0])).toEqual([0, 0]);
    // 2-axis fallback emulator
    expect(readQuestGamepadAxes([-0.5, 0.75])).toEqual([-0.5, 0.75]);
    expect(readQuestGamepadAxes(undefined)).toEqual([0, 0]);
  });
});
