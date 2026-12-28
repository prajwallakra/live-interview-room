# Timestamped private notes architecture

## Integration

Use the existing Express application, MongoDB connection, Mongoose, Zod and JWT middleware. No new infrastructure, dependencies, environment variables or Socket.IO events are needed.

- The module under `backend/src/modules/private-notes/` contains `models/private-note.model.ts`, `validators/private-note.validation.ts`, `services/private-note.service.ts`, `controllers/private-note.controller.ts` and `routes/private-note.routes.ts`. Keep HTTP parsing and response mapping in the controller, ownership and conditional writes in the service.
- Mount the child router at `/:id/notes` inside `interview-management/routes/interview.routes.ts` after the existing `router.use(requireAuth)`. Use `Router({ mergeParams: true })` so the child receives `id`. The existing exact `/:id` routes do not match the extra path segment.
- Keep notes out of the Interview model, management DTOs, candidate admission, room snapshots, workspace events, Yjs and replay. A separate collection prevents ordinary interview projections from accidentally including them.

## Storage

Use a `PrivateNote` model in `private_notes` with Mongoose timestamps.

| Field | Constraint |
| --- | --- |
| `interviewId` | Required immutable Interview ObjectId from the authorized parent. Unique ascending index. |
| `interviewerId` | Required immutable User ObjectId derived from the verified owner. |
| `content` | Legacy plain text until the first successful mutation. |
| `entries` | Ordered embedded notes with immutable capture metadata. Empty text is valid. |
| `deletedRequestIds` | Server-only UUIDs retired atomically on deletion. No deleted text. |
| `createdAt`, `updatedAt` | Server-managed dates. Return as ISO 8601 strings. |

Use the built-in `_id` and `__v` for conditional writes. No separate revision field is required. Ensure the schema permits an empty string, since Mongoose's default required string validator rejects it. Enforce the bound in both Zod and the model. Verify the unique index exists in Atlas before enabling writes, especially if automatic index creation is disabled. A second owner index is unnecessary for single-interview lookups.

### Entry schema

| Stored field | Semantics |
| --- | --- |
| `_id` | Stable ObjectId exposed as `id` |
| `requestId` | Normalized creation UUID. Internal only, absent on legacy entries |
| `content` | Plain text with whitespace preserved |
| `phase` | Immutable `live`, `ended` or `legacy` |
| `remainingMs` | Immutable milliseconds remaining at live capture, otherwise null |
| `createdAt`, `updatedAt` | Server-managed dates exposed as ISO strings. Edits change only text and modification time |

## Migration, capture and request retention

The append service uses the same owner scope, unique interview index and document revision. A new document requires the absence precondition. Existing documents require their exact ID and revision. The first successful timeline mutation atomically converts legacy content into an entry using the document ID and both original dates. Reading the legacy projection alone does not write anything. Appending preserves the original text and timestamps, even for an empty legacy string. Editing the legacy entry intentionally updates its content and modification date. Deleting it removes that entry. Conversion unsets the old top-level field in the same version-checked write. No bulk migration or invented timer sample is required. Old whole-document PUT and DELETE requests return 405 for all timelines.

