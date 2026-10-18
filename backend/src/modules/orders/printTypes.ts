import type { PrintType } from '@printsync/shared-types';

/**
 * The one runtime list of apparel printing processes.
 *
 * `PrintType` is published by `@printsync/shared-types`, but that package is
 * consumed as **types only** — the backend's tsconfig points at
 * `dist/index.d.ts` and there is no runtime dependency — so a value cannot come
 * from there. The contract keeps the *type*; this module keeps the *value*.
 *
 * The list is read by the API's request schema (`orders.routes.ts`), which is
 * what makes a third process a 400 rather than a row the database's check
 * constraint has to refuse. The order RPC validates the same set again inside
 * the transaction, because a caller that bypasses the route still must not be
 * able to store a process this shop does not offer.
 *
 * ### What stops the two drifting
 *
 * `PrintTypesMatchTheContract` below is checked by `tsc`: every entry here must
 * be a `PrintType`, and every `PrintType` must appear here. Add a process to
 * one side only and the type-check fails, naming the direction that broke.
 */
export const PRINT_TYPES = ['sublimation', 'dtf'] as const;

/** Re-exported so callers take the type from the list that defines the values. */
export type { PrintType };

/** Compile error unless its argument is exactly `true`. */
type Expect<T extends true> = T;

/** Every entry in the array is a process the contract knows about. */
type EveryEntryIsAPrintTypeInTheContract = typeof PRINT_TYPES[number] extends PrintType
  ? true
  : false;

/** And every process the contract knows about appears in the array. */
type NoPrintTypeInTheContractIsMissing = PrintType extends typeof PRINT_TYPES[number]
  ? true
  : false;

export type PrintTypesMatchTheContract = [
  Expect<EveryEntryIsAPrintTypeInTheContract>,
  Expect<NoPrintTypeInTheContractIsMissing>,
];
