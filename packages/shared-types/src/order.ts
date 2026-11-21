export type OrderStatus =
  | 'Pending'
  | 'In Production'
  | 'In Transit'
  | 'Delivered'
  | 'Cancelled';

/**
 * The apparel printing process a job line is run on.
 *
 * IC Printing Services offers exactly these two. A line without one is either a
 * non-apparel line or a legacy order written before the process was recorded —
 * it never means "unknown process", because the shop has no third process to
 * guess at.
 */
export type PrintType = 'sublimation' | 'dtf';
export type DtfFrontPrintSize = '2x2' | '3x3' | '4x4' | '5x5' | '6x8' | 'a4' | '10x12' | 'a3';
export type DtfBackPrintSize = '2x2' | '3x3' | '4x4' | '5x5' | '6x8' | 'a4' | '10x12' | 'a3' | '12x16';
export type PrintSides = 'front-only' | 'front-back';

export interface OrderLineItem {
  itemId?: string;
  /** True when the customer brings this garment, so the shop reserves no stock. */
  customerSupplied?: boolean;
  name: string;
  quantity: number;
  designId?: string;
  /** The linked design's current name on an internal order read. */
  designName?: string;
  /**
   * The rate charged for this line — NOT necessarily the catalogue price. The
   * till can override a line's rate and the order RPC stores what it is given.
   */
  unitPrice: number;
  /**
   * Discount applied to this line alone, in currency.
   *
   * Optional rather than required, because the server defaults it to 0 and a
   * caller that has never heard of per-line discounts is still correct. The API
   * always *returns* it on a read — the order RPC writes the column — so a
   * missing value on the wire means "no discount", never "unknown".
   */
  lineDiscount?: number;
  /**
   * The apparel printing charge for THIS line, in currency, or absent for a line
   * that carries none.
   *
   * Per line like the print type, because the two answer the same question at the
   * same level: one job can mix a sublimated jersey and a DTF-printed shirt, and
   * each is its own line with its own cost. The order's `printingCost` is the sum
   * of these — computed by the order RPC rather than sent by the caller, so the
   * order's figure can never disagree with the lines it came from.
   */
  printingCost?: number;
  /**
   * Which printing process this line runs on, or absent for a line that is not
   * printed (a plain stock line, or a legacy order from before the field
   * existed). Per line rather than per order because one job can mix processes:
   * a sublimated jersey and a DTF-printed shirt on the same order are rung up
   * as two lines, and the production floor reads the process off the line.
   */
  printType?: PrintType;
  /** DTF print-area selections, present only when the line uses DTF. */
  dtfFrontPrintSize?: DtfFrontPrintSize;
  dtfBackPrintSize?: DtfBackPrintSize;
  printSides?: PrintSides;
}

