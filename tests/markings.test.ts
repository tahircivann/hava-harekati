import { describe, expect, it } from 'vitest';
import { inscriptionOf } from '../src/presentation/rendering/Markings';

describe('what is written on an aircraft', () => {
  it('takes two letters of the name and the place in the list of pilots', () => {
    expect(inscriptionOf('Deniz', 0, 1)).toEqual({ letters: 'DE', number: '01' });
    expect(inscriptionOf('çağrı', 7, 1)).toEqual({ letters: 'ÇA', number: '08' });
  });

  it('writes Turkish capitals', () => {
    expect(inscriptionOf('ipek', 1, 1).letters).toBe('İP');
    expect(inscriptionOf('ılgaz', 1, 1).letters).toBe('IL');
  });

  it('skips what cannot be painted with a stencil', () => {
    expect(inscriptionOf(' _🦅 K7 ', 2, 1).letters).toBe('K7');
    expect(inscriptionOf('🦅🦅', 2, 1).letters).toBe('');
  });

  it('gives enemies without a name two digits that never change', () => {
    for (let seed = -50; seed < 100; seed += 0.37) {
      const { letters, number } = inscriptionOf('', -1, seed);
      expect(letters).toBe('');
      expect(number).toMatch(/^[1-9]\d$/);
      expect(inscriptionOf('', -1, seed).number).toBe(number);
    }
  });
});
