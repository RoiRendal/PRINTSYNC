import { useBusinessBranding } from '../../../../app/providers/BusinessBrandingProvider';
import { DEFAULT_BUSINESS_DISPLAY_NAME, DEFAULT_CURRENCY_SYMBOL } from '../../../../shared/constants/branding';
import type { PrintableDocument } from '../../types/printableDocument';
import { printTypeLabel } from '../../utils/printType';

interface PrintableDocumentViewProps {
  document: PrintableDocument;
  /** Optional footer line, e.g. "Reprinted 17/09/2026". */
  reprintNote?: string;
  /** Overrides signed-in branch context when rendering a public customer copy. */
  branding?: PrintableDocumentBranding;
}

export interface PrintableDocumentBranding {
  businessName: string;
  address: string;
  currencySymbol: string;
}

/**
 * A labelled block on the slip — `Items`, `Totals`, `Payments`.
 *
 * ERPNext heads each of its three sections this way, and it earns its place on a
 * receipt: the reader is looking for one of three things, and a heading tells
 * them where to stop. The rule above the label is what separates the blocks on
 * paper, where a background would not survive the printer.
 */
function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="border-b border-black/15 pb-1 text-[9px] font-bold uppercase tracking-[0.15em] text-zinc-500 dark:border-zinc-400">
        {label}
      </p>
      {children}
    </div>
  );
}

/**
 * The paper itself: a retail receipt or a custom-order job ticket.
 *
 * Pure presentation — it reads nothing but the `document` prop and the business
 * branding, so the same markup is produced whether the sale just happened or is
 * being reopened from three months of history.
 *
 * The id is load-bearing: `@media print` in `index.css` hides everything except
 * `#receipt-content`, which is what makes `window.print()` emit the slip rather
 * than the whole application. **The preview and the paper are this one node** —
 * there is no separate print layout — so anything changed here changes both, and
 * the print path has to be re-measured after any layout change (see the
 * `printsync-print-layout-verification` skill; the slip once printed as 125px of
 * itself because three ancestors were clipping it).
 */
