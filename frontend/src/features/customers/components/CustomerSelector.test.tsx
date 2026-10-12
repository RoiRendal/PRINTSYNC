import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CustomerSelector } from './CustomerSelector';
import type { Customer } from '../types';

/*
 * The customer list hangs BELOW the dialog it sits in, and a dialog clips its own
 * overflow. It is therefore positioned `fixed` — and PORTALLED to
 * `document.body`, which is the half that is easy to lose: the dialog panel's
 * entrance animation (`dialog-in`, 180ms, fill-mode `both`, a `transform`
 * keyframe) makes the panel a CONTAINING BLOCK even after it finishes, so a
 * fixed list left inside the wrapper is positioned against the panel and lands
 * at the modal's bottom-right corner. Measured in a real browser before the
 * portal: the list sat ~355px right of and ~240–330px below the field, with its
 * last rows unreachable, in both dialog modes.
 *
 * jsdom has no layout, so it cannot reproduce that geometry and this file does
 * not pretend to. What it CAN pin is the mechanism that fixed it: if the list
 * ever goes back to being positioned — or rendered — inside the field's
 * wrapper, these fail and both the clipping and the misplacement come back.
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

  /*
   * The portal, pinned. `fixed` alone stopped being enough the day the dialog
   * panel gained a fill-mode transform animation: the panel became the list's
   * containing block, so its viewport coordinates resolved against the panel
   * and the list landed at the modal's bottom-right corner. Rendering the list
   * under `document.body` is what keeps those coordinates viewport-relative —
   * the same placement `DropdownMenu`, `Tooltip` and `DateField` already use.
   */
  it('portals the list to the body, out of the field wrapper', () => {
    renderSelector();
    openList();

    expect(listFor('Pinoy Builders Cooperative').parentElement).toBe(document.body);
  });

  /*
   * The portal's own trap: the list is outside the container now, so the
   * click-outside check has to name it as well — or a mousedown on a customer
   * row counts as "outside" and closes the list before the row's own click can
   * land, making every customer unpickable.
   */
  it('does NOT close on a mousedown inside the portalled list', () => {
    renderSelector();
    openList();

    fireEvent.mouseDown(screen.getByText('Batangas Print Supply'));

    expect(screen.getByText('Batangas Print Supply')).toBeInTheDocument();
  });

  it('closes on a click outside both the field and the list', () => {
    renderSelector();
    openList();

    fireEvent.mouseDown(document.body);

    expect(screen.queryByText('Pinoy Builders Cooperative')).not.toBeInTheDocument();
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
