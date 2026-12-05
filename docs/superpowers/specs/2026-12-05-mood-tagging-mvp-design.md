# Mood tagging MVP — design

Date: 2026-12-05
Status: awaiting approval

## Intent

Find songs by mood without scrolling the whole library.

Spotify can slice a library by genre, but within any genre the songs feel
different from each other. The distinctions that matter — "lazy sunday morning",
"ethereal" — are private and abstract; they exist in the listener's head and
nowhere in Spotify's data. Tagify's job is to make that private vocabulary
searchable.

The end goal is **intersection**. Given tags "lazy sunday morning", "ethereal"
and the genre "folk", produce the songs carrying all three and make a playlist
from them. The tags are independent, not nested: plenty of lazy-sunday-morning
songs are neither ethereal nor folk, which is exactly what makes the overlap
worth computing rather than just picking one tag and reading down the list.

A consequence that shapes the whole design: **the expensive part is assignment,
not retrieval.** Retrieval is one click once the data exists. Getting a couple
of thousand tracks labelled in the first place is the work, and a design that
only tags one track at a time never reaches the point of being useful.

## Goals

1. **Bootstrap tags from existing playlists**, so the tool is useful on day one
   rather than after hours of labelling. The owner confirms their playlists
   already encode moods.
2. Assign a mood tag to **many tracks at once**, working inside a filtered
   subgroup rather than the whole library — and **resumably**, because tagging
   happens both as a sit-down session and in a few minutes at a time.
3. Retrieve by **intersecting several tags**, optionally narrowed by genre,
   artist, album, release year or date added.
4. Create a real Spotify playlist from the resulting set.

## Non-goals

Deliberately out of scope for this MVP. Each is a later phase, not a gap.

- **Overriding Spotify's genre assignments.** Genre is read-only metadata.
- **BPM and audio features.** See Constraints — unavailable from Spotify, and
  obtainable only through a proxy.
- **In-app preview or playback.** Same reason.
- **Multi-user, sharing, collaboration.** One person, their own library.
- **Deployment off localhost.** Phase 7 in the revival plan still stands; it is
  not part of the MVP.

## Anti-goals

Things that would make this a failure even if every feature worked:

- **A design that requires tagging the entire library before it is useful once.**
  If the first useful retrieval is a thousand clicks away, the tool is dead on
  arrival regardless of how good the filter is.
- **Track metadata becoming a second source of truth.** Stated precisely, because
  the loose version of this rule is self-deceiving: a projected copy of track
  metadata *does* get persisted, in the browser cache, and pretending otherwise
  hides the reconciliation problem instead of solving it. The invariant is
  narrower and checkable — **Postgres stores track IDs and nothing else**, and
  **the browser cache is disposable, with explicit staleness rules** (see Cold
  start). Deleting the cache must cost only time, never data.
- **A client secret reaching the browser.** The frontend-only PKCE decision is
  what makes the architecture defensible; inlining a secret would undo it.

## Constraints

Verified against Spotify's current documentation and, where marked, against this
specific app's credentials on 2026-12-05.

| Constraint | Detail |
|---|---|
| Redirect URI | `http://localhost` banned since April 2025. Use `http://127.0.0.1:3000/callback`, registered exactly |
| Auth | Authorization Code + PKCE, no client secret. Tokens live 3600s |
| Saved tracks | 50 per page max, 20 default. Follow `next` until null |
| Playlist add | 100 URIs per request, passed in the JSON body — a query string overflows the URI length limit |
| Rate limit | Rolling 30-second window; 429 carries `Retry-After` in seconds |
| **audio-features** | **403 on this app** (verified). No BPM, energy, valence, danceability |
| **preview_url** | **`null` on this app** (verified, including with `market=US` on both search and the direct track endpoint). No 30-second clips |
| **recommendations** | **404 on this app** (verified) |
| **artist genres** | **Alive on this app** — 6/6 artists returned populated arrays (verified). Marked deprecated in the docs, so it may vanish; the design must degrade gracefully |
| Genre granularity | Genre is an **artist** property, not a track one. Every Radiohead track carries the same six genres |
| Third-party enrichment | Deezer returns BPM and a preview clip looked up by ISRC, 3/3, no auth — but sends **no CORS header**, so it requires a server-side proxy. MusicBrainz and AcousticBrainz are CORS-clean; AcousticBrainz has been frozen since 2022 with patchy coverage |
| BPM quality | Derived BPM is noisy. Deezer reported Pink Moon at 164.1 against a true ~82 — an exact octave error. Useful for coarse chunking, not for detecting mood |
| **Library size** | **8,030 liked songs** (owner-reported). At 50 per page that is **161 sequential requests**, plus roughly 40–60 more for the genre map. This is the dominant cost in the whole design |