export function PrintableDocumentView({ document, reprintNote, branding }: PrintableDocumentViewProps) {
  const { businessAddress: contextBusinessAddress } = useBusinessBranding();
  const businessDisplayName = DEFAULT_BUSINESS_DISPLAY_NAME;
  const businessAddress = branding?.address ?? contextBusinessAddress;
  const currencySymbol = DEFAULT_CURRENCY_SYMBOL;
  const { kind, lines, totals, payment, customerName, soldBy, notes, balance, voided } = document;
  const isOrder = kind === 'order';
  const money = (value: number) => `${currencySymbol}${value.toFixed(2)}`;
  /**
   * The order's own payments, as the ticket was built with them.
   *
   * Absent on a receipt — a settled sale has one payment and the block names its
   * method — and absent on a document whose writer never read the payments, in
   * which case the block falls back to the sentence it always printed.
   */
  const orderPayments = balance?.payments ?? [];

  /**
   * The status pill.
   *
   * `Voided` wins over everything: a reversed sale must never be labelled Paid.
   * An order is `Balance due` until it is settled — a job ticket is an
   * acknowledgement, not proof of payment.
   */
  const statusLabel = voided ? 'Voided' : isOrder ? (payment.settled ? 'Paid' : 'Balance due') : 'Paid';

  return (
    <div
      id="receipt-content"
      className="mx-auto w-full max-w-[320px] space-y-4 rounded-[var(--radius-card)] border border-black/10 bg-white p-5 text-black dark:border-white/10 dark:bg-zinc-100 dark:text-zinc-900"
    >
      {/*
        Stamped across the top, not tucked into the footer. A reprint of a
        reversed sale that "looks valid" is the one way this paperwork can do
        harm: it would be handed to a customer as proof of a purchase that was
        cancelled. The banner is deliberately the first thing on the page.
      */}
      {voided && (
        <div className="rounded-[var(--radius-card)] border border-black/25 py-1.5 text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em]">Voided — not a valid receipt</p>
        </div>
      )}

      {/*
        The shop's identity, as printed.

        The name and address come from the SIGNED-IN caller's own branch — see
        `BusinessBrandingProvider`, which replaces the public branding with
        `GET /branding/current` the moment a session exists. Before that change the
        app used the public route for both purposes, and since that route runs before
        anyone has a session it can only serve one shop's row — so a receipt printed
        at Nasugbu came out headed with Balayan's name. Nothing looked wrong in a
        one-branch business, which is exactly why it survived.

        The address is rendered only when there is one: `whitespace-pre-line` keeps a
        multi-line Philippine street address on the lines the manager typed, and an
        unset address prints nothing rather than an empty gap. A wrong address on a
        customer's receipt is worse than no address.
      */}
      <div className="text-center">
        <h3 className="text-sm font-bold uppercase tracking-widest">{businessDisplayName}</h3>
        {businessAddress && (
          <p className="mt-0.5 whitespace-pre-line text-[10px] leading-snug text-zinc-500">{businessAddress}</p>
        )}
        <p className="mt-1 text-[10px] text-zinc-500">{document.date}</p>
        <p className="mt-0.5 text-[10px] text-zinc-500">
          {isOrder ? 'CUSTOM ORDER SUMMARY' : 'SALES RECEIPT'}
        </p>
      </div>

      {/*
        The two-half header: who it is for on the left, what it came to on the
        right, and the reference tucked under the figure it belongs to. Reading
        order matters — the eye lands on the name and the amount, and the
        reference is what you look for when you have to find the sale again.
      */}
      <div className="flex items-start justify-between gap-3 border-y border-black/15 py-2.5 dark:border-zinc-400">
        <div className="min-w-0">
          <p className="truncate text-[11px] font-bold">{customerName || 'Walk-in'}</p>
          {/* Only a live sale knows who served it; a reprint does not. */}
          {soldBy && <p className="mt-0.5 truncate text-[9px] text-zinc-500">Sold by: {soldBy}</p>}
        </div>
        <div className="shrink-0 text-right">
          <p className="tabular-nums text-base font-bold">{money(totals.total)}</p>
          <p className="mt-0.5 break-all text-[9px] text-zinc-500">{document.reference}</p>
          <p className="mt-1 inline-block rounded-full border border-black/25 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider">
            {statusLabel}
          </p>
        </div>
      </div>

      <Section label="Items">
        {/*
          A tinted panel, as ERPNext has it. The border carries the grouping on
          paper: browsers do not print background colours by default, so a panel
          that relied on its fill alone would come out as loose rows.
        */}
        <div className="space-y-1.5 rounded-[6px] border border-black/10 bg-zinc-50 p-2 dark:border-zinc-300 dark:bg-zinc-200">
          {lines.map((line) => {
            const gross = line.unitPrice * line.qty;
            const discount = Math.min(line.lineDiscount ?? 0, gross);
            return (
              <div key={line.id} className="text-[10px]">
                <div className="flex justify-between gap-2">
                  <span className="min-w-0 flex-1">
                    {line.qty}x {line.name}
                    {line.customerSupplied && ' · Customer supplied'}
                    {line.designId && <span className="ml-1 text-zinc-500">(Design {line.designId})</span>}
                  </span>
                  <span className="shrink-0 tabular-nums">{money(gross - discount)}</span>
                </div>
                <div className="flex justify-between gap-2 text-[9px] text-zinc-500">
                  <span className="min-w-0 flex-1 truncate">
                    {money(line.unitPrice)}
                    {line.uom && ` / ${line.uom}`}
                    {/*
                      The printing process, on the line it applies to. This is
                      the production floor's copy: a ticket that said the job was
                      "printed" without saying which process would leave the
                      press guessing between two machines.
                    */}
                    {line.printType && ` · ${printTypeLabel(line.printType)}`}
                    {line.printSpecifications && ` · ${line.printSpecifications}`}
                  </span>
                  {/* The discount sits under its own line, not only in the totals. */}
                  {discount > 0 && <span className="shrink-0 tabular-nums">−{money(discount)}</span>}
                </div>
              </div>
            );
          })}
        </div>
      </Section>

      <Section label="Totals">
        <div className="space-y-1 text-[10px]">
          <div className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">{money(totals.subtotal)}</span></div>
          {totals.discount > 0 && (
            <div className="flex justify-between">
              <span>Discount</span>
              <span className="tabular-nums">&minus;{money(totals.discount)}</span>
            </div>
          )}
          {/*
            The apparel printing charge, when the job carries one. Printed only
            when there is one, so a receipt for a sale that never mentioned
            printing looks exactly as it always did. The `+` is the mirror of the
            discount's minus: it says which direction the figure moved.
          */}
          {(totals.printingCost ?? 0) > 0 && (
            <div className="flex justify-between">
              <span>Printing cost</span>
              <span className="tabular-nums">+{money(totals.printingCost ?? 0)}</span>
            </div>
          )}
          {totals.taxLabel && (
            <div className="flex justify-between"><span>{totals.taxLabel}</span><span className="tabular-nums">{money(totals.tax)}</span></div>
          )}
          <div className="flex justify-between border-t border-dashed border-black/20 pt-1.5 text-sm font-bold dark:border-zinc-400">
            <span>{isOrder ? 'ORDER TOTAL' : 'TOTAL'}</span>
            <span className="tabular-nums">{money(totals.total)}</span>
          </div>

          {balance && (
            <>
              <div className="flex justify-between pt-1.5">
                <span>Amount Paid</span>
                <span className="tabular-nums">{money(balance.totalPaid)}</span>
              </div>
              {/*
                Change sits *below* Amount Paid and is never added to it. The cash
                came over the counter and went straight back, so a slip that folded
                it into the paid figure would over-state what the customer actually
                settled. Printed only when there was some, so an ordinary order
                looks exactly as it always did.
              */}
              {(balance.change ?? 0) > 0 && (
                <div className="flex justify-between">
                  <span>Change Given</span>
                  <span className="tabular-nums">{money(balance.change ?? 0)}</span>
                </div>
              )}
              {/*
                The balance line is dropped once nothing is owed. A settled job
                still prints what was paid — that is the record — but "BALANCE DUE
                ₱0.00" reads to a customer like a demand for money.
              */}
              {balance.balanceDue > 0 && (
                <div className="flex justify-between text-sm font-bold">
                  <span>BALANCE DUE</span>
                  <span className="tabular-nums">{money(balance.balanceDue)}</span>
                </div>
              )}
            </>
          )}
        </div>
      </Section>

      {/*
        `Payments` is its own block because it answers a different question from
        `Totals`: not what the goods cost, but what was handed over and how.

        A receipt records the one payment that settled it. An ORDER lists what
        has come in against the job so far — the rows the ticket was built with —
        because the Totals block's `Amount Paid` figure is otherwise a number
        with nothing behind it, and a ticket that said "No payment collected at
        the till" directly above `Amount Paid ₱200.00` contradicted itself on one
        sheet of paper.

        If the order's payment rows could not be read, say that the method details
        are unavailable before a user carries this ticket to the production floor.
        The recorded paid total remains visible above; this warning prevents the
        generic fallback from being mistaken for a complete payment history.
      */}
      <Section label="Payments">
        {!isOrder ? (
          <div className="flex justify-between text-[10px]">
            <span>Paid via {payment.method}</span>
            <span className="tabular-nums">{money(totals.total)}</span>
          </div>
        ) : balance?.paymentDetailsUnavailable ? (
          <p className="text-[10px] text-zinc-500">Payment method details unavailable. Verify the payment history.</p>
        ) : orderPayments.length > 0 ? (
          <div className="space-y-1 text-[10px]">
            {orderPayments.map((payment, index) => (
              <div key={`${payment.method}-${index}`} className="flex justify-between">
                <span>{payment.method} payment</span>
                <span className="tabular-nums">{money(payment.amount)}</span>
              </div>
            ))}
          </div>
        ) : (balance?.totalPaid ?? 0) > 0 ? (
          <p className="text-[10px] text-zinc-500">Payment recorded against this order.</p>
        ) : (
          <p className="text-[10px] text-zinc-500">No payment collected at the till.</p>
        )}
      </Section>

      {notes && (
        <div className="border-t border-dashed border-black/20 pt-2 text-[10px] dark:border-zinc-400">
          <p><strong>Notes:</strong> {notes}</p>
        </div>
      )}

      <div className="text-center text-[10px]">
        <p className="font-bold uppercase">
          {isOrder
            ? payment.settled
              ? 'Custom Order — Fully Paid'
              : 'Custom Order — Balance due on pickup'
            : 'Thank you for your business!'}
        </p>
        {isOrder && <p className="mt-2 text-zinc-500">Please keep this summary for your records.</p>}
      </div>

      {reprintNote && <p className="border-t border-dashed border-black/20 pt-2 text-center text-[9px] text-zinc-500 dark:border-zinc-400">{reprintNote}</p>}
    </div>
  );
}
