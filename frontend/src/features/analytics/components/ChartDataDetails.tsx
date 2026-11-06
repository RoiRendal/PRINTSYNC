import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../../shared/components/ui';

interface ChartDataDetailsProps {
  label: string;
  columns: string[];
  rows: string[][];
}

export function ChartDataDetails({ label, columns, rows }: ChartDataDetailsProps) {
  return (
    <details className="mt-3 rounded-lg border">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-ink-gray-8">View chart data</summary>
      <Table compact aria-label={label}>
        <TableHeader>
          <TableRow>
            {columns.map((column, index) => <TableHead key={index} className="whitespace-normal wrap-anywhere">{column}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow key={index}>
              {columns.map((column, cellIndex) => (
                <TableCell key={cellIndex} recordLabel={column} recordPrimary={cellIndex === 0} className="whitespace-normal wrap-anywhere">
                  {row[cellIndex]}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </details>
  );
}
