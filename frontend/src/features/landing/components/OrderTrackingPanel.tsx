import { useState } from 'react';
import { apiClient } from '../../../shared/api/client';
import { ApiError } from '../../../shared/api/errors';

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
  payments: Array<{
    id: string;
    date: string;
    method: string;
    amount: number;
    change: number;
    refund: { amount: number; date: string; method: string } | null;
  }>;
}

function dateLabel(value: string | null | undefined): string {
  if (!value) return 'Not set';
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function money(value: number): string { return `PHP ${value.toFixed(2)}`; }

function startPdf(title: string, order: PublicTrackedOrder, jsPDF: typeof import('jspdf').jsPDF): InstanceType<typeof import('jspdf').jsPDF> {
  const pdf = new jsPDF();
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(18);
  pdf.text('PRINTSYNC', 18, 20);
  pdf.setFontSize(13);
  pdf.text(title, 18, 31);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  pdf.text(`Order: ${order.orderId}`, 18, 41);
  pdf.text(`Customer: ${order.customerName}`, 18, 47);
  return pdf;
}

async function downloadOrderSummary(order: PublicTrackedOrder): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const pdf = startPdf('Order summary', order, jsPDF);
  pdf.text(`Status: ${order.status}`, 18, 57);
  pdf.text(`Due date: ${dateLabel(order.dueDate)}`, 18, 63);
  let y = 77;
  pdf.setFont('helvetica', 'bold');
  pdf.text('Items', 18, y);
  pdf.setFont('helvetica', 'normal');
  for (const line of order.lines) {
    y += 8;
    const lineTotal = Math.max(0, line.unitPrice * line.quantity - line.discount);
    pdf.text(`${line.quantity} x ${line.name}`, 18, y, { maxWidth: 105 });
    pdf.text(money(lineTotal), 192, y, { align: 'right' });
    if (y > 260) { pdf.addPage(); y = 20; }
  }
  y += 13;
  pdf.setFont('helvetica', 'bold');
  pdf.text(`Order total: ${money(order.total)}`, 18, y);
  pdf.setFont('helvetica', 'normal');
  pdf.text(`Paid: ${money(order.totalPaid)}`, 18, y + 8);
  pdf.text(`Balance due: ${money(order.balanceDue)}`, 18, y + 16);
  pdf.save(`PRINTSYNC-order-${order.orderId.slice(0, 8)}.pdf`);
}

async function downloadPaymentReceipt(order: PublicTrackedOrder, payment: PublicTrackedOrder['payments'][number]): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const pdf = startPdf('Payment receipt', order, jsPDF);
  pdf.setFontSize(10);
  pdf.text(`Payment date: ${dateLabel(payment.date)}`, 18, 59);
  pdf.text(`Payment method: ${payment.method}`, 18, 67);
  pdf.text(`Amount applied: ${money(payment.amount)}`, 18, 75);
  if (payment.change > 0) pdf.text(`Change returned: ${money(payment.change)}`, 18, 83);
  if (payment.refund) {
    pdf.setFont('helvetica', 'bold');
    pdf.text('REFUNDED', 18, 99);
    pdf.setFont('helvetica', 'normal');
    pdf.text(`Refund: ${money(payment.refund.amount)} · ${dateLabel(payment.refund.date)}`, 18, 107);
  }
  pdf.save(`PRINTSYNC-payment-${payment.id.slice(0, 8)}.pdf`);
}

export function OrderTrackingPanel() {
  const [orderId, setOrderId] = useState('');
  const [phoneLastFour, setPhoneLastFour] = useState('');
  const [order, setOrder] = useState<PublicTrackedOrder | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  async function lookup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsLoading(true);
    setOrder(null);
    setError('');
    try {
      const result = await apiClient.post<PublicTrackedOrder, { orderId: string; phoneLastFour: string }>(
        '/public/order-tracking', { orderId: orderId.trim(), phoneLastFour },
      );
      setOrder(result);
      setPhoneLastFour('');
    } catch (lookupError) {
      setError(lookupError instanceof ApiError && lookupError.status === 429
        ? 'Too many lookup attempts. Please try again later.'
        : lookupError instanceof ApiError && lookupError.status >= 500
          ? 'Order tracking is temporarily unavailable. Please try again shortly.'
          : 'We could not find an order with those details. Check them and try again.');
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <section className="landing-tracking" id="track" aria-labelledby="landing-tracking-title">
      <div className="landing-tracking-intro">
        <span className="landing-eyebrow">ORDER CHECK-IN</span>
        <h2 id="landing-tracking-title">Your order, at a glance.</h2>
        <p>Enter the order ID and last four digits of the phone number on the order to see its progress and payment records.</p>
      </div>
      <div className="landing-tracking-card">
        <form className="landing-tracking-form" onSubmit={lookup}>
          <label>
            <span>Order ID</span>
            <input value={orderId} onChange={(event) => setOrderId(event.target.value)} required autoComplete="off" placeholder="Paste your order ID" />
          </label>
          <label>
            <span>Last 4 phone digits</span>
            <input value={phoneLastFour} onChange={(event) => setPhoneLastFour(event.target.value.replace(/\D/g, '').slice(0, 4))} required inputMode="numeric" pattern="[0-9]{4}" maxLength={4} autoComplete="off" placeholder="••••" />
          </label>
          <button type="submit" disabled={isLoading}>{isLoading ? 'Checking…' : 'Find my order'}</button>
        </form>
        <p className="landing-tracking-privacy">Your phone number is checked securely and never appears in the page address.</p>
        {error && <p role="alert" className="landing-tracking-error">{error}</p>}
        {order && (
          <div className="landing-tracking-result" aria-live="polite">
            <div className="landing-tracking-result-heading">
              <div><span className="landing-eyebrow">ORDER STATUS</span><h3>{order.status}</h3></div>
              <span className={`landing-status-chip${order.status === 'Cancelled' ? ' is-cancelled' : ''}`}>{order.status}</span>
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
            <button type="button" className="landing-download-button" onClick={() => downloadOrderSummary(order)}>Download order summary PDF</button>
            <div className="landing-tracking-payments">
              <h4>Payment receipts</h4>
              {order.payments.length === 0 ? <p>No payments have been recorded yet.</p> : order.payments.map((payment) => (
                <div className="landing-tracking-payment" key={payment.id}>
                  <div><strong>{dateLabel(payment.date)}</strong><span>{payment.method}{payment.refund ? ' · Refunded' : ''} · {money(payment.amount)}</span></div>
                  <button type="button" className="landing-download-button landing-download-button--small" onClick={() => downloadPaymentReceipt(order, payment)}>Download PDF</button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
