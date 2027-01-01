/**
 * List every month from the earliest to the latest one given, so that charts
 * show months without data instead of skipping them.
 * e.g. ['2025-11', '2026-01'] → ['2025-11', '2025-12', '2026-01']
 */
export function fillMonths(months: string[]): string[] {
  if (months.length === 0) return [];

  const sorted = [...months].sort();
  const first = monthNumber(sorted[0]);
  const last = monthNumber(sorted[sorted.length - 1]);

  const filled: string[] = [];
  for (let n = first; n <= last; n++) {
    const year = Math.floor(n / 12);
    const month = String((n % 12) + 1).padStart(2, '0');
    filled.push(`${year}-${month}`);
  }
  return filled;
}

/** Count months from year 0, so that December and the next January are one apart. */
function monthNumber(yearMonth: string): number {
  const [year, month] = yearMonth.split('-').map(Number);
  return year * 12 + month - 1;
}
