import { placeholderBrain } from './placeholder-brain.js';
import { makeStoreBrain, BRAIN_CONFIG } from './store-brain.js';

export const PUBLIC_MODES = ['brain', 'baseline'];   // modes a marker may start from the UI

export function getBrain(mode) {
  if (mode === 'brain') return makeStoreBrain();
  if (mode === 'baseline') return placeholderBrain;
  if (mode === 'stress') return makeStoreBrain({ ...BRAIN_CONFIG, targetCoverDays: { short_life: 10, long_life: 20, shelf_stable: 40 } });
  if (mode === 'lean') return makeStoreBrain({ ...BRAIN_CONFIG, safetyFactor: { ...BRAIN_CONFIG.safetyFactor, short_life: 1.0 } });
  throw new Error(`Unknown brain mode: ${mode}`);
}