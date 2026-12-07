import assert from 'node:assert/strict';
import { test } from 'node:test';
import { YouTubeApiError, filterVideos, searchVideos, sortVideos } from '../src/index.js';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const KEY = 'test-key-123';

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

/**
 * Fake YouTube API. `videoCount` videos spread over pages of `perPage`;
 * video i belongs to channel `ch${i % 3}`.
 */
function fakeApi({ videoCount = 3, hiddenChannel = null } = {}) {
  const calls = [];
  const fetch = async (url) => {
    const u = new URL(url);
    const endpoint = u.pathname.split('/').pop();
    const params = Object.fromEntries(u.searchParams);
    calls.push({ endpoint, params });

    if (endpoint === 'search') {
      const per = Number(params.maxResults);
      const start = params.pageToken ? Number(params.pageToken) : 0;
      const end = Math.min(start + per, videoCount);
      const items = [];
      for (let i = start; i < end; i += 1) items.push({ id: { kind: 'youtube#video', videoId: `v${i}` } });
      if (start === 0 && videoCount > 0) items.push({ id: { kind: 'youtube#video', videoId: 'v0' } }); // duplicate
      return jsonResponse({ items, nextPageToken: end < videoCount ? String(end) : undefined });
    }
    if (endpoint === 'videos') {
      const items = params.id.split(',').map((id) => {
        const i = Number(id.slice(1));
        return {
          id,
          snippet: {
            title: `Video ${i}`,
            channelId: `ch${i % 3}`,
            channelTitle: `Channel ${i % 3}`,
            publishedAt: new Date(NOW - (i + 1) * 86_400_000).toISOString(),
            thumbnails: { medium: { url: `https://img/${id}.jpg` } },
          },
          statistics: { viewCount: String((i + 1) * 1_000), likeCount: String(i * 10), commentCount: '5' },
          contentDetails: { duration: 'PT3M30S' },
        };
      });
      return jsonResponse({ items });
    }
    if (endpoint === 'channels') {
      const items = params.id.split(',').map((id) =>
        id === hiddenChannel
          ? { id, statistics: { hiddenSubscriberCount: true } }
          : { id, statistics: { subscriberCount: '500', hiddenSubscriberCount: false } },
      );
      return jsonResponse({ items });
    }
    throw new Error(`unexpected endpoint ${endpoint}`);
  };
  return { fetch, calls };
}

test('searchVideos joins search, video and channel data with metrics', async () => {
  const api = fakeApi({ videoCount: 3 });
  const { videos, quota } = await searchVideos({ apiKey: KEY, query: 'lofi', days: 30, fetch: api.fetch, now: NOW });

  assert.equal(videos.length, 3, 'duplicate search hit is removed');
  const v1 = videos.find((v) => v.id === 'v1');
  assert.equal(v1.url, 'https://www.youtube.com/watch?v=v1');
  assert.equal(v1.views, 2_000);
  assert.equal(v1.subscribers, 500);
  assert.equal(v1.ageDays, 2);
  assert.equal(v1.viewsPerDay, 1_000);
  assert.equal(v1.viewsPerSubscriber, 4);
  assert.equal(v1.engagementRate, 15 / 2_000);
  assert.equal(v1.durationSeconds, 210);
  assert.equal(v1.thumbnail, 'https://img/v1.jpg');

  assert.deepEqual(quota, { units: 102, calls: { search: 1, videos: 1, channels: 1 } });

  const search = api.calls.find((c) => c.endpoint === 'search').params;
  assert.equal(search.q, 'lofi');
  assert.equal(search.type, 'video');
  assert.equal(search.order, 'viewCount');
  assert.equal(search.publishedAfter, '2026-11-07T12:00:00.000Z');
  assert.equal(search.key, KEY);
  assert.equal(search.pageToken, undefined);
});

test('searchVideos follows pages and batches ids by 50', async () => {
  const api = fakeApi({ videoCount: 60 });
  const { videos, quota } = await searchVideos({
    apiKey: KEY, query: 'x', maxResults: 50, pages: 3, fetch: api.fetch, now: NOW,
  });
  assert.equal(videos.length, 60);
  assert.deepEqual(quota.calls, { search: 2, videos: 2, channels: 1 }, 'stops when there is no next page');
  assert.equal(quota.units, 203);
  const videoBatches = api.calls.filter((c) => c.endpoint === 'videos').map((c) => c.params.id.split(',').length);
  assert.deepEqual(videoBatches, [50, 10]);
});