## Approaches

Three ways to build this were considered.

**A — Server filters, client renders.** The backend answers
`GET /api/tracks?tagIds=…&match=all` with matching track IDs. The browser filters
by genre, artist and year locally, then intersects the two result sets.

**B — Server stores, client filters.** The backend returns the user's entire tag
map in one call and does no querying. The browser already holds the library and
the genre map; it now holds tags too, and every filter is a local set
intersection.

**C — Server caches track metadata and filters everything.** Dropped. It
contradicts the settled "Spotify owns metadata" rule and buys a synchronisation
and staleness problem in exchange for nothing the other two lack.

| | A | B |
|---|---|---|
| Filter latency | network round trip per change | instant |
| `match=all` vs `any` | a server parameter to design, document and test | a local checkbox; the question disappears |
| Backend scope | tag CRUD + bulk + query endpoint | tag CRUD + bulk |
| Library load (161 pages) | required | required |
| Extra startup cost | — | tag map, ~350 KB |
| Breaks down when | — | library large enough that the tag map itself is heavy |

**Chosen: B**, and the real library size strengthens rather than weakens the case.

**The reason is the interaction, not the data volume.** The core act is selecting
moods and watching the set shrink — tightening, backing off, trying another
combination. That is unimplementable over a network round trip at any library
size; it has to be local to feel like thinking rather than querying. Everything
else is secondary.

A secondary observation, which should not be mistaken for the main argument:
given the no-server-metadata rule, A also needs the full library client-side, so
those 161 pages load under A exactly as under B, and A's only saving is the
~350 KB tag map. But note that this reasoning only compares the two options that
leave the 161-page load untouched. C — a server that caches metadata and filters
everything — is the option that *would* have addressed it, and it was dropped on
a principle this design then partly concedes by persisting a browser-side copy.
The honest position is that C remains viable and was rejected for single-user
simplicity and staleness, not because the A-vs-B arithmetic ruled it out.

What the size *does* change is that caching stops being optional — see Cold start
below. An uncached 161-request load on every session would sink either approach.

Approach B was the author's call, offered and not contested, rather than a
decision the owner made explicitly.

## Data model

Three tables. Unchanged from the revival plan except that no track metadata is
stored anywhere.

| Table | Columns |
|---|---|
| `app_user` | `id`, `spotify_user_id` UNIQUE, `display_name`, `created_at` |
| `tag` | `id`, `app_user_id` FK, `name`, `color?`, `created_at`. Name unique per user. Also `UNIQUE (app_user_id, id)` — see below |
| `track_tag` | `id`, `app_user_id`, `spotify_track_id varchar(22)`, `tag_id`, `created_at`. UNIQUE on `(app_user_id, spotify_track_id, tag_id)`. Composite FK `(app_user_id, tag_id) REFERENCES tag (app_user_id, id)` |

**Why the composite foreign key.** `track_tag` carries `app_user_id`, and `tag`
carries it independently. With a plain single-column FK on `tag_id`, nothing
stops a row with `app_user_id = A` pointing at a tag owned by B — and the natural
implementation of `POST /api/tags/:tagId/tracks` is exactly the one that creates
it, taking the user from the principal and the tag from the request body without
cross-checking. The composite FK makes that row unrepresentable in the database,
so no service-layer check can be forgotten. Do it in the first migration: adding
it after 24,000 rows exist means a backfill and a repair.

