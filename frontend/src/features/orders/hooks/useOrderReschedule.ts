import { useCallback, useState } from 'react';
import type { OrderCalendarEvent } from '@printsync/shared-types';
import { ApiError } from '../../../shared/api/errors';
import { useOrderStore } from '../../../app/stores/useOrderStore';

export interface OrderReschedule {
  /**
   * Move a job's promise date. Resolves to `null` on success, or to a sentence
   * for the dialog to show — never throws, because the caller is a dialog that
   * has to stay open and say what happened.
   */
  reschedule: (event: OrderCalendarEvent, dueDate: string, branch?: string) => Promise<string | null>;
  isSaving: boolean;
}

/**
 * Moving one job's promise date, with the version it was drawn from.
 *
 * ### Why the store, and not the API client
 *
 * `updateOrder` on the store is the one path that emits the `orders` data-change
 * event, which is what tells the table, the workspace counts and the calendar
 * that the board moved. Calling `ordersApi.update` directly would write the row
 * and leave every other reader stale until it happened to refetch.
 *
 * ### Why the version travels
 *
 * `event.updatedAt` is the compare-and-swap token the calendar carries for exactly
 * this moment. Without it, a drag would land on top of an edit someone else made
 * while the grid was open — and the loser would never know. With it, the loser is
 * refused and told.
 *
 * ### Why a date is all it sends
 *
 * `{ dueDate }` and nothing else. Since 2026-10-23 a promise date is a
 * *scheduling* edit, so it passes the phase gate at every phase — but a request
 * that also carried a note would be a content edit, and would be refused on any
 * job the floor has started. The drag must never become that by accident.
 */
export function useOrderReschedule(): OrderReschedule {
  const updateOrder = useOrderStore((state) => state.updateOrder);
  const [isSaving, setIsSaving] = useState(false);

  const reschedule = useCallback(
    async (event: OrderCalendarEvent, dueDate: string, branch?: string): Promise<string | null> => {
      setIsSaving(true);
      try {
        await updateOrder(event.id, { dueDate }, event.updatedAt, branch);
        return null;
      } catch (thrown: unknown) {
        /*
         * The API's own words when it has any: a phase lock, a lost race and a
         * refusal all arrive as sentences written for a person, and replacing them
         * with a generic line would lose the only part that says what to do next.
         */
        return thrown instanceof ApiError
          ? thrown.message
          : 'The date could not be changed. Please try again.';
      } finally {
        setIsSaving(false);
      }
    },
    [updateOrder],
  );

  return { reschedule, isSaving };
}