export interface Order {
  id: string;
  /** Branch that owns this record; present on API reads, omitted from create input. */
  branchId?: string;
  customer: string;
  customerId?: string;
  dueDate?: string;
  item: string;
  lineItems: OrderLineItem[];
  quantity: number;
  status: OrderStatus;
  date: string;
  /**
   * The row's `updated_at`, handed to the client so its next save can name the
   * version it was working from. Passed back verbatim — it is a version token, not
   * a date to be parsed and re-formatted, and rounding it to milliseconds would
   * make every save look like a conflict.
   *
   * This field was missing here while `OrderRecord` in the API and the frontend's
   * local `Order` both declared it. The type is the contract, and the contract was
   * silent about the one field the compare-and-swap on the server depends on.
   * The contract must name every field the API actually sends.
   */
  updatedAt: string;
  amount: number;
  totalPaid: number;
  balanceDue: number;
  /**
   * The payments recorded against this order, newest first.
   *
   * Carried so a printed job ticket can show the change that was given on the
   * order's own payments. Change is **not** recoverable from `amount` /
   * `totalPaid` — their difference is also non-zero while an order is simply
   * still unpaid — so a document that needs to print it has to be built from the
   * payments themselves.
   *
   * Optional: the list endpoint omits it, and the modal supplies it from the
   * history it already loads.
   */
  payments?: OrderPayment[];
  designId?: string;
  notes: string;
  isCustom: boolean;
  /**
   * The apparel printing charge this order carries, in currency.
   *
   * A charge to the customer for the printing service itself, on top of the
   * items — the figure the cashier types per line in the till, beside the line's
   * print type. This field is the SUM of the lines' charges, and the order RPC
   * computes it from them rather than accepting it from the caller, so an order's
   * figure can never disagree with its own lines. It is part of the taxable base
   * and of `amount`, which is why an order read back carries the same figure that
   * was rung up.
   *
   * Optional because the column defaults to 0 and an order predating the field
   * reads as "no printing charge" rather than "unknown". The API always returns
   * it on a read.
   */
  printingCost?: number;
  /**
   * The VAT rate this job was rung up at, as a percentage — `8` for 8%.
   *
   * Absent when the order does not know: it was written before the till recorded
   * the rate. The cart must then keep whatever the shop's settings say, because
   * inventing a rate re-prices the job — an 8% order reopened at 12% is a
   * different total, and saving it writes that total back.
   *
   * A stored `0` is a real rate (VAT switched off) and must not be read as
   * "unknown" — hence optional rather than defaulted.
   */
  vatRate?: number;
  /**
   * The whole-cart discount the cashier typed, ON TOP of the lines' own
   * `lineDiscount`. Absent when there was none, and on an older order.
   */
  cartDiscount?: number;
}

/**
 * `updatedAt` is omitted along with the other server-owned fields: a client
 * creating an order has no version to name yet. It comes back on the created row
 * and is echoed on every update from then on.
 *
 * **`dueDate` is required here and optional on `Order`, and the asymmetry is the
 * point.** Since 2026-10-23 the API refuses to create an order without one, so a
 * caller that leaves it out is not "being flexible" — it is writing a request the
 * server will reject. Making it required moves that failure from a 400 at runtime
 * to a compile error at the call site.
 *
 * `Order.dueDate` stays optional because the orders written before the rule
 * genuinely have no date, and the read side has to be able to say so.
 */
export type CreateOrder = Omit<
  Order,
  'id' | 'branchId' | 'date' | 'updatedAt' | 'totalPaid' | 'balanceDue' | 'payments' | 'item' | 'quantity' | 'dueDate'
> & {
  lineItems: OrderLineItem[];
  /** Contact details used when POS resolves a typed name to a customer record. */
  customerPhone?: string;
  customerEmail?: string;
  allowDuplicateCustomer?: boolean;
  /** POS create retry key; the API replays the order for the same key. */
  idempotencyKey?: string;
  /** `YYYY-MM-DD` — the day the job is promised to the customer. */
  dueDate: string;
};

export type UpdateOrder = Partial<Omit<CreateOrder, 'idempotencyKey'>>;

export interface OrderPayment {
  id: string;
  orderId: string;
  /**
   * The amount **applied to the order** — never the cash that crossed the
   * counter.
   *
   * The two are the same until a customer tenders more than they still owe. A
   * ₱2,500 tender against a ₱2,300 balance applies ₱2,300 here and puts the
   * ₱200 in `change`; recording the tender instead would total `totalPaid` past
   * the order's own value and print a receipt that over-states what was paid.
   */
  amount: number;
  method: 'Cash' | 'Card' | 'Other';
  notes: string;
  /**
   * What the customer handed over, when it was more than the amount owed and the
   * caller said so. Absent on ordinary payments.
   *
   * Optional because the API omits the key when the client sent no tender, so a
   * caller that has never heard of this field is still correct.
   */
  tendered?: number;
  /**
   * Cash handed straight back on this payment. **Zero on every ordinary
   * payment**, and always `tendered - amount` when a tender was given.
   *
   * Not revenue and not a credit: it is money that passed through the till and
   * went back to the customer, which is why it is kept out of `amount` and
   * therefore out of `Order.totalPaid`.
   */
  change: number;
  /**
   * Who recorded the payment. Optional because the API omits the key when the row
   * has no `created_by` — `JSON.stringify` drops an `undefined` value.
   *
   * The same defect as `Order.updatedAt`, found the same way: the API sent a
   * field the contract never mentioned. Keep the contract in step with the
   * wire shape.
   */
  createdBy?: string;
  createdAt: string;
  /** Full amount refunded when the parent custom order was cancelled. */
  refund?: OrderPaymentRefund;
}

