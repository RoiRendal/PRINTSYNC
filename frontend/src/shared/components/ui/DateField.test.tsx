import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DateField } from './DateField';

/*
 * The date field's contract.
 *
 * This replaces a browser control that used to give all of this away for free,
 * so what is pinned here is exactly what a hand-rolled picker can silently lose:
 * the roles, the selected and today state, the min/max window, the fact that a
 * HALF-TYPED date is never committed, and focus coming back to the field rather
 * than being dropped to the top of the document.
 *
 * Positioning is browser measurement and is not exercised — jsdom reports every
 * rect as zero. That half is verified in Chromium.
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** Today, the same way the component computes it: LOCAL midnight. */
const now = new Date();
const TODAY = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

function setup(props: Partial<React.ComponentProps<typeof DateField>> = {}) {
  const onChange = vi.fn();
  const result = render(<DateField value="" onChange={onChange} ariaLabel="Due date" {...props} />);
  return { ...result, onChange, field: () => screen.getByLabelText('Due date') };
}

const open = (field: HTMLElement) => fireEvent.click(field);

/**
 * The month and the year are now two separate buttons, so there is no single
 * element reading "November 2026" any more. Read the pair instead.
 */
const monthTitle = () =>
  `${screen.getByRole('button', { name: 'Choose month' }).textContent} ${
    screen.getByRole('button', { name: 'Choose year' }).textContent
  }`;

