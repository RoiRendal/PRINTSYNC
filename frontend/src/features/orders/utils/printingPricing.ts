import type { DtfBackPrintSize, DtfFrontPrintSize, PrintSides, PrintType } from '@printsync/shared-types';

/** Starter print-only rates, in PHP, benchmarked against current Philippine shop listings. */
export const DTF_FRONT_RATES: Record<DtfFrontPrintSize, number> = {
  '2x2': 40,
  '3x3': 50,
  '4x4': 60,
  '5x5': 75,
  '6x8': 110,
  a4: 160,
  '10x12': 190,
  a3: 220,
};

export const DTF_BACK_RATES: Record<DtfBackPrintSize, number> = {
  '2x2': 40,
  '3x3': 50,
  '4x4': 60,
  '5x5': 75,
  '6x8': 110,
  a4: 160,
  '10x12': 190,
  a3: 220,
  '12x16': 320,
};

/** Full sublimation is a per-garment printing charge; the stocked garment rate remains separate. */
export const SUBLIMATION_RATE_PER_PIECE = 250;

export const DTF_FRONT_SIZE_OPTIONS: ReadonlyArray<{ value: DtfFrontPrintSize; label: string }> = [
  { value: '2x2', label: 'Mini · up to 2 × 2 in' },
  { value: '3x3', label: 'Extra small · up to 3 × 3 in' },
  { value: '4x4', label: 'Small · up to 4 × 4 in' },
  { value: '5x5', label: '5-inch · up to 5 × 5 in' },
  { value: '6x8', label: 'Medium · up to 6 × 8 in' },
  { value: 'a4', label: 'A4 · up to 8.3 × 11.7 in' },
  { value: '10x12', label: 'Large · up to 10 × 12 in' },
  { value: 'a3', label: 'A3 · up to 11.7 × 16.5 in' },
];

export const DTF_BACK_SIZE_OPTIONS: ReadonlyArray<{ value: DtfBackPrintSize; label: string }> = [
  { value: '2x2', label: 'Mini · up to 2 × 2 in' },
  { value: '3x3', label: 'Extra small · up to 3 × 3 in' },
  { value: '4x4', label: 'Small · up to 4 × 4 in' },
  { value: '5x5', label: '5-inch · up to 5 × 5 in' },
  { value: '6x8', label: 'Medium · up to 6 × 8 in' },
  { value: 'a4', label: 'A4 · up to 8.3 × 11.7 in' },
  { value: '10x12', label: 'Large · up to 10 × 12 in' },
  { value: 'a3', label: 'A3 · up to 11.7 × 16.5 in' },
  { value: '12x16', label: 'Full back · up to 12 × 16 in' },
];

export function printSpecificationsLabel(input: {
  printType?: PrintType;
  frontSize?: DtfFrontPrintSize;
  backSize?: DtfBackPrintSize;
  printSides?: PrintSides;
}): string | undefined {
  if (input.printType === 'sublimation') return 'Full sublimation';
  if (input.printType !== 'dtf' || !input.frontSize) return undefined;
  const front = DTF_FRONT_SIZE_OPTIONS.find((option) => option.value === input.frontSize)?.label.split(' · ')[0] ?? input.frontSize;
  if (input.printSides === 'front-back' && input.backSize) {
    const back = DTF_BACK_SIZE_OPTIONS.find((option) => option.value === input.backSize)?.label.split(' · ')[0] ?? input.backSize;
    return `Front ${front} + back ${back}`;
  }
  return `Front only · ${front}`;
}

export function calculatePrintingCost(input: {
  printType?: PrintType;
  quantity: number;
  frontSize?: DtfFrontPrintSize;
  backSize?: DtfBackPrintSize;
  printSides?: PrintSides;
}): number {
  if (input.printType === 'sublimation') return SUBLIMATION_RATE_PER_PIECE * input.quantity;
  if (input.printType !== 'dtf' || !input.frontSize) return 0;
  const front = DTF_FRONT_RATES[input.frontSize];
  if (!Number.isFinite(front)) return 0;
  const back = input.printSides === 'front-back' && input.backSize ? DTF_BACK_RATES[input.backSize] : 0;
  return (front + (Number.isFinite(back) ? back : 0)) * input.quantity;
}