export interface OrderPaymentRefund {
  id: string;
  paymentId: string;
  amount: number;
  method: 'Cash' | 'Card' | 'Other';
  notes: string;
  createdBy?: string;
  createdAt: string;
}

/**
 * `tendered` is accepted on create but not required: a caller that only knows
 * the applied amount — a partial payment, a deposit — states it directly. When
 * `tendered` *is* sent and exceeds what is still owed, the server records the
 * balance as `amount` and the difference as `change`, so the wire can never
 * carry an applied amount larger than the order.
 */
export type CreateOrderPayment = Omit<OrderPayment, 'id' | 'createdAt' | 'change' | 'refund'>;

/**
 * The structured context the API attaches when an order save is refused because
 * someone else changed the order first, carried on the `ORDER_CONFLICT` (409)
 * response.
 *
 * The editor sent `expectedUpdatedAt`; the row now carries `currentUpdatedAt`. It
 * exists so the UI can explain the conflict in one sentence and pull the other
 * person's version, instead of reporting a generic failure and leaving the user
 * to work out that their edit was based on a stale screen.
 */
export interface OrderConflictDetails {
  orderId: string;
  expectedUpdatedAt: string;
  currentUpdatedAt: string;
}

/** One row of `OrdersSummary.byStatus` — how many orders sit in one status. */
export interface OrderStatusCount {
  status: OrderStatus;
  count: number;
}

/**
 * One row of `OrdersSummary.worklist` — an open job, ready to draw.
 *
 * Every field is display-ready on purpose: the row is a table cell, not an id that
 * the page re-fetches. That is the `list_unpaid_orders` precedent, and it is what
 * keeps the dashboard at one request.
 *
 * `dueDate` is `null` for the jobs that predate the required-due-date rule
 * (2026-10-23). The RPC sorts those last and still returns them; a row with no date
 * renders "No due date" rather than being hidden.
 */
export interface WorklistOrder {
  id: string;
  customer: string;
  status: OrderStatus;
  /** `YYYY-MM-DD`, or `null` when the job carries no promise date. */
  dueDate: string | null;
  /** The order's total, as rung up at the till. */
  amount: number;
  /**
   * What has been paid against it. The balance is `max(0, amount - paid)` — the
   * ledger's own rule, computed here so the page never derives a second one.
   */
  paid: number;
  isCustom: boolean;
  /**
   * The shop this job belongs to.
   *
   * Always returned, because the summary cannot know whether the caller asked for
   * one branch or for all of them. The page draws it only in the combined view: in
   * a single-branch list every row would repeat the same word.
   */
  branchName: string;
}

/**
 * One row of `OrdersSummary.lowStockItems` — a shelf at or below its reorder level.
 *
 * `stock` and `reorderLevel` travel together because the row reads "4 / reorder 10":
 * either figure alone is not a decision.
 */
export interface LowStockItem {
  id: string;
  name: string;
  stock: number;
  reorderLevel: number;
  /** The shop whose shelf this is — see `WorklistOrder.branchName`. */
  branchName: string;
}

