import { describe, it, expect } from 'vitest';
import { MONTH_NAMES, monthFromSelectValue, monthLabel } from './months';

/*
 * The one place the app turns a stored month into words.
 *
 * Both directions are lossy in a way that fails quietly: a month the owner
 * picked but that renders as "undefined", and a `<select>`'s empty string parsed
 * into month `0` — which the column's check constraint would then reject, on a
 * save the form had already accepted.
 */
describe('shared/lib/months — monthLabel', () => {
  it('names the twelve months', () => {
    expect(MONTH_NAMES).toHaveLength(12);
    expect(monthLabel(1)).toBe('January');
    expect(monthLabel(12)).toBe('December');
  });

  it('reads an unset month as the app em dash, never as undefined', () => {
    expect(monthLabel(null)).toBe('—');
    expect(monthLabel(undefined)).toBe('—');
  });

  it('reads a value outside 1-12 as unset rather than throwing', () => {
    // The column's check constraint should make these impossible; a list screen
    // is still the wrong place to find out otherwise.
    expect(monthLabel(0)).toBe('—');
    expect(monthLabel(13)).toBe('—');
  });
});

describe('shared/lib/months — monthFromSelectValue', () => {
  it('reads the twelve options back as numbers', () => {
    expect(monthFromSelectValue('1')).toBe(1);
    expect(monthFromSelectValue('12')).toBe(12);
  });

  it('reads the empty option as no month, not as January', () => {
    // `Number('')` is `0`, which is the trap this helper exists to close.
    expect(monthFromSelectValue('')).toBeNull();
  });

  it('refuses anything that is not one of the twelve', () => {
    expect(monthFromSelectValue('0')).toBeNull();
    expect(monthFromSelectValue('13')).toBeNull();
    expect(monthFromSelectValue('3.5')).toBeNull();
    expect(monthFromSelectValue('december')).toBeNull();
  });
});
