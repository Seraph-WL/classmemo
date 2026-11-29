# ClassMemo data core

This crate owns the local SQLite business database, immutable change history,
attachments, legacy import, backup, and WebDAV/S3 synchronization. A new store
contains no classes, students, records, or demo content.

## Embedding

```rust,ignore
let store = classmemo_core::Store::open(user_data_directory)?;
let result = store.dispatch("entity.list", serde_json::json!({"kind":"student"}))?;
let metadata = store.import_attachment(selected_file.as_path())?;
let verified_file = store.resolve_attachment(metadata["id"].as_str().unwrap())?;
```

`Store` is `Send + Sync`. A mutex and SQLite `IMMEDIATE` transactions serialize
mutations; WAL and `synchronous=FULL` preserve committed offline writes. A mutation
and its outgoing change are one transaction. Network I/O occurs outside the
database mutex. Call blocking operations on the worker's blocking executor.

The public methods are `open`, `dispatch`, `data_dir`, `import_attachment`, and
`resolve_attachment`. Dispatch supports the methods in `docs/protocol.md`:

| Group | Methods |
| --- | --- |
| Workspace | `system.info`, `workspace.summary`, `workspace.demo`, `workspace.importLegacy`, `workspace.backup` |
| Business entities | `entity.list`, `entity.get`, `entity.put`, `entity.delete`, `entity.restore`, `entity.batch` |
| Attachments | `attachments.import`, `attachments.list` |
| Review | `records.confirm` |
| Sync | `sync.status`, `sync.configure`, `sync.run`, `sync.conflicts`, `sync.resolve` |

Unknown methods, malformed fields, invalid entity shapes/references, and revision
conflicts return errors. Error messages never include submitted credentials.
`sync.run` reports transport/decryption failures in the returned status (`error`
and `status: "error"`); the outgoing queue remains durable for the next run.

### Lists and mutations

`entity.list` accepts `kind`, `classId`, `studentId`, `query`, `limit`, `offset`,
`includeDeleted`, and `filters`. Supported filters are `status`, `done`, `date`,
`dateFrom`, `dateTo`, `assessmentId`, `paperId`, and `focused`; unknown filter
fields are rejected. Filtering is parameterized SQL and applies before both
pagination and `total`. Date ranges include both endpoints and use the entity's
`data.date` calendar date. Default limit is 100, maximum 500. Search is a case
folded substring search over entity text, including aliases and imported pinyin;
it supports short Chinese names. Results sort by update time, then stable ID.

`expectedRevision: 0` means create only. Existing entities increment their
revision and receive a fresh UUID change ID on every edit. Deletion produces a
tombstone; restoration creates another change. Updating an entity's kind or
editing a deleted entity is rejected. `entity.batch` accepts up to 10,000
`entity.put/delete/restore` operations and at most 7 MiB of UTF-8 serialized
parameters. Its serialized result also must fit within 7 MiB; this is checked
inside the transaction before commit because result metadata expands the input.
It rolls back all writes and outgoing changes on any error, including a revision
conflict in the last operation. The worker retains its 8 MiB RPC frame limit;
importers must check both input limits before submitting.

The `workstation` kind stores individual upstream workbench entries as
`{namespace:'teacher-workbench-v3', collection, key, value, classId?, studentId?, attachmentIds?}`.
`collection` and `key` are nonempty strings bounded to 128 and 512 UTF-8 bytes;
`value` is any JSON value, including null, within the usual 2 MiB entity and
32-level nesting limits. Unknown envelope fields, credentials, local file paths,
and configuration entries named as credentials or paths are rejected. Class and
student links, revision checks, deletion, restoration, immutable changes and
encrypted synchronization use the same implementation as standard entities.
The mobile repository accepts and preserves this kind under the same rules.

`records.confirm` accepts 1–500 observations and creates their events and
follow-ups together with the record's confirmed state. The original text and
attachment references remain intact. Reconfirming an already confirmed record
returns an error, preventing duplicate events after double submissions.

## Local files and backups

The business database is `classmemo.sqlite`. Attachments are copied to
`attachments/<sha256>`, while the database records the stable attachment ID,
display name, MIME type, size, hash, and creation time. Every import, download,
and resolved file read checks the SHA-256 digest. The supported attachment size
is 256 MiB. Caller-selected source files can be removed after a successful import.

Only explicit `workspace.demo` creates examples. `workspace.demo({remove:true})`
tombstones the IDs recorded as demo entities, preserving unrelated user data.

`workspace.backup({path?})` creates a **new directory**, never overwriting an
existing path. It contains a consistent SQLite snapshot, verified attachment
bytes, and `backup.json`. The backup excludes `private/`, managed model weights,
and capture working files. It removes the local device identity, resets outgoing
delivery flags, and starts with sync disabled when opened as a new store. To
restore, select this directory as the data directory while no process is using
it. Credentials must be configured again. Backup fails with a concrete error if
a referenced attachment is missing or damaged; a partial destination is removed.

Sync credentials and the optional passphrase live only in `private/sync.json`,
outside business tables. On Unix, private directories use mode `0700` and files
use `0600`. This is local file protection, not an OS keychain integration.

