import { DAY_MS, ageInDays, engagementRate, parseIsoDuration, viewsPerDay, viewsPerSubscriber } from './metrics.js';
import { QUOTA_COST, callApi, fetchChannelDetails, fetchVideoDetails } from './youtube.js';

export const ORDERS = Object.freeze(['viewCount', 'date', 'relevance', 'rating']);
export const DURATIONS = Object.freeze(['any', 'short', 'medium', 'long']);
export const SORT_KEYS = Object.freeze(['viewsPerDay', 'viewsPerSubscriber', 'views', 'engagementRate', 'publishedAt']);

function toNumber(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function clampInt(value, min, max, fallback) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

/**
 * Turns raw API items into a flat result with the computed metrics.
 * @param {any} video item from videos.list
 * @param {any} [channel] item from channels.list
 * @param {number} [now]
 */
export function toResult(video, channel, now = Date.now()) {
  const snippet = video.snippet ?? {};
  const stats = video.statistics ?? {};
  const channelStats = channel?.statistics ?? {};

  const views = toNumber(stats.viewCount);
  const likes = toNumber(stats.likeCount);
  const comments = toNumber(stats.commentCount);
  const subscribers = channelStats.hiddenSubscriberCount ? null : toNumber(channelStats.subscriberCount);
  const thumbs = snippet.thumbnails ?? {};
  const liveBroadcastContent = snippet.liveBroadcastContent ?? 'none';
  // Live and upcoming broadcasts report "P0D", which is not a real length.
  const isLive = liveBroadcastContent === 'live' || liveBroadcastContent === 'upcoming';

  return {
    id: video.id,
    url: `https://www.youtube.com/watch?v=${video.id}`,
    title: snippet.title ?? '',
    channelId: snippet.channelId ?? null,
    channelTitle: snippet.channelTitle ?? channel?.snippet?.title ?? '',
    channelUrl: snippet.channelId ? `https://www.youtube.com/channel/${snippet.channelId}` : null,
    publishedAt: snippet.publishedAt ?? null,
    ageDays: ageInDays(snippet.publishedAt, now),
    durationSeconds: isLive ? null : parseIsoDuration(video.contentDetails?.duration),
    liveBroadcastContent,
    views,
    likes,
    comments,
    subscribers,
    viewsPerDay: viewsPerDay(views, snippet.publishedAt, now),
    viewsPerSubscriber: viewsPerSubscriber(views, subscribers),
    engagementRate: engagementRate(views, likes, comments),
    thumbnail: thumbs.high?.url ?? thumbs.medium?.url ?? thumbs.default?.url ?? null,
  };
}

/**
 * Searches YouTube and returns each video with its growth metrics.
 *
 * @param {object} options
 * @param {string} options.apiKey YouTube Data API v3 key
 * @param {string} options.query search terms
 * @param {number} [options.days] only videos published in the last N days
 * @param {string|Date} [options.publishedAfter] alternative to `days` (RFC 3339 date)
 * @param {number} [options.maxResults=25] results per search page (1-50)
 * @param {number} [options.pages=1] search pages to read (1-10, each costs 100 quota units)
 * @param {'viewCount'|'date'|'relevance'|'rating'} [options.order='viewCount']
 * @param {string} [options.regionCode] ISO 3166-1 alpha-2 country code, e.g. "US"
 * @param {string} [options.relevanceLanguage] ISO 639-1 language code, e.g. "en"
 * @param {'any'|'short'|'medium'|'long'} [options.videoDuration]
 * @param {typeof fetch} [options.fetch] custom fetch (for tests or proxies)
 * @param {number} [options.now] timestamp used to compute ages (defaults to Date.now())
 * @returns {Promise<{ videos: ReturnType<typeof toResult>[], quota: { units: number, calls: { search: number, videos: number, channels: number } } }>}
 */
export async function searchVideos(options = {}) {
  const {
    apiKey,
    query,
    days,
    publishedAfter,
    maxResults = 25,
    pages = 1,
    order = 'viewCount',
    regionCode,
    relevanceLanguage,
    videoDuration,
    fetch,
    now = Date.now(),
  } = options;

  if (typeof query !== 'string' || query.trim() === '') throw new TypeError('query is required');
  if (!ORDERS.includes(order)) throw new TypeError(`order must be one of: ${ORDERS.join(', ')}`);
  if (videoDuration !== undefined && !DURATIONS.includes(videoDuration)) {
    throw new TypeError(`videoDuration must be one of: ${DURATIONS.join(', ')}`);
  }

  const perPage = clampInt(maxResults, 1, 50, 25);
  const pageCount = clampInt(pages, 1, 10, 1);

  let after;
  if (publishedAfter !== undefined && publishedAfter !== null) {
    const t = publishedAfter instanceof Date ? publishedAfter.getTime() : Date.parse(publishedAfter);
    if (!Number.isFinite(t)) throw new TypeError('publishedAfter must be a valid date');
    after = new Date(t).toISOString();
  } else if (days !== undefined && days !== null) {
    const n = Number(days);
    if (!Number.isFinite(n) || n <= 0) throw new TypeError('days must be a positive number');
    const start = new Date(now - n * DAY_MS);
    if (!Number.isFinite(start.getTime())) throw new TypeError('days is too large');
    after = start.toISOString();
  }

  const apiOptions = { apiKey, fetch };
  const ids = [];
  const seen = new Set();
  let searchCalls = 0;
  let pageToken;

  for (let page = 0; page < pageCount; page += 1) {
    const data = await callApi(
      'search',
      {
        part: 'snippet',
        type: 'video',
        q: query,
        order,
        maxResults: perPage,
        publishedAfter: after,
        regionCode,
        relevanceLanguage,
        videoDuration,
        pageToken,
      },
      apiOptions,
    );
    searchCalls += 1;
    for (const item of data.items ?? []) {
      const id = item?.id?.videoId;
      if (id && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }

  const { items: videoItems, calls: videoCalls } = await fetchVideoDetails(ids, apiOptions);
  const channelIds = [...new Set(videoItems.map((v) => v.snippet?.channelId).filter(Boolean))];
  const { channels, calls: channelCalls } = await fetchChannelDetails(channelIds, apiOptions);

  const videos = videoItems.map((v) => toResult(v, channels.get(v.snippet?.channelId), now));

  return {
    videos,
    quota: {
      units:
        searchCalls * QUOTA_COST.search + videoCalls * QUOTA_COST.videos + channelCalls * QUOTA_COST.channels,
      calls: { search: searchCalls, videos: videoCalls, channels: channelCalls },
    },
  };
}

/**
 * Keeps videos that pass the given thresholds. Unknown values (hidden counts) never
 * fail a `max` filter but always fail a `min` filter.
 * @param {ReturnType<typeof toResult>[]} videos
 * @param {{ minViews?: number, maxSubscribers?: number, minViewsPerDay?: number }} [filters]
 */
export function filterVideos(videos, { minViews, maxSubscribers, minViewsPerDay } = {}) {
  return videos.filter((v) => {
    if (minViews !== undefined && !(v.views >= minViews)) return false;
    if (minViewsPerDay !== undefined && !(v.viewsPerDay >= minViewsPerDay)) return false;
    if (maxSubscribers !== undefined && v.subscribers !== null && v.subscribers > maxSubscribers) return false;
    return true;
  });
}

/**
 * Returns a new array sorted by `key`, highest first. Unknown values go last.
 * @param {ReturnType<typeof toResult>[]} videos
 * @param {'viewsPerDay'|'viewsPerSubscriber'|'views'|'engagementRate'|'publishedAt'} [key]
 */
export function sortVideos(videos, key = 'viewsPerDay') {
  if (!SORT_KEYS.includes(key)) throw new TypeError(`sort key must be one of: ${SORT_KEYS.join(', ')}`);
  const value = (v) => (key === 'publishedAt' ? Date.parse(v.publishedAt ?? '') : v[key]);
  return [...videos].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    const xOk = Number.isFinite(x);
    const yOk = Number.isFinite(y);
    if (xOk && yOk) return y - x;
    if (xOk) return -1;
    if (yOk) return 1;
    return 0;
  });
}
