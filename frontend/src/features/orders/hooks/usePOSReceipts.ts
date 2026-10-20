import { useCallback, useState } from 'react';
import { documentFromTransaction, type PrintableDocument } from '../types/printableDocument';
import type { Transaction } from '../types';

/**
 * Prints one document and restores the tab title afterwards.
 *
 * Two jobs in one place. `@media print` in `index.css` decides *what* is on the
 * paper; this decides what the PDF is *called*. Without the rename, a cashier
 * printing three receipts in a row saves three files called "PrintSync" and has
 * to open each to find the right one.
 *
 * `titleLabel` overrides the file's prefix for the one document that goes by two
 * names: a custom order's paper is a *job ticket* to the shop floor and an
 * *order summary* to the counter, and the floor's convention (`JobTicket-…`) is
 * the one that has always been saved. Everything that prints through the till
 * takes the default.
 */
export function printDocument(
  document: PrintableDocument,
  titleLabel = document.kind === 'receipt' ? 'Receipt' : 'Order',
) {
  const previousTitle = window.document.title;
  const safeRef = document.reference.replace(/[^a-zA-Z0-9-]/g, '');
  window.document.title = `${titleLabel}-${safeRef}`;
  try {
    window.print();
  } finally {
    // Restored synchronously: `window.print()` blocks until the dialog closes in
    // every browser we support, so the title is correct for the print job and
    // back to normal before the user sees the tab again.
    window.document.title = previousTitle;
  }
}

/**
 * What the till's paperwork looks like from the outside.
 *
 * There is no "last receipt" affordance any more. The till used to keep the
 * completed sale's document so a toolbar button could reopen it after the
 * receipt dialog had been dismissed; the Boss asked for that button to go, and
 * the document with it. A receipt that has been closed is still reachable from
 * the Orders page — Retail Sales → the sale's row → View Receipt — which is
 * where records belong.
 */
export interface POSReceipts {
  /** The document on screen in the receipt dialog, or `null` when it is closed. */
  receipt: PrintableDocument | null;
  isReceiptModalOpen: boolean;
  /** Stages a completed sale's paperwork for printing. */
  recordCompletedSale: (document: PrintableDocument) => void;
  /** Reopens the paperwork for a row in the history table. */
  openHistoricalReceipt: (transaction: Transaction) => void;
  openReceiptModal: () => void;
  closeReceiptModal: () => void;
}

/**
 * Owns every piece of paper the till can produce.
 *
 * One rule runs through all of it: **a document is frozen when it is created**.
 * The live cart is cleared the instant a sale completes, so anything rendered
 * from live state prints an empty slip — which is exactly what this used to do.
 * `recordCompletedSale` therefore takes the document, never the cart.
 */
export function usePOSReceipts(): POSReceipts {
  const [receipt, setReceipt] = useState<PrintableDocument | null>(null);
  const [isReceiptModalOpen, setIsReceiptModalOpen] = useState(false);

  /**
   * Files a completed sale's paperwork.
   *
   * The document is staged for the receipt dialog and nothing else: a document
   * is frozen when it is created, because the live cart is cleared the instant
   * the sale completes and anything rendered from live state would print an
   * empty slip.
   */
  const recordCompletedSale = useCallback((document: PrintableDocument) => {
    setReceipt(document);
  }, []);

  /**
   * Reopens the paperwork for a row in the history table.
   *
   * Takes the `Transaction` the table already holds and maps it, rather than
   * hunting for the matching row object: by the time a cashier clicks, the table
   * has already normalised sales and custom orders into one shape, and going
   * back to the raw order would be a second, lossier conversion of data that is
   * sitting right there.
   *
   * The document is derived from the *record*, so a past custom order reprints
   * as an order summary even while the terminal is set to Retail.
   */
  const openHistoricalReceipt = useCallback((transaction: Transaction) => {
    setReceipt(documentFromTransaction(transaction));
    setIsReceiptModalOpen(true);
  }, []);

  const openReceiptModal = useCallback(() => setIsReceiptModalOpen(true), []);
  const closeReceiptModal = useCallback(() => setIsReceiptModalOpen(false), []);

  return {
    receipt,
    isReceiptModalOpen,
    recordCompletedSale,
    openHistoricalReceipt,
    openReceiptModal,
    closeReceiptModal,
  };
}
