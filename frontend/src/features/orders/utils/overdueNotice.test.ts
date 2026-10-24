import { describe, expect, it } from 'vitest';
import { overdueNotice } from './overdueNotice';

/**
 * The overdue warning is said on two screens, so it lives in one place.
 *
 * What is pinned: the date is a day in words rather than the raw column, the
 * weekday survives (it is the part a promise is made in), and a legacy job with
 * no promise date still gets a sentence instead of "undefined".
 */
describe('overdueNotice', () => {
  it('names the day in words, not as a key', () => {
    const notice = overdueNotice({ dueDate: '2026-10-20' });
    expect(notice).toContain('due Tuesday, 20 October 2026');
    // The wire format must not reach the person reading the warning.
    expect(notice).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it('still warns when a legacy job has no promise date', () => {
    const notice = overdueNotice({ dueDate: undefined });
    expect(notice).toBe('This order is overdue. Prioritize completion or update the customer.');
    expect(notice).not.toContain('undefined');
  });

  it('drops a malformed date rather than printing it', () => {
    expect(overdueNotice({ dueDate: '2026-02-31' })).not.toContain('2026-02-31');
  });
});
