import React, { useEffect, useMemo, useState } from 'react';
import { Image as ImageIcon, Plus, RefreshCw, Trash2 } from '../../../shared/components/ui/icons';

import { designsApi } from '../api/designsApi';
import { useDesigns } from '../../../app/stores/useDesignStore';
import { useAuth } from '../../../app/stores/useAuthStore';
import { useAuthStore } from '../../../app/stores/useAuthStore';
import type { Design } from '../types';
import { TOOLBAR_ROW_CLASS, TOOLBAR_SEARCH_WIDTH_CLASS } from '../../../shared/lib/toolbar';
import { ApiError } from '../../../shared/api/errors';
import { EmptyState } from '../../../shared/components/feedback/EmptyState';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { showSuccessToast } from '../../../shared/lib/toast';
import { TableSkeleton } from '../../../shared/components/feedback/TableSkeleton';
import { usePersistentView } from '../../../shared/hooks/usePersistentView';
import { useRefocusOnChange } from '../../../shared/hooks/useRefocusOnChange';
import { useRowSelection } from '../../../shared/hooks/useRowSelection';
import { Button, Card, CardContent, CardHeader, Checkbox, DeleteConfirmModal, ImageGrid, ImageGridCard, ImageGridCardAction, Input, InventorySurfaceSwitch, Label, Modal, Pagination, SearchInput, Skeleton, StatusLabel, SurfaceCard, ViewSelect, Select } from '../../../shared/components/ui';
import type { InventorySurface, ViewShape } from '../../../shared/components/ui';
import { DesignTable } from './DesignTable';
import { MONTH_NAMES, monthFromSelectValue, monthLabel } from '../../../shared/lib/months';


const DESIGN_CATEGORIES = ['Logo', 'Abstract', 'Typography', 'Graphic', 'Pattern'];

/**
 * The categories the EDIT form offers.
 *
 * A `<select required>` whose value matches none of its options is an invalid
 * control, and the browser refuses to submit an invalid form — so a design whose
 * category is not one of the five (every seeded one: Branding, Apparel,
 * Patterns, Stationery) could not be saved at all, from any field. Its own
 * category is therefore listed too, rather than silently rewritten to one of the
 * five the moment the dialog is opened.
 */
function editCategories(current: string): string[] {
  if (!current || DESIGN_CATEGORIES.includes(current)) return DESIGN_CATEGORIES;
  return [current, ...DESIGN_CATEGORIES];
}

/**
 * The month picker both design forms draw.
 *
 * It is OPTIONAL, and the empty option is a real answer — "no month" — rather
 * than a placeholder the form refuses to submit. That is the one way it differs
 * from the Category control beside it: a design's category is what it is, while
 * a month is a bucket the owner may simply not have filed it under yet.
 *
 * The stored value is `1`–`12`; the option labels are the month names, which is
 * why this reads its value back through `monthFromSelectValue` rather than
 * trusting `Number(event.target.value)` — the empty string would be `0`.
 */
function MonthField({
  id,
  value,
  onChange,
}: {
  id: string;
  value: number | null;
  onChange: (month: number | null) => void;
}) {
  return (
    <label className="block space-y-1.5">
      <Label as="span">Month</Label>
      <Select
        id={id}
        value={value ?? ''}
        onChange={(event) => onChange(monthFromSelectValue(event.target.value))}
      >
        <option value="">No month</option>
        {MONTH_NAMES.map((name, index) => (
          <option key={name} value={index + 1}>
            {name}
          </option>
        ))}
      </Select>
    </label>
  );
}

/** Mirrors `MAX_ASSET_BYTES` in `backend/src/services/designAssetService.ts`. */
const MAX_DESIGN_IMAGE_BYTES = 5 * 1024 * 1024;
/** Mirrors `ALLOWED_IMAGE_CONTENT_TYPES` in `backend/src/services/imageAssetService.ts`. */
const ALLOWED_DESIGN_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

