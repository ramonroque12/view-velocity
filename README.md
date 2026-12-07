# view-velocity

Find YouTube videos that are taking off. `view-velocity` searches YouTube with **your own API key** and ranks the results by views per day, views per subscriber and engagement, so small channels with breakout videos stand out from the big ones.

- Command line tool and JavaScript library
- Table, JSON or CSV output
- Zero dependencies, Node.js 18.17 or newer
- Talks only to the official YouTube Data API v3 with your key. Nothing is sent anywhere else.

## Install

You need [Node.js](https://nodejs.org/) 18.17 or newer and [Git](https://git-scm.com/downloads) (npm uses Git to install packages straight from GitHub).

```bash
npm install -g github:ramonroque12/view-velocity
```

Or run it once without installing:

```bash
npx github:ramonroque12/view-velocity "lofi hip hop" --days 30
```

## Get a YouTube API key (free)

1. Open the [Google Cloud console](https://console.cloud.google.com/) and create a project (or pick one).
2. Go to **APIs & Services > Library**, search for **YouTube Data API v3** and click **Enable**.
3. Go to **APIs & Services > Credentials > Create credentials > API key**.
4. Recommended: edit the key and restrict it to the YouTube Data API v3.

Put the key in the `YOUTUBE_API_KEY` environment variable:

```bash
# macOS / Linux
export YOUTUBE_API_KEY="your-key"
```

```powershell
# Windows PowerShell
$env:YOUTUBE_API_KEY = "your-key"
```

You can also pass `--key`, but then the key ends up in your shell history.

## Command line

```bash
view-velocity "lofi hip hop" --days 30
view-velocity "ai music" --days 14 --max-subs 10000 --sort ratio
view-velocity "minecraft" --region BR --lang pt --format csv --output results.csv
```

Use `--output` rather than `>` when saving to a file: it always writes UTF-8 (CSV with a BOM, so Excel shows accents correctly), while Windows PowerShell 5.1 re-encodes redirected output.

Output looks like this:

```text
#  VIEWS/DAY  VIEWS   SUBS  VIEWS/SUB  AGE  TITLE
1      48.2K   1.2M  21.5K        56x  25d  Example video title
   Example Channel  https://www.youtube.com/watch?v=xxxxxxxxxxx
2      12.9K   387K   3.1K       125x  30d  Another example title
   Another Channel  https://www.youtube.com/watch?v=yyyyyyyyyyy

2 of 25 videos shown. Quota used: 102 units.
```

| Option | Meaning |
| --- | --- |
| `-k, --key <key>` | API key (default: `YOUTUBE_API_KEY`) |
| `-d, --days <n>` | only videos published in the last *n* days |
| `-n, --max <n>` | results per search page, 1-50 (default 25) |
| `--pages <n>` | search pages to read, 1-10 (default 1) |
| `--order <order>` | `viewCount`, `date`, `relevance` or `rating` (default `viewCount`) |
| `--region <code>` | country code, e.g. `US`, `BR`, `DE` |
| `--lang <code>` | language code, e.g. `en`, `pt`, `es` |
| `--duration <d>` | `any`, `short` (under 4 min), `medium` (4-20 min) or `long` (over 20 min) |
| `--min-views <n>` | hide videos with fewer views |
| `--max-subs <n>` | hide channels with more subscribers |
| `-s, --sort <key>` | `velocity`, `ratio`, `views`, `engagement` or `date` (default `velocity`) |
| `-f, --format <fmt>` | `table`, `json` or `csv` (default `table`) |
| `-o, --output <file>` | write to a UTF-8 file instead of the screen |

Exit codes: `0` success, `1` API or network error, `2` wrong usage.

## What the numbers mean

| Metric | How it is calculated |
| --- | --- |
| views/day | views divided by the days since upload (videos younger than a day count as one day) |
| views/sub | views divided by the channel's subscribers. Above 1 means the video reached more people than the channel has subscribers. Empty when the channel hides its subscriber count |
| engagement | (likes + comments) divided by views. Empty when likes are hidden |

## Quota

Google gives each Cloud project 10,000 free quota units per day, reset at midnight Pacific Time. Each search page costs about 102 units: 100 for the search, plus 1 for every 50 videos and 1 for every 50 channels it looks up. That is roughly 98 searches a day.

## Library

```bash
npm install github:ramonroque12/view-velocity
```

```js
import { searchVideos, filterVideos, sortVideos } from 'view-velocity';

const { videos, quota } = await searchVideos({
  apiKey: process.env.YOUTUBE_API_KEY,
  query: 'lofi hip hop',
  days: 30,
  maxResults: 50,
});

const smallChannels = filterVideos(videos, { maxSubscribers: 10_000 });
for (const v of sortVideos(smallChannels, 'viewsPerSubscriber').slice(0, 5)) {
  console.log(`${v.viewsPerSubscriber?.toFixed(1)}x  ${v.title}  ${v.url}`);
}
console.log(`quota used: ${quota.units} units`);
```

### `searchVideos(options)`

| Option | Default | |
| --- | --- | --- |
| `apiKey` | | YouTube Data API v3 key (required) |
| `query` | | search terms (required) |
| `days` | | only videos from the last *n* days |
| `publishedAfter` | | alternative to `days`: a date or ISO string |
| `maxResults` | `25` | results per page, 1-50 |
| `pages` | `1` | pages to read, 1-10 |
| `order` | `'viewCount'` | `'viewCount'`, `'date'`, `'relevance'` or `'rating'` |
| `regionCode` | | e.g. `'US'` |
| `relevanceLanguage` | | e.g. `'en'` |
| `videoDuration` | | `'any'`, `'short'`, `'medium'` or `'long'` |
| `fetch` | global `fetch` | custom fetch, for proxies or tests |

Returns `{ videos, quota }`. Each video has:

`id`, `url`, `title`, `channelId`, `channelTitle`, `channelUrl`, `publishedAt`, `ageDays`, `durationSeconds`, `liveBroadcastContent`, `views`, `likes`, `comments`, `subscribers`, `viewsPerDay`, `viewsPerSubscriber`, `engagementRate`, `thumbnail`.

Counts that YouTube hides come back as `null`, and so does `durationSeconds` for live and upcoming broadcasts (`liveBroadcastContent` is `'live'` or `'upcoming'`). `quota` is `{ units, calls: { search, videos, channels } }`.

### Other exports

- `filterVideos(videos, { minViews, maxSubscribers, minViewsPerDay })`
- `sortVideos(videos, key)` where `key` is `'viewsPerDay'`, `'viewsPerSubscriber'`, `'views'`, `'engagementRate'` or `'publishedAt'`
- `toCsv(videos)` turns results into CSV text (titles that look like spreadsheet formulas are escaped)
- `viewsPerDay`, `viewsPerSubscriber`, `engagementRate`, `ageInDays`, `parseIsoDuration`
- `YouTubeApiError` with `reason`: `quotaExceeded`, `keyInvalid`, `accessNotConfigured`, `missingKey`, `network` or the raw API reason

## Contributing

Issues and pull requests are welcome. `npm test` runs the whole suite against a fake API, so no key is needed.

## License

[MIT](LICENSE)

Not affiliated with YouTube or Google.
