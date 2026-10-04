import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { POSCart } from './POSCart';
import type { CartTotals } from '../../hooks/useCartTotals';

/*
 * Regression cover for the Cancel control on the till.
 *
 * The manager's professor reported that reworking an order offered only Reset
 * and Update Order, with no way back to the order's own dialog. These tests pin
 * three things: the control appears ONLY while an order is being reworked, it
 * reaches the page's handler (and nothing else's), and it did not displace the
 * two buttons that were already there.
 */

const emptyTotals: CartTotals = {
  subtotal: 0,
  lineDiscounts: 0,
  cartDiscount: 0,
  discount: 0,
  afterDiscount: 0,
  tax: 0,
  total: 0,
  vatRatePercent: 0,
};

function renderCart(editingOrderId: string | null) {
  const handlers = {
    onCancelEdit: vi.fn(),
    onReset: vi.fn(),
    onCheckout: vi.fn(),
  };
  render(
    <POSCart
      cart={[]}
      designs={[]}
      posMode="custom"
      editingOrderId={editingOrderId}
      customers={[]}
      customerId={null}
      customerName="Pinoy Builders Cooperative"
      orderNotes=""
      cartDiscount={0}
      vatRatePercent={0}
      totals={emptyTotals}
      currencySymbol="₱"
      onCustomerNameChange={vi.fn()}
      onCustomerIdChange={vi.fn()}
      onOrderNotesChange={vi.fn()}
      onCartDiscountChange={vi.fn()}
      onVatRatePercentChange={vi.fn()}
      onUpdateQty={vi.fn()}
      onSetLinePrice={vi.fn()}
      onSetLineDiscount={vi.fn()}
      onRemoveFromCart={vi.fn()}
      onOpenDesignSelector={vi.fn()}
      {...handlers}
    />,
  );
  return handlers;
}

describe('POSCart — cancelling an order edit', () => {
  it('offers Cancel while an order is being reworked', () => {
    renderCart('ORD-0001');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('offers no Cancel on a new sale — there is nothing to go back to', () => {
    renderCart(null);
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it('keeps Reset and Update Order alongside Cancel', () => {
    renderCart('ORD-0001');
    expect(screen.getByRole('button', { name: 'Reset' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update Order' })).toBeInTheDocument();
  });

  it('reaches the page handler when Cancel is pressed, and nothing else', () => {
    const { onCancelEdit, onReset, onCheckout } = renderCart('ORD-0001');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onCancelEdit).toHaveBeenCalledTimes(1);
    // Cancel must not be wired to either of the buttons beside it.
    expect(onReset).not.toHaveBeenCalled();
    expect(onCheckout).not.toHaveBeenCalled();
  });
});