This also corrects a claim worth stating accurately. Ownership safety does not
come from "no route takes a user id" alone — that only moves the risk from
forgetting a filter to forgetting a consistency check. It comes from the schema
refusing to represent the bad state.

Genre is never stored in Postgres. It is fetched from `/v1/artists` and persisted
in the browser cache beside the library — see Cold start.

### Physical schema

The first Flyway migration, in full. Four decisions in here are the author's
call, marked below; the rest follows from the constraints already argued.

```sql
-- V1__init.sql

-- The placeholder entity from the original scaffolding. It was mapped by
-- models/User.java under ddl-auto=update, so it may exist locally. It holds
-- no real data and no endpoint ever exposed it.
DROP TABLE IF EXISTS table_1;

CREATE TABLE app_user (
    id               bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    spotify_user_id  varchar(64) NOT NULL UNIQUE,
    display_name     varchar(255),              -- Spotify may return null
    created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tag (
    id           bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    app_user_id  bigint      NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    name         varchar(60) NOT NULL,
    color        varchar(7),                    -- #rrggbb, nullable
    created_at   timestamptz NOT NULL DEFAULT now(),

    -- Target for track_tag's composite FK. Redundant with the PK on its own,
    -- but a composite FK needs a matching unique constraint to point at.
    CONSTRAINT tag_user_id_unique UNIQUE (app_user_id, id)
);

-- Case-insensitive, so "Folk" and "folk" cannot both exist for one user.
CREATE UNIQUE INDEX tag_user_name_unique ON tag (app_user_id, lower(name));

CREATE TABLE track_tag (
    id                bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    app_user_id       bigint      NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    spotify_track_id  varchar(22) NOT NULL,
    tag_id            bigint      NOT NULL,
    created_at        timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT track_tag_unique
        UNIQUE (app_user_id, spotify_track_id, tag_id),

    -- Makes a row owned by A pointing at B's tag unrepresentable.
    CONSTRAINT track_tag_tag_fk
        FOREIGN KEY (app_user_id, tag_id)
        REFERENCES tag (app_user_id, id) ON DELETE CASCADE,

    CONSTRAINT track_tag_id_format
        CHECK (spotify_track_id ~ '^[A-Za-z0-9]{22}$')
);

-- Postgres does not index the referencing side of a foreign key. Without this,
-- deleting a tag sequentially scans track_tag.
CREATE INDEX track_tag_tag_idx ON track_tag (app_user_id, tag_id);
```

**The hot path needs no further index.** `SELECT spotify_track_id, tag_id FROM
track_tag WHERE app_user_id = ?` is served by `track_tag_unique`, whose leading
column is `app_user_id`. That is the only query approach B's backend performs
at volume.

Four calls made here rather than left open:

| Decision | Choice | Why |
|---|---|---|
| Primary keys | `bigint` identity, not UUID | Single user, no distributed generation, narrower indexes. The IDs carry no authority — ownership comes from the FK and the principal — so they need not be unguessable |
| Deletes | Database-level `ON DELETE CASCADE` | Atomic, and impossible to forget in service code. The API's "204, cascading its `track_tag` rows" becomes a property of the schema rather than a promise |
| `table_1` | Dropped in V1 | Placeholder with no data and no endpoint. Flyway starts from a clean, authored schema rather than baselining over `ddl-auto` wreckage |
| Tag name uniqueness | Case-insensitive, `varchar(60)` | "Folk" and "folk" as separate tags would be a bug every time. Trimming of surrounding whitespace stays an application concern |

## API

Seven routes, all under `/api`, all carrying the Spotify bearer token. Ownership
comes from the principal resolved by the `/v1/me` filter; no route takes a user
id, so a cross-user leak requires actively adding a parameter rather than
forgetting a filter.

