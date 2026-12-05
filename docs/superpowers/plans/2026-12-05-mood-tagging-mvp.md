# Mood Tagging MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let one person tag 8,023 liked songs with private mood labels, intersect those labels to find overlaps, and turn an overlap into a real Spotify playlist.

**Architecture:** The backend is a tag store and nothing else — it holds `(user, track id, tag)` triples and never sees track metadata. The browser holds the whole library, genre map and tag map in IndexedDB, builds inverted indexes on load, and does every filter as a local set intersection. Spotify is the sole source of truth for music data; Postgres is the sole source of truth for tags.

**Tech Stack:** React 19 on Vite (post-migration), IndexedDB, Spring Boot 4.x on Java 25, PostgreSQL 17, Flyway.

**Spec:** `docs/superpowers/specs/2026-12-05-mood-tagging-mvp-design.md`

## Preconditions

This plan starts where the revival plan's Phases 0–3 end. Do not begin until:

- Credentials rotated (FE #2, BE #2) and `http://127.0.0.1:3000/callback` registered (FE #4).
- PKCE login works end to end; `useSpotifyAuth`, `CallbackPage` and `api/spotify.js` exist (FE #8–#16).
- `@testing-library/jest-dom` is installed — **the frontend suite has never run without it** (FE #6).
- Vite migration done, env vars renamed to `VITE_*` (FE #18).
- Backend on Java 25 / Spring Boot 4.x with `./mvnw clean verify` green, and `SpotifyPrincipalFilter` resolving the principal (BE #7, #11, #12).
- **FE #9 amended before it is worked:** the scope string in `SpotifyConstants.js:6` drops `user-library-modify`, which grants write access to the user's saved songs and has no consumer. `playlist-modify-private` is *not* added here — FE #24 adds it immediately before Task 14, which is the first code that writes anything. No task in this plan owns either edit.

## Global Constraints

Exact values from the spec. Every task's requirements implicitly include these.

- Redirect URI is exactly `http://127.0.0.1:3000/callback`. Loopback literal, never `localhost`.
- **No client secret in frontend code or frontend env.** PKCE only.
- Scopes: `user-read-private user-read-email user-library-read playlist-read-private playlist-modify-private`. **Remove `user-library-modify`** — it is in `SpotifyConstants.js:6` today and nothing uses it.
- Saved tracks page at `limit=50`; follow the `next` URL, never hand-increment `offset`.
- Playlist add: maximum **100** URIs per request, in the JSON body as `{"uris":[...]}`, never the query string.
- `trackIds` in any bulk request: maximum **1000**. The client chunks.
- `spotify_track_id` is `varchar(22)` matching `^[A-Za-z0-9]{22}$`.
- **Postgres stores track IDs and nothing else.** No titles, artists, albums or artwork.
- Tag names: `varchar(60)`, unique per user **case-insensitively**.
- Another user's tag returns **404, not 403**.
- Rate limit: honour `Retry-After` on 429. Measured zero 429s at this scale — insurance, not a hot path.
- Backend tests run against local PostgreSQL 17.2 (`tagify_test` database) via `application-test.properties`. Testcontainers is the upgrade path if CI appears; it is not introduced here.
- Two new dev dependencies, both test-only and both unavoidable: `fake-indexeddb` (IndexedDB does not exist in Node, and Tasks 7–8 are untestable without it) and a list virtualisation library for Task 12. No other new tooling — use the project's existing build, test runner and formatter.

## Review Focus

Failure modes the spec implies that no task's happy path exercises. Each has a test pinned to the task that owns the code.

1. **Interrupted first library load.** 161 pages over 77 seconds will be interrupted. If the cache is a partial prefix and delta mode runs anyway, it stops at page 1 and the library is silently truncated forever. — Task 7.
2. **Duplicate playlist names on import.** The real account has two playlists named `dopamine`. Against the case-insensitive unique index the second import fails. A constraint error must never reach the user. — Task 11.
3. **A track removed from the library.** Delta refresh cannot detect removals. A stale cache row renders as a liked song that isn't, and lands in a generated playlist. — Task 7.
4. **A bulk write over the 1000 cap, and a playlist over 100 tracks.** Select-all unfiltered is 8,023 IDs. Both paths must chunk, and the playlist must keep its order. — Tasks 5 and 14.
5. **A tag id belonging to another user in a bulk body.** The composite FK makes the row unrepresentable, but the API must answer 422 rather than surfacing a database error. — Task 5.

---

## File Structure

**Backend** (`michael-li47/tagify_backend`)

| File | Responsibility |
|---|---|
| `src/main/resources/db/migration/V1__init.sql` | Whole schema, verbatim from the spec |
| `domain/AppUser.java`, `domain/Tag.java`, `domain/TrackTag.java` | Entities |
| `repo/TagRepository.java`, `repo/TrackTagRepository.java` | Spring Data interfaces, every query filtered by `app_user_id` |
| `service/TagService.java` | Ownership rules, name uniqueness, bulk set semantics |
| `web/TagController.java` | Tag CRUD |
| `web/TrackTagController.java` | The map and the two bulk routes |
| `web/dto/` | `TagDto`, `CreateTagRequest`, `UpdateTagRequest`, `BulkTrackRequest` |

**Frontend** (`michael-li47/tagify`)

| File | Responsibility |
|---|---|
| `src/cache/db.js` | IndexedDB open, object stores, sync-state record |
| `src/cache/librarySync.js` | Resumable paging, delta refresh, removal detection |
| `src/cache/genreSync.js` | Artist genre fetch and persist |
| `src/indexes/buildIndexes.js` | The four inverted indexes |
| `src/indexes/filter.js` | Set intersection, genre-family expansion |
| `src/api/tagify.js` | Backend client, chunking |
| `src/features/bootstrap/` | Playlist import screen |
| `src/features/assign/` | Filter bar, virtualised multi-select list, bulk tag |
| `src/features/retrieve/` | Tag intersection, cost hints, playlist generation |
| `src/state/sessionPosition.js` | Resumable filter/scroll/sweep position |

---

# Phase 1 — Backend

### Task 1: Schema migration

**Files:**
- Create: `src/main/resources/db/migration/V1__init.sql`
- Modify: `src/main/resources/application.properties` — remove `spring.jpa.hibernate.ddl-auto`, add `spring.flyway.enabled=true`
- Delete: `src/main/java/.../models/User.java` (the `table_1` placeholder)
- Create: `src/test/resources/application-test.properties`
- Test: `src/test/java/.../SchemaConstraintsTest.java`

**Interfaces:**
- Produces: tables `app_user`, `tag`, `track_tag` exactly as in the spec's Physical schema section.

- [ ] **Step 1: Write the failing test**

`SchemaConstraintsTest`, a `@SpringBootTest` against `tagify_test`, asserting each constraint by attempting a violating insert via `JdbcTemplate` and expecting `DataIntegrityViolationException`:

```java
@Test void rejectsTrackIdThatIsNotTwentyTwoChars()
@Test void rejectsDuplicateTagNameDifferingOnlyInCase()      // "Folk" then "folk"
@Test void rejectsTrackTagWhoseUserDoesNotOwnTheTag()        // composite FK
@Test void deletingTagCascadesItsTrackTagRows()
@Test void allowsSameTagNameForDifferentUsers()
```

- [ ] **Step 2: Run to verify it fails**

Run: `./mvnw test -Dtest=SchemaConstraintsTest`
Expected: FAIL — tables do not exist.

- [ ] **Step 3: Write `V1__init.sql`**

Copy the DDL verbatim from the spec's **Physical schema** section, including `DROP TABLE IF EXISTS table_1;`, the `tag_user_id_unique` constraint, the `tag_user_name_unique` functional index on `lower(name)`, the `track_tag_tag_fk` composite foreign key, the `track_tag_id_format` check, and the `track_tag_tag_idx` index. Do not improvise — the composite FK and its matching unique constraint are load-bearing.

- [ ] **Step 4: Run to verify it passes**

Run: `./mvnw test -Dtest=SchemaConstraintsTest`
Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
git add src/main/resources/db/migration src/main/resources/application.properties src/test
git rm src/main/java/com/tagify/backend/models/User.java
git commit -m "feat: real schema via Flyway, replacing the table_1 placeholder"
```

---

### Task 2: Entities and repositories

**Files:**
- Create: `domain/AppUser.java`, `domain/Tag.java`, `domain/TrackTag.java`
- Create: `repo/TagRepository.java`, `repo/TrackTagRepository.java`
- Test: `src/test/java/.../repo/TrackTagRepositoryTest.java`

**Interfaces:**
- Produces:
  - `TagRepository extends JpaRepository<Tag, Long>` with `List<Tag> findByAppUserId(Long)`, `Optional<Tag> findByIdAndAppUserId(Long, Long)`, `boolean existsByAppUserIdAndNameIgnoreCase(Long, String)`
  - `TrackTagRepository extends JpaRepository<TrackTag, Long>` with `List<TrackTag> findByAppUserId(Long)`, `void deleteByAppUserIdAndTagIdAndSpotifyTrackIdIn(Long, Long, Collection<String>)`
  - `int bulkInsertIgnoringConflicts(Long appUserId, Long tagId, Collection<String> trackIds)` — a native `INSERT ... ON CONFLICT DO NOTHING`, because set semantics must be idempotent and JPA has no portable upsert.

- [ ] **Step 1: Write the failing test**

```java
@Test void findByAppUserIdReturnsOnlyThatUsersRows()
@Test void bulkInsertIsIdempotent()            // insert same 3 ids twice -> 3 rows
@Test void bulkInsertReturnsCountOfNewRowsOnly()
@Test void deleteByTagAndTrackIdsRemovesOnlyThoseRows()
```

- [ ] **Step 2: Run to verify it fails**

Run: `./mvnw test -Dtest=TrackTagRepositoryTest`
Expected: FAIL — repositories do not exist.

- [ ] **Step 3: Implement entities and repositories**

Map the composite FK with `@JoinColumns` referencing `app_user_id` and `tag_id` against `tag (app_user_id, id)`, with `insertable=false, updatable=false` on the shared `app_user_id` column to avoid a duplicate-mapping error. **If Hibernate fights the non-primary-key composite reference, do not drop the constraint** — map `tag_id` as a plain column, keep the database FK, and record the deviation in the task's commit message.

- [ ] **Step 4: Run to verify it passes**

Run: `./mvnw test -Dtest=TrackTagRepositoryTest`
Expected: PASS, 4 tests.

- [ ] **Step 5: Commit**

---

### Task 3: Tag CRUD

**Files:**
- Create: `service/TagService.java`, `web/TagController.java`, `web/dto/TagDto.java`, `web/dto/CreateTagRequest.java`, `web/dto/UpdateTagRequest.java`
- Test: `src/test/java/.../web/TagControllerTest.java`

**Interfaces:**
- Consumes: `TagRepository` (Task 2).
- Produces:
  - `TagDto(Long id, String name, String color)` — **no `trackCount`**; the client computes it.
  - `TagService.list(Long userId)`, `create(Long, CreateTagRequest)`, `update(Long, Long tagId, UpdateTagRequest)`, `delete(Long, Long tagId)`.

- [ ] **Step 1: Write the failing test**

```java
@Test void listReturnsOnlyCallersTags()
@Test void createReturns201AndTheTag()
@Test void createReturns409OnDuplicateNameIgnoringCase()
@Test void patchRenamesTag()
@Test void deleteReturns204()
@Test void anotherUsersTagReturns404NotFound()      // not 403
@Test void tagDtoHasNoTrackCountField()
```

- [ ] **Step 2: Run to verify it fails**

Run: `./mvnw test -Dtest=TagControllerTest`
Expected: FAIL — controller does not exist.

- [ ] **Step 3: Implement the four routes**

`GET/POST /api/tags`, `PATCH/DELETE /api/tags/{id}`. The user comes from the security principal; no route accepts a user id. Deletion relies on the database cascade from Task 1 — do not delete `track_tag` rows in service code.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit**

---

### Task 4: The tag map

**Files:**
- Modify: `web/TrackTagController.java` (create)
- Test: `src/test/java/.../web/TrackTagMapTest.java`

**Interfaces:**
- Produces: `GET /api/track-tags` → `{"<spotifyTrackId>": [tagId, ...]}`, every row for the caller in one response.

- [ ] **Step 1: Write the failing test**

```java
@Test void returnsMapKeyedByTrackIdWithTagIdArrays()
@Test void omitsOtherUsersRows()
@Test void returnsEmptyObjectWhenUserHasNoTags()
```

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement**

One `findByAppUserId` then group in memory. 24,000 rows is one query served by `track_tag_unique`, whose leading column is `app_user_id`; add no further index.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit**

---

### Task 5: Bulk assign and unassign

**Files:**
- Modify: `web/TrackTagController.java`, `service/TagService.java`
- Create: `web/dto/BulkTrackRequest.java`
- Test: `src/test/java/.../web/BulkTrackTagTest.java`

**Interfaces:**
- Produces:
  - `POST /api/tags/{tagId}/tracks` body `{"trackIds":[...]}` → 200, adds pairs, existing pairs are no-ops.
  - `DELETE /api/tags/{tagId}/tracks` same body → 200, removes pairs.

- [ ] **Step 1: Write the failing test**

Covers Review Focus 4 and 5:

```java
@Test void addingTheSameTracksTwiceIsIdempotent()
@Test void removingTracksNotPresentSucceedsSilently()
@Test void rejects422WhenTagBelongsToAnotherUser()
@Test void rejects422OnMalformedTrackId()            // "abc", 21 chars, 23 chars
@Test void rejects400WhenTrackIdsExceeds1000()
@Test void rejectsWholeWriteOnOneBadId()             // no partial application
```

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement both routes**

Validate every id against `^[A-Za-z0-9]{22}$` and the list length against 1000 **before** touching the database, so a bad batch never partially applies. Use the Task 2 `bulkInsertIgnoringConflicts`. If `DELETE` with a request body causes friction in Spring Boot 4, fall back to `POST /api/tags/{tagId}/tracks/remove` — **not** a query string, which a 1000-id list would overflow.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit**

---

### Task 6: Two-account isolation

**Files:**
- Test: `src/test/java/.../IsolationTest.java`

**Interfaces:** consumes every route above.

- [ ] **Step 1: Write the failing test**

With two distinct `app_user` rows and tokens resolving to each:

```java
@Test void userBSeesNoneOfUserATags()
@Test void userBGets404ForEachOfUserATagIds()
@Test void userBCannotAttachTracksToUserATag()
@Test void trackTagMapIsDisjointBetweenUsers()
```

- [ ] **Step 2: Run to verify it fails or passes**

If these pass first time, that is the design working — the composite FK and principal-scoped queries were built for exactly this. Keep the test; it is the regression gate.

- [ ] **Step 3: Fix anything that fails**

- [ ] **Step 4: Run `./mvnw clean verify`**

Expected: all green. This is the gate before any frontend work depends on the API.

- [ ] **Step 5: Commit**

---

# Phase 2 — Frontend data layer

### Task 7: Resumable library sync

**Files:**
- Create: `src/cache/db.js`, `src/cache/librarySync.js`
- Test: `src/cache/librarySync.test.js`

**Interfaces:**
- Produces:
  - `openDb(): Promise<IDBDatabase>` — object stores `tracks` (key `id`), `artists` (key `id`), `syncState` (key `"library"`).
  - Sync state record: `{ total, nextOffset, complete, syncedAt }`.
  - `syncLibrary(api, { onProgress }): Promise<{ added, removed, complete }>`
  - `projectTrack(raw)` → `{ id, name, artistIds, artistNames, albumName, year, durationMs, addedAt, popularity }`

- [ ] **Step 1: Write the failing test**

Covers Review Focus 1 and 3. Use a fake paging API and `fake-indexeddb` for the store.

```js
test('projects away album art, markets and the raw artist objects')
test('full load from empty writes all pages and sets complete true')
test('an interrupted load leaves complete false and a usable nextOffset')
test('resuming an incomplete load continues from nextOffset, not from zero')
test('delta mode does NOT run while complete is false')          // the silent-truncation bug
test('delta refresh stops at a known track AND addedAt <= syncedAt')
test('a total lower than the cached count triggers a full reconcile')
test('reconcile removes cache rows for tracks no longer in the library')
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- librarySync`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

The two stop conditions are both required: a known track id **and** `added_at <= syncedAt`. Newest-first ordering is observed behaviour, not a documented guarantee — the second condition is what degrades a reordering into a slow scan instead of silent data loss.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit**

---

### Task 8: Genre map

**Files:**
- Create: `src/cache/genreSync.js`
- Test: `src/cache/genreSync.test.js`

**Interfaces:**
- Consumes: `openDb` (Task 7), `src/api/spotify.js`.
- Produces: `syncGenres(api, artistIds): Promise<Map<string, string[]>>`, persisted to the `artists` store.

- [ ] **Step 1: Write the failing test**

```js
test('batches artist ids 50 per request')
test('persists to the artists store and reads back without refetching')
test('returns an empty genre list rather than throwing when the field is absent')
```

That last one matters: artist `genres` is marked deprecated. It is alive on this app today (6/6 verified) and may stop being so. The filter must disappear, not crash.

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit**

---

### Task 9: Indexes and filtering

**Files:**
- Create: `src/indexes/buildIndexes.js`, `src/indexes/filter.js`
- Test: `src/indexes/filter.test.js`

**Interfaces:**
- Produces:
  - `buildIndexes({ tracks, tagMap, genreMap })` → `{ byTag, byGenre, byArtist, byYear }`, each `Map<key, Set<trackId>>`. **`byTag` is inverted** — the API delivers `trackId → tagIds`, which is the wrong direction for intersecting tags.
  - `expandGenreFamily(genreMap, term)` → `string[]` — every genre string containing `term`.
  - `applyFilter(indexes, { tagIds, match, genres, artistIds, years })` → `Set<trackId>`; `match` is `'any' | 'all'`, **default `'any'`**.

- [ ] **Step 1: Write the failing test**

```js
test('byTag inverts the API shape into tagId -> Set of trackId')
test('match all intersects, match any unions')
test('genre term folk expands to indie folk, freak folk and chamber folk')
test('genre filter matches the family, not the exact string')
test('an empty tag selection returns the whole library, not the empty set')
test('builds all four indexes for 8000 synthetic tracks in under 250ms')
```

That last assertion is the one guarding the whole architecture. Measured at 14 ms on synthetic data at full scale; 250 ms is the budget with generous headroom.

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement**

Intersect smallest-set-first. Genre families exist because Spotify fragments genres at artist level — exact-string matching routinely empties the result set.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit**

---

### Task 10: Backend client

**Files:**
- Create: `src/api/tagify.js`
- Test: `src/api/tagify.test.js`

**Interfaces:**
- Produces: `listTags()`, `createTag(name, color)`, `renameTag(id, patch)`, `deleteTag(id)`, `getTrackTags()`, `addTracksToTag(tagId, trackIds)`, `removeTracksFromTag(tagId, trackIds)`.
- Attaches the same Spotify bearer token as `api/spotify.js`. **Knows nothing about Spotify**; `api/spotify.js` knows nothing about this server.

- [ ] **Step 1: Write the failing test**

```js
test('chunks trackIds into requests of at most 1000')
test('a 1500-id call issues exactly two requests')
test('surfaces 422 as a typed error rather than a rejection with no detail')
test('attaches the bearer token')
```

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit**

---

# Phase 3 — Frontend features

### Task 11: Playlist bootstrap import

**Files:**
- Create: `src/features/bootstrap/importPlaylists.js`, `src/features/bootstrap/ImportScreen.jsx`
- Test: `src/features/bootstrap/importPlaylists.test.js`

**Interfaces:**
- Consumes: `api/spotify.js`, `api/tagify.js` (Task 10), the library set from Task 7.
- Produces:
  - `listImportablePlaylists(api, likedIds)` → `[{ id, name, tracks, inLiked }]`, owned playlists only, sorted by `inLiked` descending.
  - `importPlaylists(selection, { onCollision })` → `{ tagsCreated, rowsCreated, skippedNotInLibrary }`

- [ ] **Step 1: Write the failing test**

Covers Review Focus 2:

```js
test('fetches playlist tracks with fields=items(track(id)),next')
test('reports inLiked per playlist so generated mixes are distinguishable')
test('excludes playlists the user does not own')
test('two playlists named dopamine do not raise a constraint error')
test('a name collision merges into the existing tag by default')
test('imports only tracks present in the liked library')
test('reports skippedNotInLibrary so the count is visible, not silent')
```

The real account has two playlists named `dopamine`, `老干妈` and `老干妈 v.0`, and 1,176 playlist tracks that are not in the library. Both are measured facts, not hypotheticals.

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement**

The screen shows name, track count and **in-liked count** per playlist, defaulting the selection to a high in-liked ratio. About twenty of the account's 135 playlists are machine-generated discovery mixes with ratios like 47/3 — the in-liked column is the only signal that separates them from the owner's own playlists.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit**

---

### Task 12: Assign mode

**Files:**
- Create: `src/features/assign/AssignView.jsx`, `src/features/assign/FilterBar.jsx`, `src/features/assign/TrackList.jsx`
- Create: `src/state/sessionPosition.js`
- Test: `src/features/assign/AssignView.test.jsx`, `src/state/sessionPosition.test.js`

**Interfaces:**
- Consumes: `applyFilter` (Task 9), `addTracksToTag` (Task 10).
- Produces: `sessionPosition.save({ filter, scrollTop, sweptTrackIds })` / `.restore()`, persisted to IndexedDB.

- [ ] **Step 1: Write the failing test**

```js
test('select-all operates on the filtered id set, not on mounted rows')
test('the list virtualises — 8000 tracks mount a bounded number of rows')
test('applying a tag to a selection issues one chunked call, not one per track')
test('date added supports shift-click range selection')
test('playlist membership appears as a filter facet after import')
test('filter, scroll position and swept ids survive a reload')
```

Virtualisation is not polish. Mounting thousands of multi-select rows costs more than the filtering the whole architecture was chosen to optimise.

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement**

Date added is a first-class ordered axis with range selection, not a dropdown — contiguous save-date runs are listening sessions, and it is the only mood-correlated signal the available metadata has. Each row carries a `spotify:track:<id>` link behind a modifier-click; previews are dead for this app, so that link is the only way to answer "what is this song".

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit**

---

### Task 13: Retrieve mode

**Files:**
- Create: `src/features/retrieve/RetrieveView.jsx`, `src/features/retrieve/costHints.js`
- Test: `src/features/retrieve/costHints.test.js`, `src/features/retrieve/RetrieveView.test.jsx`

**Interfaces:**
- Consumes: `applyFilter`, `expandGenreFamily` (Task 9).
- Produces: `costHints(indexes, selection)` → `[{ term, resultIfDropped }]`, sorted by largest gain.

- [ ] **Step 1: Write the failing test**

```js
test('match toggle defaults to any')
test('an empty intersection renders per-term cost hints, not a blank list')
test('cost hint reports the count if a single term were dropped')
test('genre selection matches the family and lists the exact strings matched')
test('an exact genre string can be individually dismissed')
```

Measured: even at 24,000 tag pairs, two tags plus one genre intersected to a single track. Empty and near-empty results are the normal case, not the edge case, and the hints are what keep the feature from looking broken.

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit**

---

### Task 14: Playlist generation

**Files:**
- Create: `src/features/retrieve/createPlaylist.js`
- Test: `src/features/retrieve/createPlaylist.test.js`

**Interfaces:**
- Produces: `createPlaylistFromSelection(api, { name, trackIds, onProgress })` → `{ playlistId, added }`

- [ ] **Step 1: Write the failing test**

Covers Review Focus 4:

```js
test('creates the playlist with public false')
test('maps track ids to spotify:track: uris')
test('sends at most 100 uris per request')
test('250 tracks issue exactly three add requests')
test('batches are sequential, not parallel')
test('order is preserved across batch boundaries')
test('a failed batch reports how many landed, and does not silently truncate')
```

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement**

`POST /v1/me/playlists` with `{name, public: false}`, then add in batches of 100 with `{"uris":[...]}` in the **body**. Sequential — parallel batches are the fastest way to trip a rate limit that sequential paging never reached.

**Confirm the add-items path against the live reference before writing the call.** Spotify has an "Add Items to Playlist" page and a separate `POST /playlists/{id}/tracks` marked `[DEPRECATED]`. Do not trust this plan or memory for that URL.

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Commit**

---

### Task 15: First-run wiring

**Files:**
- Modify: `src/App.jsx`, `src/features/bootstrap/ImportScreen.jsx`
- Test: `src/features/firstRun.test.jsx`

- [ ] **Step 1: Write the failing test**

```js
test('bootstrap import runs before the library load completes')
test('retrieve mode is usable while the library is still streaming in')
test('library load shows progress against total')
test('a returning user with a complete cache skips straight to the library')
```

Session one must end with a playlist worth playing or there is no session two. The import costs tens of requests and seconds; the library costs 161 requests and 77 measured seconds. Import first, library streaming behind it.

- [ ] **Step 2: Run to verify it fails**

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run `npm test` and `npm run build`**

Expected: both green.

- [ ] **Step 5: Commit**

---

## Verification

- [ ] `./mvnw clean verify` green on Java 25.
- [ ] `npm test` and `npm run build` green.
- [ ] Manual: log in, import playlists, confirm roughly 4,500 rows created across the ticked tags.
- [ ] Manual: reload mid-library-load, confirm it resumes rather than restarting or truncating.
- [ ] Manual: intersect two moods and a genre family, generate a playlist, confirm it appears in Spotify with the right tracks in the right order.
- [ ] Manual: un-save a tagged track in Spotify, refresh, confirm it disappears from the list and from new playlists.
