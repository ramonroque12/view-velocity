export const CSV_COLUMNS = Object.freeze([
  'rank', 'id', 'url', 'title', 'channelTitle', 'channelUrl', 'publishedAt', 'ageDays',
  'durationSeconds', 'views', 'likes', 'comments', 'subscribers', 'viewsPerDay',
  'viewsPerSubscriber', 'engagementRate', 'liveBroadcastContent',
]);

// Free text written by uploaders. Only these get the formula guard: ids, urls and
// dates must stay exactly as YouTube returns them (a video id can start with "-").
const CSV_TEXT_COLUMNS = new Set(['title', 'channelTitle']);

function csvCell(value, column) {
  if (value === null || value === undefined) return '';
  let s = String(value);
  // Stop spreadsheet apps from running a title such as "=HYPERLINK(...)" as a formula.
  if (CSV_TEXT_COLUMNS.has(column) && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/**
 * Renders videos (as returned by searchVideos) as CSV text with a header row and a rank column.
 * Titles and channel names that start with = + - @ get a leading apostrophe so spreadsheet
 * apps do not run them as formulas.
 * @param {object[]} videos
 * @returns {string}
 */
export function toCsv(videos) {
  const lines = [CSV_COLUMNS.join(',')];
  videos.forEach((v, i) => {
    const row = { rank: i + 1, ...v };
    lines.push(CSV_COLUMNS.map((c) => csvCell(row[c], c)).join(','));
  });
  return lines.join('\n');
}
