// 4 years per year = 4 columns; 3 years per semester = 6. The server applies the same rule (fee_table.py).
export const periodCount = (years, period) => Math.max(1, Math.min(12, Math.ceil((Number(years) || 1) * (period === 'semester' ? 2 : 1))));

export const tableTotal = (rows, periods) => rows.filter((r) => !r.optional)
  .reduce((sum, r) => sum + r.amounts.slice(0, periods).reduce((s, v) => s + (Number(v) || 0), 0), 0);
