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

function renderCart(
  editingOrderId: string | null,
  overrides: {
    posMode?: 'retail' | 'custom';
    dueDate?: string;
    cartDiscount?: number;
    customerName?: string;
  } = {},
) {
  const handlers = {
    onCancelEdit: vi.fn(),
    onReset: vi.fn(),
    onCheckout: vi.fn(),
    onDueDateChange: vi.fn(),
  };
  render(
    <POSCart
      cart={[]}
      designs={[]}
      posMode={overrides.posMode ?? 'custom'}
      editingOrderId={editingOrderId}
      customers={[]}
      customerId={null}
      customerName={overrides.customerName ?? 'Pinoy Builders Cooperative'}
      orderNotes=""
      dueDate={overrides.dueDate ?? ''}
      cartDiscount={overrides.cartDiscount ?? 0}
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

/*
 * The due date the till never asked for.
 *
 * Before this field existed the whole data path carried a due date and only the
 * till dropped it, so every custom order a user made was written with no date at
 * all — the Orders table read `—` for all live work, and the overdue warning
 * could only ever fire on seeded rows. These pin the field's presence, its
 * absence where it would be meaningless, and that it reaches the page's handler.
 */
describe('POSCart — the due date field', () => {
  it('is offered on a custom order', () => {
    renderCart(null);
    const input = screen.getByLabelText('Due date');
    expect(input).toBeInTheDocument();
    expect(input).toHaveAttribute('type', 'date');
  });

  it('is not offered on a counter sale — there is no date to promise', () => {
    renderCart(null, { posMode: 'retail' });
    expect(screen.queryByLabelText('Due date')).not.toBeInTheDocument();
  });

  it('shows the date the order already carries, and reports a change', () => {
    const { onDueDateChange } = renderCart('ORD-0001', { dueDate: '2026-10-10' });
    const input = screen.getByLabelText('Due date');

    expect(input).toHaveValue('2026-10-10');

    fireEvent.change(input, { target: { value: '2026-10-20' } });
    expect(onDueDateChange).toHaveBeenCalledWith('2026-10-20');
  });
});

/*
 * The panel's scarcest resource is the height the ITEMS get: measured on the
 * real layout, a custom cart row is 119px and the panel is 606px, of which the
 * header and footer were taking 428px between them. These pin the two folds that
 * hand that height back — the money breakdown, and the job's header.
 */
describe('POSCart — the money breakdown folds away', () => {
  it('is folded until asked for, and the Total is never folded', () => {
    renderCart(null);

    expect(screen.queryByText('Subtotal')).not.toBeInTheDocument();
    expect(screen.getByText('Order value')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Details' }));

    expect(screen.getByText('Subtotal')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide details' })).toBeInTheDocument();
  });

  it('forces itself open while a discount is live, and drops the toggle', () => {
    renderCart(null, { cartDiscount: 50 });

    // Money currently coming off the sale must not be something to go looking for.
    expect(screen.getByText('Subtotal')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Details' })).not.toBeInTheDocument();
  });
});

describe('POSCart — the job header folds to one line', () => {
  function leaveTheHeader() {
    const customer = screen.getByLabelText('Customer name');
    fireEvent.focus(customer);
    fireEvent.focusOut(customer, { relatedTarget: document.body });
  }

  it('folds when focus leaves it, keeping the customer and the promised date', () => {
    renderCart(null, { dueDate: '2026-10-20' });

    leaveTheHeader();

    expect(screen.queryByLabelText('Due date')).not.toBeInTheDocument();
    const row = screen.getByRole('button', { name: 'Edit sale details' });
    expect(row).toHaveTextContent('Pinoy Builders Cooperative');
    expect(row).toHaveTextContent('Due 2026-10-20');
  });

  it('states a missing promise date rather than leaving the line blank', () => {
    renderCart(null);
    leaveTheHeader();
    expect(screen.getByRole('button', { name: 'Edit sale details' })).toHaveTextContent('No due date');
  });

  it('opens again when the folded row is clicked', () => {
    renderCart(null);
    leaveTheHeader();

    fireEvent.click(screen.getByRole('button', { name: 'Edit sale details' }));

    expect(screen.getByLabelText('Due date')).toBeInTheDocument();
  });

  it('never folds with nothing to put in the row', () => {
    renderCart(null, { customerName: '' });

    leaveTheHeader();

    // No customer named: the fields must stay, not collapse to an empty line.
    expect(screen.queryByRole('button', { name: 'Edit sale details' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Customer name')).toBeInTheDocument();
  });

  it('does not fold when focus merely moves between the header fields', () => {
    renderCart(null);

    const customer = screen.getByLabelText('Customer name');
    const dueDate = screen.getByLabelText('Due date');
    fireEvent.focus(customer);
    // Moving customer → due date stays inside the block, so nothing folds.
    fireEvent.focusOut(customer, { relatedTarget: dueDate });

    expect(screen.getByLabelText('Due date')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit sale details' })).not.toBeInTheDocument();
  });
});
