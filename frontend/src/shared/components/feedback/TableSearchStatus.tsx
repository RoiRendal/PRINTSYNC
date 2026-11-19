import { InlineAlert } from './InlineAlert';

export function TableSearchStatus({ isSearching, error }: { isSearching: boolean; error: string | null }) {
  if (error) return <InlineAlert message={error} />;
  if (isSearching) return <p role="status" className="text-sm text-ink-gray-6">Searching all pages…</p>;
  return null;
}
