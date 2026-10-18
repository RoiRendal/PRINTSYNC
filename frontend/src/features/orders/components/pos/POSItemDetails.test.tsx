import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { POSItemDetails } from './POSItemDetails';
import { makeCartItem } from '../../../../test/fixtures';
import type { CartItem } from '../../types';

/**
 * The per-line printing process and charge.
 *
 * Both are the only ways the process and the cost get onto an order line, and
 * they live one click away inside Item Details. These tests pin the things that
 * would fail silently: which values they show, what they send when changed, and
 * that a counter sale — which has no printing step — is never offered either.
 */

const ITEM = makeCartItem({ id: 'item-1', name: 'Jersey', price: 500, qty: 1 });

function renderDetails(
  overrides: { item?: CartItem; posMode?: 'retail' | 'custom' } = {},
) {
  const handlers = {
    onUpdateQty: vi.fn(),
    onSetQty: vi.fn(),
    onSetLinePrice: vi.fn(),
    onSetLineDiscount: vi.fn(),
    onSetLinePrintingCost: vi.fn(),
    onSetPrintType: vi.fn(),
    onRemove: vi.fn(),
    onOpenDesignSelector: vi.fn(),
  };

  render(
    <POSItemDetails
      item={overrides.item ?? ITEM}
      index={2}
      designs={[]}
      posMode={overrides.posMode ?? 'custom'}
      currencySymbol="₱"
      {...handlers}
    />,
  );

  return handlers;
}

describe('POSItemDetails — the printing process', () => {
  it('shows the process the line already carries', () => {
    renderDetails({ item: { ...ITEM, printType: 'sublimation' } });

    expect(screen.getByRole('combobox', { name: 'Print type for Jersey' })).toHaveValue('sublimation');
  });

  it('shows “No printing” for a line with none', () => {
    renderDetails();

    expect(screen.getByRole('combobox', { name: 'Print type for Jersey' })).toHaveValue('');
  });

  it('sends the chosen process for THIS line', () => {
    const handlers = renderDetails();

    fireEvent.change(screen.getByRole('combobox', { name: 'Print type for Jersey' }), {
      target: { value: 'dtf' },
    });

    // The index matters as much as the value: every mutation is addressed by
    // position in the cart.
    expect(handlers.onSetPrintType).toHaveBeenCalledWith(2, 'dtf');
  });

  it('clears the process as null, not as an empty string', () => {
    const handlers = renderDetails({ item: { ...ITEM, printType: 'dtf' } });

    fireEvent.change(screen.getByRole('combobox', { name: 'Print type for Jersey' }), {
      target: { value: '' },
    });

    // `null` is the store's "no printing"; `''` would be a value the contract
    // does not have.
    expect(handlers.onSetPrintType).toHaveBeenCalledWith(2, null);
  });

  it('is not offered on a counter sale', () => {
    renderDetails({ posMode: 'retail' });

    // A retail sale sells stock off the shelf and has nowhere to store a
    // process, so offering the picker would invite a value that gets dropped.
    expect(screen.queryByRole('combobox', { name: 'Print type for Jersey' })).toBeNull();
  });
});

describe('POSItemDetails — the printing charge', () => {
  it('shows the charge the line already carries', () => {
    renderDetails({ item: { ...ITEM, printingCost: 350 } });

    expect(screen.getByRole('spinbutton', { name: 'Printing cost for Jersey' })).toHaveValue(350);
  });

  it('starts at zero for a line with none', () => {
    renderDetails();

    expect(screen.getByRole('spinbutton', { name: 'Printing cost for Jersey' })).toHaveValue(0);
  });

  it('sends the typed charge for THIS line', () => {
    const handlers = renderDetails();

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Printing cost for Jersey' }), {
      target: { value: '350' },
    });

    // The index matters as much as the value: every mutation is addressed by
    // position in the cart.
    expect(handlers.onSetLinePrintingCost).toHaveBeenCalledWith(2, 350);
  });

  it('floors a cleared or non-numeric entry at zero rather than sending NaN', () => {
    const handlers = renderDetails({ item: { ...ITEM, printingCost: 350 } });
    const field = screen.getByRole('spinbutton', { name: 'Printing cost for Jersey' });

    fireEvent.change(field, { target: { value: '' } });
    fireEvent.change(field, { target: { value: 'abc' } });

    // A charge the cashier cannot see a number for must not become NaN and take
    // the total with it.
    expect(handlers.onSetLinePrintingCost).toHaveBeenNthCalledWith(1, 2, 0);
    expect(handlers.onSetLinePrintingCost).toHaveBeenNthCalledWith(2, 2, 0);
  });

  it('accepts an explicit zero — zeroing a charge is how a mistyped cost comes off', () => {
    const handlers = renderDetails({ item: { ...ITEM, printingCost: 350 } });

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Printing cost for Jersey' }), {
      target: { value: '0' },
    });

    expect(handlers.onSetLinePrintingCost).toHaveBeenCalledWith(2, 0);
  });

  it('is not offered on a counter sale', () => {
    renderDetails({ posMode: 'retail' });

    // A retail sale has no printing step, so the field would only invite a value
    // the sale has nowhere to store.
    expect(screen.queryByRole('spinbutton', { name: 'Printing cost for Jersey' })).toBeNull();
  });
});
