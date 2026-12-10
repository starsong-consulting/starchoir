# Folder and message image latency

## Reproduction

Run `node_modules/.bin/tsx scripts/bench-message-images.ts`, `scripts/bench-folder.ts`
(or `scripts/bench-folder-dom.ts`) with Node 24 and Python 3 with Pillow/WebP.
For a baseline, copy the same scripts into a checkout of `2304038` with its dependencies.
Both HTTP paths start a disposable coordinator, enroll a synthetic host, authenticate,
and use real file operations. The local path proves shared file state; the remote path
uses loopback WebSocket RPC. Cold means a fresh fixture and application caches, not a
flushed OS page cache. Warm repeats against the same fixture with HTTP revalidation.
Times below are milliseconds, medians of three alternating base/new runs on one host.

## Four images in a message, no folder browser

A Conversation message contains four linked, distinct 1600x1200 JPEGs (about 1.42 MB
each). The harness clicks photo 0 as soon as its tile is usable, then steps to photo 1.
It records per-photo fetch start and DOM image source assignment, drives the native
original-image GET explicitly in JSDOM, and consumes the original body. Visible means
pixels available to the preview DOM; this doesn't time browser decode or screen paint.

| Path | First/all four tile sources, base to new | Click to first visible/full, base to new | Next to first visible/full, base to new |
|---|---|---|---|
| Local cold | 1243/1917 to 627/987 | 1823/1823 to 112/204 | 1260/1260 to 106/157 |
| Local warm | 98/167 to 86/191 | 1332/1332 to 39/83 | 1231/1231 to 73/84 |
| Relay cold | 409/1517 to 328/751 | 2834/2834 to 44/385 | 1124/1124 to 65/395 |
| Relay warm | 99/206 to 50/180 | 1305/1305 to 41/103 | 1082/1082 to 42/88 |

For example, in the second cold relay run, the four GETs started at 51, 62, 63,
336 ms from mount and set the corresponding DOM sources at 338, 410, 786, 770 ms.
No group completion barrier. Warm local *last* tile was slightly slower in these
runs; a late tile doesn't hold back the preview. A separate DOM test holds one
sibling's HTTP response open across a click.

Each open and step previously mounted another strip of four requests (12 total
thumb GETs). Full message images used a small probe, intermediate preview reads
and parallel JSON chunks, including on same-host connections. The strip now
mirrors visible, session/path-scoped live tile loads; the zoom view uses their
pixels while the authorized original loads. Four thumb GETs plus two original
GETs complete both interactions, with zero `/api/files` POSTs (base: 22 local,
26 cold remote in the median run). No original is fetched just to populate a
strip on a capable host.

| Path | Dashboard HTTP body bytes, base to new | Host RPC file payload bytes, base to new |
|---|---:|---:|
| Local cold | 4,263,446 to 2,851,179 | 3,175,895 to 0 |
| Local warm | 4,239,222 to 0 | 3,175,895 to 0 |
| Relay cold | 10,154,777 to 2,851,179 | 10,576,458 to 2,851,179 |
| Relay warm | 4,239,244 to 0 | 5,240,279 to 2 |

The cold relay total after the change is two originals plus four small WebPs.
RPC bytes exclude JSON/base64 framing. Warm originals on `largeFileReads` hosts
use a one-byte authorized version probe; thumbnail digests are revalidated by the
host without resending unchanged pixels.

## Exported folder

1,208 real JPEG files, including eight 1600x1200 photos. Each pass loads the entire
listing, requests three large-photo thumbnails together, then requests a fourth
photo's original 3 ms later. HTTP times include consuming the response body.

| Path | Listing first/complete, base to new | First/last thumb, base to new | Competing original complete, base to new |
|---|---|---|---|
| Local cold | 37/411 to 21/147 | 409/471 to 320/414 | 121 to 119 |
| Local warm | 20/374 to 18/173 | 18/33 to 14/30 | 24 to 27 |
| Relay cold | 106/510 to 78/283 | 280/770 to 251/490 | 1056 to 293 |
| Relay warm | 34/328 to 27/254 | 34/73 to 32/52 | 86 to 49 |

