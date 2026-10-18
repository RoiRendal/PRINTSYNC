import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { POSCart } from './POSCart';
import type { CartTotals } from '../../hooks/useCartTotals';
import type { CartItem } from '../../types';
import type { Design } from '../../../designs/types';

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
  printingCost: 0,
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
    printingCost?: number;
    customerName?: string;
    cart?: CartItem[];
    designs?: Design[];
    totals?: CartTotals;
  } = {},
) {
  const handlers = {
    onCancelEdit: vi.fn(),
    onReset: vi.fn(),
    onCheckout: vi.fn(),
    onDueDateChange: vi.fn(),
    onCustomerNameChange: vi.fn(),
    onCustomerIdChange: vi.fn(),
    onOrderNotesChange: vi.fn(),
    onOpenDesignSelector: vi.fn(),
    onPrintingCostChange: vi.fn(),
  };
  render(
    <POSCart
      cart={overrides.cart ?? []}
      designs={overrides.designs ?? []}
      posMode={overrides.posMode ?? 'custom'}
      editingOrderId={editingOrderId}
      customers={[]}
      customerId={null}
      customerName={overrides.customerName ?? 'Pinoy Builders Cooperative'}
      orderNotes=""
      dueDate={overrides.dueDate ?? ''}
      cartDiscount={overrides.cartDiscount ?? 0}
      vatRatePercent={0}
      printingCost={overrides.printingCost ?? 0}
      totals={overrides.totals ?? emptyTotals}
      currencySymbol="₱"
      onCartDiscountChange={vi.fn()}
      onVatRatePercentChange={vi.fn()}
      onUpdateQty={vi.fn()}
      onSetQty={vi.fn()}
      onSetLinePrice={vi.fn()}
      onSetLineDiscount={vi.fn()}
      onSetPrintType={vi.fn()}
      onRemoveFromCart={vi.fn()}
      {...handlers}
    />,
  );
  return handlers;
}

/** The panel's one line of job facts, and the only way into the dialog. */
function detailsRow() {
  return screen.getByRole('button', { name: 'Edit sale details' });
}

function openDetails() {
  fireEvent.click(detailsRow());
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
    openDetails();
    const input = screen.getByLabelText('Due date');
    expect(input).toBeInTheDocument();
    /*
      Not `type="date"` any more. The browser's own calendar was replaced by
      PrintSync's — a text field that opens the app's own panel — because a
      native picker cannot be styled to match, which is also why ERPNext ships
      its own. What is pinned is that the field is still TYPED, so staff who
      know the date can key it in rather than hunt for it in a grid.
    */
    expect(input).toHaveAttribute('type', 'text');
    expect(input).toHaveAttribute('aria-haspopup', 'dialog');
  });

  it('is not offered on a counter sale — there is no date to promise', () => {
    renderCart(null, { posMode: 'retail' });
    openDetails();
    expect(screen.queryByLabelText('Due date')).not.toBeInTheDocument();
  });

  it('shows the date the order already carries, and reports a change', () => {
    const { onDueDateChange } = renderCart('ORD-0001', { dueDate: '2026-10-10' });
    openDetails();
    const input = screen.getByLabelText('Due date');

    expect(input).toHaveValue('2026-10-10');

    fireEvent.change(input, { target: { value: '2026-10-20' } });
    expect(onDueDateChange).toHaveBeenCalledWith('2026-10-20');
  });
});

/*
 * The panel's scarcest resource is the height the ITEMS get: measured on the real
 * layout, a custom cart row is 119px and the panel is 606px, of which the header
 * and footer were taking 428px between them. These pin the one fold that hands
 * that height back, and the dialog the job's three fields moved into.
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

/*
 * The customer, the production notes and the due date live in a DIALOG rather
 * than in the panel, because the panel's height is a budget the items pay for.
 * The trade these pin: the panel keeps the FACT — whose order, and when — and the
 * dialog holds the FIELDS.
 */
