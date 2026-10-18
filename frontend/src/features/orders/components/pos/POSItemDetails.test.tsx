import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { POSItemDetails } from './POSItemDetails';
import { makeCartItem } from '../../../../test/fixtures';
import type { CartItem } from '../../types';

/**
 * The per-line printing process.
 *
 * The picker is the only way the process gets onto an order line, and it lives
 * one click away inside Item Details. These tests pin the three things that
 * would fail silently: which value it shows, what it sends when changed, and
 * that a counter sale — which has no printing step — is never offered it.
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
    onSetPrintType: vi.fn(),
    onRemove: vi.fn(),
    onOpenDesignSelector: vi.fn(),
    onBack: vi.fn(),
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