Both versions return seven pages and 46,114 JSON bytes. First-page size changes
from 200 to 48. Directory scans per traversal fell from seven to one cold and zero
warm; child `lstat` calls fell from 5,414 to 1,214. The bounded candidate cache
never stores grants. New pages validate every returned child, including hard-link
count. An evicted or oversized listing can still page to the end.

Cold relay: three thumbnails fell from 4,247,702 bytes to 14,434. Including the
clicked original, file payload fell from 5,663,766 to 1,430,498 bytes, in 12 RPCs
instead of 36. Warm uses four RPCs and one payload byte instead of 688,128. Local
uses no RPCs and returns the same 14,434 thumbnail bytes. Small cold local originals
reuse the hash input for the response instead of reading the file a second time.

Separate 608-tile JSDOM mount (one cold/warm pair): first/complete cold 707/3066
to 378/1713 ms; warm 553/2384 to 83/1282 ms. Opening a tile after enumeration
installed the original source in 251 ms cold and 120 ms warm (base: 1271/1181).
The filmstrip mounted 19 rather than 608 buttons for this viewport, with no repeat
tile requests. The full batch remains navigable and scrollable.

## Deployment and host uptake

Web rendering, verified local reads and compatibility handling take effect with
the coordinator/web build. An updated Pi extension or native harness host must
be loaded and reconnected to advertise `x-starchoir-image-thumbnails: 1` and use
host-side resizing; remote listing continuation also requires updated host code.
Older file-capable hosts keep their existing read transport; the coordinator can
resize a version-checked temporary copy, but that still costs a full cold relay.
Python/Pillow is optional on remote hosts. No folder grants are created by either
path. Production deployment is separate from these synthetic measurements.

## File serving pass: listings, thumbnails, downloads, PDF and HTML

`scripts/bench-files.ts [local|relay]` times the remaining file paths over real
HTTP against a disposable coordinator and synthetic host: a 1,000-entry exported
folder, a 24-photo thumbnail grid (six browser-like connections), downloads of
50 MB and 500 MB, a PDF preview start (16 KiB probe, pdf.js header request, tail
and head 256 KiB ranges of a 28 MB PDF) and an interactive HTML preview with a
stylesheet and six 1.4 MB images. Downloads use `curl` as the client, so the
process CPU time is coordinator plus host. The restart phase runs in a fresh
process against the same coordinator and host state, revalidating with the
previous ETags. `BENCH_ONLY=listing,thumb,pdf,html,download` selects phases.
`scripts/bench-message-images.ts` now uses five photos and also times a remount
of the same message.

Base is `b025339`. The host had a load average between 10 and 37 from unrelated
work during these runs, so single numbers vary by up to 2x; the tables give
medians of three alternating base/new runs (two for the message bench). Download
and HTML rows come from an interleaved A/B driver that keeps both coordinators
running and alternates requests (nine local rounds, five relay rounds for 50 MB).

| Path, milliseconds | Local base | Local new | Relay base | Relay new |
|---|---:|---:|---:|---:|
| 1,000-entry listing, first page / complete (cold) | 66 / 445 | 50 / 142 | 98 / 544 | 50 / 141 |
| 1,000-entry listing complete (warm) | 382 | 73 | 433 | 105 |
| 24 thumbnails, cold | 2,022 | 2,167 | 4,785 | 2,101 |
| 24 thumbnails, revalidated (304) | 123 | 201 | 77 | 59 |
| 24 thumbnails after coordinator/host restart, revalidated | 1,830 | 320 | 3,049 | 275 |
| PDF preview start, probe, headers, two ranges (local A/B, relay sequential) | 52 | 61 | 147 | 215 |
| PDF 256 KiB range request (A/B) | 8 | 7 | 20 | 16 |
| HTML document plus assets (A/B) | 141 | 111 | | |
| 50 MB download (A/B) | 150 | 151 | 2,791 | 1,763 |
| 500 MB download (A/B, relay two rounds) | 1,246 | 1,073 | 27,227 / 33,832 | 21,764 / 37,028 |

