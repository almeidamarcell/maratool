// Number format of the stack panel and paper tape: en-US grouping with 2 to
// 9 decimals, independent of the calculator's own display setting.

const FORMAT = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 9 });

/** A panel value; null (a value that isn't a finite number) reads as 0.00. */
export function formatValue(v: number | null): string {
  return v === null ? '0.00' : FORMAT.format(v);
}