| Method and path | Body | Returns |
|---|---|---|
| `GET /api/tags` | — | `[{id, name, color}]` |
| `POST /api/tags` | `{name, color?}` | 201 and the tag. 409 if the name exists for this user |
| `PATCH /api/tags/:id` | `{name?, color?}` | 200 and the tag |
| `DELETE /api/tags/:id` | — | 204, cascading its `track_tag` rows |
| `GET /api/track-tags` | — | the whole map: `{"<spotifyTrackId>": [tagId, …]}` |
| `POST /api/tags/:tagId/tracks` | `{trackIds: [...]}` | 200. Adds pairs; adding an existing pair is a no-op |
| `DELETE /api/tags/:tagId/tracks` | `{trackIds: [...]}` | 200. Removes pairs |

Notes on the shape:

- **Bulk by tag, not per track.** The sweep applies one tag to many tracks, so
  the route is shaped that way. The earlier `PUT /api/tracks/:id/tags` design
  would have fired one request per track — forty requests for one sweep.
- **Both bulk routes are idempotent** by set semantics, which preserves the
  retry-safety the 429 interceptor needs.
- **No `trackCount` on tags.** The client holds the whole map and computes counts
  itself.
- Return **404, not 403**, for another user's tag. A 403 confirms the row exists.
- **422 covers tag ownership and ID format only.** An earlier draft said "a tag
  or track the caller does not own", which is not implementable: a Spotify track
  ID is global catalog data and has no owner. This backend stores no track
  metadata and calls no Spotify library endpoint, so it has nothing to check
  against. Validate `tag_id` ownership and `spotify_track_id` format
  (`^[A-Za-z0-9]{22}$`), reject the whole write on failure, and **deliberately do
  not validate that the track exists** — the client is the authority on what is
  in the library, and an unknown ID is a harmless row that never renders. That is
  already the settled position for tracks the user later un-saves.
- **Cap `trackIds` at 1,000 per request.** Select-all with no filter applied is
  8,030 IDs, a ~190 KB body and an 8,030-row statement. The client chunks, reusing
  the chunking it already needs for the 100-URI playlist-add loop.

## Client

Three in-memory stores, loaded once per session:

| Store | Source | Size, roughly |
|---|---|---|
| Library | `/v1/me/tracks`, paged 50 at a time following `next` | 8,030 tracks, 161 requests |
| Genre map | `/v1/artists`, 50 unique artist IDs per call | 2,000–3,000 artists, 40–60 requests |
| Tag map | `GET /api/track-tags`, one call | ~350 KB |

No network call happens when a filter changes.

### Indexes — what makes "instant" true

"Instant" is the single property approach B was chosen for, so the structures
that deliver it are part of the design, not an implementation detail. Built once
on load, maintained on every write:

| Index | Why |
|---|---|
| `tagId → Set<trackId>` | The API returns `{trackId: [tagIds]}`, which is the wrong direction for the primary operation. Retrieve mode intersects *tags*; served as delivered, every intersection is a full scan of 8,030 entries. **Invert it on arrival.** |
| `genre → Set<trackId>` | Genre is otherwise a two-hop join — track → artistIds → genres → test — re-run across the library on every change. Materialise it once the artist map lands and genre becomes real set algebra. |
| `artist / album / year / addedAt bucket → Set<trackId>` | Same reason, cheaper. |

Filtering is then intersection and union over `Set`s, which is the only version
of this that is actually instant.

**Measured, 2026-12-05**, on synthetic data at full scale — 8,030 tracks, 2,500
artists, 30 tags, 24,000 distinct tag pairs:

| | |
|---|---|
| All four indexes built | 14 ms |
| 2-tag intersection | 0.1 ms |
| 3 tags + genre + year, full refilter | < 0.1 ms |
| Total persisted | 2.33 MB |

Against a budget of 250 ms for the build and one animation frame per filter.
Approach B is confirmed on the property it was chosen for. For the record, the
inverted index beat a naive scan of the un-inverted map 0.1 ms to 2.8 ms — the
right structure, but the naive version would not actually have been noticeable
at this scale.

