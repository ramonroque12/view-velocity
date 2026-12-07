#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { DURATIONS, ORDERS, filterVideos, searchVideos, sortVideos } from '../src/search.js';
import { YouTubeApiError } from '../src/youtube.js';
import { toCsv } from '../src/format.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const SORTS = {
  velocity: 'viewsPerDay',
  ratio: 'viewsPerSubscriber',
  views: 'views',
  engagement: 'engagementRate',
  date: 'publishedAt',
};
const FORMATS = ['table', 'json', 'csv'];

const HELP = `view-velocity ${pkg.version}

Find YouTube videos that are growing fast (views per day, views per
subscriber, engagement) using your own YouTube Data API key.

Usage
  view-velocity <search terms> [options]

Options
  -k, --key <key>        API key (default: the YOUTUBE_API_KEY environment variable)
  -d, --days <n>         only videos published in the last n days
  -n, --max <n>          results per search page, 1-50 (default 25)
      --pages <n>        search pages to read, 1-10 (default 1)
      --order <order>    ${ORDERS.join(' | ')} (default viewCount)
      --region <code>    country code, e.g. US, BR, DE
      --lang <code>      language code, e.g. en, pt, es
      --duration <d>     any | short (<4 min) | medium (4-20 min) | long (>20 min)
      --min-views <n>    hide videos with fewer views
      --max-subs <n>     hide channels with more subscribers
  -s, --sort <key>       ${Object.keys(SORTS).join(' | ')} (default velocity)
  -f, --format <fmt>     ${FORMATS.join(' | ')} (default table)
  -o, --output <file>    write to a UTF-8 file instead of the screen
                         (CSV gets a BOM so Excel shows accents correctly)
  -h, --help             show this help
  -v, --version          show the version

Examples
  view-velocity "lofi hip hop" --days 30
  view-velocity "ai music" --days 14 --max-subs 10000 --sort ratio
  view-velocity "minecraft" --region BR --lang pt --format csv --output results.csv

Quota: each search page costs about 102 units of the 10,000 free daily units.
`;

class UsageError extends Error {}

function readNumber(name, raw, { min = 0, max = Infinity, integer = false, positive = false } = {}) {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  const bad =
    raw.trim() === '' ||
    !Number.isFinite(n) ||
    n < min ||
    n > max ||
    (positive && n <= 0) ||
    (integer && !Number.isInteger(n));
  if (bad) {
    const kind = integer ? 'a whole number' : 'a number';
    const range = max < Infinity ? ` from ${min} to ${max}` : positive ? ' greater than 0' : ` of at least ${min}`;
    throw new UsageError(`--${name} must be ${kind}${range}.`);
  }
  return n;
}

function readChoice(name, raw, choices) {
  if (raw === undefined) return undefined;
  if (!choices.includes(raw)) throw new UsageError(`--${name} must be one of: ${choices.join(', ')}.`);
  return raw;
}

function parseCli(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        key: { type: 'string', short: 'k' },
        days: { type: 'string', short: 'd' },
        max: { type: 'string', short: 'n' },
        pages: { type: 'string' },
        order: { type: 'string' },
        region: { type: 'string' },
        lang: { type: 'string' },
        duration: { type: 'string' },
        'min-views': { type: 'string' },
        'max-subs': { type: 'string' },
        sort: { type: 'string', short: 's' },
        format: { type: 'string', short: 'f' },
        output: { type: 'string', short: 'o' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (err) {
    throw new UsageError(err.message);
  }
  const { values, positionals } = parsed;
  if (values.help || values.version) return { help: values.help, version: values.version };

  const query = positionals.join(' ').trim();
  if (!query) throw new UsageError('Give some search terms, e.g. view-velocity "lofi hip hop".');

  const apiKey = values.key ?? process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    throw new UsageError('No API key. Set YOUTUBE_API_KEY or pass --key. See the README for how to get one.');
  }

  return {
    query,
    apiKey,
    days: readNumber('days', values.days, { positive: true, max: 36_500 }),
    maxResults: readNumber('max', values.max, { min: 1, max: 50, integer: true }),
    pages: readNumber('pages', values.pages, { min: 1, max: 10, integer: true }),
    order: readChoice('order', values.order, ORDERS),
    regionCode: values.region?.toUpperCase(),
    relevanceLanguage: values.lang?.toLowerCase(),
    videoDuration: readChoice('duration', values.duration, DURATIONS),
    minViews: readNumber('min-views', values['min-views'], { min: 0 }),
    maxSubscribers: readNumber('max-subs', values['max-subs'], { min: 0 }),
    sort: SORTS[readChoice('sort', values.sort, Object.keys(SORTS)) ?? 'velocity'],
    format: readChoice('format', values.format, FORMATS) ?? 'table',
    output: readOutput(values.output),
  };
}

