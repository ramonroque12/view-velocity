const DAY_MS = 86_400_000;

function toTime(value) {
  if (value === null || value === undefined) return NaN;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') return Date.parse(value);
  return Number(value);
}

/**
 * Days between `publishedAt` and `now` (fractional, never negative).
 * @param {string|number|Date} publishedAt
 * @param {number} [now]
 * @returns {number|null}
 */
export function ageInDays(publishedAt, now = Date.now()) {
  const t = toTime(publishedAt);
  if (!Number.isFinite(t)) return null;
  return Math.max((now - t) / DAY_MS, 0);
}

/**
 * Average views per day since publication. Videos younger than one day
 * are treated as one day old, so a few hours of views do not explode the rate.
 * @returns {number|null}
 */
export function viewsPerDay(views, publishedAt, now = Date.now()) {
  const age = ageInDays(publishedAt, now);
  if (age === null || !Number.isFinite(views)) return null;
  return views / Math.max(age, 1);
}

/**
 * Views divided by the channel's subscriber count. A value above 1 means the
 * video reached more people than the channel has subscribers.
 * Returns null when the subscriber count is hidden or unknown.
 * @returns {number|null}
 */
export function viewsPerSubscriber(views, subscribers) {
  if (!Number.isFinite(views) || !Number.isFinite(subscribers)) return null;
  return views / Math.max(subscribers, 1);
}

/**
 * (likes + comments) / views. Returns null when likes are hidden or views are zero.
 * Comments count as zero when they are disabled.
 * @returns {number|null}
 */
export function engagementRate(views, likes, comments) {
  if (!Number.isFinite(views) || views <= 0 || !Number.isFinite(likes)) return null;
  return (likes + (Number.isFinite(comments) ? comments : 0)) / views;
}

/**
 * Parses an ISO 8601 duration as returned by the YouTube Data API
 * (e.g. "PT1H2M3S", "P1DT2H", "P0D") into seconds.
 * @param {string} iso
 * @returns {number|null}
 */
export function parseIsoDuration(iso) {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso ?? '');
  if (!match) return null;
  const [, d = 0, h = 0, m = 0, s = 0] = match;
  return Number(d) * 86_400 + Number(h) * 3_600 + Number(m) * 60 + Number(s);
}

export { DAY_MS };
