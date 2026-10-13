import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MultiSelectMenu } from './MultiSelectMenu';

/*
 * The multi-select's contract.
 *
 * Same deal as `DropdownMenu`'s suite: jsdom exercises the behaviour that
 * silently rots — roles, checked state, what closes the panel and what does
 * not, the cap, the search — while the positioning stays a Chromium question.
 * The part that differs from the single-choice menu is the point of the
 * component: ticking a row must NOT close the panel, because a set is being
 * built one click at a time.
 */

const OPTIONS = [
  { value: 'tarpaulin', label: 'Tarpaulin Printing' },
  { value: 'sticker', label: 'Die-Cut Sticker' },
  { value: 'mug', label: 'Mug Print' },
];

function setup(props: Partial<React.ComponentProps<typeof MultiSelectMenu>> = {}) {
  const onChange = vi.fn();
  const result = render(
    <MultiSelectMenu values={[]} options={OPTIONS} onChange={onChange} ariaLabel="Products to chart" {...props} />,
  );
  return { ...result, onChange, trigger: () => screen.getByRole('button', { name: 'Products to chart' }) };
}

const openPanel = (trigger: () => HTMLElement) => fireEvent.click(trigger());
const rows = () => screen.getAllByRole('menuitemcheckbox');

describe('MultiSelectMenu — the trigger', () => {
  it('shows the placeholder when nothing is ticked', () => {
    const { trigger } = setup();
    expect(trigger()).toHaveTextContent('Select…');
  });

  it('shows the one ticked row by its label', () => {
    const { trigger } = setup({ values: ['mug'] });
    expect(trigger()).toHaveTextContent('Mug Print');
  });

  it('shows a count from two ticks up, in the caller\'s words', () => {
    // "products" is the caller's fact about its list — the control says
    // "selected" by default and the call site supplies its own noun.
    const { trigger } = setup({
      values: ['tarpaulin', 'mug'],
      countLabel: (count: number) => `${count} products selected`,
    });
    expect(trigger()).toHaveTextContent('2 products selected');
  });

  it('is named for what is being chosen, and reports whether the panel is open', () => {
    const { trigger } = setup();
    expect(trigger()).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    openPanel(trigger);
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens on ArrowDown, which is what a native select does', () => {
    const { trigger } = setup();
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });
});

describe('MultiSelectMenu — the panel', () => {
  it('renders nothing until it is opened', () => {
    setup();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('lists every option, marking the ticked ones checked', () => {
    const { trigger } = setup({ values: ['sticker'] });
    openPanel(trigger);
    expect(rows().map((row) => row.textContent)).toEqual(['Tarpaulin Printing', 'Die-Cut Sticker', 'Mug Print']);
    expect(rows()[0]).toHaveAttribute('aria-checked', 'false');
    expect(rows()[1]).toHaveAttribute('aria-checked', 'true');
  });

  it('ticks an unticked row and does NOT close — a set is being built', () => {
    const { trigger, onChange } = setup();
    openPanel(trigger);
    fireEvent.click(rows()[0]);
    expect(onChange).toHaveBeenCalledWith(['tarpaulin']);
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('un-ticks a ticked row and does NOT close either', () => {
    const { trigger, onChange } = setup({ values: ['tarpaulin', 'sticker'] });
    openPanel(trigger);
    fireEvent.click(rows()[0]);
    expect(onChange).toHaveBeenCalledWith(['sticker']);
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('closes on Escape and puts focus back on the trigger', () => {
    const { trigger } = setup();
    openPanel(trigger);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('closes when the pointer goes down outside it', () => {
    const { trigger } = setup();
    openPanel(trigger);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('stays open when the pointer goes down inside it — a tick inside the panel is not an outside click', () => {
    const { trigger } = setup();
    openPanel(trigger);
    fireEvent.mouseDown(screen.getByRole('menu'));
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('opens with focus in the search field, not on a row', () => {
    // This panel is a lookup: the common reason to open it is to type, so the
    // field takes the first keystroke rather than an arrow key.
    const { trigger } = setup();
    openPanel(trigger);
    expect(document.activeElement).toBe(screen.getByPlaceholderText('Search...'));
  });

  it('starts every open with an empty search', () => {
    // A stale term silently filtering the next open's list is a surprise.
    const { trigger } = setup();
    openPanel(trigger);
    fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: 'mug' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    openPanel(trigger);
    expect(screen.getByPlaceholderText('Search...')).toHaveValue('');
  });
});

describe('MultiSelectMenu — the search', () => {
  it('narrows the rows to the matches, case-insensitively', () => {
    const { trigger } = setup();
    openPanel(trigger);
    fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: 'MUG' } });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent('Mug Print');
  });

  it('says so when nothing matches', () => {
    const { trigger } = setup();
    openPanel(trigger);
    fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: 'banner' } });
    expect(screen.queryAllByRole('menuitemcheckbox')).toHaveLength(0);
    expect(screen.getByText('No matches for "banner".')).toBeInTheDocument();
  });
});

describe('MultiSelectMenu — the cap', () => {
  it('disables the unticked rows at the cap and keeps the ticked ones live', () => {
    // Removing a tick is how you make room, so a ticked row must stay live.
    const { trigger } = setup({ values: ['tarpaulin', 'sticker'], max: 2 });
    openPanel(trigger);
    expect(rows()[0]).not.toBeDisabled();
    expect(rows()[1]).not.toBeDisabled();
    expect(rows()[2]).toBeDisabled();
  });

  it('ticking a ticked row at the cap still removes it', () => {
    const { trigger, onChange } = setup({ values: ['tarpaulin', 'sticker'], max: 2 });
    openPanel(trigger);
    fireEvent.click(rows()[1]);
    expect(onChange).toHaveBeenCalledWith(['tarpaulin']);
  });

  it('announces the cap in the panel while it holds', () => {
    const { trigger } = setup({ values: ['tarpaulin', 'sticker'], max: 2 });
    openPanel(trigger);
    expect(screen.getByText('Up to 2 selected at once')).toBeInTheDocument();
  });

  it('has no cap line and no disabled rows without a max', () => {
    const { trigger } = setup({ values: ['tarpaulin', 'sticker'] });
    openPanel(trigger);
    rows().forEach((row) => expect(row).not.toBeDisabled());
    expect(screen.queryByText(/Up to/)).toBeNull();
  });
});

describe('MultiSelectMenu — keyboard', () => {
  it('walks the rows with the arrow keys, starting from the search field', () => {
    const { trigger } = setup();
    openPanel(trigger);
    // Focus is in the search field; ArrowDown enters the list at the first row.
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows()[0]);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rows()[1]);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('jumps to the ends with Home and End', () => {
    const { trigger } = setup();
    openPanel(trigger);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'End' });
    expect(document.activeElement).toBe(rows()[2]);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Home' });
    expect(document.activeElement).toBe(rows()[0]);
  });
});
