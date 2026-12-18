// "Around this time you usually feel …" — learned from the user's own mood check-ins.

// Server timestamps are UTC without a zone marker
export const parseUtc = (ts) => (ts ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? ts : `${ts}Z`) : null);

const PARTS = [
  { id: "morning", label: "morning", from: 5, to: 12 },
  { id: "afternoon", label: "afternoon", from: 12, to: 17 },
  { id: "evening", label: "evening", from: 17, to: 22 },
  { id: "night", label: "night", from: 22, to: 29 }, // 22:00 to 05:00
];

export function partOfDay(date) {
  const h = date.getHours() < 5 ? date.getHours() + 24 : date.getHours();
  return PARTS.find((p) => h >= p.from && h < p.to);
}

const isWeekend = (d) => d.getDay() === 0 || d.getDay() === 6;

/**
 * Suggest the mood the user most often checks in with at this part of the day.
 * Prefers the same kind of day (weekday vs weekend) when there's enough of it.
 * Returns null unless the pattern is clear: at least `min` check-ins in this slot
 * and the top mood is at least `share` of them.
 */
export function suggestForNow(history, now = new Date(), { min = 3, share = 0.4 } = {}) {
  const part = partOfDay(now);
  const entries = (history || [])
    .map((h) => ({ mood: h.mood, date: parseUtc(h.timestamp) }))
    .filter((e) => e.mood && e.date && !Number.isNaN(e.date.getTime()) && partOfDay(e.date).id === part.id);

  const sameKind = entries.filter((e) => isWeekend(e.date) === isWeekend(now));
  for (const [pool, dayKind] of [[sameKind, isWeekend(now) ? "weekends" : "weekdays"], [entries, ""]]) {
    if (pool.length < min) continue;
    const counts = {};
    pool.forEach((e) => { counts[e.mood] = (counts[e.mood] || 0) + 1; });
    const [mood, count] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    if (count / pool.length >= share) {
      return { mood, count, total: pool.length, part: part.label, dayKind };
    }
  }
  return null;
}
