import { describe, it, expect } from 'vitest';
import { errorMessage } from '../utils/errors.js';

describe('errorMessage', () => {
  it('uses the message of an Error', () => {
    expect(errorMessage(new Error('Rate limited. Wait 5 seconds.'), 'fallback')).toBe('Rate limited. Wait 5 seconds.');
  });

  it('accepts a thrown string', () => {
    expect(errorMessage('Offline', 'fallback')).toBe('Offline');
  });

  it('falls back for empty messages and for values that are not errors', () => {
    expect(errorMessage(new Error(''), 'Simulation failed')).toBe('Simulation failed');
    expect(errorMessage(undefined, 'Simulation failed')).toBe('Simulation failed');
    expect(errorMessage({ message: 'not an Error' }, 'Simulation failed')).toBe('Simulation failed');
    expect(errorMessage(null, 'Simulation failed')).toBe('Simulation failed');
  });
});
