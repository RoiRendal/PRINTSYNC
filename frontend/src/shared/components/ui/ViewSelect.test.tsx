import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ViewSelect, parseViewShape } from './ViewSelect';

/*
 * The view vocabulary, and the URL parser both surfaces share.
 *
 * The parser is worth its own tests because it is the single place a bad URL
 * value is turned into a safe one. Each surface used to do that inline, which is
 * how one of them ends up falling back differently from the other.
 */

describe('parseViewShape', () => {
  it('accepts both real views', () => {
    expect(parseViewShape('list', 'image')).toBe('list');
    expect(parseViewShape('image', 'list')).toBe('image');
  });

  it('falls back when the param is absent', () => {
    expect(parseViewShape(null, 'list')).toBe('list');
    expect(parseViewShape(undefined, 'image')).toBe('image');
    expect(parseViewShape('', 'list')).toBe('list');
  });

  it('falls back on a value that was never a view', () => {
    // A stale bookmark must still land on a usable screen.
    expect(parseViewShape('gallery', 'list')).toBe('list');
    expect(parseViewShape('TABLE', 'image')).toBe('image');
    expect(parseViewShape('1', 'list')).toBe('list');
  });

  it('keeps each surface own default', () => {
    expect(parseViewShape('nonsense', 'list')).toBe('list');
    expect(parseViewShape('nonsense', 'image')).toBe('image');
  });

  /*
   * The calendar's two shapes are part of the vocabulary now, but only a surface
   * that opts in can be handed one.
   *
   * Without the allowlist, adding `month` for the orders board would have
   * silently changed what `?stockView=month` means on the stock list: the parser
   * would return a shape that surface has no renderer for, and the page would
   * render nothing. The default set is the original pair, so every caller that
   * predates the calendar is untouched.
   */
  it('refuses a calendar shape on a surface that never asked for one', () => {
    expect(parseViewShape('month', 'list')).toBe('list');
    expect(parseViewShape('week', 'image')).toBe('image');
  });

  it('accepts a calendar shape where the surface offers it', () => {
    const ordersShapes = ['list', 'month'] as const;
    expect(parseViewShape('month', 'list', ordersShapes)).toBe('month');
    expect(parseViewShape('list', 'month', ordersShapes)).toBe('list');
    // Still falls back for a shape this surface does not offer — `week` is the
    // next one to land, and until it does a bookmark carrying it is not a view.
    expect(parseViewShape('week', 'list', ordersShapes)).toBe('list');
    expect(parseViewShape('image', 'list', ordersShapes)).toBe('list');
  });
});

describe('ViewSelect', () => {
  it('offers exactly the two views, in reading order', () => {
    render(<ViewSelect value="list" onChange={vi.fn()} ariaLabel="Stock view" />);
    fireEvent.click(screen.getByRole('button', { name: 'Stock view' }));
    expect(screen.getAllByRole('menuitemradio').map((o) => o.textContent)).toEqual(['List View', 'Image View']);
  });

  it('reports the choice with the shared vocabulary', () => {
    const onChange = vi.fn();
    render(<ViewSelect value="list" onChange={onChange} ariaLabel="Stock view" />);
    fireEvent.click(screen.getByRole('button', { name: 'Stock view' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Image View' }));
    expect(onChange).toHaveBeenCalledWith('image');
  });

  it('names the control for the surface it belongs to', () => {
    render(<ViewSelect value="image" onChange={vi.fn()} ariaLabel="Design view" />);
    expect(screen.getByRole('button', { name: 'Design view' })).toHaveTextContent('Image View');
  });

  it('lists only the shapes the surface offers, in the order it gives them', () => {
    render(
      <ViewSelect
        value="list"
        onChange={vi.fn()}
        ariaLabel="Orders view"
        shapes={['list', 'month']}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Orders view' }));
    // No "Image View": the orders board has no gallery, and a menu that offers
    // one would be offering a shape the page cannot draw.
    expect(screen.getAllByRole('menuitemradio').map((o) => o.textContent)).toEqual([
      'List View',
      'Month View',
    ]);
  });

  it('shows the calendar as the current choice', () => {
    render(
      <ViewSelect
        value="month"
        onChange={vi.fn()}
        ariaLabel="Orders view"
        shapes={['list', 'month']}
      />,
    );
    expect(screen.getByRole('button', { name: 'Orders view' })).toHaveTextContent('Month View');
  });
});
