import { useCallback, useState } from 'react';
import { documentFromTransaction, type PrintableDocument } from '../types/printableDocument';
import type { Transaction } from '../types';

/**
 * Prints one document and restores the tab title afterwards.
 *
 * The print stylesheet in `index.css` decides what is on the paper. This
 * measures that layout at the roll's 80mm width, asks the browser for a page
 * exactly long enough to hold it, and gives the PDF its useful filename.
 *
 * `titleLabel` overrides the file's prefix for the one document that goes by two
 * names: a custom order's paper is a *job ticket* to the shop floor and an
 * *order summary* to the counter, and the floor's convention (`JobTicket-…`) is
 * the one that has always been saved. Everything that prints through the till
 * takes the default.
 */
const RECEIPT_ROLL_WIDTH_MM = 80;
const RECEIPT_ROLL_MIN_LENGTH_MM = 80;
const RECEIPT_ROLL_TAIL_MM = 2;

/**
 * Measure the printed layout instead of splitting it across square sheets.
 * The visible preview is narrower than 80mm on screen, so measuring the live
 * node would wrap some lines differently. A hidden copy gets the same printed
 * width and padding before its natural height is read.
 */
function receiptRollLengthMm(): number {
  const source = window.document.getElementById('receipt-content');
  if (!source) return RECEIPT_ROLL_MIN_LENGTH_MM;

  const measurement = source.cloneNode(true) as HTMLElement;
  measurement.removeAttribute('id');
  Object.assign(measurement.style, {
    position: 'fixed',
    top: '0',
    left: '-10000px',
    display: 'block',
    width: `${RECEIPT_ROLL_WIDTH_MM}mm`,
    maxWidth: 'none',
    minHeight: '0',
    height: 'auto',
    margin: '0',
    padding: '4mm',
    border: '0',
    boxSizing: 'border-box',
    visibility: 'hidden',
  });
  window.document.body.appendChild(measurement);
  try {
    const naturalHeightMm = measurement.getBoundingClientRect().height * 25.4 / 96;
    // Round up to tenths and leave a small tail so printer/PDF rounding cannot
    // push the final line onto an otherwise empty second page.
    return Math.max(
      RECEIPT_ROLL_MIN_LENGTH_MM,
      Math.ceil((naturalHeightMm + RECEIPT_ROLL_TAIL_MM) * 10) / 10,
    );
  } finally {
    measurement.remove();
  }
}

export function printDocument(
  document: PrintableDocument,
  titleLabel = document.kind === 'receipt' ? 'Receipt' : 'Order',
) {
  const previousTitle = window.document.title;
  const safeRef = document.reference.replace(/[^a-zA-Z0-9-]/g, '');
  const pageStyle = window.document.createElement('style');
  pageStyle.textContent = `@page { size: ${RECEIPT_ROLL_WIDTH_MM}mm ${receiptRollLengthMm()}mm; margin: 0; }`;
  window.document.title = `${titleLabel}-${safeRef}`;
  try {
    window.document.head.appendChild(pageStyle);
    window.print();
  } finally {
    pageStyle.remove();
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
 * The live cart is cleared once a sale completes, so anything rendered from live
 * state prints an empty slip — which is exactly what this used to do.
 * `recordCompletedSale` therefore takes the document, never the cart.
 */
export function usePOSReceipts(): POSReceipts {
  const [receipt, setReceipt] = useState<PrintableDocument | null>(null);
  const [isReceiptModalOpen, setIsReceiptModalOpen] = useState(false);

  /**
   * Files a completed sale's paperwork.
   *
   * The document is staged for the receipt dialog and nothing else: a document
   * is frozen when it is created, because the live cart is cleared once the sale
   * completes and anything rendered from live state would print an empty slip.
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
