import React, { useState } from 'react';
import { Image as ImageIcon } from '../../../shared/components/ui/icons';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import {
  Button,
  Input,
  Label,
  Modal,
  NumberField,
  Select,
  Stepper,
  Textarea,
} from '../../../shared/components/ui';
import { inventoryApi } from '../api/inventoryApi';
import { readFileAsDataUrl } from '../../../shared/lib/readFileAsDataUrl';
import type { CreateInventoryItem, InventoryItem } from '../types';

/** Mirrors `MAX_INVENTORY_IMAGE_BYTES` in `backend/src/services/inventoryAssetService.ts`. */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
/** Mirrors `ALLOWED_IMAGE_CONTENT_TYPES` in `backend/src/services/imageAssetService.ts`. */
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

interface InventoryFormModalProps {
  isOpen: boolean;
  editingItem: InventoryItem | null;
  categories: string[];
  mutationError: string | null;
  onClose: () => void;
  onSubmit: (formData: CreateInventoryItem) => Promise<void>;
}

/*
 * The form tracks the SKU as a string so the input stays controlled, but the
 * request schema rejects a blank one (`min(1)`), so `''` must never reach the
 * API. `''` means "none typed", and the server then generates the SKU — the same
 * contract the edit path already honoured by leaving a blank SKU untouched.
 */
const emptyForm = {
  sku: '',
  name: '',
  description: '',
  category: '',
  stock: 0,
  reorderLevel: 10,
  price: 0,
  costPrice: 0,
  imageUrl: '',
};

type InventoryFormState = typeof emptyForm;

/** Drops a blank SKU so the API receives the key only when it carries a value. */
function toCreatePayload(form: InventoryFormState): CreateInventoryItem {
  const trimmedSku = form.sku.trim();
  const sku = trimmedSku ? { sku: trimmedSku } : {};
  return {
    name: form.name,
    description: form.description,
    category: form.category,
    stock: form.stock,
    reorderLevel: form.reorderLevel,
    price: form.price,
    costPrice: form.costPrice,
    imageUrl: form.imageUrl || null,
    ...sku,
  };
}

