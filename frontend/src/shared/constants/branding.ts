/** Fixed company name shown throughout PRINTSYNC and on receipts. */
export const DEFAULT_BUSINESS_DISPLAY_NAME = 'IC Printing Services' as const;
export const DEFAULT_CURRENCY_SYMBOL = '₱' as const;

/** Letters used only if the bundled logo cannot be rendered. */
export function businessInitials(businessName: string): string {
  const initials = businessName
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0))
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return initials || 'PS';
}
