import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CustomerSelector } from './CustomerSelector';
import type { Customer } from '../types';

/*
 * The customer list hangs BELOW the dialog it sits in, and a dialog clips its own
 * overflow. It is therefore positioned `fixed` rather than `absolute`.
 *
 * Measured in the running app, this is not theoretical: the retail order dialog
 * holds one field, so its body is 106px, and the list needs 148px. Absolutely
 * positioned, the list lost its last two customers — 114px past the visible edge,
 * with the dialog body scrolling to reach them.
 *
 * jsdom has no layout, so it cannot reproduce that geometry and this file does
 * not pretend to. What it CAN pin is the mechanism that fixed it: if the list
 * ever goes back to being positioned inside the field's wrapper, these fail and
 * the clipping comes back with them.
 */
const CUSTOMERS = [
  { id: 'cust-1', name: 'Pinoy Builders Cooperative', phone: '0917 000 0001', email: 'a@example.com' },
  { id: 'cust-2', name: 'Batangas Print Supply', phone: '0917 000 0002', email: 'b@example.com' },
] as unknown as Customer[];

function renderSelector() {
  const onChange = vi.fn();
  render(
    <CustomerSelector customers={CUSTOMERS} customerId={null} customerName="" onChange={onChange} />,
  );
  return { onChange };
}

/** Focusing the field is what opens the list. */
function openList() {
  fireEvent.focus(screen.getByLabelText('Customer name'));
}

function listFor(name: string): HTMLElement {
  const list = screen.getByText(name).closest('button')?.parentElement;
  if (!list) throw new Error('the customer list is not rendered');
  return list;
}

describe('CustomerSelector — the floating list', () => {
  it('positions the list fixed, so no dialog can clip it', () => {
    renderSelector();
    openList();

    expect(listFor('Pinoy Builders Cooperative').style.position).toBe('fixed');
  });

  it('closes on an outside scroll, because a fixed list cannot travel with its field', () => {
    renderSelector();
    openList();
    expect(screen.getByText('Pinoy Builders Cooperative')).toBeInTheDocument();

    fireEvent.scroll(window);

    expect(screen.queryByText('Pinoy Builders Cooperative')).not.toBeInTheDocument();
  });

  /*
   * The bug this guards: the close-on-scroll listener is registered with
   * `capture: true` so it can see the dialog's own body scroll, and capture also
   * catches the LIST'S scrollbar. Scrolling the list therefore closed it — by
   * wheel or by dragging the bar — so a long customer list could not be read past
   * the first few rows.
   */
  it('does NOT close when the list itself is scrolled', () => {
    renderSelector();
    openList();

    fireEvent.scroll(listFor('Pinoy Builders Cooperative'));

    expect(screen.getByText('Pinoy Builders Cooperative')).toBeInTheDocument();
    expect(screen.getByText('Batangas Print Supply')).toBeInTheDocument();
  });

  it('reports the picked customer — id and name together', () => {
    const { onChange } = renderSelector();
    openList();

    fireEvent.click(screen.getByText('Batangas Print Supply'));

    expect(onChange).toHaveBeenCalledWith('cust-2', 'Batangas Print Supply');
  });

  it('reports every keystroke, which is why nothing may key layout off the name', () => {
    const { onChange } = renderSelector();

    fireEvent.change(screen.getByLabelText('Customer name'), { target: { value: 'J' } });

    expect(onChange).toHaveBeenCalledWith(null, 'J');
  });
});