| Five-photo message, milliseconds | Local cold, base to new | Local warm, base to new | Relay cold, base to new | Relay warm, base to new |
|---|---|---|---|---|
| All five tiles have pixels | 1,700 to 1,151 | 307 to 40 | 1,564 to 863 | 230 to 26 |
| Click to placeholder / full original | 172/336 to 94/201 | 92/115 to 48/62 | 143/666 to 57/364 | 69/144 to 39/62 |
| Remount of the same message, all tiles | 127 to 57 | 149 to 34 | 160 to 53 | 139 to 34 |
| Thumbnail GETs (mount, preview, remount) | 15 to 5 | 15 to 0 | 15 to 5 | 15 to 0 |

Warm in the message bench means the same tab. Base requested all five tiles
again when the preview opened and again on remount; new tiles keep their decoded
image across unmounts (up to 400). The 60 second revalidation skip measured here
was later replaced by version-bound URLs (next section).

### Where the time went and what changed

- Folder listings checked every child against the export roots by rereading the
  export configuration and resolving every root, about 1 ms per entry. Children
  are now checked against the root the listing already resolved, with one
  `realpath` syscall each on POSIX.
- Thumbnails lived only in a 16 MB in-process cache, keyed by file identity.
  After a restart, every tile, including a 304, ran the Python resizer again
  because the ETag is the hash of the generated WebP. Thumbnails are now also
  stored under the coordinator state directory (same-host reads) or the host's
  private state (relayed), named by the SHA-256 of the source bytes, so a
  restart costs one hash of the original per tile. The resizer runs on half the
  available cores (it was three), the host lane takes four relayed thumbnails per
  session (it was two), and the dashboard fetches six tiles at a time (it was three).
- Same-host downloads, PDF ranges, media playback and HTML preview images now
  stream from one opened descriptor with `Range`, an ETag, and, for version-bound
  PDF URLs, `Cache-Control: private, max-age=31536000, immutable`. Authorization
  is the same `SessionFiles` check (session workspace, approved folder or upload
  folder) at open, repeated with the file identity at least once a second and
  before the final bytes. Base already read same-host files in-process in 1 MiB
  chunks, so throughput is unchanged (about 400 MB/s here); earlier bench numbers
  near 30 MB/s were the Node `fetch` client, not the coordinator.
- Relayed reads spent most coordinator CPU validating base64 with a grouped
  regular expression (4.4 ms per 168 KiB chunk, now 1.3 ms with an equivalent
  flat pattern plus length check) and waited for one host round trip per chunk.
  Relayed downloads and images now keep three chunk reads in flight.
- Solicited `file_response` frames counted against a fixed per-minute budget of
  4,096 frames, which capped relayed transfers near 11 MB/s and dropped chunks
  (a failed download) beyond it. Replies to an outstanding relay request are now
  exempt; the relay's pending limit already bounds them.

### Remaining

- Relayed downloads stay CPU bound at roughly 15 to 30 MB/s on this host: JSON
  and base64 framing, WebSocket masking, 168 KiB chunks. In the bench, host and
  coordinator share one event loop, which hides most of the read-ahead overlap a
  separate host process gets. Larger frames or a binary file channel need a
  protocol change on both sides.
- Cold local thumbnails remain CPU bound in the Python resizer (about 80 ms of
  CPU per 1600x1200 JPEG); under the load during these runs, more workers did not
  shorten the 24-tile grid.
- Hosts that don't advertise `x-starchoir-file-versions` (older Pi extensions and
  native harness hosts) keep plain image URLs, which revalidate on every mount
  and on return to the window, now without the 60 second skip.

