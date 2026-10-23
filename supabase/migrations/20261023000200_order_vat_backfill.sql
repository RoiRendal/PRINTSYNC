-- Give the orders that predate the columns the rate their own amount implies.
--
-- ### Why this exists
--
-- `orders.vat_rate` and `orders.cart_discount` arrived in 20261023000100. Every
-- order written before it carries NULL in both, and the cart falls back to the
-- shop's default rate when one is reopened — which re-prices the job. That is not
-- hypothetical: 94 of the 99 orders in production were rung up with NO VAT at all
-- (their `amount` equals the value of their lines), so reopening one would open at
-- 12% and the next save would raise a quote that was already given.
--
-- ### What it writes
--
-- The rate each order's own amount implies:
--
--     rate = (amount / lines − 1) × 100
--
-- where `lines` is the value of the order's own items — quantity × unit_price,
-- less the line's own discount, plus its printing charge. This is exact rather
-- than a guess, and the reason is worth stating: an order stores no cart-level
-- discount and no printing charge in the data this runs against (both columns are
-- zero on every row), so `amount` is the lines plus the rate and nothing else.
--
--   * amount ABOVE the lines → that rate. In production: 94 rows at 0%, 3 at 12%.
--   * amount BELOW the lines → 0% and the gap becomes `cart_discount`. A shortfall
--     cannot be split into a rate and a discount from one number, so it is read as
--     the discount the job ticket already prints for it — which keeps the cart and
--     the paper saying the same thing.
--   * lines worth nothing → left NULL. No rate can be implied, and inventing one
--     is the defect this whole line of work exists to remove.
--
-- ### Why it is safe
--
-- `where o.vat_rate is null` — an order the till has since recorded a rate for is
-- never touched, so this cannot overwrite real data and running it twice is a
-- no-op. It is also a no-op on a database built from empty, which is what the
-- replay gate does.

with lines as (
  select
    order_id,
    sum(
      quantity * unit_price
      - coalesce(line_discount, 0)
      + coalesce(printing_cost, 0)
    ) as net
  from public.order_items
  group by order_id
)
update public.orders o
set vat_rate = case
                 when o.amount >= l.net then round((o.amount / l.net - 1) * 100, 2)
                 else 0
               end,
    cart_discount = case
                      when o.amount < l.net then round(l.net - o.amount, 2)
                      else coalesce(o.cart_discount, 0)
                    end
from lines l
where l.order_id = o.id
  and o.vat_rate is null
  and l.net > 0;
