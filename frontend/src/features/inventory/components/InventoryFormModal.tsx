import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../../app/stores/useAuthStore';
import { ArrowRight, Image as ImageIcon } from '../../../shared/components/ui/icons';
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
import type { CreateInventoryItem, InventoryItem } from '../types';
import { inventoryApi, type InventoryCategory, type UnitOfMeasure } from '../api/inventoryApi';

/** Mirrors `MAX_INVENTORY_IMAGE_BYTES` in `backend/src/services/inventoryAssetService.ts`. */
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
/** Mirrors `ALLOWED_IMAGE_CONTENT_TYPES` in `backend/src/services/imageAssetService.ts`. */
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

interface InventoryFormModalProps {
  isOpen: boolean;
  readOnly?: boolean;
  editingItem: InventoryItem | null;
  mutationError: string | null;
  onClose: () => void;
  onSubmit: (formData: CreateInventoryItem) => Promise<void>;
  onOpenCreateUom: () => void;
  newlyCreatedUom: UnitOfMeasure | null;
  onOpenCreateCategory: () => void;
  newlyCreatedCategory: InventoryCategory | null;
}

/* The form keeps the SKU controlled and trims it before submission. */
const emptyForm = {
  sku: '',
  name: '',
  description: '',
  category: '',
  stock: 0,
  reorderLevel: 10,
  price: 0,
  costPrice: 0,
  uom: 'pc',
  imageUrl: '',
};

type InventoryFormState = typeof emptyForm;

function toCreatePayload(form: InventoryFormState): CreateInventoryItem {
  return {
    sku: form.sku.trim(),
    name: form.name,
    description: form.description,
    category: form.category,
    stock: form.stock,
    reorderLevel: form.reorderLevel,
    price: form.price,
    costPrice: form.costPrice,
    uom: form.uom,
    imageUrl: form.imageUrl || null,
  };
}