/** The reason a picked file cannot be used, or `null` when it can. */
function rejectAsset(file: File): string | null {
  if (!ALLOWED_DESIGN_IMAGE_TYPES.includes(file.type)) return 'Use a PNG, JPG, WebP, or SVG image.';
  if (file.size > MAX_DESIGN_IMAGE_BYTES) return 'Keep the image under 5 MB.';
  return null;
}

/** How many placeholder cards the grid shows while the designs load. */
const DESIGN_SKELETON_COUNT = 10;

/**
 * Which shape the repository is drawn in.
 *
 * The default here is `image`, the opposite of the stock surface's `list` —
 * the repository has always been a wall of artwork, and that is what the people
 * using it expect to land on. `?designView=list` asks for the table; an absent
 * param means the grid, so the common case stays a clean `/inventory`.
 */
const DEFAULT_DESIGN_VIEW: ViewShape = 'image';

/**
 * The loading form of this component's own card grid.
 *
 * It lives here, next to the markup it mirrors, rather than in
 * `shared/components/feedback` with the other skeletons: the shape — a square
 * thumbnail over a name bar, a date bar and a tag row — is `DesignRepository`'s
 * private layout, not a primitive anything else draws. `SectionCard` is kept
 * analytics-only for the same reason. The track is the shared `ImageGrid`, not a
 * copy of its breakpoints, so the placeholder cards cannot drift to a different
 * column count from the real ones they are standing in for.
 */
function DesignGridSkeleton() {
  return (
    <ImageGrid role="status" aria-busy="true" aria-label="Loading designs">
      {Array.from({ length: DESIGN_SKELETON_COUNT }, (_, index) => (
        <SurfaceCard key={index} className="overflow-hidden p-0">
          {/* `aspect-square` matches the thumbnail box, so the cards are the
              height they will be rather than a guessed one. Below it, the bars
              follow the real card's own grouping — a name line and a date line
              inside one block, then the tag row — because that is what sets the
              card's height. Measured: 313px real, 313px placeholder. */}
          <Skeleton className="aspect-square w-full rounded-none" />
          <div className="space-y-3 p-3">
            <div className="min-w-0">
              <Skeleton className="h-5 w-3/4" />
              <Skeleton className="mt-1 h-4 w-1/2" />
            </div>
            <div className="flex gap-1">
              <Skeleton className="h-5 w-12 rounded-full" />
              <Skeleton className="h-5 w-10 rounded-full" />
            </div>
          </div>
        </SurfaceCard>
      ))}
    </ImageGrid>
  );
}

