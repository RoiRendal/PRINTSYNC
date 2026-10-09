import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Stepper } from './Stepper';

/*
 * The till's quantity control, after the pill was split.
 *
 * Two things are pinned here that the old pill could not do: the value is
 * TYPEABLE (clicking the number opens the app's own field), and the two buttons
 * are separate controls, each named after the line it belongs to.
 */

function setup(overrides: Partial<Parameters<typeof Stepper>[0]> = {}) {
  const handlers = {
    onDecrement: vi.fn(),
    onIncrement: vi.fn(),
    onSetValue: vi.fn(),
  };
  render(<Stepper aria-label="Glossy Paper A4" value={2} min={1} {...handlers} {...overrides} />);
  return handlers;
}

const valueButton = () => screen.getByRole('button', { name: /^Quantity for Glossy Paper A4/ });
const field = () => screen.getByRole('spinbutton');

function openField() {
  fireEvent.click(valueButton());
}

describe('Stepper', () => {
  it('shows the value as text, with no field on screen', () => {
    setup();

    expect(valueButton()).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('names both buttons after the line they belong to', () => {
    setup();

    expect(screen.getByRole('button', { name: 'Decrease Glossy Paper A4' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Increase Glossy Paper A4' })).toBeInTheDocument();
  });

  it('steps with the buttons', () => {
    const handlers = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Increase Glossy Paper A4' }));
    fireEvent.click(screen.getByRole('button', { name: 'Decrease Glossy Paper A4' }));

    expect(handlers.onIncrement).toHaveBeenCalledTimes(1);
    expect(handlers.onDecrement).toHaveBeenCalledTimes(1);
  });

  it('opens a field holding the current value', () => {
    setup();

    openField();

    expect(field()).toHaveValue(2);
  });

  it('commits a typed value on Enter', () => {
    const handlers = setup();

    openField();
    fireEvent.change(field(), { target: { value: '7' } });
    fireEvent.keyDown(field(), { key: 'Enter' });

    expect(handlers.onSetValue).toHaveBeenCalledWith(7);
  });

  it('commits a typed value on blur, so clicking away is not a lost edit', () => {
    const handlers = setup();

    openField();
    fireEvent.change(field(), { target: { value: '7' } });
    fireEvent.blur(field());

    expect(handlers.onSetValue).toHaveBeenCalledWith(7);
  });

  it('closes the field once it commits', () => {
    setup();

    openField();
    fireEvent.change(field(), { target: { value: '7' } });
    fireEvent.keyDown(field(), { key: 'Enter' });

    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('treats a blank field as a cancelled edit, not a zero', () => {
    // Falling back to 0 here would turn "I changed my mind" into "one of these".
    const handlers = setup();

    openField();
    fireEvent.change(field(), { target: { value: '' } });
    fireEvent.keyDown(field(), { key: 'Enter' });

    expect(handlers.onSetValue).not.toHaveBeenCalled();
  });

  it('discards the edit on Escape', () => {
    const handlers = setup();

    openField();
    fireEvent.change(field(), { target: { value: '9' } });
    fireEvent.keyDown(field(), { key: 'Escape' });

    expect(handlers.onSetValue).not.toHaveBeenCalled();
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('clamps a typed value to the minimum', () => {
    const handlers = setup({ min: 1 });

    openField();
    fireEvent.change(field(), { target: { value: '0' } });
    fireEvent.keyDown(field(), { key: 'Enter' });

    expect(handlers.onSetValue).toHaveBeenCalledWith(1);
  });

  it('clamps a typed value to the maximum', () => {
    const handlers = setup({ max: 3 });

    openField();
    fireEvent.change(field(), { target: { value: '99' } });
    fireEvent.keyDown(field(), { key: 'Enter' });

    expect(handlers.onSetValue).toHaveBeenCalledWith(3);
  });

  /*
   * The width contract. jsdom has no layout, so the GEOMETRY is proven in the
   * browser — this only pins which class is in play, because losing `w-fit`
   * fails silently: the control still renders, it just stretches to fill any
   * block parent it is dropped into (`POSItemDetails` does exactly that).
   */
  it('hugs its content by default and stretches when asked', () => {
    const noop = { onDecrement: vi.fn(), onIncrement: vi.fn(), onSetValue: vi.fn() };

    const { unmount } = render(<Stepper aria-label="Glossy Paper A4" value={1} min={1} {...noop} />);
    const compact = screen.getByRole('button', { name: /^Quantity for Glossy Paper A4/ }).parentElement;
    expect(compact?.className).toContain('w-fit');
    expect(compact?.className).not.toContain('w-full');
    unmount();

    render(<Stepper aria-label="Glossy Paper A4" value={1} min={1} fullWidth {...noop} />);
    const stretched = screen.getByRole('button', { name: /^Quantity for Glossy Paper A4/ }).parentElement;
    expect(stretched?.className).toContain('w-full');
  });
});
