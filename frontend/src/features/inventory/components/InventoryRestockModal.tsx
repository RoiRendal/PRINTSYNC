import { useEffect, useState } from 'react';
import { ApiError } from '../../../shared/api/errors';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { Button, Label, Modal, NumberField } from '../../../shared/components/ui';
import { showErrorToast } from '../../../shared/lib/toast';
import type { InventoryItem } from '../types';

interface InventoryRestockModalProps {
  item: InventoryItem | null;
  readOnly?: boolean;
  branchName?: string;
  isBusy: boolean;
  error: string | null;
  onClose: () => void;
  onEditFullForm: (item: InventoryItem) => void;
  onRestock: (item: InventoryItem, quantity: number, reason: string) => Promise<void>;
}

export function InventoryRestockModal({ item, readOnly = false, branchName, isBusy, error, onClose, onEditFullForm, onRestock }: InventoryRestockModalProps) {
  const [quantity, setQuantity] = useState(1);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!item) return;
    setQuantity(1);
    setSubmitError(null);
  }, [item]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!item || quantity < 1 || !Number.isInteger(quantity)) return;
    setSubmitError(null);
    try {
      await onRestock(item, quantity, 'Stock replenishment');
    } catch (cause) {
      const message = cause instanceof ApiError ? cause.message : 'Stock could not be restocked.';
      setSubmitError(message);
      showErrorToast(message);
    }
  };

  return (
    <Modal
      isOpen={item !== null}
      onClose={onClose}
      title={item ? (readOnly ? 'Stock item details' : `Restock ${item.name}`) : 'Restock'}
      maxWidth="max-w-[575px]"
      footer={item ? readOnly ? <Button type="button" variant="secondary" onClick={onClose}>Close</Button> : <>
        <Button type="button" variant="secondary" onClick={() => onEditFullForm(item)}>Edit Full Form</Button>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={isBusy}>Cancel</Button>
          <Button type="submit" form="inventory-restock-form" variant="primary" disabled={isBusy || quantity < 1 || !Number.isInteger(quantity)}>Restock</Button>
        </div>
      </> : undefined}
    >
      {item && <form id="inventory-restock-form" onSubmit={handleSubmit} className="space-y-4">
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-2xs text-ink-gray-6">SKU</dt><dd className="mt-1 break-all font-medium">{item.sku}</dd></div>
          {branchName && <div><dt className="text-2xs text-ink-gray-6">Branch</dt><dd className="mt-1 font-medium">{branchName}</dd></div>}
        </dl>
        <div className="grid grid-cols-2 gap-4 rounded-[var(--radius-card)] bg-[var(--color-surface-gray-1)] p-3 text-sm">
          <div><p className="text-2xs text-ink-gray-6">Current stock</p><p className="mt-1 font-medium tabular-nums">{item.stock} {item.uom}</p></div>
          {!readOnly && <div><p className="text-2xs text-ink-gray-6">After restock</p><p className="mt-1 font-medium tabular-nums">{item.stock + quantity} {item.uom}</p></div>}
        </div>
        {!readOnly && <div className="space-y-1.5">
          <Label htmlFor="inventory-restock-quantity" required>Quantity to add</Label>
          <NumberField
            id="inventory-restock-quantity"
            aria-label="Quantity to add"
            min={1}
            step={1}
            value={String(quantity)}
            onChange={(raw) => setQuantity(raw === '' ? 0 : Number(raw))}
          />
        </div>}
        {(error || submitError) && <InlineAlert message={submitError ?? error!} />}
      </form>}
    </Modal>
  );
}
