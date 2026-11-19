import { cn } from '../../../../shared/lib/cn';

interface CalendarDayNumberProps {
  day: number;
  isToday: boolean;
  className?: string;
}

export function CalendarDayNumber({ day, isToday, className }: CalendarDayNumberProps) {
  return (
    <span
      className={cn(
        'inline-flex size-5 shrink-0 items-center justify-center rounded-full tabular-nums',
        className,
        isToday && 'bg-black font-medium text-white dark:bg-white dark:text-black',
      )}
    >
      {day}
    </span>
  );
}
