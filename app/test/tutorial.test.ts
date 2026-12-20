import { describe, expect, it } from 'vitest';
import { getFixture } from '../src/game/fixtures';
import { TUTORIAL_STEPS } from '../src/ui/Tutorial';

describe('first-run tutorial', () => {
  it('covers the six match actions in order', () => {
    expect(TUTORIAL_STEPS.map((step) => step.id)).toEqual([
      'opening-roll',
      'move',
      'hit',
      'bar',
      'bear-off',
      'cube',
    ]);
    for (const step of TUTORIAL_STEPS) {
      expect(step.title.length).toBeGreaterThan(0);
      expect(step.body.length).toBeGreaterThan(0);
      expect(step.drill).toBeDefined();
    }
  });

  it('drills reference real fixtures and valid table URLs', () => {
    for (const step of TUTORIAL_STEPS) {
      const drill = step.drill;
      expect(drill).toBeDefined();
      if (drill === undefined) continue;
      expect(drill.href).toMatch(/^\?.*#\/table$/);
      if (drill.fixture !== null) {
        expect(getFixture(drill.fixture)).not.toBeNull();
        expect(drill.href).toContain(`fixture=${drill.fixture}`);
      }
    }
    expect(TUTORIAL_STEPS.some((step) => step.drill?.fixture === 'tutorial-move')).toBe(true);
    expect(TUTORIAL_STEPS.some((step) => step.drill?.fixture === 'tutorial-hit')).toBe(true);
  });
});