export function DesignRepository({
  surface,
  onSurfaceChange,
  readOnly = false,
  branchScope,
}: {
  /**
   * Which of the Inventory page's two surfaces is on screen, and the way to
   * change it.
   *
   * The page owns the value (it is a URL param — see `InventoryPage`); this
   * component only renders the control, in a row of its own above its toolbar
   * row, so the design repository is never a screen with no way back to the
   * stock list. It used to sit on the page above both surfaces.
   */
  surface: InventorySurface;
  onSurfaceChange: (surface: InventorySurface) => void;
  readOnly?: boolean;
  branchScope?: string;
}) {
  const { currentUser } = useAuth();
  const canManageDesigns = useAuthStore((state) => state.permissions.includes('designs.manage'));
  const { designs, total, page, limit, isLoading, error, refresh, goToPage, addDesign, deleteDesign, updateDesign } = useDesigns();
  useEffect(() => { void refresh(); }, [branchScope, refresh]);
  /*
   * The chosen view lives in the URL (D3), the same way the stock surface's
   * does: it survives a refresh, Back returns to the previous shape, and a link
   * can open the repository as a table. Picking the default CLEARS the param
   * rather than storing `?designView=image`.
   *
   * An unrecognised value falls back to the grid instead of rendering an empty
   * screen — a stale bookmark must still show the artwork.
   */
  // The clear value IS the default (see the stock surface): choosing the grid
  // removes the param rather than storing `?designView=image`.
  const [designView, setDesignViewParam] = usePersistentView('designView', 'designs', DEFAULT_DESIGN_VIEW, ['list', 'image'] as const);
  const showBranchColumn = branchScope === 'all';

  // Switching shape rebuilds the header that holds the picker, so focus is put
  // back on the rebuilt one. Same reason as the stock surface.
  useRefocusOnChange('button[aria-label="Design view"]', designView);
  const [searchTerm, setSearchTerm] = useState('');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isReadOnlyPreview, setIsReadOnlyPreview] = useState(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [editDesignData, setEditDesignData] = useState<Design | null>(null);
  /** The designs the confirmed delete is about to take, named in full in the dialog. */
  const [designsToDelete, setDesignsToDelete] = useState<Design[]>([]);
  const [isDeleting, setIsDeleting] = useState(false);
  const [newDesign, setNewDesign] = useState<{ name: string; category: string; month: number | null }>({
    name: '',
    category: '',
    month: null,
  });
  /*
   * The chosen file for each form, held until submit. It is never read into the
   * form's own state: the upload runs on submit and only the Storage URL it
   * returns is persisted. The preview beside it is a local object URL, which is
   * why it is revoked below rather than kept.
   *
   * Neither form holds an editable image URL. The stored value is a Supabase
   * Storage link — an infrastructure detail with no meaning to an operator, and
   * one that used to be typeable, so any URL at all could be written into a
   * column this app renders as an image and hands to `window.open`.
   */
  const [addAsset, setAddAsset] = useState<File | null>(null);
  const [addPreviewUrl, setAddPreviewUrl] = useState<string | null>(null);
  const [editAsset, setEditAsset] = useState<File | null>(null);
  const [editPreviewUrl, setEditPreviewUrl] = useState<string | null>(null);
  const [assetError, setAssetError] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);
  useEffect(() => {
    setIsAddModalOpen(false);
    setIsEditModalOpen(false);
    setIsReadOnlyPreview(false);
    setIsDeleteConfirmOpen(false);
    setEditDesignData(null);
    setDesignsToDelete([]);
  }, [branchScope]);

  // An object URL pins the whole file in memory until it is released, so each
  // one is revoked when it is replaced and when this component goes away.
  React.useEffect(() => () => { if (addPreviewUrl) URL.revokeObjectURL(addPreviewUrl); }, [addPreviewUrl]);
  React.useEffect(() => () => { if (editPreviewUrl) URL.revokeObjectURL(editPreviewUrl); }, [editPreviewUrl]);

  /*
   * The month is searchable by NAME, the same way the category is — the stored
   * value is a number, so typing "october" has to be matched against the label
   * the owner actually sees. A month that could not be searched for would be a
   * bucket nobody could open.
   */
  const filteredDesigns = designs.filter((design) =>
    design.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    design.category.toLowerCase().includes(searchTerm.toLowerCase()) ||
    // Guarded on a month being set: `monthLabel(null)` is an em dash, and
    // matching that would make a design with no month answer to a search for one.
    (design.month !== null && monthLabel(design.month).toLowerCase().includes(searchTerm.toLowerCase())),
  );

  /*
   * Tick state lives here. The rows on offer are the FILTERED ones, so a design
   * hidden by the search box cannot be deleted by accident — and because the
   * repository has no pager-less second list, the filtered set is also what the
   * header box means by "all".
   */
  const selection = useRowSelection(useMemo(() => filteredDesigns.map((design) => design.id), [filteredDesigns]));

  const openAddModal = () => {
    if (readOnly) return;
    setNewDesign({ name: '', category: '', month: null });
    setAddAsset(null);
    setAddPreviewUrl(null);
    setAssetError('');
    setIsAddModalOpen(true);
  };

  const handleAddAssetSelected = (file: File | undefined) => {
    setAssetError('');
    if (!file) return;
    const rejection = rejectAsset(file);
    if (rejection) {
      setAssetError(rejection);
      return;
    }
    setAddAsset(file);
    setAddPreviewUrl(URL.createObjectURL(file));
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAssetError('');
    setMutationError(null);

    /*
     * A design is artwork, and `designs.image_url` is `not null` — there is no
     * such thing as a design without one. There used to be a default placeholder
     * URL behind this field, but the file it points at was never shipped, so
     * submitting without a file produced a record whose image 404s.
     */
    if (!addAsset) {
      setAssetError('Choose an image to upload.');
      return;
    }

    setIsUploading(true);
    try {
      const uploaded = await designsApi.uploadAsset(addAsset);
      await addDesign({
        name: newDesign.name,
        category: newDesign.category,
        month: newDesign.month,
        imageUrl: uploaded.imageUrl,
        assetType: uploaded.assetType,
        assetSizeBytes: uploaded.assetSizeBytes,
      });
      setNewDesign({ name: '', category: '', month: null });
      setAddAsset(null);
      setAddPreviewUrl(null);
      setIsAddModalOpen(false);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        setMutationError(error.message);
      } else if (error instanceof Error) {
        setAssetError(error.message);
      } else {
        setAssetError('The image could not be uploaded.');
      }
    } finally {
      setIsUploading(false);
    }
  };

  const openEditModal = (design: Design) => {
    // Branch-scoped design reads may omit branchId; only combined reads need
    // explicit ownership to distinguish the rows from each other.
    const belongsToCurrentBranch = !design.branchId || design.branchId === currentUser?.branchId;
    const canEditDesign = canManageDesigns && belongsToCurrentBranch;
    setEditDesignData({ ...design });
    setIsReadOnlyPreview(!canEditDesign);
    // A file picked for a previous design must not be uploaded into this one.
    setEditAsset(null);
    setEditPreviewUrl(null);
    setAssetError('');
    setIsEditModalOpen(true);
  };

  const handleEditAssetSelected = (file: File | undefined) => {
    setAssetError('');
    if (!file) return;
    const rejection = rejectAsset(file);
    if (rejection) {
      setAssetError(rejection);
      return;
    }
    setEditAsset(file);
    setEditPreviewUrl(URL.createObjectURL(file));
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyPreview || !canManageDesigns || (editDesignData?.branchId && editDesignData.branchId !== currentUser?.branchId)) return;
    if (!editDesignData) return;
    setAssetError('');
    setMutationError(null);
    setIsUploading(true);
    try {
      /*
       * The artwork columns reach the server ONLY when a replacement was picked.
       * A rename omits them, so the stored Storage URL is never read back into
       * the browser to be echoed — which is what put it on screen before.
       */
      let image: { imageUrl: string; assetType: string; assetSizeBytes: number } | null = null;
      if (editAsset) {
        image = await designsApi.uploadAsset(editAsset);
      }
      await updateDesign(editDesignData.id, {
        name: editDesignData.name,
        category: editDesignData.category,
        // Sent even when it is `null`, so clearing a month is a real request.
        // `undefined` would mean "leave it alone" and the owner's clear would
        // never reach the database.
        month: editDesignData.month,
        ...(image
          ? { imageUrl: image.imageUrl, assetType: image.assetType, assetSizeBytes: image.assetSizeBytes }
          : {}),
      });
      showSuccessToast('Design updated');
      setEditAsset(null);
      setEditPreviewUrl(null);
      setIsEditModalOpen(false);
      setEditDesignData(null);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        setMutationError(error.message);
      } else if (error instanceof Error) {
        setAssetError(error.message);
      } else {
        setAssetError('The design could not be updated.');
      }
    } finally {
      setIsUploading(false);
    }
  };

  /*
   * The toolbar's one delete control. It acts on whatever is ticked, exactly as
   * the stock table's does, so the confirmation names every design it is about
   * to take rather than a count.
   */
  const openDeleteSelected = () => {
    const targets = filteredDesigns.filter((design) => selection.selectedIds.has(design.id));
    if (targets.length === 0) return;
    setMutationError(null);
    setDesignsToDelete(targets);
    setIsDeleteConfirmOpen(true);
  };

  const closeDeleteModal = () => {
    setIsDeleteConfirmOpen(false);
    setDesignsToDelete([]);
  };

  const handleDelete = async () => {
    if (designsToDelete.length === 0 || isDeleting) return;
    const targets = designsToDelete;
    setMutationError(null);
    setIsDeleting(true);
    /*
     * One row at a time: `deleteDesign` is a single-row endpoint, and a bulk
     * route would be a backend change this screen does not need. Whatever fails
     * is reported by name, and the dialog keeps the survivors so the retry is one
     * click — the designs that did delete have already left the list, which drops
     * their ticks with them.
     */
    const failures: Design[] = [];
    try {
      for (const design of targets) {
        try {
          await deleteDesign(design.id);
        } catch {
          failures.push(design);
        }
      }
    } finally {
      // A throw between here and the close below would otherwise leave Confirm
      // spinning on a dialog that never goes away.
      setIsDeleting(false);
    }

    if (failures.length === 0) {
      selection.clear();
      closeDeleteModal();
      showSuccessToast(targets.length === 1 ? 'Design deleted' : `${targets.length} designs deleted`);
      return;
    }
    if (targets.length > failures.length) showSuccessToast(`${targets.length - failures.length} designs deleted`);
    setDesignsToDelete(failures);
    setMutationError(
      `${failures.length} of ${targets.length} designs could not be deleted: ${failures.map((design) => design.name).join(', ')}. The rest were removed.`,
    );
  };

  /*
   * The pager the repository has never rendered. The backend has paginated
   * designs all along (`listDesigns` uses `range` with an exact count), and the
   * store has always held one page of 20 — so the grid has been quietly showing
   * only the first 20 designs with no way to reach the rest. Both shapes get it
   * now, because hiding rows is not a property of how they are drawn.
   */
  const pager = total > limit
    ? <Pagination page={page} limit={limit} total={total} onPageChange={goToPage} />
    : undefined;

  return (
    <div className="space-y-5">
      {error && <ErrorState message={error} onRetry={refresh} />}
      {mutationError && (
        <InlineAlert message={mutationError} onDismiss={() => setMutationError(null)} />
      )}

      <Card padding="none" className="overflow-hidden">
        {/*
          Two stacked rows and no title block — the same shape the stock table
          has. "Design Repository" and its one-line description were chrome
          around a screen whose sidebar entry already says where you are, and
          the count line went with them, so this header is the switch and the
          controls and nothing else. The card still runs the width it did; only
          the words are gone.
        */}
        <CardHeader className="mb-0 flex-col gap-3 border-b p-4">
          {/*
            The Stocks/Designs switch, in a row of its own above the toolbar
            row — the position the stock table gives it, so switching surfaces
            does not move the control. It used to sit on the page above the
            card; the Boss asked for it in the surface's own toolbar, and both
            surfaces carry it so neither is a dead end.
          */}
          <InventorySurfaceSwitch value={surface} onChange={onSurfaceChange} />
          <div className={TOOLBAR_ROW_CLASS}>
            {/*
              The view picker leads the row, left of the search box — the position
              both surfaces put it in, so switching between Stocks and Designs
              does not move the control. Then search, refresh, delete, add.
            */}
            <ViewSelect value={designView} onChange={setDesignViewParam} ariaLabel="Design view" className="max-sm:min-h-11 max-sm:h-11" />
            <SearchInput className={`${TOOLBAR_SEARCH_WIDTH_CLASS} max-sm:h-11`} value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
            <Button
              type="button"
              variant="secondary"
              size="icon"
              onClick={() => refresh()}
              aria-label="Refresh"
              title="Refresh"
              className="shrink-0 max-sm:h-11 max-sm:min-w-11 max-sm:w-auto max-sm:px-3"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden max-sm:inline">Refresh</span>
            </Button>
            {/*
              The repository's only delete control, and the same secondary
              treatment the stock table carries. Its phone label stays visible
              without hover, while the confirmation dialog handles the destructive
              detail after the user chooses the action.
            */}
            <Button
              type="button"
              variant="secondary"
              size="icon"
              disabled={readOnly || selection.count === 0}
              onClick={openDeleteSelected}
              aria-label={selection.count > 0 ? `Delete ${selection.count} selected design${selection.count === 1 ? '' : 's'}` : 'Delete selected designs'}
              title={selection.count === 0 ? 'Tick the rows you want to delete first.' : `Delete ${selection.count} design${selection.count === 1 ? '' : 's'}`}
              className="shrink-0 max-sm:h-11 max-sm:min-w-11 max-sm:w-auto max-sm:px-3"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden max-sm:inline">Delete</span>
            </Button>
            {/*
              The primary upload action keeps a compact icon on desktop and adds
              a visible label on touch layouts, where hover titles are unavailable.
              Its accessible name stays explicit at every width.
            */}
            <Button
              type="button"
              variant="primary"
              size="icon"
              disabled={readOnly}
              onClick={openAddModal}
              aria-label="Upload Design"
              title="Upload Design"
              className="shrink-0 max-sm:h-11 max-sm:min-w-11 max-sm:w-auto max-sm:px-3"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden max-sm:inline">Upload Design</span>
            </Button>
          </div>
        </CardHeader>
        {/*
          The grid needs `CardContent`'s padding; the table brings its own row
          padding and must run to the card's edge like every other list table.
          Only the padding differs — the frame, the title, the search box and the
          Upload button are drawn in either shape, because none of them depends
          on the data.
        */}
        <CardContent className={designView === 'list' ? undefined : 'p-4'}>
          {isLoading ? (
            designView === 'list'
              ? <TableSkeleton columns={5 + (showBranchColumn ? 1 : 0)} />
              : <DesignGridSkeleton />
          ) : designView === 'list' ? (
            <DesignTable
              designs={filteredDesigns}
              onEdit={(design) => openEditModal(design)}
              selection={selection}
              showBranch={showBranchColumn}
              footer={pager}
            />
          ) : filteredDesigns.length > 0 ? (
            <ImageGrid>
              {/*
                The shared track, not a local one — the stock gallery renders the
                same grid, so a column-count change lands on both at once. What
                is specific to a design lives in the card's slots: its tick box,
                and the body below. Both grids now carry the same parts — the
                category moved out of the photo's corner so the box the bulk
                delete needs can have it.
              */}
              {filteredDesigns.map((design) => (
                <ImageGridCard
                  key={design.id}
                  imageUrl={design.imageUrl}
                  imageAlt={design.name}
                  /*
                   * The tick box replaces the category badge in this corner, the
                   * same trade the stock gallery makes: a card cannot carry both,
                   * and the box is the only way to reach the bulk delete. Unlike
                   * the stock gallery there is no `overlay` — View and Download
                   * now live in the edit modal, which is what clicking the card
                   * opens.
                   */
                  leading={
                    <span onClick={(event) => event.stopPropagation()}>
                      <Checkbox
                        checked={selection.has(design.id)}
                        disabled={readOnly}
                        onChange={() => selection.toggle(design.id)}
                        aria-label={`Select ${design.name}`}
                      />
                    </span>
                  }
                >
                  <ImageGridCardAction
                    onClick={() => openEditModal(design)}
                    aria-label={`Edit design ${design.name}`}
                    title={`${design.name} — click to edit`}
                  >
                    <span className="block min-w-0 truncate text-sm font-semibold text-ink-gray-8">{design.name}</span>
                    <span className="mt-1 block text-2xs text-ink-gray-6">Added {design.createdAt}</span>
                    {/*
                      Category first, then the owner's month — the same order the
                      table's columns use, and the order the two were asked for.
                      The month chip is simply absent when the design has none,
                      rather than showing an empty pill or a dash: on a wall of
                      artwork a blank tag reads as clutter, and the card has no
                      spare width for a label that says nothing.
                    */}
                    <span className="mt-2 flex flex-wrap gap-1">
                      <StatusLabel tone="gray" className="text-2xs">{design.category}</StatusLabel>
                      {branchScope === 'all' && design.branchName && <StatusLabel tone="gray" className="text-2xs">{design.branchName}</StatusLabel>}
                      {design.month !== null && (
                        <StatusLabel tone="gray" className="text-2xs">{monthLabel(design.month)}</StatusLabel>
                      )}
                    </span>
                  </ImageGridCardAction>
                </ImageGridCard>
              ))}
            </ImageGrid>
          ) : (
            <div className="rounded-[var(--radius-card)] border border-dashed py-20">
              <EmptyState title="No designs found" message="Try adjusting your search or upload a new design." className="gap-3" />
            </div>
          )}
        </CardContent>

        {/* The grid's own pager band. `DesignTable` renders its own in the list
            shape, so exactly one band is ever on screen. */}
        {designView !== 'list' && pager ? <div className="border-t px-4 py-3">{pager}</div> : null}
      </Card>

      <Modal isOpen={isAddModalOpen} onClose={() => setIsAddModalOpen(false)} title="Upload New Design" maxWidth="max-w-3xl">
        <form onSubmit={handleAddSubmit} className="flex flex-col gap-4">
          {/*
            The same two-column shape the Stock List's form uses: artwork on the
            left, the fields it is about on the right. The image is picked as a
            FILE — there is no URL box, because the only URL there ever was is
            the Storage link the upload returns.
          */}
          <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
            <div className="space-y-3">
              <Label htmlFor="design-image-add">Design Image</Label>
              <div className="flex aspect-square max-h-[min(42vh,380px)] w-full items-center justify-center overflow-hidden rounded-[var(--radius-card)] border">
                {addPreviewUrl ? (
                  <img src={addPreviewUrl} alt={newDesign.name || 'Design preview'} className="h-full w-full object-contain" />
                ) : (
                  <div className="flex flex-col items-center gap-2 p-5 text-center text-ink-gray-6">
                    <ImageIcon className="h-14 w-14 opacity-40" aria-hidden="true" />
                    <span className="text-2xs font-regular">No image yet</span>
                  </div>
                )}
              </div>
              <Input id="design-image-add" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="h-auto cursor-pointer py-2 text-xs file:mr-3 file:rounded-full file:border-0 file:bg-surface-gray-10 file:px-3 file:py-1.5 file:text-2xs file:font-regular file:text-[var(--color-ink-base)]" onChange={(event) => handleAddAssetSelected(event.target.files?.[0])} />
              {addAsset && <p className="text-2xs text-ink-gray-6">Selected: {addAsset.name}</p>}
              {assetError && <InlineAlert variant="inline" message={assetError} />}
            </div>

            <div className="space-y-4">
              <label className="block space-y-1.5"><Label as="span" required>Design Name</Label><Input data-autofocus required type="text" placeholder="Modern Minimalist Logo" value={newDesign.name} onChange={(e) => setNewDesign({ ...newDesign, name: e.target.value })} /></label>
              <label className="block space-y-1.5"><Label as="span" required>Category</Label><Select required value={newDesign.category} onChange={(e) => setNewDesign({ ...newDesign, category: e.target.value })}><option value="">Select Category</option>{DESIGN_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}</Select></label>
              <MonthField id="design-month-add" value={newDesign.month} onChange={(month) => setNewDesign({ ...newDesign, month })} />
            </div>
          </div>
          {mutationError && <InlineAlert message={mutationError} />}
          <div className="flex gap-3 border-t pt-4"><Button type="button" variant="secondary" fullWidth onClick={() => setIsAddModalOpen(false)}>Cancel</Button><Button type="submit" fullWidth isLoading={isUploading}>{isUploading ? 'Uploading...' : 'Upload Design'}</Button></div>
        </form>
      </Modal>

      <Modal isOpen={isEditModalOpen} onClose={() => { setIsEditModalOpen(false); setIsReadOnlyPreview(false); }} title={editDesignData ? (isReadOnlyPreview ? editDesignData.name : `Edit ${editDesignData.name}`) : 'Edit Design'} maxWidth="max-w-3xl">
        {editDesignData && (
          <form onSubmit={handleEditSubmit} className="flex flex-col gap-4">
            <fieldset disabled={isReadOnlyPreview} className="min-w-0 border-0 p-0">
            {/*
              Exactly the Stock List's arrangement: the current artwork, then the
              control that replaces it. The old form showed the stored URL in a
              text box instead — a staff member had no way to know what to type
              there, no way to swap the picture, and the Supabase Storage link
              (project host included) sat on screen, editable.
            */}
            <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
              <div className="space-y-3">
                <Label htmlFor="design-image-edit">Design Image</Label>
                <div className="flex aspect-square max-h-[min(42vh,380px)] w-full items-center justify-center overflow-hidden rounded-[var(--radius-card)] border">
                  <img src={editPreviewUrl ?? editDesignData.imageUrl} alt={editDesignData.name} className="h-full w-full object-contain" />
                </div>
                <Input id="design-image-edit" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="h-auto cursor-pointer py-2 text-xs file:mr-3 file:rounded-full file:border-0 file:bg-surface-gray-10 file:px-3 file:py-1.5 file:text-2xs file:font-regular file:text-[var(--color-ink-base)]" onChange={(event) => handleEditAssetSelected(event.target.files?.[0])} />
                {editAsset && <p className="text-2xs text-ink-gray-6">Selected: {editAsset.name}</p>}
                {assetError && <InlineAlert variant="inline" message={assetError} />}
                {!isReadOnlyPreview && <p className="text-2xs leading-relaxed text-ink-gray-6">Choose a file to replace the artwork. Leave it empty and the current image is kept.</p>}
              </div>

              <div className="space-y-4">
                <label className="block space-y-1.5"><Label as="span" required>Design Name</Label><Input data-autofocus required type="text" value={editDesignData.name} onChange={(e) => setEditDesignData({ ...editDesignData, name: e.target.value })} /></label>
                <label className="block space-y-1.5"><Label as="span" required>Category</Label><Select required value={editDesignData.category} onChange={(e) => setEditDesignData({ ...editDesignData, category: e.target.value })}><option value="">Select Category</option>{editCategories(editDesignData.category).map((category) => <option key={category} value={category}>{category}</option>)}</Select></label>
                <MonthField id="design-month-edit" value={editDesignData.month} onChange={(month) => setEditDesignData({ ...editDesignData, month })} />
                {/*
                  When the design was added — the one fact the removed View modal
                  held that this form did not. A plain field label and value, the
                  same shape as the two controls above it rather than a bordered
                  tile around a single date: it is read-only information about
                  this record, not a third input, and a box around it would claim
                  it was something you could change.
                */}
                <div className="space-y-1.5">
                  <Label as="span">Created Date</Label>
                  <p className="tabular-nums text-sm text-ink-gray-8">{editDesignData.createdAt}</p>
                </div>
              </div>
            </div>
            {mutationError && <InlineAlert message={mutationError} />}
            </fieldset>
            {/*
              Download Assets takes the slot Cancel had, so the form ends in the
              two things you can actually do with a design: take the artwork, or
              save what you changed. It stays `type="button"` — a download that
              submitted the form would be the kind of surprise that loses work.
              The modal's X and Escape still close it, which is what Cancel did.
            */}
            <div className="flex gap-3 border-t pt-4">
              <Button
                type="button"
                variant="secondary"
                fullWidth
                onClick={() => window.open(editDesignData.imageUrl, '_blank', 'noopener,noreferrer')}
              >
                Download Assets
              </Button>
              {isReadOnlyPreview ? <Button type="button" fullWidth onClick={() => { setIsEditModalOpen(false); setIsReadOnlyPreview(false); }}>Close</Button> : <Button type="submit" fullWidth isLoading={isUploading}>Save Changes</Button>}
            </div>
          </form>
        )}
      </Modal>

      <DeleteConfirmModal
        isOpen={isDeleteConfirmOpen}
        itemLabels={designsToDelete.map((design) => design.name)}
        isBusy={isDeleting}
        onClose={closeDeleteModal}
        onConfirm={handleDelete}
      />
    </div>
  );
}
