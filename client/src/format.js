const fmt = (cents, d) =>
  (cents < 0 ? '−' : '') + 'A$' + Math.abs(cents / 100).toLocaleString('en-AU', { minimumFractionDigits: d, maximumFractionDigits: d });

export const money = (c) => fmt(c, 2);
export const money0 = (c) => fmt(c, 0);
export const int = (n) => Math.round(n).toLocaleString('en-AU');
export const dec = (n, d = 1) => Number(n).toLocaleString('en-AU', { minimumFractionDigits: d, maximumFractionDigits: d });
export const pct = (n, d = 1) => `${dec(n, d)}%`;
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const hourLabel = (h) => `${String(h).padStart(2, '0')}:00`;

// One-line summary of an event's detail object, e.g. "on hand: 0 · forecast: 12.3"
export function summarise(detail) {
  return Object.entries(detail ?? {})
    .map(([k, v]) => {
      const label = k.replace(/_cents$/, '').replace(/_/g, ' ');
      if (k.endsWith('_cents')) return `${label}: ${money(v)}`;
      return `${label}: ${typeof v === 'number' && !Number.isInteger(v) ? dec(v, 1) : v}`;
    })
    .join(' · ');
}