### Genre strings are too fragmented to intersect directly

The same measurement surfaced a design problem the timings distract from. Two
tags intersected to 86 tracks, three tags to 12, and **two tags plus one genre
to a single track** — and that is with a far denser tag set than manual tagging
would produce.

Random synthetic tags are a pessimistic floor for the *mood* part, since real
moods correlate. The *genre* part is not pessimism, it is structural: Spotify's
genres are artist-level and heavily fragmented, so "indie folk", "freak folk"
and "chamber folk" are three unrelated strings, each matching a slice of what a
person means by "folk".

**Therefore genre filtering matches a family of strings, not one exact value.**
Selecting "folk" should match every genre string containing it, with the exact
strings visible and individually dismissable. Without this the genre filter will
routinely empty the result set, which is precisely the interaction the whole
tool exists to serve.

**The track list must be virtualised.** Mounting thousands of rows, each
carrying a selection control, costs far more than the filtering the approach was
chosen to optimise — the perceived latency would come from rendering, not
querying, and the whole argument for B would be wasted. Define select-all as an
operation over the filtered **ID set**, never over mounted rows.

### Projection

**Do not keep raw track objects.** A Spotify track object carries the full album,
every artist, three image variants and a deprecated `available_markets` array
that alone can run to hundreds of entries — call it 4–6 KB each, so 30–50 MB
across the library. Project each one on arrival down to what the UI and the
filters actually need:

```
{ id, name, artistIds[], artistNames[], albumName, year, durationMs, addedAt, popularity }
```

That lands near 300 bytes a track, so roughly 2.5 MB for the whole library —
comfortable in memory and small enough to persist.

### Cold start

161 requests is tens of seconds in the best case and worse under the rolling
30-second rate limit. Paying that on every page load would make the tool
unpleasant enough to abandon, so the library and genre map are **persisted
locally and refreshed incrementally.**

**Where:** IndexedDB, holding the projected library *and* the genre map. Not
`sessionStorage` — the deciding reasons are that the right lifetime is across
sessions, and that writing megabytes through a synchronous `JSON.stringify` would
block the main thread. (An earlier draft justified this by the ~5 MB
`sessionStorage` ceiling, which is wrong: 2.5 MB of library plus the genre map
fits under it. The conclusion stands; that reason did not.) This is public
catalog data with none of the XSS sensitivity that put the *tokens* in
`sessionStorage` — those stay exactly where the revival plan put them.

**Sync state is a first-class record**, stored beside the cache:

```
{ total, nextOffset, complete: boolean, syncedAt }
```

Everything below depends on it, because the obvious delta scheme is unsafe
without it.

- **Resume, don't restart.** 161 sequential requests against a rolling rate
  limit and a 3600-second token *will* be interrupted — a closed tab, a sleeping
  laptop, a 429 backoff. An interrupted load resumes from `nextOffset`.
- **Delta mode only when `complete` is true.** This is the critical guard. The
  naive rule "page from the top, stop at the first known track" is correct only
  if the cache is a complete prefix of the library. If session one stored the
  newest 2,000 tracks and stopped, session two's delta hits a known track at
  item 0, stops, and declares the library synced — leaving a tool permanently
  convinced you own 2,000 songs, with no error and no symptom beyond songs
  mysteriously not being there.
- **Stop on two conditions, not one:** first known track **and**
  `added_at <= syncedAt`. Newest-saved-first ordering is observed behaviour, not
  contract — `/v1/me/tracks` documents only `market`, `limit` and `offset`, with
  no ordering guarantee. This document already catalogues four Spotify behaviours
  that changed under this app's feet, so if the ordering shifts the second
  condition degrades the refresh into a longer scan rather than a silent
  truncation.
- **Removals are detectable for free.** Every page carries `total`. After any
  refresh, compare it against the cached count; a mismatch proves a removal
  happened and triggers a full reconcile automatically. This is not optional
  housekeeping: a stale cache entry for an un-saved track is **not** harmless.
  Unlike an orphaned `track_tag` row, it is the thing doing the rendering — it
  appears as a liked song that isn't, it is selectable, and under Goal 3 it gets
  written into a real Spotify playlist. The payoff feature would silently emit
  wrong output.
