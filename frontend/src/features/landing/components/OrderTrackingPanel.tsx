import { useState } from 'react';
import { apiClient } from '../../../shared/api/client';
import { ApiError } from '../../../shared/api/errors';
import type { Order } from '../../orders/types';
import { documentFromOrder } from '../../orders/types/printableDocument';
import { ReceiptModal } from '../../orders/components/pos/ReceiptModal';
import { printDocument } from '../../orders/hooks/usePOSReceipts';
import type { PrintableDocumentBranding } from '../../orders/components/pos/PrintableDocumentView';

interface PublicTrackedOrder {
  orderId: string;
  customerName: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  dueDate: string | null;
  lines: Array<{ name: string; quantity: number; unitPrice: number; discount: number }>;
  total: number;
  totalPaid: number;
  balanceDue: number;
  receipt: {
    order: Order;
    branding: PrintableDocumentBranding;
  };
}

function dateLabel(value: string | null | undefined): string {
  if (!value) return 'Not set';
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function money(value: number): string { return `PHP ${value.toFixed(2)}`; }

export function OrderTrackingPanel() {
  const [orderIdPrefix, setOrderIdPrefix] = useState('');
  const [order, setOrder] = useState<PublicTrackedOrder | null>(null);
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const receiptDocument = order ? documentFromOrder(order.receipt.order) : null;

  async function lookup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsLoading(true);
    setOrder(null);
    setIsReceiptOpen(false);
    setError('');
    try {
      const result = await apiClient.post<PublicTrackedOrder, { orderIdPrefix: string }>(
        '/public/order-tracking', { orderIdPrefix: orderIdPrefix.trim().toLowerCase() },
      );
      setOrder(result);
    } catch (lookupError) {
      setError(lookupError instanceof ApiError && lookupError.status === 429
        ? 'Too many lookup attempts. Please try again later.'
        : lookupError instanceof ApiError && lookupError.status >= 500
          ? 'Order tracking is temporarily unavailable. Please try again shortly.'
          : 'We could not find an order starting with those characters. Check them and try again.');
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <section className="landing-tracking" id="track" aria-labelledby="landing-tracking-title">
      <div className="landing-tracking-intro">
        <span className="landing-eyebrow">ORDER CHECK-IN</span>
        <h2 id="landing-tracking-title">Your order, at a glance.</h2>
        <p>Enter the first 8 characters and next 4 characters of your order ID to see its progress and payment summary.</p>
      </div>
      <div className="landing-tracking-card">
        <form className="landing-tracking-form" onSubmit={lookup}>
          <label>
            <span>Order ID prefix</span>
            <input aria-describedby="landing-tracking-id-hint" value={orderIdPrefix} onChange={(event) => setOrderIdPrefix(event.target.value.slice(0, 13))} required autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} inputMode="text" pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}" maxLength={13} placeholder="a2cd679a-aa0c" />
          </label>
          <button type="submit" disabled={isLoading}>{isLoading ? 'Checking…' : 'Find my order'}</button>
        </form>
        <p id="landing-tracking-id-hint" className="landing-tracking-privacy">Only the first 8 characters, a dash, and the next 4 are required.</p>
        {error && <p role="alert" className="landing-tracking-error">{error}</p>}
        {order && (
          <div className="landing-tracking-result" aria-live="polite">
            <div className="landing-tracking-result-heading">
              <div><span className="landing-eyebrow">ORDER STATUS</span><h3>{order.status}</h3></div>
              <div className="landing-tracking-result-actions">
                <button type="button" className="landing-clear-button" aria-label="Clear order status" onClick={() => { setOrder(null); setIsReceiptOpen(false); setError(''); }}>Clear</button>
              </div>
            </div>
            <p className="landing-tracking-order-id">Order {order.orderId}</p>
            <dl className="landing-tracking-totals">
              <div><dt>Due date</dt><dd>{dateLabel(order.dueDate)}</dd></div>
              <div><dt>Order total</dt><dd>{money(order.total)}</dd></div>
              <div><dt>Paid</dt><dd>{money(order.totalPaid)}</dd></div>
              <div><dt>Balance due</dt><dd>{money(order.balanceDue)}</dd></div>
            </dl>
            <ul className="landing-tracking-lines">
              {order.lines.map((line, index) => <li key={`${line.name}-${index}`}><span>{line.quantity} × {line.name}</span><strong>{money(Math.max(0, line.unitPrice * line.quantity - line.discount))}</strong></li>)}
            </ul>
            <button type="button" className="landing-download-button" onClick={() => setIsReceiptOpen(true)}>View order receipt</button>
          </div>
        )}
      </div>
      <ReceiptModal
        isOpen={isReceiptOpen && receiptDocument !== null}
        onClose={() => setIsReceiptOpen(false)}
        document={receiptDocument}
        branding={order?.receipt.branding}
        onPrint={() => { if (receiptDocument) printDocument(receiptDocument, 'JobTicket'); }}
        printLabel="Print or save receipt"
        title="Order Receipt"
      />
    </section>
  );
}