## Legacy SQLite import

The original database is opened with SQLite's read-only flag. SQLite's online
backup API first makes a consistent local snapshot in `legacy-backups/`;
all mapping reads then use that snapshot. No old database or configuration file
is altered. The importer understands the original Tauri v1/v2 schema:

| Legacy data | New representation |
| --- | --- |
| `classes` | `class` entities, including archived state and notes |
| `students`, `student_classes` | One global `student` with every class membership |
| `aliases` | `student.data.aliases`, with alias IDs/kinds retained in `legacyAliases` |
| Summary columns | `summary` and `summaryAt` |
| `raw_records` | `record`, preserving `raw_text` exactly as `data.text` |
| `events` | `event` with remapped record/student/class IDs and candidate names |
| `todos` | `todo` with remapped event/student/class IDs, done state, and due date |
| `candidates` | `record.data.legacyCandidates`, preserving stable ID, name, status, class and linked student |

Old status/source/creation metadata is retained in `legacyStatus`,
`legacySource`, `legacyAsrEngine`, and `legacyCreatedAt`. Candidates remain
unconfirmed evidence and are never silently converted into students. Old
`discarded` records become editable drafts with the original status retained.

Stable UUID-v5 IDs derive from the identified source, table, and old primary key.
The local import ledger recognizes the same source path and identical snapshots
copied to another path. Re-import skips previously imported rows rather than
overwriting later teacher edits; newly added legacy rows are imported. Legacy
databases have no global source UUID, so separately edited copies first imported
at different paths may be treated as different sources.

Referenced audio is copied only if it exists under the selected database's
directory after canonicalization. Missing files and references outside that
directory produce warnings and preserve the raw text and audio filename. This
prevents a selected database from causing arbitrary embedded file paths to be
read. The teacher can import another audio file explicitly through the file picker.

## Sync interoperability specification (desktop and React Native)

All clients use the format below. Business timestamps are RFC 3339 UTC strings;
calendar dates are `YYYY-MM-DD`. IDs are 1–128 ASCII letters/digits, `-`, or `_`;
new IDs use UUIDs. JSON is UTF-8. No SQLite file, absolute file path, model weight,
provider secret, or sync credential is uploaded.

### Remote object layout

Paths below are relative to the configured prefix, without a leading slash.

| Relative key | Decoded bytes |
| --- | --- |
| `manifest.json` | `{"protocol":"classmemo-sync","schemaVersion":1,"format":"immutable-changes"}` |
| `changes/<changeId>.json` | One UTF-8 `SyncChange` JSON document |
| `attachments/<attachmentId>.json` | One UTF-8 `Attachment` JSON document |
| `blobs/<sha256>.bin` | Original attachment bytes |

**Every object, including `.bin` files and the manifest, is stored as a JSON
envelope**, as described below. Objects are immutable. Writers send
`If-None-Match: *`; a 409/412 result triggers a read/decode/content comparison,
never an overwrite. JSON payload comparisons ignore object property order.

Before any business upload, clients create or verify the manifest. The manifest
also checks encryption configuration and passphrase correctness. Changing the
encryption mode or passphrase for an existing namespace is not an in-place
rotation operation: configure a new empty prefix and upload the existing history
there. Retain the old namespace until all devices have moved. The core resets
delivery flags when backend/endpoint/bucket/prefix changes.

### Unencrypted envelope

```json
{
  "schemaVersion": 1,
  "encoding": "base64",
  "encryption": "none",
  "sha256": "lowercase SHA-256 hex of the original decoded bytes",
  "payload": "RFC 4648 standard padded base64 of those bytes"
}
```

Hash the original payload bytes, not a JSON document that has been parsed and
serialized again. This permits independent JSON serializers on mobile and Rust.

### Encrypted envelope

```json
{
  "schemaVersion": 1,
  "encoding": "base64",
  "encryption": "aes-256-gcm",
  "kdf": "pbkdf2-sha256",
  "iterations": 210000,
  "salt": "base64 of 16 random bytes",
  "nonce": "base64 of 12 fresh random bytes",
  "sha256": "lowercase SHA-256 hex of the original plaintext bytes",
  "payload": "base64 of ciphertext followed by the 16-byte GCM authentication tag"
}
```

Derive a 32-byte AES key with PBKDF2-HMAC-SHA256, the exact UTF-8 passphrase
bytes, the decoded salt, and exactly 210,000 iterations. Do **not** normalize the
passphrase. Use AES-256-GCM with the decoded 12-byte nonce and associated data
equal to the UTF-8 bytes of:

```text
classmemo-sync-v1:<relative-key>
```

For example, the manifest's associated data is
`classmemo-sync-v1:manifest.json`. Prefix, endpoint, and bucket are not part of
the associated data. A salt/derived key is reused within one upload session;
each object must receive a fresh cryptographically random nonce. Decode keys
may be cached by salt for the duration of the same passphrase session; this
implementation keeps at most 256 cached salts. A changed nonce must never
reuse an AES key/nonce pair. Decryption authenticates the path and payload,
then checks the plaintext SHA-256 digest. Unsupported KDF parameters, invalid
salt/nonce lengths, bad tags, and incorrect hashes are errors.