- **First run is still slow**, unavoidably. It needs visible progress against
  `total` and should let tagging start on what has already loaded.

**Measured against the real account, 2026-12-05:** 8,023 tracks over 161 pages
in **76.6 seconds**, median request 449 ms, slowest 1,359 ms, and **zero 429s**.

Two consequences. Sequential paging does not trip the rate limit at this size,
so the `Retry-After` handling is insurance rather than a load-bearing mechanism
— do not build elaborate backoff for a limit that is never reached. And 77
seconds is far past the point where paying it per visit is acceptable, which
settles the cache as mandatory rather than an optimisation. The gap between
77 seconds and the ~1 second a delta refresh costs is the whole justification.

## Bootstrap from existing playlists

**This is what makes the tool work on day one, and it was nearly missed.**

Do the arithmetic the first draft of this document skipped. Starting from zero
tags, the sweep only has leverage on heavy-rotation artists; past the first ten
or so, 8,030 tracks across a few thousand artists means a typical artist filter
returns around three tracks, and "select all" buys almost nothing over tagging
one at a time. A good first sitting produces a few hundred tagged tracks. At
~300 tracks over four tags, a two-tag overlap narrowed by genre returns **three
to six songs** — the payoff feature yields a four-song playlist. Reaching a
result worth listening to needs roughly 2,500 tagged tracks, about four hours of
clicking.

That directly violates this document's own first anti-goal, which was written
before anyone multiplied the numbers out.

The owner's playlists already encode moods — confirmed. They are the private
vocabulary, already applied, already curated by feel, already spanning artists.
So the first-run path is:

1. `GET /v1/me/playlists`, 50 per page.
2. The user ticks the playlists that represent moods.
3. For each, `GET /v1/playlists/{id}/tracks` with
   `fields=items(track(id)),next` so the payload stays tiny.
4. Each ticked playlist becomes a tag; every member track becomes a `track_tag`
   row via the existing bulk route.

Imported tags are ordinary tags: editable, prunable, deletable. Recording which
playlist a tag came from is cheap and worth doing, but it confers no special
behaviour.

### Measured against the real account, 2026-12-05

| | |
|---|---|
| Playlists owned | 135 |
| Distinct tracks across them | 5,676 |
| **Of those, in the liked library** | **4,500 — 56.1% of 8,023** |
| Requests to read all 135 | 227, in 61 s |

**Goal 1 holds.** Day one ends with thousands of rows rather than a few hundred.
Three findings from the same data change how the import must work.

**1. Playlist names collide, so the unique constraint will fire on real data.**
The account has two playlists named `dopamine`, plus `老干妈` and `老干妈 v.0`, and
a duplicated long name. Against `UNIQUE (app_user_id, lower(name))` the second
import of a colliding name fails. The import resolves this before writing —
offer merge-into-the-existing-tag or rename, defaulting to merge, since two
playlists with one name are usually one idea split in two. It must never be a
constraint error surfaced to the user.

**2. About twenty of the playlists are machine-generated discovery mixes**, not
the owner's vocabulary — names of the form `<adjective> <genre> <day> <time>`,
and their in-liked ratios expose them: 47/3, 47/1, 44/2, 40/2. Importing them
creates tags composed almost entirely of tracks the owner does not have. The
owner's genuine playlists sit at the other extreme: 362/362, 179/179, 148/148,
456/450.

**Therefore the import screen shows the in-liked count beside the track count
for every playlist**, and defaults the selection to playlists above a high
ratio. It is the single signal that separates a personal playlist from a
generated one, and it is free — the data is already in hand from the same
requests.

