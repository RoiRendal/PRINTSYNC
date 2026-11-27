import { SegmentedControl } from '../../../../shared/components/ui';
import type { OrderStatus } from '../../types';
import { STATUS_FILTER_OPTIONS } from './orderFilterOptions';

/** Switches the active Orders view between work phases. */
export function OrderStatusSwitch({
  value,
  onChange,
}: {
  value: OrderStatus | 'All';
  onChange: (status: OrderStatus | 'All') => void;
}) {
  return (
    <SegmentedControl
      aria-label="Filter by work phase"
      size="sm"
      value={value}
      onChange={onChange}
      options={[...STATUS_FILTER_OPTIONS]}
      className="w-full overflow-x-auto [&_[role=radio]]:min-h-11 [&_[role=radio]]:shrink-0 [&_[role=radio]]:whitespace-nowrap"
    />
  );
}
