import { useEffect, useState, type FormEvent } from 'react';
import type { Design } from '../../../designs/types';
import { designsApi } from '../../../designs/api/designsApi';
import { Modal, Button, Input, Select, Label } from '../../../../shared/components/ui';
import { EmptyState } from '../../../../shared/components/feedback/EmptyState';
import { InlineAlert } from '../../../../shared/components/feedback/InlineAlert';
import { ApiError } from '../../../../shared/api/errors';
import type { CreateDesign } from '../../../designs/types';
import { monthFromSelectValue, MONTH_NAMES } from '../../../../shared/lib/months';

const DESIGN_CATEGORIES = ['Logo', 'Abstract', 'Typography', 'Graphic', 'Pattern'];
const MAX_DESIGN_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_DESIGN_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

interface POSDesignSelectorModalProps {
  isOpen: boolean;
  designs: Design[];
  canManageDesigns: boolean;
  addDesign: (design: CreateDesign) => Promise<Design>;
  onSelect: (designId: string) => void;
  onClose: () => void;
}

export function POSDesignSelectorModal({ isOpen, designs, canManageDesigns, addDesign, onSelect, onClose }: POSDesignSelectorModalProps) {
  const [isAdding, setIsAdding] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [month, setMonth] = useState<number | null>(null);
  const [image, setImage] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!image) {
      setImagePreviewUrl(null);
      return;
    }

    const previewUrl = URL.createObjectURL(image);
    setImagePreviewUrl(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [image]);

  useEffect(() => {
    if (isOpen) {
      setIsAdding(false);
      setName('');
      setCategory('');
      setMonth(null);
      setImage(null);
      setIsUploading(false);
      setFormError('');
    }
  }, [isOpen]);

  const handleImageChange = (file: File | undefined) => {
    setFormError('');
    if (!file) {
      setImage(null);
      return;
    }
    if (!ALLOWED_DESIGN_IMAGE_TYPES.includes(file.type)) {
      setImage(null);
      setFormError('Use a PNG, JPG, WebP, or SVG image.');
      return;
    }
    if (file.size > MAX_DESIGN_IMAGE_BYTES) {
      setImage(null);
      setFormError('Keep the image under 5 MB.');
      return;
    }
    setImage(file);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!image) {
      setFormError('Choose an image to upload.');
      return;
    }

    setFormError('');
    setIsUploading(true);
    try {
      const uploaded = await designsApi.uploadAsset(image);
      const created = await addDesign({
        name: name.trim(),
        category,
        month,
        imageUrl: uploaded.imageUrl,
        assetType: uploaded.assetType,
        assetSizeBytes: uploaded.assetSizeBytes,
      });
      onSelect(created.id);
    } catch (error: unknown) {
      if (error instanceof ApiError) setFormError(error.message);
      else if (error instanceof Error) setFormError(error.message);
      else setFormError('The design could not be uploaded.');
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={isAdding ? 'Add Design' : 'Select Design Template'} maxWidth="max-w-4xl">
      {isAdding ? (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label as="span" required>Design Image</Label>
              <div className="flex aspect-square max-h-[min(42vh,360px)] w-full items-center justify-center overflow-hidden rounded-[var(--radius-card)] border bg-[var(--color-surface-gray-2)]">
                {imagePreviewUrl ? (
                  <img src={imagePreviewUrl} alt={name || 'Uploaded design preview'} className="h-full w-full object-contain" />
                ) : (
                  <span className="px-4 text-center text-2xs text-ink-gray-6">Choose an image to preview your design.</span>
                )}
              </div>
              <Input required type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" aria-label="Design Image" className="h-auto cursor-pointer py-2 text-xs file:mr-3 file:rounded-full file:border-0 file:bg-surface-gray-10 file:px-3 file:py-1.5 file:text-2xs file:font-regular file:text-[var(--color-ink-base)]" onChange={(event) => handleImageChange(event.target.files?.[0])} />
              {image && <span className="block truncate text-2xs text-ink-gray-6">Selected: {image.name}</span>}
            </div>
            <div className="space-y-4">
              <label className="block space-y-1.5">
                <Label as="span" required>Design Name</Label>
                <Input data-autofocus required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="Modern Minimalist Logo" />
              </label>
              <label className="block space-y-1.5">
                <Label as="span" required>Category</Label>
                <Select required value={category} onChange={(event) => setCategory(event.target.value)}>
                  <option value="">Select Category</option>
                  {DESIGN_CATEGORIES.map((item) => <option key={item} value={item}>{item}</option>)}
                </Select>
              </label>
              <label className="block space-y-1.5">
                <Label as="span">Month</Label>
                <Select value={month ?? ''} onChange={(event) => setMonth(monthFromSelectValue(event.target.value))}>
                  <option value="">No month</option>
                  {MONTH_NAMES.map((item, index) => <option key={item} value={index + 1}>{item}</option>)}
                </Select>
              </label>
            </div>
          </div>
          <p className="text-2xs text-ink-gray-6">PNG, JPG, WebP, or SVG · up to 5 MB.</p>
          {formError && <InlineAlert message={formError} />}
          <div className="flex gap-3 border-t pt-4">
            <Button type="button" variant="secondary" fullWidth disabled={isUploading} onClick={() => { setIsAdding(false); setFormError(''); }}>Back to designs</Button>
            <Button type="submit" variant="primary" fullWidth isLoading={isUploading}>{isUploading ? 'Uploading...' : 'Upload and Select'}</Button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          {canManageDesigns && (
            <div className="flex justify-end">
              <Button type="button" variant="primary" onClick={() => { setIsAdding(true); setFormError(''); }}>Add Design</Button>
            </div>
          )}
          <div className="grid max-h-[60vh] grid-cols-2 gap-3 overflow-y-auto pr-2 scrollbar-hide md:grid-cols-4 lg:grid-cols-5">
            {designs.map((design, index) => (
              <button
                key={design.id}
                type="button"
                data-autofocus={index === 0 || undefined}
                onClick={() => onSelect(design.id)}
                className="overflow-hidden rounded-[var(--radius-card)] border text-left hover:border-[var(--color-outline-gray-5)]"
              >
                <div className="aspect-square border-b bg-[var(--color-surface-gray-2)] dark:bg-[var(--color-surface-gray-2)]">
                  <img src={design.imageUrl} alt={design.name} className="h-full w-full object-cover" />
                </div>
                <div className="p-2">
                  <p className="truncate text-2xs font-regular text-ink-gray-8">{design.name}</p>
                  <p className="text-3xs text-ink-gray-6">{design.category}</p>
                </div>
              </button>
            ))}
          </div>
          {designs.length === 0 && <EmptyState title="No designs found in repository" message={canManageDesigns ? 'Add a design here to assign artwork to this item.' : 'Ask a manager to add reusable artwork to the design repository.'} className="py-12" />}
        </div>
      )}
    </Modal>
  );
}