**3. 1,176 playlist tracks are not in the library.** Decision (author's call):
**import only the tracks that are in the liked library.** The general rule
elsewhere in this document is that orphaned `track_tag` rows are harmless and
worth keeping — but that covers a handful accumulating over time, not 1,176
created deliberately at once, inflating every tag count against tracks that can
never render. A track later added to the library can be tagged then.

## Screens

**One screen, two modes against the same track list.**

*Assign mode* is the one that gets used first and hardest. A filter bar across
the top — genre, artist, album, release year, date added — narrows the library to
a working subgroup. The track list supports multi-select, including select-all on
the current filter. With a selection made, one action applies a tag to every
selected track, creating the tag inline if the name is new.

Two things the filter set makes necessary, because four of its five facets are
orthogonal to mood and the fifth is nearly redundant with it:

- **Date added is promoted to a first-class ordered axis with shift-click range
  selection**, not just another dropdown. A contiguous run of saved dates is a
  listening session — thirty tracks saved on one evening were saved by one
  person in one mood. It is the only mood-correlated signal in the metadata that
  is actually available, and the first draft listed it as a filter facet without
  noticing what it was.
- **Playlist membership is a filter facet**, available free once the bootstrap
  has run. It is the only axis that discriminates *within* an artist — which is
  precisely where a tag earns its existence, since genre is artist-level and
  every Radiohead track carries the same six.

**Resumability.** Tagging is both a sit-down session and a few minutes at a time,
so assign mode remembers where you were: the active filter, the scroll position
and what has already been swept persist across sessions. Picking it up for five
minutes must not mean re-deciding where to start.

**Recognition.** You cannot preview — Spotify's clips are dead for this app — so
the only inputs to "is this ethereal?" are a title and an artist name, and
recognition collapses deep into an 8,030-track archive. Every row therefore
carries a `spotify:track:<id>` link that hands playback to the desktop client,
turning "I don't recognise this" into about five seconds. It hijacks the current
queue, so it sits behind a modifier-click rather than a plain one.

*Retrieve mode* is the payoff. Selecting mood tags intersects them, with a toggle
between all and any — **defaulting to `any`** until tag density makes `all`
productive, since an empty result is the fastest way to make the feature look
broken. Genre and the other metadata filters stay available, so "lazy sunday
morning ∩ ethereal ∩ folk" is two tags and one genre rather than three tags. One
action turns the current result set into a Spotify playlist.

When an intersection comes back empty, show what each term costs — "drop
*folk* → 22 tracks" — rather than a blank list. The client holds every set, so
this is free.

The mock-up in the revival plan shows single-select rows with one or two chips
each. It needs reworking: tags per track will run higher than that, and
multi-select is the primary interaction rather than an afterthought.

## Sequencing

**The MVP includes the backend.** An earlier draft said "browser-only", which was
misleading: tags have to persist, and persistence is the backend. What stays out
of the MVP is any *third-party* server dependency — no proxy, no enrichment. The
only server involved is the one in `tagify_backend`, serving the seven routes
above.

So the order is: auth and library loading need no server; tag storage does; and
the Java 25 and Spring Boot upgrade still happens before any tag code lands,
against an empty skeleton, which remains the cheapest moment for it.

**First-run order matters more than it looks.** Session one has to end with a
playlist the owner actually plays, or there is no session two. So: run the
playlist bootstrap *first* — tens of requests, seconds — which makes retrieve
mode work before the library has finished loading, and let the 161-page saved
tracks load stream in behind it. This also makes playlist generation among the
earliest things built rather than the last, which is the right order for a tool
whose entire value is its output.

Enrichment — Deezer BPM and preview clips behind a proxy — is a later phase, and
it is the point at which the backend stops being optional for the *frontend* to
function at all. That is a real architectural change and should be taken
deliberately, not slipped in.

### Relationship to the existing plan and tickets

This design supersedes Phases 4, 5 and 6 of the
[revival plan](https://claude.ai/artifact/FYzRvFZM3Ews6TcS7umZCY) and the tickets
derived from them. Phases 0 through 3 stand unchanged and are prerequisites:
credential rotation, the PKCE login skeleton, the Vite migration, and the Java 25
upgrade with the `SpotifyPrincipalFilter` that resolves ownership.

Concretely, against the filed issues:

- **Still valid as written:** FE #2–#18, BE #2–#12 — with one amendment to FE #9,
  which sets the scope string: drop `user-library-modify`.
- **Reshaped:** BE #13–#16 (the API changes shape, and the schema gains the
  composite FK), FE #19–#25 (bulk assign replaces per-track tagging; filtering
  moves client-side).
