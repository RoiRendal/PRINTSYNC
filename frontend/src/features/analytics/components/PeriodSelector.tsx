import { SegmentedControl } from '../../../shared/components/ui';
import { periodLabel, periods, type Period } from './analytics-types';

interface PeriodSelectorProps {
  value: Period;
  onChange: (period: Period) => void;
  /** Distinguishes the several period selectors that can share one screen. */
  prefix: string;
  /**
   * What the options are called. Defaults to the period names ("Weekly"…),
   * which is what the bucketing panels want. The forecast passes
   * `periodHorizonLabel` ("7 days"…) instead: its options are day counts,
   * not periods, and labelling them "Weekly/Monthly/Yearly" promised
   * horizons the control cannot set.
   */
  labels?: Record<Period, string>;
}

export function PeriodSelector({ value, onChange, prefix, labels = periodLabel }: PeriodSelectorProps) {
  return (
    <SegmentedControl
      aria-label={`${prefix} period`}
      value={value}
      onChange={onChange}
      options={periods.map((item) => ({ value: item, label: labels[item] }))}
    />
  );
}
