import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { NumberField } from './NumberField';

/*
 * A numeric field whose up/down control is HORIZONTAL.
 *
 * The native spinner puts two ~11px arrows in the field's corner; this replaces
 * them with two 24px buttons side by side. Two things are pinned here that the
 * old control could not do: the arrows step by a USABLE amount (a native spinner
 * inherits the input's `step`, so a price stepped by ₱0.01), and they do not
 * steal focus from the field.
 */

function setup(overrides: Partial<Parameters<typeof NumberField>[0]> = {}) {
  const onChange = vi.fn();
  render(<NumberField aria-label="Unit Price" value="100" onChange={onChange} {...overrides} />);
  return { onChange };
}

const up = () => screen.getByRole('button', { name: 'Unit Price: increase' });
const down = () => screen.getByRole('button', { name: 'Unit Price: decrease' });

describe('NumberField', () => {
  it('renders the field and both arrows', () => {
    setup();

    expect(screen.getByRole('spinbutton', { name: 'Unit Price' })).toHaveValue(100);
    expect(up()).toBeInTheDocument();
    expect(down()).toBeInTheDocument();
  });

  it('shows the caller’s text exactly as given', () => {
    setup({ value: '100.50' });

    expect(screen.getByRole('spinbutton', { name: 'Unit Price' })).toHaveValue(100.5);
  });

  it('steps up by one by default', () => {
    const { onChange } = setup();

    fireEvent.click(up());

    expect(onChange).toHaveBeenCalledWith('101');
  });

  it('steps down by one by default', () => {
    const { onChange } = setup();

    fireEvent.click(down());

    expect(onChange).toHaveBeenCalledWith('99');
  });

  it('honours a custom step', () => {
    const { onChange } = setup({ step: 0.5 });

    fireEvent.click(up());

    expect(onChange).toHaveBeenCalledWith('100.5');
  });

  it('rounds to two decimals, so float addition cannot leak', () => {
    const { onChange } = setup({ value: '0.1', step: 0.2 });

    fireEvent.click(up());

    // 0.1 + 0.2 is 0.30000000000000004 in binary floating point.
    expect(onChange).toHaveBeenCalledWith('0.3');
  });

  it('clamps to the minimum', () => {
    const { onChange } = setup({ value: '0', min: 0 });

    fireEvent.click(down());

    expect(onChange).toHaveBeenCalledWith('0');
  });

  it('clamps to the maximum', () => {
    const { onChange } = setup({ value: '100', max: 100 });

    fireEvent.click(up());

    expect(onChange).toHaveBeenCalledWith('100');
  });

  it('steps from zero when the box is empty', () => {
    // Not from `min`: a floor of 0.01 would otherwise make the first press 1.01.
    const { onChange } = setup({ value: '', min: 0.01 });

    fireEvent.click(up());

    expect(onChange).toHaveBeenCalledWith('1');
  });

  it('lifts to the floor when the floor is higher than the step', () => {
    const { onChange } = setup({ value: '', min: 5 });

    fireEvent.click(up());

    expect(onChange).toHaveBeenCalledWith('5');
  });

  it('passes the field’s text straight through, without coercing it to a number', () => {
    const { onChange } = setup();

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Unit Price' }), {
      target: { value: '12.5' },
    });

    // The string "12.5", not the number 12.5 — that is the whole point of the
    // `value: string` contract.
    expect(onChange).toHaveBeenCalledWith('12.5');
  });

  it('cannot hold a trailing decimal point — a limitation of type="number"', () => {
    // The DOM reports "" for "12.", because that is not a valid floating-point
    // string. Characterised rather than fixed: it is the NATIVE input's
    // behaviour, identical before and after this change, and switching the
    // money fields to `type="text"` would be a much larger decision.
    const { onChange } = setup();

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Unit Price' }), {
      target: { value: '12.' },
    });

    expect(onChange).toHaveBeenCalledWith('');
  });

  it('sets step="any" so a centavo is not rejected by native validation', () => {
    // The arrows' step and the input's `step` attribute are deliberately
    // separate: a price needs 100.50 to be VALID, which `step="1"` would forbid.
    setup({ step: 1, min: 0 });

    expect(screen.getByRole('spinbutton', { name: 'Unit Price' })).toHaveAttribute('step', 'any');
  });

  it('does not let the arrows take focus on a mouse press', () => {
    // A caller may treat blur as "the edit is over" — the cart's discount field
    // collapses on blur — so an arrow that focused itself would close the field
    // out from under the cashier clicking it. `fireEvent` returns false when the
    // event's default was prevented.
    setup();

    expect(fireEvent.mouseDown(up())).toBe(false);
    expect(fireEvent.mouseDown(down())).toBe(false);
  });

  it('still steps when the press is prevented', () => {
    const { onChange } = setup();

    fireEvent.mouseDown(up());
    fireEvent.click(up());

    expect(onChange).toHaveBeenCalledWith('101');
  });
});

/*
 * Which edge the arrows sit on, and the padding that keeps the value clear of
 * them.
 *
 * The till's discount and VAT boxes render the value RIGHT-aligned. With the
 * arrows on the right edge — the default — the buttons land exactly where the
 * digits end, which is how a `−` came to be printed over the number. The fix
 * moves the arrows to the LEFT edge; the input's arrow-side padding has to move
 * with them or the gutter is simply missing on the other side.
 *
 * The classes asserted here are the mechanism, not decoration: `left-0.5`/
 * `right-0.5` is what pins the buttons to an edge, and `pl-[54px]`/`pr-[54px]`
 * is the 54px the two 24px buttons plus their gap actually occupy.
 */
describe('NumberField — which edge the arrows sit on', () => {
  /** The absolute wrapper that carries the two buttons to an edge. */
  const arrowStrip = () => up().parentElement as HTMLElement;

  it('keeps both arrows on the right edge by default', () => {
    setup();

    expect(arrowStrip()).toHaveClass('right-0.5');
    expect(arrowStrip()).not.toHaveClass('left-0.5');
    expect(screen.getByRole('spinbutton', { name: 'Unit Price' })).toHaveClass('pr-[54px]');
  });

  it('moves both arrows to the left edge, and the gutter with them, when asked', () => {
    setup({ arrowSide: 'left' });

    expect(arrowStrip()).toHaveClass('left-0.5');
    expect(arrowStrip()).not.toHaveClass('right-0.5');

    const input = screen.getByRole('spinbutton', { name: 'Unit Price' });
    expect(input).toHaveClass('pl-[54px]');
    // The gutter must MOVE, not duplicate: padding on the old edge would leave
    // the value clear of buttons that are no longer there.
    expect(input).not.toHaveClass('pr-[54px]');
  });

  it('keeps the left gutter even when the caller pads the field itself', () => {
    // Exactly the till's classes: a right-aligned value with an 8px gutter on
    // the value's side. A `px-*` shorthand from the caller must not be able to
    // erase the component's 54px arrow reservation — that collision is what
    // put the buttons on top of the digits in the first place.
    setup({ arrowSide: 'left', inputClassName: 'pr-2 text-right tabular-nums text-2xs' });

    const input = screen.getByRole('spinbutton', { name: 'Unit Price' });
    expect(input).toHaveClass('pl-[54px]');
    expect(input).toHaveClass('pr-2');
    expect(arrowStrip()).toHaveClass('left-0.5');
  });
});
