export const WAFFLE_ROWS = 10;

export const USAGE_SOURCES = [
  { key: 'proxy', field: 'proxyRequests', label: 'Gateway' },
  { key: 'mitm', field: 'mitmRequests', label: 'MITM' },
  { key: 'transcript', field: 'transcriptRequests', label: 'IDE' }
];

export function getWaffleValue(bucket, metric) {
  const value = metric === 'tokens' ? bucket.totalTokens : bucket.requests;
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function getWaffleUnit(maximum) {
  if (maximum <= WAFFLE_ROWS) return 1;
  const target = maximum / WAFFLE_ROWS;
  const power = 10 ** Math.floor(Math.log10(target));
  return [1, 2, 5, 10].map((step) => step * power).find((unit) => unit >= target);
}

export function getWaffleCells(bucket, metric, unit) {
  const filled = Math.min(WAFFLE_ROWS, Math.ceil(getWaffleValue(bucket, metric) / unit));
  const counts = USAGE_SOURCES.map(({ field }) => Math.max(0, bucket[field] || 0));
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (!total) return Array(filled).fill('unattributed');

  // Assign whole cells first, then give spare cells to the largest fractional shares.
  const shares = counts.map((count) => filled * count / total);
  const whole = shares.map(Math.floor);
  const spare = filled - whole.reduce((sum, count) => sum + count, 0);
  const byRemainder = shares.map((share, index) => ({ index, remainder: share - whole[index] }));
  byRemainder.sort((a, b) => b.remainder - a.remainder);
  byRemainder.slice(0, spare).forEach(({ index }) => { whole[index] += 1; });

  return USAGE_SOURCES.flatMap(({ key }, index) => Array(whole[index]).fill(key));
}