## Version-bound image URLs

Thumbnail and preview image URLs now carry the file's version token, `v=`: the
first 128 bits of the SHA-256 of the read version the host already reports
(device, inode, size, modification and change times). A folder listing returns
the token for each image entry from the `stat` it already makes to admit the
child, so listings hash no file contents. Links in messages and the Shared Files
media tab ask for tokens in one batched `versions` file operation per session
(up to 128 paths, one `stat` each). While the token still names the file, the
coordinator answers `/api/folder-image` with `Cache-Control: private,
max-age=31536000, immutable` and `Vary: Cookie`; a stale or unknown token gets
the current bytes with `private, no-cache, must-revalidate`. Every request runs
the same `SessionFiles` authorization (workspace, approved folder or upload
folder); a token grants nothing. Hosts advertise the capability with
`x-starchoir-file-versions: 1`; the coordinator sends version fields only to those
hosts, and the dashboard falls back to plain revalidating URLs when a listing has
no tokens or the lookup is refused. The content-hash thumbnail cache on disk is
unchanged, so a new token for unchanged pixels (a `touch`, a copy) costs one hash
of the source, not a resize.

A changed file has a new token, so it gets a new URL: a mounted message tile
picks it up from the lookup made on every mount and on return to the window, and
a folder picks it up from its next listing or the same window-focus check. The
60 second client throttle is removed. Base is `5b656e1` (the bench commit on top
of `c3d0ef5`); medians of three runs, run sequentially on a shared host (load 8
to 19). In `bench-files.ts`, the `gallery` phase lists an exported folder of 24
1600x1200 JPEGs and loads every tile through a browser-like HTTP cache (reuse
immutable responses, revalidate others), six at a time; restart runs in a fresh
coordinator/host process with the previous cache.

| 24-tile folder, ms (image requests) | Local base | Local new | Relay base | Relay new |
|---|---:|---:|---:|---:|
| Cold, listing / all tiles | 36 / 1,881 (24) | 36 / 2,082 (24) | 33 / 2,410 (24) | 60 / 2,342 (24) |
| Warm, listing / all tiles | 6 / 99 (24 × 304) | 13 / 14 (0) | 21 / 162 (24 × 304) | 27 / 28 (0) |
| After coordinator/host restart | 27 / 265 (24 × 304) | 48 / 49 (0) | 26 / 206 (24 × 304) | 82 / 83 (0) |

Cold tiles are dominated by the resizer and vary with load. Warm and restart
passes now end when the listing arrives: the only request is the listing.

The message bench adds two passes after the remount: a window `focus` with the
five tiles mounted, and a remount with the clock moved 61 s ahead (past the old
skip).

| Five-photo message | Local base | Local new | Relay base | Relay new |
|---|---|---|---|---|
| All tiles have pixels, cold / warm ms | 1,223 / 32 | 1,310 / 37 | 758 / 61 | 699 / 47 |
| Remount, ms (requests) | 55 (0) | 59 (1 lookup) | 30 (0) | 29 (1 lookup) |
| Return to window (requests) | 5 thumbnail GETs | 1 lookup | 5 thumbnail GETs | 1 lookup |
| Remount 61 s later (requests) | 5 thumbnail GETs | 1 lookup | 5 thumbnail GETs | 1 lookup |
| Warm pass: thumbnail / original GETs | 10 / 2 | 0 / 0 (2 from HTTP cache) | 10 / 2 | 0 / 0 (2 from HTTP cache) |
| Click to placeholder / full original, warm ms | 49 / 65 | 31 / 42 | 36 / 67 | 38 / 47 |

Each lookup is one POST with a 189-byte JSON reply for five paths. A remount
shows the retained decoded tiles at once in both versions; base's 0 requests on
an early remount came from the skip, which also left changed files stale for up
to a minute.