describe('POSCart — the job details dialog', () => {
  it('keeps the customer and the promised date on the panel', () => {
    renderCart(null, { dueDate: '2026-10-20' });

    // Closed, the panel still answers "whose order, and when": the customer is
    // the sale's header and must not need a click to read.
    expect(detailsRow()).toHaveTextContent('Pinoy Builders Cooperative');
    expect(detailsRow()).toHaveTextContent('Due 2026-10-20');
    expect(screen.queryByLabelText('Customer name')).not.toBeInTheDocument();
  });

  it('states a missing promise date rather than leaving the line blank', () => {
    renderCart(null);
    expect(detailsRow()).toHaveTextContent('No due date');
  });

  it('asks for the details when no customer is named', () => {
    renderCart(null, { customerName: '' });
    expect(detailsRow()).toHaveTextContent('Add customer, notes and due date');
  });

  it('leaves the due date off the summary on a counter sale', () => {
    renderCart(null, { posMode: 'retail' });
    expect(detailsRow()).toHaveTextContent('Pinoy Builders Cooperative');
    expect(detailsRow()).not.toHaveTextContent('No due date');
  });

  it('opens with all three fields', () => {
    renderCart(null);
    openDetails();

    expect(screen.getByLabelText('Customer name')).toBeInTheDocument();
    expect(screen.getByLabelText('Production notes')).toBeInTheDocument();
    expect(screen.getByLabelText('Due date')).toBeInTheDocument();
  });

  it('gives Production Notes a real box, not a one-line input', () => {
    renderCart(null);
    openDetails();

    const notes = screen.getByLabelText('Production notes');
    expect(notes.tagName).toBe('TEXTAREA');
    expect(notes).toHaveAttribute('rows', '3');
  });

  it('carries a customer typed in the dialog back to the panel', () => {
    const { onCustomerNameChange, onCustomerIdChange } = renderCart(null, { customerName: '' });
    openDetails();

    fireEvent.change(screen.getByLabelText('Customer name'), { target: { value: 'Juan Dela Cruz' } });

    expect(onCustomerNameChange).toHaveBeenCalledWith('Juan Dela Cruz');
    expect(onCustomerIdChange).toHaveBeenCalledWith(null);
  });

  it('carries production notes typed in the dialog back to the panel', () => {
    const { onOrderNotesChange } = renderCart(null);
    openDetails();

    fireEvent.change(screen.getByLabelText('Production notes'), { target: { value: 'Two colours, fold to A4' } });

    expect(onOrderNotesChange).toHaveBeenCalledWith('Two colours, fold to A4');
  });

  it('closes with no save step — every field writes straight through', () => {
    renderCart(null);
    openDetails();

    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));

    expect(screen.queryByLabelText('Customer name')).not.toBeInTheDocument();
  });
});

/*
 * The design control used to be a full-width button on a row of its own — 46px of
 * every custom line, spent on the control a line is touched least. It now shares
 * the row that already holds the quantity stepper and the line total, which took a
 * custom row from a measured 119px to 73px.
 *
 * What must not drift with it: the label carries the state (the design's NAME when
 * one is set, "Select design" when none is), and the control still opens the
 * picker for ITS OWN line rather than the first one.
 */
function cartLine(name: string, designId?: string): CartItem {
  return {
    id: `item-${name}`,
    name,
    category: 'Banners',
    price: 850,
    stock: 10,
    qty: 1,
    isCustom: true,
    cataloguePrice: 850,
    designId,
  } as unknown as CartItem;
}

const DESIGNS = [{ id: 'design-1', name: 'Logo A' }] as unknown as Design[];

describe('POSCart — the design control', () => {
  it('names the design a line carries', () => {
    renderCart(null, { cart: [cartLine('Banner A', 'design-1')], designs: DESIGNS });
    expect(screen.getByRole('button', { name: 'Logo A' })).toBeInTheDocument();
  });

  it('offers the picker when a line carries no design', () => {
    renderCart(null, { cart: [cartLine('Banner A')], designs: DESIGNS });
    expect(screen.getByRole('button', { name: 'Select design' })).toBeInTheDocument();
  });

  it('opens the picker for the line it was pressed on, not the first', () => {
    const { onOpenDesignSelector } = renderCart(null, {
      cart: [cartLine('Banner A'), cartLine('Banner B')],
      designs: DESIGNS,
    });

    fireEvent.click(screen.getAllByRole('button', { name: 'Select design' })[1]);

    expect(onOpenDesignSelector).toHaveBeenCalledWith(1);
  });

  it('is not rendered on a counter sale — a retail line carries no artwork', () => {
    renderCart(null, { posMode: 'retail', cart: [cartLine('Banner A')], designs: DESIGNS });
    expect(screen.queryByRole('button', { name: 'Select design' })).not.toBeInTheDocument();
  });
});