describe('DateField — the field', () => {
  it('is a text field, so the browser cannot draw its own calendar over this one', () => {
    const { field } = setup();
    expect(field()).toHaveAttribute('type', 'text');
  });

  it('reports whether the panel is open', () => {
    const { field } = setup();
    expect(field()).toHaveAttribute('aria-expanded', 'false');
    open(field());
    expect(field()).toHaveAttribute('aria-expanded', 'true');
    expect(field()).toHaveAttribute('aria-haspopup', 'dialog');
  });

  it('commits a whole typed date but never a half-typed one', () => {
    const { field, onChange } = setup();
    fireEvent.change(field(), { target: { value: '2026-10-2' } });
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(field(), { target: { value: '2026-10-20' } });
    expect(onChange).toHaveBeenCalledWith('2026-10-20');
  });

  it('treats an impossible date as no date at all', () => {
    // 31 February would roll into March if the string were handed to `new Date`.
    const { field, onChange } = setup();
    fireEvent.change(field(), { target: { value: '2026-02-31' } });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('reports an empty field as cleared', () => {
    const { field, onChange } = setup({ value: '2026-10-20' });
    fireEvent.change(field(), { target: { value: '' } });
    expect(onChange).toHaveBeenCalledWith('');
  });
});

describe('DateField — the panel', () => {
  it('renders nothing until it is opened', () => {
    setup();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens on the selected date, not on today', () => {
    const { field } = setup({ value: '2026-03-14' });
    open(field());
    expect(monthTitle()).toBe('March 2026');
    expect(screen.getByRole('gridcell', { name: '2026-03-14' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('falls back to today when nothing is selected', () => {
    const { field } = setup();
    open(field());
    expect(screen.getByRole('gridcell', { name: TODAY })).toHaveAttribute('aria-current', 'date');
  });

  /*
   * The grid is always six rows. Sizing it to the month makes the panel jump
   * between five and six rows as you page through the year, which moves
   * everything underneath it.
   */
  it('always renders 42 cells', () => {
    const { field } = setup({ value: '2026-02-01' });
    open(field());
    expect(screen.getAllByRole('gridcell')).toHaveLength(42);
  });

  it('hands the picked day back as YYYY-MM-DD and closes', () => {
    const { field, onChange } = setup({ value: '2026-10-01' });
    open(field());
    fireEvent.click(screen.getByRole('gridcell', { name: '2026-10-20' }));
    expect(onChange).toHaveBeenCalledWith('2026-10-20');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('has a Today shortcut that commits today', () => {
    const { field, onChange } = setup();
    open(field());
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(onChange).toHaveBeenCalledWith(TODAY);
  });

  it('closes on Escape', () => {
    const { field } = setup();
    open(field());
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes when the pointer goes down outside it', () => {
    const { field } = setup();
    open(field());
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays open when the pointer goes down inside it', () => {
    const { field } = setup();
    open(field());
    fireEvent.mouseDown(screen.getByRole('dialog'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

describe('DateField — the allowed window', () => {
  it('disables days before min and after max', () => {
    const { field } = setup({ min: '2026-10-10', max: '2026-10-20' });
    open(field());
    expect(screen.getByRole('gridcell', { name: '2026-10-09' })).toBeDisabled();
    expect(screen.getByRole('gridcell', { name: '2026-10-10' })).toBeEnabled();
    expect(screen.getByRole('gridcell', { name: '2026-10-21' })).toBeDisabled();
  });

  it('opens inside the window even when today is outside it', () => {
    const { field } = setup({ min: '2026-01-01', max: '2026-01-31' });
    open(field());
    expect(monthTitle()).toBe('January 2026');
  });

  it('refuses a typed date outside the window', () => {
    const { field, onChange } = setup({ min: '2026-10-10', max: '2026-10-20' });
    fireEvent.change(field(), { target: { value: '2026-10-25' } });
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('DateField — the selectable month and year', () => {
  /*
   * The point of making the title clickable: a date two years away is three
   * clicks, not twenty-four arrow presses.
   */
  it('opens a month grid from the month in the title', () => {
    const { field } = setup({ value: '2026-03-14' });
    open(field());
    fireEvent.click(screen.getByRole('button', { name: 'Choose month' }));

    expect(screen.getAllByRole('gridcell')).toHaveLength(12);
    // The cell reads "Mar"; its accessible name is the full month.
    expect(screen.getByRole('gridcell', { name: 'March' })).toHaveTextContent('Mar');
    expect(screen.getByRole('gridcell', { name: 'March' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('lands on that month’s days grid when a month is picked', () => {
    const { field } = setup({ value: '2026-03-14' });
    open(field());
    fireEvent.click(screen.getByRole('button', { name: 'Choose month' }));
    fireEvent.click(screen.getByRole('gridcell', { name: 'November' }));

    expect(monthTitle()).toBe('November 2026');
    expect(screen.getAllByRole('gridcell')).toHaveLength(42);
  });

  it('opens a year grid from the year in the title', () => {
    const { field } = setup({ value: '2026-03-14' });
    open(field());
    fireEvent.click(screen.getByRole('button', { name: 'Choose year' }));

    expect(screen.getAllByRole('gridcell')).toHaveLength(12);
    expect(screen.getByRole('gridcell', { name: '2026' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('drills DOWN from a year to its months, not straight back to days', () => {
    // After choosing a year you still have a month to choose, so landing on the
    // days grid would skip a decision the user has not made yet.
    const { field } = setup({ value: '2026-03-14' });
    open(field());
    fireEvent.click(screen.getByRole('button', { name: 'Choose year' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2024' }));

    expect(screen.getByRole('button', { name: 'Choose year' })).toHaveTextContent('2024');
    expect(screen.getAllByRole('gridcell')).toHaveLength(12);

    fireEvent.click(screen.getByRole('gridcell', { name: 'July' }));
    expect(monthTitle()).toBe('July 2024');
  });

  it('relabels the arrows for the view they step through', () => {
    const { field } = setup({ value: '2026-03-14' });
    open(field());
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Choose month' }));
    expect(screen.getByRole('button', { name: 'Previous year' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Choose year' }));
    expect(screen.getByRole('button', { name: 'Previous page of years' })).toBeInTheDocument();
  });

  it('steps a whole page of years at a time from the year grid', () => {
    const { field } = setup({ value: '2026-03-14' });
    open(field());
    fireEvent.click(screen.getByRole('button', { name: 'Choose year' }));
    expect(screen.getByRole('gridcell', { name: '2022' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next page of years' }));
    expect(screen.getByRole('gridcell', { name: '2034' })).toBeInTheDocument();
  });

  it('disables only the months entirely outside the window', () => {
    const { field } = setup({ value: '2026-10-15', min: '2026-10-10', max: '2026-10-20' });
    open(field());
    fireEvent.click(screen.getByRole('button', { name: 'Choose month' }));

    expect(screen.getByRole('gridcell', { name: 'September' })).toBeDisabled();
    expect(screen.getByRole('gridcell', { name: 'October' })).toBeEnabled();
    expect(screen.getByRole('gridcell', { name: 'November' })).toBeDisabled();
  });

  it('always opens on the days grid, wherever it was left', () => {
    const { field } = setup({ value: '2026-03-14' });
    open(field());
    fireEvent.click(screen.getByRole('button', { name: 'Choose year' }));
    fireEvent.mouseDown(document.body);

    open(field());
    expect(screen.getAllByRole('gridcell')).toHaveLength(42);
  });
});

describe('DateField — keyboard and focus', () => {
  it('opens on ArrowDown and hands focus to the grid', () => {
    const { field } = setup();
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('gridcell', { name: TODAY }));
  });

  it('moves by day and by week with the arrow keys', () => {
    const { field } = setup({ value: '2026-10-14' });
    fireEvent.keyDown(field(), { key: 'ArrowDown' });
    const panel = () => screen.getByRole('dialog');

    fireEvent.keyDown(panel(), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('gridcell', { name: '2026-10-15' }));
    fireEvent.keyDown(panel(), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('gridcell', { name: '2026-10-22' }));
    fireEvent.keyDown(panel(), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByRole('gridcell', { name: '2026-10-15' }));
  });

  it('pages by month', () => {
    const { field } = setup({ value: '2026-10-14' });
    open(field());
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    expect(monthTitle()).toBe('November 2026');
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(monthTitle()).toBe('October 2026');
  });

  it('returns focus to the field when it closes on Escape', () => {
    // Without this, focus is dropped to the top of the document when the panel
    // unmounts, and the next Tab starts from the sidebar.
    const { field } = setup();
    open(field());
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(document.activeElement).toBe(field());
  });

  it('returns focus to the field after a pick', () => {
    const { field } = setup();
    open(field());
    fireEvent.click(screen.getByRole('gridcell', { name: TODAY }));
    expect(document.activeElement).toBe(field());
  });
});