export function InventoryFormModal({
  isOpen,
  editingItem,
  categories,
  mutationError,
  onClose,
  onSubmit,
}: InventoryFormModalProps) {
  const [formData, setFormData] = useState<InventoryFormState>(emptyForm);
  /**
   * The picked file, held until submit. It is NOT read into `formData.imageUrl`
   * the way it used to be: a base64 data URL written into that field is what
   * ended up persisted in `inventory_items.image_url` and shipped back on every
   * list row. The file is uploaded on submit and only the Storage URL is stored.
   */
  const [selectedAsset, setSelectedAsset] = useState<File | null>(null);
  /** Local preview of `selectedAsset`; never sent to the server. */
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [assetError, setAssetError] = useState('');
  const [isUploading, setIsUploading] = useState(false);

  // An object URL pins the whole file in memory until it is released, so this
  // revokes the previous one on every change and on unmount.
  React.useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  // Sync form data when modal opens or editing item changes
  React.useEffect(() => {
    if (isOpen) {
      if (editingItem) {
        setFormData({
          sku: editingItem.sku,
          name: editingItem.name,
          description: editingItem.description ?? '',
          category: editingItem.category,
          stock: editingItem.stock,
          reorderLevel: editingItem.reorderLevel,
          price: editingItem.price,
          costPrice: editingItem.costPrice,
          imageUrl: editingItem.imageUrl || '',
        });
      } else {
        setFormData(emptyForm);
      }
      // A file picked in a previous visit must not be uploaded into the next one.
      setSelectedAsset(null);
      setPreviewUrl(null);
      setAssetError('');
    }
  }, [isOpen, editingItem]);

  const handleAssetSelected = (file: File | undefined) => {
    setAssetError('');
    if (!file) return;
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      setAssetError('Use a PNG, JPG, WebP, or SVG image.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setAssetError('Keep the image under 2 MB.');
      return;
    }
    setSelectedAsset(file);
    setPreviewUrl(URL.createObjectURL(file));
    // The stored URL is stale the moment a new file is picked; the preview above
    // is what the user sees from here.
    setFormData((previous) => ({ ...previous, imageUrl: '' }));
  };

  const clearImage = () => {
    setSelectedAsset(null);
    setPreviewUrl(null);
    setFormData((previous) => ({ ...previous, imageUrl: '' }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAssetError('');
    setIsUploading(true);
    try {
      let imageUrl = formData.imageUrl || null;
      if (selectedAsset) {
        const dataUrl = await readFileAsDataUrl(selectedAsset);
        const uploaded = await inventoryApi.uploadAsset({
          dataUrl,
          fileName: selectedAsset.name,
          contentType: selectedAsset.type,
          sizeBytes: selectedAsset.size,
        });
        imageUrl = uploaded.imageUrl;
      }
      await onSubmit({ ...toCreatePayload(formData), imageUrl });
    } catch (error: unknown) {
      // The item is not saved when the photo fails — silently dropping the image
      // would lose the user's whole edit for the sake of one field.
      setAssetError(error instanceof Error ? error.message : 'The image could not be uploaded.');
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={editingItem ? `Edit ${editingItem.name}` : 'Add New Item'} maxWidth="max-w-3xl">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
          <div className="space-y-3">
            <Label htmlFor="inventory-image-upload">Item Image</Label>
            <div className="mx-auto flex aspect-square max-h-[min(42vh,380px)] w-full items-center justify-center overflow-hidden rounded-[var(--radius-card)] border max-sm:max-w-[min(60vw,220px)]">
              {previewUrl ?? formData.imageUrl ? (
                <img src={previewUrl ?? formData.imageUrl} alt={formData.name || 'Item preview'} className="h-full w-full object-contain" />
              ) : (
                <div className="flex flex-col items-center gap-2 p-5 text-center text-ink-gray-6">
                  <ImageIcon className="h-14 w-14 opacity-40" aria-hidden="true" />
                  <span className="text-2xs font-regular">No image yet</span>
                </div>
              )}
            </div>
            <Input id="inventory-image-upload" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="h-auto cursor-pointer py-2 text-xs file:mr-3 file:rounded-full file:border-0 file:bg-surface-gray-10 file:px-3 file:py-1.5 file:text-2xs file:font-regular file:text-[var(--color-ink-base)]" onChange={(event) => handleAssetSelected(event.target.files?.[0])} />
            {selectedAsset && <p className="text-2xs text-ink-gray-6">Selected: {selectedAsset.name}</p>}
            {assetError && <InlineAlert variant="inline" message={assetError} />}
            {(previewUrl || formData.imageUrl) && <Button type="button" variant="danger" fullWidth onClick={clearImage}>Remove Image</Button>}
            {editingItem && <p className="text-2xs leading-relaxed text-ink-gray-6">SKU <span className="tabular-nums font-medium text-ink-gray-8">{editingItem.sku}</span> updates are saved when you submit this dialog.</p>}
          </div>

          <div className="space-y-4">
            <label className="block space-y-1.5">
              <Label as="span" required>Item Name</Label>
              <Input data-autofocus required type="text" placeholder="Premium Cotton T-shirt (Black)" value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} />
            </label>
            <label className="block space-y-1.5">
              <Label as="span">Description</Label>
              <Textarea
                aria-label="Item description"
                maxLength={2000}
                rows={3}
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                placeholder="Add details about this item"
              />
            </label>
            <label className="block space-y-1.5">
              <Label as="span" required>Category</Label>
              <Select required value={formData.category} onChange={(e) => setFormData({ ...formData, category: e.target.value })}>
                <option value="">Select Category</option>
                {categories.map((category) => <option key={category} value={category}>{category}</option>)}
              </Select>
            </label>
            {/*
             * SKU is optional — left blank, the API generates one. It was
             * previously state-only with no input to edit it, so every add
             * submitted a blank SKU (see `toCreatePayload`).
             */}
            <label className="block space-y-1.5">
              <Label as="span">SKU</Label>
              <Input
                data-testid="inventory-sku-input"
                type="text"
                placeholder="Leave blank to generate automatically"
                value={formData.sku}
                onChange={(e) => setFormData({ ...formData, sku: e.target.value })}
              />
            </label>
            {/*
              Current Stock and Reorder Level are COUNTABLE figures — the two
              things on this form you arrive at by counting rather than by
              knowing — so they take the Stepper, the same control the till's
              quantity uses.

              ⚠ These two are `<div>`s, not `<label>`s. A label forwards a click
              ANYWHERE inside it to its first labelable child, and the Stepper's
              first control is a BUTTON — so a `<label>` here would make clicking
              the caption decrement the field. The Stepper's own controls carry
              `aria-label`, so the wrapper held no association worth keeping.

              `required` went with the `<Input>`: the value is always a number,
              so a required number field holding `value={0}` was already
              satisfied and the attribute never did anything.
            */}
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label as="span">Current Stock</Label>
                <Stepper
                  aria-label="Current stock"
                  value={formData.stock}
                  min={0}
                  fullWidth
                  onDecrement={() => setFormData({ ...formData, stock: Math.max(0, formData.stock - 1) })}
                  onIncrement={() => setFormData({ ...formData, stock: formData.stock + 1 })}
                  onSetValue={(stock) => setFormData({ ...formData, stock })}
                />
              </div>
              <div className="space-y-1.5">
                <Label as="span">Reorder Level</Label>
                <Stepper
                  aria-label="Reorder level"
                  value={formData.reorderLevel}
                  min={0}
                  fullWidth
                  onDecrement={() => setFormData({ ...formData, reorderLevel: Math.max(0, formData.reorderLevel - 1) })}
                  onIncrement={() => setFormData({ ...formData, reorderLevel: formData.reorderLevel + 1 })}
                  onSetValue={(reorderLevel) => setFormData({ ...formData, reorderLevel })}
                />
              </div>
            </div>
            {/*
              Unit Price keeps the plain field — it is MONEY, not a count, so it
              does not take the Stepper above. What it does take is the
              HORIZONTAL arrows: a native number input stacks its spinner into the
              corner at roughly 11px a hit, which is a hard target on a 28px
              control. `NumberField` replaces that with two 24px buttons side by
              side at the field's right edge.

              ⚠ A `<div>`, not a `<label>`: `NumberField` contains BUTTONS, and a
              label forwards a click anywhere inside it to its first one — so a
              label wrapper would make clicking the caption decrement the price.
            */}
            <div className="space-y-1.5">
                <Label as="span" required>Unit Price (₱)</Label>
              <NumberField
                required
                aria-label="Unit Price (₱)"
                min={0}
                value={String(formData.price)}
                onChange={(raw) => setFormData({ ...formData, price: parseFloat(raw) || 0 })}
              />
            </div>
          </div>
        </div>

        {mutationError && <InlineAlert message={mutationError} />}

        <div className="flex gap-3 border-t pt-4">
          <Button type="button" variant="secondary" fullWidth onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" fullWidth isLoading={isUploading}>{isUploading ? 'Uploading...' : editingItem ? 'Save Changes' : 'Create Item'}</Button>
        </div>
      </form>
    </Modal>
  );
}

