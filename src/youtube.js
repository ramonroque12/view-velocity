export const API_BASE = 'https://www.googleapis.com/youtube/v3';

/** Quota cost of each YouTube Data API v3 call this package makes. */
export const QUOTA_COST = Object.freeze({ search: 100, videos: 1, channels: 1 });

export class YouTubeApiError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, reason?: string }} [info]
   */
  constructor(message, { status, reason } = {}) {
    super(message);
    this.name = 'YouTubeApiError';
    this.status = status;
    this.reason = reason;
  }
}

const FRIENDLY = {
  quotaExceeded:
    'The daily quota for this API key is used up. It resets at midnight Pacific Time.',
  dailyLimitExceeded:
    'The daily quota for this API key is used up. It resets at midnight Pacific Time.',
  keyInvalid: 'The API key is not valid. Check that you copied the whole key.',
  accessNotConfigured:
    'The YouTube Data API v3 is not enabled for the Google Cloud project of this key.',
  forbidden: 'The API key is not allowed to call the YouTube Data API.',
};

function errorReason(error) {
  const details = Array.isArray(error?.details) ? error.details : [];
  if (details.some((d) => d?.reason === 'API_KEY_INVALID')) return 'keyInvalid';
  if (details.some((d) => d?.reason === 'SERVICE_DISABLED')) return 'accessNotConfigured';
  return error?.errors?.[0]?.reason ?? error?.status;
}

/**
 * Calls one YouTube Data API v3 endpoint and returns the parsed JSON body.
 * The API key never appears in thrown error messages.
 * @param {string} endpoint e.g. "search", "videos", "channels"
 * @param {Record<string, unknown>} params query parameters (empty values are skipped)
 * @param {{ apiKey: string, fetch?: typeof fetch }} options
 */
export async function callApi(endpoint, params, { apiKey, fetch: fetchImpl = globalThis.fetch } = {}) {
  if (!apiKey) {
    throw new YouTubeApiError(
      'Missing API key. Pass apiKey (or set YOUTUBE_API_KEY for the CLI).',
      { reason: 'missingKey' },
    );
  }
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('No fetch implementation available. Use Node.js 18 or newer.');
  }

  const url = new URL(`${API_BASE}/${endpoint}`);
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(name, String(value));
  }
  url.searchParams.set('key', apiKey);

  let response;
  try {
    response = await fetchImpl(url);
  } catch (cause) {
    // Some fetch implementations put the full request URL (key included) in their
    // error message, so only a redacted copy of the cause is kept.
    const detail = String(cause?.message ?? cause ?? '').replaceAll(apiKey, '***');
    const err = new YouTubeApiError(`Network error calling the YouTube API (${endpoint}).`, {
      reason: 'network',
    });
    err.cause = Object.assign(new Error(detail), { code: cause?.code });
    throw err;
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const reason = errorReason(body?.error);
    const apiMessage = body?.error?.message;
    let message = FRIENDLY[reason] ?? apiMessage ?? `HTTP ${response.status}`;
    // "forbidden" also covers referrer/IP restrictions; Google's own text says which one.
    if (reason === 'forbidden' && apiMessage) message = `${message} Google says: ${apiMessage}`;
    message = message.replaceAll(apiKey, '***');
    throw new YouTubeApiError(`YouTube API error (${endpoint}): ${message}`, {
      status: response.status,
      reason,
    });
  }
  return body ?? {};
}

function chunk(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Fetches snippet, statistics and duration for up to any number of video IDs (batches of 50).
 * @returns {Promise<{ items: any[], calls: number }>}
 */
export async function fetchVideoDetails(videoIds, options) {
  const items = [];
  let calls = 0;
  for (const batch of chunk(videoIds, 50)) {
    const data = await callApi(
      'videos',
      { part: 'snippet,statistics,contentDetails', id: batch.join(','), maxResults: 50 },
      options,
    );
    calls += 1;
    items.push(...(data.items ?? []));
  }
  return { items, calls };
}

/**
 * Fetches statistics and title for any number of channel IDs (batches of 50).
 * @returns {Promise<{ channels: Map<string, any>, calls: number }>}
 */
export async function fetchChannelDetails(channelIds, options) {
  const channels = new Map();
  let calls = 0;
  for (const batch of chunk(channelIds, 50)) {
    const data = await callApi(
      'channels',
      { part: 'snippet,statistics', id: batch.join(','), maxResults: 50 },
      options,
    );
    calls += 1;
    for (const item of data.items ?? []) channels.set(item.id, item);
  }
  return { channels, calls };
}