/**
 * The Workspace summary: **how much work is waiting**, computed in the database.
 *
 * It exists because the Dashboard used to derive these numbers in the browser from
 * page 1 of a 20-row list, so "Active Orders" silently under-reported and
 * "Today's Revenue" read ₱0 beside orders carrying real values. The counts here are
 * over the whole table, never a page.
 *
 * Rules the consumer depends on:
 *
 * 1. **`byStatus` is zero-filled.** Every one of the four known statuses appears,
 *    carrying `0` when no order is in it. A card must be able to render a zero; a
 *    status that vanishes from the array would make a card disappear from the page.
 * 2. **It counts work waiting, not revenue.** `open` is the orders still moving —
 *    everything not `Delivered`. Revenue is deliberately absent:
 *    it is a figure with a date range and belongs on Analytics, not here.
 *
 * The board figures count only orders on the board — `archived_at is null` — so a
 * card's count can always be reproduced by the filtered list it opens. `intake14`
 * is the deliberate exception: it is a history of demand, and archiving a finished
 * job must not make the day it was taken look quieter than it was.
 *
 * The inventory figures ride along on an order-shaped payload on purpose: the
 * Workspace's cards are one screen fetched in one round trip, and splitting the
 * stock numbers into a second request would only give the page two ways to
 * disagree with itself.
 *
 *   - `lowStock` is the same predicate the inventory list applies at
 *     `?lowStock=1` — stock at or below reorder level — so the two must agree.
 *   - `totalStock` and `totalValue` are the Inventory page's own two totals,
 *     summed over the whole branch rather than over page 1 of a 20-row list.
 *     `totalValue` is `stock * price` — a stock valuation, not revenue. It is
 *     money on the Workspace, and it is allowed here because a valuation is a
 *     snapshot with no period, unlike the revenue rule 2 keeps out.
 *   - `unpaidCount` and `totalReceivable` are snapshots too — money the shop is
 *     owed on work it has already done, with no date range. The unpaid predicate
 *     is `balanceFromTotals`' own rule read in SQL (`amount > paid`), so the
 *     card, the `?unpaid=true` list behind it and the payment ceiling cannot
 *     disagree.
 *
 * ### The day-scoped figures and the worklist (2026-10-24)
 *
 * `dueToday`, `overdue` and `collectedToday` are **day-scoped in the shop's clock**
 * — resolved from `business_settings.time_zone` inside the RPC, never from the
 * browser. They are a day, not a range: the page prints a day and does not chart
 * one. That is exactly what lets `collectedToday` sit on the Workspace when
 * `revenue` may not, and there is no money chart anywhere on that page.
 *
 * `collectedToday` follows Analytics' revenue rule to the letter — completed till
 * transactions plus order payments, each at its own `created_at` — so the two
 * screens cannot disagree about a day.
 *
 * `worklist` is the page's centrepiece: at most eight open orders, already sorted
 * late → due today → soonest → undated, already carrying the customer, phase, due
 * date and paid total the table draws. **The cap lives in SQL**; the client never
 * receives the board to slice. An undated job is included and sorts **last**: three
 * rows predate the required-due-date rule and a date cannot be invented for them,
 * but a job the shop still owes work on must not be invisible on the one screen
 * that exists to surface work.
 *
 * `lowStockItems` is the top of the list `lowStock` counts — the same
 * `is_low_stock` generated column the `/inventory?lowStock=1` filter reads, worst
 * ratio first, at most five.
 *
 * `asOf` is the shop's **wall clock**, `YYYY-MM-DDTHH:MM:SS`, not an instant. The
 * page prints "Updated 14:03" and must never re-zone it, which is why it is not
 * handed an ISO instant it could parse into a `Date`.
 */