- Array order records successful server creation order. Never sort by ascending remaining time. Each entry has its own ObjectId, content, created and updated dates, immutable phase and remaining milliseconds. Legacy and post-interview entries use null remaining time.
- Live capture uses Feature 5’s MongoDB-aligned clock at server acceptance. After refreshing the clock as needed, the service rechecks owner and live status and computes the deadline from `startedAt + durationMinutes × 60,000`. Only a running clock supplies `createdAt` and remaining milliseconds rounded up. The request cannot supply timestamps. An interview ending during the refresh causes a retryable failure. An already ended interview uses the server creation date and no countdown value. Uncertain, unavailable or overdue live sessions return a retryable service error without a write. Clients must keep the draft on 503 and check lifecycle before retrying.
- Each entry allows 10,000 UTF-16 code units. Each interview allows 200 entries and 200,000 total UTF-16 code units, including migrated text. Check both bounds against the same revision used for the write. This bounds both metadata and text well below the MongoDB document limit.
- A UUID identifies one creation attempt within an interview. Replaying the same request returns the existing entry ID without advancing the revision. Different content under that UUID conflicts. Creation races use the unique index and conditional append. Deletion removes the entry and records its UUID in the same conditional write. Even the last deletion retains the document and version.
- Up to 10,000 successful UUID-based creations per interview are allowed over its lifetime, counting both active entries and retired IDs. At capacity, new creations fail with 413 while reads, edits and deletes continue. There is no TTL or rolling eviction. Keep the IDs through interview end and soft deletion. Remove them only with permanent disposal of the timeline after its parent can no longer accept requests. No automatic purge is introduced.
- A stale request for a different entry fails without replacing the array. The UI keeps [drafts by entry ID](design.md#creation-and-editing) while reconciling a new revision.

## Authorization and privacy

1. Require a verified Bearer JWT on all four methods. Use only `req.authUserId`. Guest credentials, invitation tokens and client-supplied owner IDs never authorize requests.
2. Validate the path ObjectId using interview management conventions. Query Interview by ID, owner and absent `deletedAt`, projecting ID, status, start time and duration. Return the same 404 for malformed IDs, missing, deleted and foreign interviews. Only after ownership succeeds, reject states other than `live` and `ended` with 409.
3. Include both IDs in every note query, update and delete. Create only from trusted IDs and validated content. Never spread request data into a database filter or update. Check the parent again on every retry.
4. Send `Cache-Control: private, no-store` on notes responses. Return allowlisted fields only. Never log bodies, content, credentials or raw validation/database errors. Keep content out of URLs, analytics, browser persistence and HTML injection APIs.

Interview deletion currently soft-deletes the parent. The application retains a note behind the deleted-parent access check. An already authorized in-flight write may finish during soft deletion because the collections are separate. Subsequent access is denied. Explicit entry deletion removes that text, preserving the timeline and retired UUIDs. The parent check and note mutation are separate database operations. A lifecycle change after the final check can overlap an already authorized write.

## HTTP contract

Base path `/api/interviews/:id/notes`. Every success returns `{ success: true, data: { entries, version } }`. Each entry exposes only `id`, `content`, `phase`, `remainingMs`, `createdAt` and `updatedAt`. The version is the quoted document ID and revision mirrored in a strong ETag. Use the returned tag verbatim, including quotes.

| Method | Request | Result |
| --- | --- | --- |
| GET | No body | 200. A missing document has an empty array, null version and no ETag. |
| POST | Strict JSON `{ "content": "text", "requestId": "<UUID>" }`. Use `If-None-Match: *` only for a null version, otherwise `If-Match` with the current tag. | 201 on append. An identical retry for an existing entry returns 200 and the current timeline without a write, even with the original precondition. Location identifies the entry. |
| PUT `/:noteId` | Current `If-Match` and only `{ "content": "text" }` | 200. Preserves capture, ID, order and creation time. |
| DELETE `/:noteId` | Current `If-Match`, no body | 200. Use the returned version even if the timeline is now empty. |

The first insert relies on the unique index. A duplicate-key race re-reads the owner-scoped document to distinguish an identical retry from a competing creation. Later writes atomically match both trusted IDs, document ID and `__v`, then increment `__v` once. No stale mutation upserts a missing entry. Repeating DELETE with the old version returns 412. Reconcile with GET and check that the ID is absent.

All responses are private and non-cacheable. Failures return `{ success: false, message }`. Invalid bodies or headers return 400, missing write conditions 428, stale revisions or retired IDs 412, and size or creation limits 413. A 503 with the CORS-exposed `Retry-After: 2` indicates that live capture was unsafe. Retain the draft and its UUID. A request accepted after the interview ends receives phase `ended`, so check before resubmitting a live draft. Never automatically generate a new UUID after a conflict.

**Rollout** — This contract replaces the single-note response. Release with the matching timeline client. The existing single-note UI cannot save against this API.

## Production index gate

**Required before enabling writes** — `live_interview_room.private_notes` must have `interviewId_1` **UNIQUE and READY**. `PrivateNote.init()` alone cannot prove this when automatic indexing is disabled. The following checks read index metadata only. No production documents or credentials are needed in the repository.

1. In Atlas, select the intended organization, project and production cluster. Open **Data Explorer → live_interview_room → private_notes → Indexes**. Use the regular collection indexes tab. See [Atlas index inspection](https://www.mongodb.com/docs/atlas/atlas-ui/indexes/).
2. Find exactly `interviewId_1` with single ascending key `{ interviewId: 1 }` and the **Unique** property. Check that the build has completed and there is no pending, failed or in-progress build. A compound, sparse, partial or TTL index does not qualify. The default `_id_` is insufficient.
3. For a repeatable check, an operator in an already authorized read-only mongosh session on the same cluster can run the following metadata pipeline on the primary. It requires permission to inspect index statistics. MongoDB [reports the building flag only during a build](https://www.mongodb.com/docs/manual/reference/operator/aggregation/indexstats/), so the projection defaults it to false.

```js
const notes = db.getSiblingDB("live_interview_room").getCollection("private_notes")
notes.aggregate([
  { $indexStats: {} },
  { $match: { name: "interviewId_1" } },
  { $project: {
    _id: 0, name: 1, key: 1,
    unique: { $ifNull: ["$spec.unique", false] },
    building: { $ifNull: ["$building", false] },
    sparse: { $ifNull: ["$spec.sparse", false] },
    partial: { $ifNull: ["$spec.partialFilterExpression", null] },
    ttl: { $ifNull: ["$spec.expireAfterSeconds", null] }
  } }
]).toArray()
```

The disposable MongoDB fixture returned this expected result.

```js
[{
  name: "interviewId_1", key: { interviewId: 1 },
  unique: true, building: false, sparse: false, partial: null, ttl: null
}]
```

Only a matching row with `unique: true` and `building: false` passes the metadata check. This query describes the node serving the request. Check Atlas for cluster-wide build completion. If statistics are unavailable, use the Atlas index details or obtain confirmation from an authorized operator. If the index is missing, wrong, still building or unverifiable, **hold the release**. Any provisioning or data repair requires a separate approved operation. Never run index creation, synchronization or deletion during this check.
