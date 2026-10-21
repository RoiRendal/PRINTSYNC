import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { OrderVisualAssets } from './OrderVisualAssets';
import { makeInventoryItem, makeOrder } from '../../../../test/fixtures';
import type { Design } from '../../../designs/types';
import type { Order, OrderLineItem } from '../../types';

/*
 * The Visual Assets panel's product image, pinned at the component level.
 *
 * The panel answers one question: what did the customer buy, and what went on
 * it. The product half of that answer is a lookup of the SELECTED line in the
 * shelf, and the lookup used to be `useInventory().items` — the Inventory
 * table's one page. An item on page two was therefore "not found": the panel
 * said "No product image" beside a job whose product has an image on the
 * shelf, and the answer changed with wherever the table happened to be paged.
 *
 * Both stores are mocked below, deliberately holding DIFFERENT images, so a
 * composition pointed back at the table's page shows the wrong picture rather
 * than nothing — which is what makes the pin about the READ, not about images
 * in general.
 */

const h = vi.hoisted(() => {
  const shelf: unknown[] = [];
  /** What the Inventory table's own page read answers with — a decoy image. */
  const pageItems: unknown[] = [];
  const designs: unknown[] = [];
  return { shelf, pageItems, designs };
});

vi.mock('../../../../app/stores/useCatalogStore', () => ({
  useCatalog: () => ({ items: h.shelf }),
}));

vi.mock('../../../../app/stores/useInventoryStore', () => ({
  useInventory: () => ({ items: h.pageItems }),
}));

vi.mock('../../../../app/stores/useDesignStore', () => ({
  useDesigns: () => ({ designs: h.designs }),
}));

const SHELF_IMAGE = 'https://example.com/shelf-product.png';
const PAGE_IMAGE = 'https://example.com/page-decoy.png';
const DESIGN_IMAGE = 'https://example.com/design.png';

function makeLineItem(overrides: Partial<OrderLineItem> = {}): OrderLineItem {
  return { itemId: 'item-1', name: 'Black T-Shirt', quantity: 2, unitPrice: 100, ...overrides };
}

function makeDesign(overrides: Partial<Design> = {}): Design {
  return {
    id: 'design-1',
    name: 'Team Crest',
    category: 'Vector',
    month: null,
    imageUrl: DESIGN_IMAGE,
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    assetType: null,
    assetSizeBytes: null,
    ...overrides,
  };
}

function renderPanel(order: Order, activeLineItem: OrderLineItem) {
  return render(<OrderVisualAssets order={order} activeLineItem={activeLineItem} />);
}

describe('OrderVisualAssets — the product image comes from the whole shelf', () => {
  beforeEach(() => {
    h.shelf.length = 0;
    h.pageItems.length = 0;
    h.designs.length = 0;
  });

  it('shows the shelf image, not the one the table\'s page is holding', () => {
    h.shelf.push(makeInventoryItem({ id: 'item-1', name: 'Black T-Shirt', imageUrl: SHELF_IMAGE }));
    // The table's page — a different page — never answers for a product image.
    h.pageItems.push(makeInventoryItem({ id: 'item-1', name: 'Black T-Shirt', imageUrl: PAGE_IMAGE }));
    renderPanel(makeOrder(), makeLineItem());

    const image = screen.getByAltText('Black T-Shirt');
    expect(image).toHaveAttribute('src', SHELF_IMAGE);
    expect(image.getAttribute('src')).not.toBe(PAGE_IMAGE);
  });

  it('says no image when the shelf does not carry the item, whatever the page holds', () => {
    // Correct answer for a genuinely missing product — and the proof that the
    // panel's answer comes from the shelf alone.
    h.pageItems.push(makeInventoryItem({ id: 'item-1', name: 'Black T-Shirt', imageUrl: PAGE_IMAGE }));
    renderPanel(makeOrder(), makeLineItem());

    expect(screen.getByText('No product image')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('says no image for a shelf item that has none', () => {
    // The item exists on the shelf; it just has no picture. Same answer, and
    // neither branch is a lookup failure.
    h.shelf.push(makeInventoryItem({ id: 'item-1', name: 'Black T-Shirt', imageUrl: null }));
    renderPanel(makeOrder(), makeLineItem());

    expect(screen.getByText('No product image')).toBeTruthy();
  });

  it('shows both the product and the line\'s own design for a custom order', () => {
    h.shelf.push(makeInventoryItem({ id: 'item-1', name: 'Black T-Shirt', imageUrl: SHELF_IMAGE }));
    h.designs.push(makeDesign());
    const order = makeOrder({
      isCustom: true,
      designId: 'design-1',
      lineItems: [makeLineItem({ designId: 'design-1' })],
    });
    renderPanel(order, makeLineItem({ designId: 'design-1' }));

    // Product left, custom design right — the panel's two halves, each shown
    // only because the shelf carries the item and the designs store the design.
    expect(screen.getByAltText('Black T-Shirt')).toHaveAttribute('src', SHELF_IMAGE);
    expect(screen.getByAltText('Custom design')).toHaveAttribute('src', DESIGN_IMAGE);
  });

  it('falls back to "No design attached" when the line names a design the store does not hold', () => {
    h.shelf.push(makeInventoryItem({ id: 'item-1', name: 'Black T-Shirt', imageUrl: SHELF_IMAGE }));
    const order = makeOrder({ isCustom: true, designId: 'design-1', lineItems: [makeLineItem({ designId: 'design-1' })] });
    renderPanel(order, makeLineItem({ designId: 'design-1' }));

    // The product still resolves from the shelf; only the artwork is missing.
    expect(screen.getByAltText('Black T-Shirt')).toHaveAttribute('src', SHELF_IMAGE);
    expect(screen.getByText('No design attached')).toBeTruthy();
  });
});
