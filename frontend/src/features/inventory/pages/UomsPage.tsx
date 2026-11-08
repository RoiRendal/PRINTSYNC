import { useEffect, useMemo, useState } from 'react';
import { inventoryApi, type UnitOfMeasure } from '../api/inventoryApi';
import {
  Button,
  Card,
  CardHeader,
  Input,
  Label,
  Modal,
  SearchInput,
  StatusLabel,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '../../../shared/components/ui';
import { InlineAlert } from '../../../shared/components/feedback/InlineAlert';
import { ErrorState } from '../../../shared/components/feedback/ErrorState';
import { EmptyState } from '../../../shared/components/feedback/EmptyState';
import { TableSkeleton } from '../../../shared/components/feedback/TableSkeleton';
import { useAuthStore } from '../../../app/stores/useAuthStore';
import { RefreshCw } from '../../../shared/components/ui/icons';

export default function UomsPage() {
  const canManage = useAuthStore((state) => state.permissions.includes('inventory.manage'));
  const [units, setUnits] = useState<UnitOfMeasure[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [query, setQuery] = useState('');

  const load = async () => {
    setIsLoading(true);
    try {
      setUnits(await inventoryApi.listUoms());
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Units could not be loaded.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const filteredUnits = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    return search ? units.filter((unit) => unit.name.toLocaleLowerCase().includes(search)) : units;
  }, [query, units]);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsSaving(true);
    setCreateError(null);
    try {
      const unit = await inventoryApi.createUom(name.trim());
      setUnits((current) => [...current, unit].sort((a, b) => a.name.localeCompare(b.name)));
      setName('');
      setIsOpen(false);
    } catch (cause) {
      setCreateError(cause instanceof Error ? cause.message : 'The unit could not be created.');
    } finally {
      setIsSaving(false);
    }
  };

  return <div className="space-y-4">
    {error && units.length > 0 && <InlineAlert message={error} />}
    <Card padding="none" className="overflow-hidden">
      <CardHeader className="mb-0 gap-3 border-b p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-ink-gray-8">Units of Measure</h2>
            <p className="mt-1 text-xs text-ink-gray-6">Shared units used across inventory items.</p>
          </div>
          <p className="shrink-0 pt-0.5 text-xs tabular-nums text-ink-gray-6">{isLoading ? 'Loading…' : `${units.length} ${units.length === 1 ? 'unit' : 'units'}`}</p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2">
          <SearchInput
            aria-label="Search units of measure"
            placeholder="Search UOMs..."
            className="min-w-0 max-sm:h-11 max-sm:w-full sm:max-w-80 sm:flex-1"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Button
            type="button"
            variant="secondary"
            size="icon"
            aria-label="Refresh UOM list"
            title="Refresh UOM list"
            onClick={() => void load()}
            disabled={isLoading}
            className="shrink-0 max-sm:h-11 max-sm:w-11"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          {canManage && <Button
            type="button"
            variant="primary"
            onClick={() => { setName(''); setCreateError(null); setIsOpen(true); }}
            className="shrink-0 max-sm:min-h-11 max-sm:flex-1"
          >Add UOM</Button>}
        </div>
      </CardHeader>

      {isLoading && units.length === 0 ? (
        <TableSkeleton columns={2} rows={6} select={false} />
      ) : error && units.length === 0 ? (
        <ErrorState message={error} onRetry={() => void load()} className="min-h-56 px-4" />
      ) : units.length === 0 ? (
        <EmptyState
          title="No units of measure yet"
          message="Add a unit to make it available when setting up inventory items."
          action={canManage ? <Button type="button" variant="secondary" onClick={() => setIsOpen(true)}>Add UOM</Button> : undefined}
          className="min-h-56 px-4"
        />
      ) : filteredUnits.length === 0 ? (
        <EmptyState
          title="No matching units"
          message={`No UOMs match “${query.trim()}”.`}
          action={<Button type="button" variant="secondary" onClick={() => setQuery('')}>Clear search</Button>}
          className="min-h-56 px-4"
        />
      ) : (
        <TableContainer className="rounded-none border-0">
          <Table aria-label="Units of measure">
            <colgroup><col className="w-2/3" /><col className="w-1/3" /></colgroup>
            <TableHeader><TableRow className="hover:bg-transparent">
              <TableHead>UOM Name</TableHead>
              <TableHead>Status</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {filteredUnits.map((unit) => <TableRow key={unit.id}>
                <TableCell className="font-medium" title={`UOM Name: ${unit.name}`}>{unit.name}</TableCell>
                <TableCell><StatusLabel tone={unit.enabled ? 'green' : 'gray'}>{unit.enabled ? 'Enabled' : 'Disabled'}</StatusLabel></TableCell>
              </TableRow>)}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Card>

    <Modal
      isOpen={isOpen}
      onClose={() => { if (!isSaving) setIsOpen(false); }}
      dismissible={!isSaving}
      title="New UOM"
      maxWidth="max-w-[575px]"
      footer={<>
        <Button type="button" variant="secondary" onClick={() => setIsOpen(false)} disabled={isSaving}>Cancel</Button>
        <Button type="submit" form="create-uom-form" variant="primary" isLoading={isSaving}>Save</Button>
      </>}
    >
      <form id="create-uom-form" onSubmit={create} className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="uom-name" required>UOM Name</Label>
          <Input id="uom-name" data-autofocus required maxLength={32} value={name} onChange={(event) => setName(event.target.value)} />
          <p className="text-2xs text-ink-gray-6">Use up to 32 characters. Names are unique regardless of capitalization.</p>
        </div>
        {createError && <InlineAlert message={createError} />}
      </form>
    </Modal>
  </div>;
}