Object IDs, object counts, sizes, and content hashes remain visible to the
storage provider. The encryption mode protects payload contents. There is no
server-side password recovery; retain the passphrase to read the remote history.

### Change graph and conflicts

```json
{
  "schemaVersion": 1,
  "changeId": "a-new-uuid",
  "deviceId": "persistent-per-installation-uuid",
  "baseChangeId": "the-previous-change-id-or-null",
  "resolvedChangeIds": ["an-additional-concurrent-parent-if-resolving"],
  "entity": {
    "id": "stable-entity-id",
    "kind": "class",
    "data": {"name": "三年级一班"},
    "revision": 3,
    "updatedAt": "2026-11-29T12:00:00.000Z",
    "changeId": "a-new-uuid",
    "deviceId": "persistent-per-installation-uuid"
  }
}
```

`baseChangeId` and `resolvedChangeIds` may be absent when empty. A creation has
revision 1 and no parent. Every child has a greater revision than each parent,
and all parents refer to the same entity and kind. The top-level identity must
match the enclosed entity identity. Deletions add `entity.deletedAt`; they
retain the complete entity data as tombstones. Restoration is a descendant with
no `deletedAt` value.

A receiver first validates and stores all fetched changes in one transaction,
then computes the maximal graph heads for each affected entity. Known change
IDs replay idempotently. Missing parents cause a retryable incomplete-history
error. Parent checks also prevent cycles. An ancestor never replaces a
descendant. If several concurrent heads remain, the receiver retains its
current head when possible and exposes the other heads as `SyncConflict`s.
It must not choose a winner by wall clock time. With no current head, a stable
change-ID ordering provides a displayed head while preserving every conflict.

`sync.resolve({id,choice:'local'|'remote',data?})` creates a new change with the
current local head as `baseChangeId` and the selected remote head in
`resolvedChangeIds`. Its revision is one greater than the maximum parent
revision. Optional `data` is a reviewed replacement object; supplying it
restores a live entity. Other unresolved concurrent heads remain conflicts.
Both parent branches are now ancestors of the resolution, so every device can
converge after receiving it. Concurrent resolutions may themselves require a
new review. Editing the displayed local version updates the conflict review's
local snapshot immediately.

### Backends and credentials

WebDAV uses Basic authentication, `MKCOL`, `PROPFIND` with `Depth: 1`, GET, and
conditional PUT. The configured endpoint is an existing DAV collection; the
core creates the configured prefix and its three subcollections. It parses DAV
XML using local element names, rejects cross-origin hrefs, and compares listed
change IDs before downloading unknown objects. A DAV server must support a
complete depth-one listing for a collection.

S3 uses path-style URLs, AWS Signature Version 4, `ListObjectsV2` continuation
tokens, GET, and conditional PUT. The configured endpoint is the API root and
`bucket` is a separate field. Default region is `us-east-1`. The signing payload
is the SHA-256 hash of the complete envelope body. The canonical signed headers
are `host;x-amz-content-sha256;x-amz-date`. This version supports access key and
secret key credentials, not temporary-session security tokens. Bucket creation
is not attempted.

Both backends require HTTPS except localhost test endpoints. Redirects are
disabled so credentials cannot be forwarded to an unexpected destination.
Connection timeout is 10 seconds; a request timeout is 45 seconds. Failures
retain unsent changes and verified local data. Scheduling automatic retry is
the host application's responsibility; calling `sync.run` again is safe.

`sync.configure` merges supplied fields. Omitted or null secret fields retain
their value. An explicitly empty secret clears it; additive `clearCredentials`
and `clearPassphrase` flags are also supported inside `config`. Returned config
omits all password/access-key/passphrase values and exposes `hasCredential` and
`hasPassphrase`. Provider profiles and their credentials are a separate local
AI subsystem and never enter the business change log.

### Verification and current limits

Run `cargo test -p classmemo-core --no-fail-fast`. Tests use temporary SQLite
databases and an actual local HTTP storage service. They cover read-only repeated
migration, backups without secrets, revision races, transaction rollback,
confirmation without duplicate events, tombstone restoration, attachment
integrity, server-side list filtering, WebDAV two-device conflicts, paginated S3,
encrypted transfers, wrong passphrases, and interrupted/unauthorized sync retry.
The S3 service validates request signatures and payload digests; its signer is
checked against AWS's published GET Bucket Lifecycle test vector.

Remote payloads are currently buffered per object, so very large attachments
need memory in addition to disk space. There is no history garbage collection,
multipart S3 upload, automatic encryption-key rotation, or background scheduler
inside this crate. Configured real customer WebDAV/S3 services and device-native
mobile storage still require their own integration acceptance.

Protocol references: [WebDAV RFC 4918](https://www.rfc-editor.org/rfc/rfc4918.html)
and [AWS S3 Signature Version 4](https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sig-v4-header-based-auth.html).
