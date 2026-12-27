const HOUR_MS = 3_600_000;
const WINDOW_HOURS = 24;

export function buildHourlyBuckets(rows, { offsetHours = 0, now = new Date() } = {}) {
  const bySlot = new Map((Array.isArray(rows) ? rows : [])
    .filter((row) => row?.time_slot)
    .map((row) => [row.time_slot, row]));
  const endHourMs = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS - offsetHours * HOUR_MS;

  return Array.from({ length: WINDOW_HOURS }, (_, index) => {
    const date = new Date(endHourMs - (WINDOW_HOURS - 1 - index) * HOUR_MS);
    const slotKey = date.toISOString().replace('.000Z', 'Z');
    const row = bySlot.get(slotKey);
    const localHour = String(date.getHours()).padStart(2, '0');
    const localMinute = String(date.getMinutes()).padStart(2, '0');

    return {
      slotKey,
      localLabel: `${localHour}:${localMinute}`,
      requests: Number(row?.requests || 0),
      totalTokens: Number(row?.total_tokens || 0),
      promptTokens: Number(row?.prompt_tokens || 0),
      completionTokens: Number(row?.completion_tokens || 0),
      mitmRequests: Number(row?.mitm_requests || 0),
      proxyRequests: Number(row?.proxy_requests || 0),
      transcriptRequests: Number(row?.transcript_requests || 0)
    };
  });
}
