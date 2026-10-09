import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { InventoryFormModal } from './InventoryFormModal';
import type { CreateInventoryItem } from '../types';

/*
 * Regression cover for the "Add New Stock" 400.
 *
 * The form used to hand its raw state to the API, so an untouched SKU travelled
 * as `sku: ''` — and the request schema rejects a blank SKU (`min(1)`), because
 * blank is what the server treats as "generate one for me". Every add therefore
 * failed with `INVALID_INVENTORY_REQUEST: The inventory details are invalid.`
 * These tests pin the contract: a blank SKU leaves the key out entirely, a typed
 * SKU is trimmed and sent, and the other fields survive intact.
 */

function renderModal(onSubmit: (data: CreateInventoryItem) => Promise<void>) {
  render(
    <InventoryFormModal
      isOpen
      editingItem={null}
      categories={['T-shirt']}
      mutationError={null}
      onClose={vi.fn()}
      onSubmit={onSubmit}
    />,
  );
}

async function fillRequiredFields() {
  fireEvent.change(screen.getByPlaceholderText(/Premium Cotton/i), {
    target: { value: 'Premium Cotton T-shirt (Black)' },
  });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'T-shirt' } });
}

/*
 * The modal renders no SKU text input, so an "add" always submits a blank SKU —
 * the exact condition that used to fail. `sku` is set here only to exercise the
 * trimming branch.
 */
function typeSku(value: string) {
  fireEvent.change(screen.getByTestId('inventory-sku-input'), { target: { value } });
}

describe('InventoryFormModal — create payload', () => {
  it('omits `sku` entirely when the field is left blank', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderModal(onSubmit);
    await fillRequiredFields();

    fireEvent.click(screen.getByRole('button', { name: /create item/i }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const payload = onSubmit.mock.calls[0]?.[0] as CreateInventoryItem;
    // The regression: `sku: ''` reached the API and failed validation.
    expect(payload).not.toHaveProperty('sku');
    expect(payload.name).toBe('Premium Cotton T-shirt (Black)');
    expect(payload.category).toBe('T-shirt');
  });

  it('sends a typed SKU, trimmed', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderModal(onSubmit);
    await fillRequiredFields();

    typeSku('  COTTON-BLK  ');
    fireEvent.click(screen.getByRole('button', { name: /create item/i }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect((onSubmit.mock.calls[0]?.[0] as CreateInventoryItem).sku).toBe('COTTON-BLK');
  });

  it('treats a whitespace-only SKU as blank, so it never ships as an empty string', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderModal(onSubmit);
    await fillRequiredFields();

    typeSku('   ');
    fireEvent.click(screen.getByRole('button', { name: /create item/i }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).not.toHaveProperty('sku');
  });

  it('normalises an untouched image to null rather than an empty string', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderModal(onSubmit);
    await fillRequiredFields();

    fireEvent.click(screen.getByRole('button', { name: /create item/i }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect((onSubmit.mock.calls[0]?.[0] as CreateInventoryItem).imageUrl).toBeNull();
  });
});

/*
 * Current Stock and Reorder Level are the two COUNTABLE figures on this form —
 * the ones you arrive at by counting rather than by knowing — so they take the
 * Stepper. Everything else here is money or a rate and keeps the plain field.
 */
describe('InventoryFormModal — the countable fields', () => {
  it('gives Current Stock and Reorder Level a stepper', () => {
    renderModal(vi.fn());

    expect(screen.getByRole('button', { name: 'Decrease Current stock' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Increase Current stock' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Decrease Reorder level' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Increase Reorder level' })).toBeInTheDocument();
  });

  it('does not wrap a stepper in a label', () => {
    // A `<label>` forwards a click anywhere inside it to its first labelable
    // child, and that child here is the MINUS button — so a label wrapper would
    // make clicking the caption decrement the field. Structural assertion: jsdom
    // does not implement label forwarding, so the behaviour itself is proven in
    // the browser, not here.
    renderModal(vi.fn());

    expect(screen.getByRole('button', { name: 'Decrease Current stock' }).closest('label')).toBeNull();
    expect(screen.getByRole('button', { name: 'Decrease Reorder level' }).closest('label')).toBeNull();
  });

  it('leaves Unit Price a plain field, because it is money', () => {
    renderModal(vi.fn());

    expect(screen.queryByRole('button', { name: 'Decrease Unit price' })).toBeNull();
    expect(screen.getByRole('spinbutton', { name: /Unit Price/ })).toBeInTheDocument();
  });

  it('counts up and down into the payload', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderModal(onSubmit);
    await fillRequiredFields();

    fireEvent.click(screen.getByRole('button', { name: 'Increase Current stock' }));
    fireEvent.click(screen.getByRole('button', { name: 'Increase Current stock' }));
    fireEvent.click(screen.getByRole('button', { name: 'Decrease Reorder level' }));

    fireEvent.click(screen.getByRole('button', { name: /create item/i }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const payload = onSubmit.mock.calls[0]?.[0] as CreateInventoryItem;
    expect(payload.stock).toBe(2);
    // The form's default is 10, and 10 - 1 is 9 — so the button reached the
    // seeded value rather than the empty form's zero.
    expect(payload.reorderLevel).toBe(9);
  });

  it('never counts below zero', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderModal(onSubmit);
    await fillRequiredFields();

    // Current Stock starts at 0, so this is already at the floor.
    fireEvent.click(screen.getByRole('button', { name: 'Decrease Current stock' }));

    fireEvent.click(screen.getByRole('button', { name: /create item/i }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect((onSubmit.mock.calls[0]?.[0] as CreateInventoryItem).stock).toBe(0);
  });

  it('takes an exact figure typed into the value', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderModal(onSubmit);
    await fillRequiredFields();

    fireEvent.click(screen.getByRole('button', { name: /^Quantity for Current stock/ }));
    const field = screen.getByRole('spinbutton', { name: 'Quantity for Current stock' });
    fireEvent.change(field, { target: { value: '250' } });
    fireEvent.keyDown(field, { key: 'Enter' });

    fireEvent.click(screen.getByRole('button', { name: /create item/i }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    // 250 taps is what this replaces.
    expect((onSubmit.mock.calls[0]?.[0] as CreateInventoryItem).stock).toBe(250);
  });

  it('clamps a typed negative to zero', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderModal(onSubmit);
    await fillRequiredFields();

    fireEvent.click(screen.getByRole('button', { name: /^Quantity for Current stock/ }));
    const field = screen.getByRole('spinbutton', { name: 'Quantity for Current stock' });
    fireEvent.change(field, { target: { value: '-5' } });
    fireEvent.keyDown(field, { key: 'Enter' });

    fireEvent.click(screen.getByRole('button', { name: /create item/i }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect((onSubmit.mock.calls[0]?.[0] as CreateInventoryItem).stock).toBe(0);
  });
});