- **Deleted:** the server-side filter query. Under approach B it does not exist.
- **New, and sequenced early:** the playlist bootstrap import, the IndexedDB
  cache with its sync-state record, and the client-side index structures. None
  of these exist in any filed ticket, and the bootstrap in particular should run
  before the first manual sweep rather than after.

### Scopes

| Scope | Used for |
|---|---|
| `user-read-private`, `user-read-email` | Login, resolving the principal |
| `user-library-read` | Paging saved tracks |
| `playlist-read-private` | **The bootstrap import.** Already in the live scope string |
| `playlist-modify-private` | Playlist generation. **New** |

Two corrections to the current state. `SpotifyConstants.js:6` grants
**`user-library-modify`** — write access to the user's saved songs — and nothing
in this design modifies their library. Drop it. And an earlier draft of this
document justified `playlist-read-private` as needed "for login and library
loading", which was false; it is needed for the bootstrap, and before the
bootstrap existed it was a permission requested with no consumer at all.

Adding `playlist-modify-private` forces a fresh consent screen. That is accepted:
one redirect, paid once, and not requesting write access before any code writes
is exactly what scope trimming is for.

### Tracks that leave the library

Two different orphans, and only one is harmless. Keeping them straight matters,
because an earlier draft conflated them and got the dangerous one backwards.

**An orphaned `track_tag` row** — a tag on a track the user has un-saved — is
harmless. **Decision (author's call, not the owner's): keep these and ignore
them in the UI.** The tag map is keyed by track ID and joined against the loaded
library, so the row never renders. Deleting it would silently destroy tagging
work if a track were un-saved by accident, and the storage cost is nil.

**An orphaned *cache* entry** — a library-cache record for an un-saved track —
is not harmless at all. It is the thing doing the rendering: it appears as a
liked song that isn't one, it is selectable, and it would be written into a
generated playlist. It must be detected and removed, which is what the `total`
comparison in Cold start is for.

## Left to the builder

- Tag name validation: length, case sensitivity on the uniqueness check,
  whether leading/trailing whitespace is trimmed.
- Colour: whether tags get one at all in the MVP, and from a fixed palette or
  free choice.
- How the genre map degrades if `/v1/artists` starts returning empty arrays. It
  works today but is deprecated; the filter should disappear rather than break.
- Pagination UX while the library loads — progress against `total`, and whether
  the list is usable before loading completes.
- Whether `DELETE` with a request body causes friction in the chosen stack. If
  so, `POST /api/tags/:tagId/tracks/remove` is the fallback; a query string is
  not, because a large sweep would overflow the URI length limit.
- Error surfacing: which failures are silent retries and which reach the user.
- How a playlist re-import behaves when the playlist has changed since the first
  import — merge the new tracks, or leave the tag alone once created.
- Which IndexedDB wrapper, if any. The schema is three object stores and a sync
  record; a library may be more ceremony than it is worth.

## Considered and deferred

Recorded so they are not silently lost:

- **Ordering the tagging queue by personal familiarity** rather than by whatever
  the filter returns, using `/v1/me/top/tracks` at `long_term`. The reasoning is
  sound — recognition is the real ceiling once you are deep in an 8,030-track
  archive, and the `popularity` field already in the projection is *global*
  popularity and a poor substitute. Deferred because it needs a further scope
  (`user-top-read`) and a second consent, and the playlist bootstrap addresses
  the same cold-start problem far more directly. Revisit if manual sweeping
  turns out to stall.
- **Approach C** — a server that caches metadata and filters everything. Still
  viable; rejected for single-user simplicity, not because it was unworkable.