test('hidden subscriber counts give null ratios', async () => {
  const api = fakeApi({ videoCount: 3, hiddenChannel: 'ch0' });
  const { videos } = await searchVideos({ apiKey: KEY, query: 'x', fetch: api.fetch, now: NOW });
  const v0 = videos.find((v) => v.id === 'v0');
  assert.equal(v0.subscribers, null);
  assert.equal(v0.viewsPerSubscriber, null);
});

test('no search results means no extra API calls', async () => {
  const api = fakeApi({ videoCount: 0 });
  const { videos, quota } = await searchVideos({ apiKey: KEY, query: 'x', fetch: api.fetch, now: NOW });
  assert.deepEqual(videos, []);
  assert.equal(quota.units, 100);
});

test('input validation', async () => {
  const api = fakeApi();
  await assert.rejects(searchVideos({ apiKey: KEY, query: '  ', fetch: api.fetch }), TypeError);
  await assert.rejects(searchVideos({ apiKey: KEY, query: 'x', order: 'views', fetch: api.fetch }), TypeError);
  await assert.rejects(searchVideos({ apiKey: KEY, query: 'x', days: -1, fetch: api.fetch }), TypeError);
  await assert.rejects(searchVideos({ apiKey: KEY, query: 'x', videoDuration: 'huge', fetch: api.fetch }), TypeError);
  await assert.rejects(searchVideos({ query: 'x', fetch: api.fetch }), (err) => err.reason === 'missingKey');
});

test('API errors become YouTubeApiError without leaking the key', async () => {
  const fetch = async () =>
    jsonResponse(
      { error: { code: 403, message: 'quota', errors: [{ reason: 'quotaExceeded' }] } },
      403,
    );
  await assert.rejects(searchVideos({ apiKey: KEY, query: 'x', fetch }), (err) => {
    assert.ok(err instanceof YouTubeApiError);
    assert.equal(err.reason, 'quotaExceeded');
    assert.equal(err.status, 403);
    assert.match(err.message, /quota/);
    assert.ok(!err.message.includes(KEY));
    return true;
  });

  const badKey = async () =>
    jsonResponse(
      {
        error: {
          code: 400,
          message: 'API key not valid. Please pass a valid API key.',
          errors: [{ reason: 'badRequest' }],
          details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }],
        },
      },
      400,
    );
  await assert.rejects(searchVideos({ apiKey: KEY, query: 'x', fetch: badKey }), (err) => err.reason === 'keyInvalid');
});

test('network failures become YouTubeApiError', async () => {
  const fetch = async () => {
    throw new Error('ECONNRESET');
  };
  await assert.rejects(searchVideos({ apiKey: KEY, query: 'x', fetch }), (err) => err.reason === 'network');
});

test('filterVideos and sortVideos', () => {
  const videos = [
    { id: 'a', views: 100, subscribers: 50, viewsPerDay: 10, viewsPerSubscriber: 2, publishedAt: '2026-12-01T00:00:00Z' },
    { id: 'b', views: 5_000, subscribers: null, viewsPerDay: 500, viewsPerSubscriber: null, publishedAt: '2026-11-01T00:00:00Z' },
    { id: 'c', views: 9_000, subscribers: 1_000_000, viewsPerDay: 90, viewsPerSubscriber: 0.009, publishedAt: '2026-12-05T00:00:00Z' },
  ];
  assert.deepEqual(filterVideos(videos, { minViews: 1_000 }).map((v) => v.id), ['b', 'c']);
  assert.deepEqual(filterVideos(videos, { maxSubscribers: 1_000 }).map((v) => v.id), ['a', 'b']);
  assert.deepEqual(sortVideos(videos).map((v) => v.id), ['b', 'c', 'a']);
  assert.deepEqual(sortVideos(videos, 'viewsPerSubscriber').map((v) => v.id), ['a', 'c', 'b']);
  assert.deepEqual(sortVideos(videos, 'publishedAt').map((v) => v.id), ['c', 'a', 'b']);
  assert.throws(() => sortVideos(videos, 'nope'), TypeError);
});
