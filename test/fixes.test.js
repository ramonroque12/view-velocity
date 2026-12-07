import assert from 'node:assert/strict';
import { test } from 'node:test';
import { YouTubeApiError, ageInDays, callApi, searchVideos, toCsv, toResult, viewsPerDay } from '../src/index.js';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const KEY = 'AIzaFAKEKEY0000000000000000000000000000';

test('toCsv keeps ids that start with "-" untouched', () => {
  const csv = toCsv([
    { id: '-FlxM_0S2lA', url: 'https://www.youtube.com/watch?v=-FlxM_0S2lA', title: 'Plain title', channelTitle: 'Ch' },
  ]);
  const row = csv.split('\n')[1];
  assert.ok(row.startsWith('1,-FlxM_0S2lA,https://www.youtube.com/watch?v=-FlxM_0S2lA,'));
});

test('toCsv guards titles and channel names that look like formulas', () => {
  const csv = toCsv([{ id: 'abc', title: '=HYPERLINK("x")', channelTitle: '@channel' }]);
  const row = csv.split('\n')[1];
  assert.match(row, /,"'=HYPERLINK\(""x""\)",'@channel,/);
});

test('toCsv escapes commas, quotes and new lines', () => {
  const csv = toCsv([{ id: 'abc', title: 'a, "b"\nc' }]);
  assert.match(csv, /"a, ""b""\nc"/);
});

test('unknown publish dates give null instead of an age from 1970', () => {
  assert.equal(ageInDays(null, NOW), null);
  assert.equal(ageInDays(undefined, NOW), null);
  assert.equal(viewsPerDay(1_000, null, NOW), null);
});

test('live and upcoming broadcasts have no duration', () => {
  const base = { id: 'x', statistics: { viewCount: '10' }, contentDetails: { duration: 'P0D' } };
  const live = toResult({ ...base, snippet: { liveBroadcastContent: 'live' } }, undefined, NOW);
  const upcoming = toResult({ ...base, snippet: { liveBroadcastContent: 'upcoming' } }, undefined, NOW);
  const done = toResult({ ...base, snippet: { liveBroadcastContent: 'none' } }, undefined, NOW);
  assert.equal(live.durationSeconds, null);
  assert.equal(live.liveBroadcastContent, 'live');
  assert.equal(upcoming.durationSeconds, null);
  assert.equal(done.durationSeconds, 0);
});

test('a days value beyond the Date range is rejected cleanly', async () => {
  const fetch = async () => {
    throw new Error('should not be called');
  };
  await assert.rejects(searchVideos({ apiKey: KEY, query: 'x', days: 2e8, fetch, now: NOW }), /too large/);
});

test('network errors never carry the API key, not even in err.cause', async () => {
  const fetch = async (url) => {
    const err = new Error(`request to ${url} failed, reason: socket hang up`);
    err.code = 'ECONNRESET';
    throw err;
  };
  await assert.rejects(callApi('search', { q: 'x' }, { apiKey: KEY, fetch }), (err) => {
    assert.ok(err instanceof YouTubeApiError);
    assert.equal(err.reason, 'network');
    assert.equal(err.cause.code, 'ECONNRESET');
    const everything = `${err.message} ${err.stack} ${err.cause.message} ${err.cause.stack}`;
    assert.ok(!everything.includes(KEY), 'key leaked');
    assert.match(err.cause.message, /key=\*\*\*/);
    return true;
  });
});

test('forbidden errors keep Google\'s explanation', async () => {
  const fetch = async () => ({
    ok: false,
    status: 403,
    json: async () => ({
      error: { code: 403, message: 'Requests from referer <empty> are blocked.', errors: [{ reason: 'forbidden' }] },
    }),
  });
  await assert.rejects(callApi('search', {}, { apiKey: KEY, fetch }), (err) => {
    assert.equal(err.reason, 'forbidden');
    assert.match(err.message, /not allowed/);
    assert.match(err.message, /referer <empty> are blocked/);
    return true;
  });
});
