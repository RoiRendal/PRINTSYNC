import type { Design } from '../../../designs/types';
import { Modal } from '../../../../shared/components/ui';
import { EmptyState } from '../../../../shared/components/feedback/EmptyState';

interface POSDesignSelectorModalProps {
  isOpen: boolean;
  designs: Design[];
  onSelect: (designId: string) => void;
  onClose: () => void;
}

export function POSDesignSelectorModal({ isOpen, designs, onSelect, onClose }: POSDesignSelectorModalProps) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Select Design Template" maxWidth="max-w-4xl">
      <div className="space-y-4">
        <div className="grid max-h-[60vh] grid-cols-2 gap-3 overflow-y-auto pr-2 scrollbar-hide md:grid-cols-4 lg:grid-cols-5">
          {designs.map(design => (
            <button
              key={design.id}
              type="button"
              onClick={() => onSelect(design.id)}
              className="overflow-hidden rounded-[var(--radius-card)] border text-left hover:border-[var(--app-border-control)]"
            >
              <div className="aspect-square border-b bg-[var(--app-state-hover)] dark:bg-[var(--app-state-hover)]">
                <img src={design.imageUrl} alt={design.name} className="h-full w-full object-cover" />
              </div>
              <div className="p-2">
                <p className="truncate text-2xs font-regular text-app-ink dark:text-zinc-100">{design.name}</p>
                <p className="text-3xs text-app-text-muted dark:text-zinc-500">{design.category}</p>
              </div>
            </button>
          ))}
        </div>
        {designs.length === 0 && <EmptyState title="No designs found in repository" message="Upload reusable artwork before assigning a custom design." className="py-16" />}
      </div>
    </Modal>
  );
}