export function InventoryFormModal({
  isOpen,
  readOnly = false,
  editingItem,
  mutationError,
  onClose,
  onSubmit,
  onOpenCreateUom,
  newlyCreatedUom,
  onOpenCreateCategory,
  newlyCreatedCategory,
}: InventoryFormModalProps) {
  const canManageUoms = useAuthStore((state) => state.permissions.includes('inventory.manage'));
  const canManageCategories = useAuthStore((state) => state.permissions.includes('inventory.manage'));
  const navigate = useNavigate();
  const [uoms, setUoms] = useState<UnitOfMeasure[]>([]);
  const [isLoadingUoms, setIsLoadingUoms] = useState(false);
  const [uomLoadError, setUomLoadError] = useState<string | null>(null);
  const [categories, setCategories] = useState<InventoryCategory[]>([]);
  const [isLoadingCategories, setIsLoadingCategories] = useState(false);
  const [categoryLoadError, setCategoryLoadError] = useState<string | null>(null);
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
          uom: editingItem.uom,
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

  const loadUoms = async () => {
    setIsLoadingUoms(true);
    setUomLoadError(null);
    try {
      setUoms(await inventoryApi.listUoms());
    } catch {
      setUoms([{ id: 'pc', name: 'pc' }]);
      setUomLoadError('Units could not be loaded. The default unit is available.');
    } finally {
      setIsLoadingUoms(false);
    }
  };

  const loadCategories = async () => {
    setIsLoadingCategories(true);
    setCategoryLoadError(null);
    try {
      setCategories(await inventoryApi.listCategories());
    } catch {
      setCategories([]);
      setCategoryLoadError('Categories could not be loaded. Retry before selecting a category.');
    } finally {
      setIsLoadingCategories(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      void loadUoms();
      void loadCategories();
    }
  }, [isOpen]);

  useEffect(() => {
    if (newlyCreatedUom) {
      setUoms((current) => current.some((unit) => unit.id === newlyCreatedUom.id) ? current : [...current, newlyCreatedUom]);
      setFormData((current) => ({ ...current, uom: newlyCreatedUom.name }));
    }
  }, [newlyCreatedUom]);

  useEffect(() => {
    if (newlyCreatedCategory) {
      setCategories((current) => current.some((category) => category.id === newlyCreatedCategory.id) ? current : [...current, newlyCreatedCategory].sort((a, b) => a.name.localeCompare(b.name)));
      setFormData((current) => ({ ...current, category: newlyCreatedCategory.name }));
    }
  }, [newlyCreatedCategory]);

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
    if (readOnly) return;
    setAssetError('');
    setIsUploading(true);
    try {
      let imageUrl = formData.imageUrl || null;
      if (selectedAsset) {
        const uploaded = await inventoryApi.uploadAsset(selectedAsset);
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
    <Modal isOpen={isOpen} onClose={onClose} title={editingItem ? (readOnly ? editingItem.name : `Edit ${editingItem.name}`) : 'Add New Item'} maxWidth="max-w-3xl">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <fieldset disabled={readOnly} className="min-w-0 border-0 p-0">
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
            {editingItem && <p className="text-2xs leading-relaxed text-ink-gray-6">SKU <span className="tabular-nums font-medium text-ink-gray-8">{editingItem.sku}</span>{readOnly ? ' is shown for reference.' : ' updates are saved when you submit this dialog.'}</p>}
          </div>

          <div className="space-y-4">
            <label className="block space-y-1.5">
              <Label as="span" required>Item Name</Label>
              <Input data-autofocus required type="text" placeholder="Premium Cotton T-shirt (Black)" value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} />
            </label>
            <div className="space-y-1.5">
              <Label htmlFor="inventory-uom" required>Unit of Measure</Label>
              <div className="flex min-w-0 gap-2">
                <Select id="inventory-uom" required value={formData.uom} disabled={isLoadingUoms} onChange={(event) => {
                  if (event.target.value === '__create__') {
                    onOpenCreateUom();
                  } else setFormData({ ...formData, uom: event.target.value });
                }} className="min-w-0 flex-1 max-sm:h-11">
                  {uoms.map((unit) => <option key={unit.id} value={unit.name}>{unit.name}</option>)}
                  {canManageUoms && <option value="__create__">Create a new UOM</option>}
                </Select>
                <Button type="button" variant="secondary" size="icon" aria-label="Manage units of measure" title="Manage units of measure" onClick={() => navigate('/uoms')} className="shrink-0 max-sm:h-11 max-sm:w-11">
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
              {isLoadingUoms && <p role="status" className="text-2xs text-ink-gray-6">Loading units…</p>}
              {uomLoadError && <div className="space-y-1.5"><InlineAlert variant="inline" message={uomLoadError} /><Button type="button" variant="secondary" onClick={() => void loadUoms()} disabled={isLoadingUoms} className="max-sm:min-h-11">Retry</Button></div>}
            </div>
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
            <div className="space-y-1.5">
              <Label htmlFor="inventory-category" required>Category</Label>
              <div className="flex min-w-0 gap-2">
                <Select id="inventory-category" required value={formData.category} disabled={isLoadingCategories} onChange={(event) => {
                  if (event.target.value === '__create__') {
                    onOpenCreateCategory();
                  } else setFormData({ ...formData, category: event.target.value });
                }} className="min-w-0 flex-1 max-sm:h-11">
                  <option value="">Select Category</option>
                  {formData.category && !categories.some((category) => category.name === formData.category) && <option value={formData.category}>{formData.category}</option>}
                  {categories.map((category) => <option key={category.id} value={category.name}>{category.name}</option>)}
                  {canManageCategories && <option value="__create__">Create a new category</option>}
                </Select>
                <Button type="button" variant="secondary" size="icon" aria-label="Manage inventory categories" title="Manage inventory categories" onClick={() => navigate('/inventory/categories')} className="shrink-0 max-sm:h-11 max-sm:w-11">
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
              {isLoadingCategories && <p role="status" className="text-2xs text-ink-gray-6">Loading categories…</p>}
              {categoryLoadError && <div className="space-y-1.5"><InlineAlert variant="inline" message={categoryLoadError} /><Button type="button" variant="secondary" onClick={() => void loadCategories()} disabled={isLoadingCategories} className="max-sm:min-h-11">Retry</Button></div>}
            </div>
            {/*
             * SKU is required for every inventory item. Keeping the input on
             * both create and edit lets staff enter or correct the identifier.
             */}
            <label className="block space-y-1.5">
              <Label as="span" required>SKU</Label>
              <Input
                data-testid="inventory-sku-input"
                required
                type="text"
                placeholder="Enter SKU"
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
        </fieldset>

        <div className="flex gap-3 border-t pt-4">
          {readOnly ? (
            <Button type="button" variant="secondary" fullWidth onClick={onClose}>Close</Button>
          ) : (
            <>
              <Button type="button" variant="secondary" fullWidth onClick={onClose}>Cancel</Button>
              <Button type="submit" variant="primary" fullWidth isLoading={isUploading} disabled={isUploading || (isLoadingCategories && !editingItem)}>{isUploading ? 'Uploading...' : editingItem ? 'Save Changes' : 'Create Item'}</Button>
            </>
          )}
        </div>
      </form>
    </Modal>
  );
}