export interface OrdersSummary {
  /** Every order on the board — archived jobs excluded. */
  total: number;
  /** Active work: neither `Delivered` nor `Cancelled`. */
  open: number;
  /** Every status, including `Cancelled`, zero-filled. */
  byStatus: OrderStatusCount[];
  /** Inventory items at or below their reorder level. */
  lowStock: number;
  /** Units of stock across every item in the branch. */
  totalStock: number;
  /** The branch's stock valuation — `stock * price` summed, not revenue. */
  totalValue: number;
  /** Board orders with money still owed (`amount > paid`). */
  unpaidCount: number;
  /** The sum of those balances — money the shop is owed, no date range. */
  totalReceivable: number;
  /**
   * Orders taken per shop-local day, oldest first, exactly 14 entries ending
   * today, zero-filled. Counts every order ever taken on the day (archived
   * included) — see the class doc.
   */
  intake14: Array<{ date: string; count: number }>;

  /*
   * ── the day-scoped figures (2026-10-24) ────────────────────────────────────
   *
   * All three resolve "today" from the shop's own clock inside the RPC. A device
   * with a wrong clock, or a browser in another zone, cannot move the day.
   */

  /** Open jobs whose promise date is the shop's today. */
  dueToday: number;
  /** Open jobs whose promise date has passed. Should be 0, and rarely is. */
  overdue: number;
  /**
   * Money received today: completed till transactions plus order payments, each
   * at its own `created_at` — Analytics' revenue rule, over one day.
   */
  collectedToday: number;

  /** At most 8 open jobs, sorted by urgency. See the class doc. */
  worklist: WorklistOrder[];
  /** At most 5 low shelves, worst ratio first. */
  lowStockItems: LowStockItem[];

  /**
   * The shop's wall clock when these figures were computed,
   * `YYYY-MM-DDTHH:MM:SS`. **Not an instant** — the page prints "Updated 14:03"
   * and never parses it into a `Date`.
   */
  asOf: string;
}

/**
 * Which date a calendar is plotting orders by.
 *
 * `due` is the promise date — the day the shop has told the customer. `created`
 * is the day the job was taken. ERPNext plots its Sales Order calendar on the
 * delivery date for the same reason: a calendar of when work was *booked* is
 * history, and a calendar of when it is *due* is a plan.
 */
export type OrderCalendarAnchor = 'due' | 'created';

/**
 * One job, as a calendar needs it.
 *
 * Deliberately a **projection of `Order`**, not an `Order`. The grid draws a
 * name, a phase, a tone and a day; it never draws the lines, the payments or the
 * balance, and `mapOrders` costs two extra reads per call to build exactly those.
 * A window read that fetched them would be paying for three columns it does not
 * paint, on every month the user pages through.
 *
 * `updatedAt` is the exception, and it is here for a reason the grid never
 * shows: it is the compare-and-swap token a dragged job has to carry, so the
 * calendar can move a due date without a read-then-write race.
 */
export interface OrderCalendarEvent {
  id: string;
  /** Branch that owns this record; present on API reads. */
  branchId?: string;
  customer: string;
  status: OrderStatus;
  /** The promise date, `YYYY-MM-DD` — absent on a job written before the field. */
  dueDate?: string;
  /** The shop-local day the order was taken, `YYYY-MM-DD`. */
  date: string;
  amount: number;
  isCustom: boolean;
  updatedAt: string;
}

/**
 * What `GET /orders/calendar` answers.
 *
 * `events` are the jobs inside the requested window, plotted on whichever anchor
 * was asked for. `undated` is the honest tail of a due-date calendar: a job with
 * no promise date falls in no window at all, so it would vanish without a word —
 * and a board that looks complete while rows are missing is the failure this
 * codebase keeps writing guards against.
 *
 * `undated` is always empty when `anchor` is `created`, because every order has
 * the day it was taken.
 */
export interface OrderCalendar {
  /** The window actually read, `YYYY-MM-DD`, inclusive — the visible grid, not the month. */
  from: string;
  to: string;
  anchor: OrderCalendarAnchor;
  events: OrderCalendarEvent[];
  undated: {
    /** How many jobs carry no due date at all, under the same filters. */
    count: number;
    /** The first page of them, for the "Show them" list. Never more than 100. */
    events: OrderCalendarEvent[];
  };
}