function readOutput(raw) {
  if (raw === undefined) return undefined;
  if (raw.trim() === '') throw new UsageError('--output needs a file name.');
  return raw;
}

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

function fmtCount(n) {
  return Number.isFinite(n) ? compact.format(n) : '-';
}

function fmtRatio(r) {
  if (!Number.isFinite(r)) return '-';
  return `${r < 10 ? r.toFixed(1) : Math.round(r)}x`;
}

function fmtAge(days) {
  if (!Number.isFinite(days)) return '-';
  return days < 1 ? `${Math.max(Math.floor(days * 24), 0)}h` : `${Math.floor(days)}d`;
}

function truncate(text, width) {
  const chars = [...text];
  return chars.length > width ? `${chars.slice(0, width - 3).join('')}...` : text;
}

function renderTable(videos) {
  const head = ['#', 'VIEWS/DAY', 'VIEWS', 'SUBS', 'VIEWS/SUB', 'AGE'];
  const rows = videos.map((v, i) => [
    String(i + 1),
    fmtCount(v.viewsPerDay),
    fmtCount(v.views),
    fmtCount(v.subscribers),
    fmtRatio(v.viewsPerSubscriber),
    fmtAge(v.ageDays),
  ]);
  const widths = head.map((h, c) => Math.max(h.length, ...rows.map((r) => r[c].length)));
  const line = (cells) => cells.map((cell, c) => cell.padStart(widths[c])).join('  ');
  const indent = ' '.repeat(widths[0] + 2);

  const out = [`${line(head)}  TITLE`];
  rows.forEach((r, i) => {
    const v = videos[i];
    out.push(`${line(r)}  ${truncate(v.title, 70)}`);
    out.push(`${indent}${truncate(v.channelTitle || '-', 40)}  ${v.url}`);
  });
  return out.join('\n');
}

async function main() {
  const opts = parseCli(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(HELP);
    return;
  }
  if (opts.version) {
    process.stdout.write(`${pkg.version}\n`);
    return;
  }

  const result = await searchVideos({
    apiKey: opts.apiKey,
    query: opts.query,
    days: opts.days,
    maxResults: opts.maxResults,
    pages: opts.pages,
    order: opts.order,
    regionCode: opts.regionCode,
    relevanceLanguage: opts.relevanceLanguage,
    videoDuration: opts.videoDuration,
  });

  const videos = sortVideos(
    filterVideos(result.videos, { minViews: opts.minViews, maxSubscribers: opts.maxSubscribers }),
    opts.sort,
  );

  let text;
  if (opts.format === 'json') {
    const payload = { query: opts.query, quota: result.quota, videos: videos.map((v, i) => ({ rank: i + 1, ...v })) };
    text = `${JSON.stringify(payload, null, 2)}\n`;
  } else if (opts.format === 'csv') {
    text = `${toCsv(videos)}\n`;
  } else if (videos.length === 0) {
    text = 'No videos found. Try more days, other terms or fewer filters.\n';
  } else {
    text = `${renderTable(videos)}\n`;
  }

  if (opts.output) {
    // A BOM makes Excel read the CSV as UTF-8 instead of the local code page.
    writeFileSync(opts.output, opts.format === 'csv' ? `﻿${text}` : text, 'utf8');
  } else {
    process.stdout.write(text);
  }

  const saved = opts.output ? ` Saved to ${opts.output}.` : '';
  process.stderr.write(
    `\n${videos.length} of ${result.videos.length} videos shown.${saved} Quota used: ${result.quota.units} units.\n`,
  );
}

main().catch((err) => {
  if (err instanceof UsageError) {
    process.stderr.write(`view-velocity: ${err.message}\nRun view-velocity --help for usage.\n`);
    process.exitCode = 2;
  } else if (err instanceof YouTubeApiError) {
    process.stderr.write(`view-velocity: ${err.message}\n`);
    process.exitCode = 1;
  } else if (err?.code === 'ENOENT' || err?.code === 'EACCES' || err?.code === 'EISDIR') {
    process.stderr.write(`view-velocity: could not write the output file (${err.code}).\n`);
    process.exitCode = 1;
  } else {
    process.stderr.write(`view-velocity: ${err?.stack ?? err}\n`);
    process.exitCode = 1;
  }
});