/*
 * The discount used to hide behind a dashed "Add Discount" button and only
 * become a field once clicked. It is now a plain numeric input whenever the
 * breakdown is open — the same shape as the VAT rate beside it — so these pin
 * that the field is simply THERE, that the button is gone, and that a discount
 * already on the sale is shown as an editable number rather than a total.
 */
describe('POSCart — the discount field is always open', () => {
  it('shows the discount input once the breakdown is open, with no Add Discount button', () => {
    renderCart(null);

    fireEvent.click(screen.getByRole('button', { name: 'Details' }));

    const discount = screen.getByRole('spinbutton', { name: 'Cart discount' });
    expect(discount).toBeInTheDocument();
    expect(discount).toHaveValue(0);
    expect(screen.queryByRole('button', { name: 'Add Discount' })).not.toBeInTheDocument();
  });

  it('shows the VAT rate field beside it, the same shape', () => {
    renderCart(null);

    fireEvent.click(screen.getByRole('button', { name: 'Details' }));

    expect(screen.getByRole('spinbutton', { name: 'VAT rate' })).toBeInTheDocument();
  });
});

/*
 * The printing charge: the third money field in the breakdown, and the only one
 * that ADDS to the sale. Two behaviours matter beyond "it renders" — it is a
 * custom-order field, and a live charge must never be hidden behind the fold.
 */
describe('POSCart — the printing charge', () => {
  it('offers the field on a custom order, with the value the page holds', () => {
    renderCart(null, { printingCost: 350 });

    // A live charge forces the breakdown open, so no "Details" click is needed.
    expect(screen.getByRole('spinbutton', { name: 'Printing cost' })).toHaveValue(350);
  });

  it('reports what the cashier types', () => {
    const { onPrintingCostChange } = renderCart(null);

    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Printing cost' }), {
      target: { value: '250' },
    });

    expect(onPrintingCostChange).toHaveBeenCalledWith(250);
  });

  it('floors a cleared or non-numeric entry at zero rather than sending NaN', () => {
    const { onPrintingCostChange } = renderCart(null);

    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const field = screen.getByRole('spinbutton', { name: 'Printing cost' });

    fireEvent.change(field, { target: { value: '' } });
    fireEvent.change(field, { target: { value: 'abc' } });

    // A charge the cashier cannot see a number for must not become NaN and take
    // the total with it.
    expect(onPrintingCostChange).toHaveBeenNthCalledWith(1, 0);
    expect(onPrintingCostChange).toHaveBeenNthCalledWith(2, 0);
  });

  /*
   * The fold exists to save height, and it must not save it on money. The same
   * rule that keeps a live discount visible applies to a charge being added.
   */
  it('forces the breakdown open while a charge is on the sale', () => {
    renderCart(null, {
      printingCost: 350,
      totals: { ...emptyTotals, printingCost: 350, total: 392 },
    });

    expect(screen.queryByRole('button', { name: 'Details' })).not.toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Printing cost' })).toBeInTheDocument();
  });

  it('is not offered on a counter sale', () => {
    renderCart(null, { posMode: 'retail' });

    fireEvent.click(screen.getByRole('button', { name: 'Details' }));

    // A retail sale has no printing step, so the field would only invite a value
    // the sale RPC has nowhere to store.
    expect(screen.queryByRole('spinbutton', { name: 'Printing cost' })).not.toBeInTheDocument();
    // The two fields that DO belong to a counter sale are still there.
    expect(screen.getByRole('spinbutton', { name: 'Cart discount' })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'VAT rate' })).toBeInTheDocument();
  });
});
