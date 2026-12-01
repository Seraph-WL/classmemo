# Mobile workspace and interoperability

This is the React Native implementation of the shared ClassMemo domain and RPC contract. Production storage is `expo-sqlite`, attachments are files under `Paths.document/classmemo/attachments`, and credentials use `expo-secure-store`. The app starts with an empty workspace. It does not use browser storage or a simulated desktop worker.

## Public interface

```ts
import { openMobileWorkspace } from "./src/data";

const workspace = await openMobileWorkspace();
const result = await workspace.request("entity.list", {
  kind: "record",
  limit: 100,
  offset: 0,
  filters: { status: "pending" },
});
const unsubscribe = workspace.subscribe((event) => {
  /* update the view */
});
const attachment = await workspace.importAttachment(uri, name, mimeType);
const fileUri = await workspace.attachmentUri(attachment.id);
```

`MobileWorkspace` exports `request<T>(method: RpcMethod, params?)`, `subscribe`, `importAttachment`, and `attachmentUri`. `createMobileWorkspace(native)` accepts real platform services so the same repository and protocol code can be exercised using Node SQLite, local files, cryptography, and HTTP servers. Tests do not substitute a fake successful repository.

Errors reject their promise. Background ASR/TTS errors are persisted on `Task` objects and emitted as `task.updated`; raw material remains available. Subscriber exceptions cannot interrupt persistence or task cleanup.

## Persistent data and requests

The SQLite database stores twelve entity kinds, revisions, immutable changes, relationship indexes, tombstones, conflicts, attachment metadata, private provider profiles, local task history, and device metadata. Writes and their change objects commit in one transaction. The native SQLite adapter serializes operations, uses WAL/FULL durability, and applies foreign key configuration to each exclusive transaction connection. HTTP work never holds a database transaction open.

The `workstation` extension preserves individual upstream workbench records with
`namespace:'teacher-workbench-v3'`, bounded `collection` / `key`, arbitrary JSON
`value`, and optional `classId`, `studentId`, `attachmentIds`. Validation matches
Rust, including credential/path rejection, ordinary relationship indexes and
tombstone history. Incoming synchronized values are preserved even when the
mobile UI has no dedicated editor. `entity.batch` accepts at most 10,000 operations
and 7 MiB of serialized parameters. The expanded result is checked against 7 MiB
before commit as well, so every operation and outgoing change commits or none do.

| Request group                                                                         | Behavior                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entity.get/list/put/delete/restore`                                                  | Shared entity shape, optimistic `expectedRevision`, soft deletion and restoration, stable IDs                                                                                                                    |
| `entity.batch`                                                                        | All operations succeed together or roll back with their change objects                                                                                                                                           |
| `entity.list`                                                                         | Search, class/student links, offset pagination, total computed before pagination; `status`, `done`, `focused`, `reviewed`, `date`, inclusive `dateFrom/dateTo`, `assessmentId`, `paperId`, and `deleted` filters |
| `workspace.summary`                                                                   | Counts from actual live entities, pending records, open todos                                                                                                                                                    |
| `records.confirm`                                                                     | Creates reviewed observations and todos, updates the original record in the same transaction, rejects duplicate confirmation                                                                                     |
| `attachments.list/import`                                                             | Metadata or imported copy; UI should normally use the typed `importAttachment` method                                                                                                                            |
| `sync.status/configure/run/conflicts/resolve`                                         | Same remote object protocol and conflict semantics as Rust                                                                                                                                                       |
| `providers.list/save/delete/test/models`                                              | Local profiles, separate secret storage, real service connection/model listing                                                                                                                                   |
| `records.organize`, `questions.recognize`, `assessments.review`, `students.summarize` | Await a real provider response and return drafts for teacher review                                                                                                                                              |
| `audio.import`                                                                        | Save a pending raw record before selecting the ASR provider; return a persistent task with `result.recordId`                                                                                                     |
| `tts.speak/stop`                                                                      | System speech or actual HTTP/native generated audio; stopping also cancels queued/running TTS generation                                                                                                         |
| `tasks.list/cancel`                                                                   | Persistent task status, bounded concurrency, cancellation without late result publication                                                                                                                        |

The native UI owns microphone/camera/document-picker permission and capture. `audio.start/stop` explicitly directs callers to that UI; `audio.status` is not used as a native recorder state source. The UI imports the saved file and passes its attachment ID to `audio.import`. Retrying an existing transcription can pass `recordId` as well as its matching `attachmentId`; it retains teacher edits and updates the transcript field rather than creating another raw record.

Validation rejects impossible dates, invalid references, nonfinite or out-of-range scores, credentials in business entities, and absolute paths in path fields. Entity JSON has the same 2 MiB UTF-8 byte limit as Rust. `figureAttachmentIds` and `summarySources` use identifier-array validation. Restored rows are validated again. Attachment copies are content-addressed SHA-256 objects with a 256 MiB limit; reading and synchronizing an attachment verifies its bytes and size.

Legacy SQLite import, complete workspace backup, and explicit demo dataset management are desktop operations. Their mobile RPC calls return explanatory errors. The phone receives the resulting business entities through synchronization. It does not pretend to create a backup or install a demo dataset.

## Sync format

The authoritative byte-level format is in [the Rust core README](../../../../crates/classmemo-core/README.md). Both clients use:

- `manifest.json` for protocol/schema/encryption validation before uploading data.
- `changes/<changeId>.json` for immutable changes.
- `attachments/<attachmentId>.json` for metadata, and `blobs/<sha256>.bin` for content.
- JSON envelopes around every object, including binary blobs; standard padded base64, SHA-256, and either plaintext or AES-256-GCM.
- PBKDF2-HMAC-SHA256 with 210,000 iterations, 16-byte salt, 32-byte key, independent random 12-byte nonce per object, and ciphertext followed by a 16-byte authentication tag.
- AAD equal to UTF-8 `classmemo-sync-v1:<relative object key>`. Bucket and configured prefix are not part of the AAD.

One encode salt and derived key are reused within a sync session, with fresh nonces. Decoding caches up to 256 keys by salt. Expensive PBKDF2 work yields between slices on the JS thread; AES and random bytes use Expo native crypto. Incorrect passphrases, unexpected encryption mode, path authentication failure, and digest mismatch fail explicitly. Changing encryption or keys requires a new empty remote prefix; no in-place key rotation is implemented.

The change graph uses `baseChangeId` and optional `resolvedChangeIds` as parents. Concurrent heads produce visible conflicts; timestamps do not silently choose a winner. Resolution creates a new change covering both parents, so a resolution transferred in either direction converges. Tombstones are versioned entities. Duplicate change IDs must have identical content. An incomplete or inconsistent incoming graph rolls back the import transaction and can be retried.

WebDAV uses Basic authentication, MKCOL, depth-one PROPFIND, GET and conditional PUT. Known changes are listed/diffed before downloading. S3-compatible storage uses path-style bucket URLs, AWS SigV4, and ListObjectsV2 continuation tokens; immutable uploads use `If-None-Match: *`. A changed remote namespace resets delivery markers so the complete local history is copied. The engine deduplicates concurrent `sync.run` calls; the UI owns foreground/resume scheduling.

Remote sync requires HTTPS except loopback protocol tests. Redirects are not followed with credentials. A 45-second request timeout remains active until the entire response body has been consumed; size limits apply while reading. Uploaded changes are marked delivered only after successful immutable-object verification. Attachment upload/download errors leave local entities and originals intact.

## Provider and model behavior

Cloud and local HTTP configurations remain distinct. Cloud providers require HTTPS and a saved API key. Local providers can use a reachable LAN HTTP server; `127.0.0.1` on a phone refers to that phone. Android cleartext access is enabled through Expo build properties for explicit local model URLs. iOS has a Chinese local-network permission description and `NSAllowsLocalNetworking`; cloud URL validation still enforces HTTPS.

OpenAI-compatible text/vision, multipart ASR, and TTS requests use the user-supplied base URL, model and credentials. Ollama text/vision uses `/api/chat` with `stream:false`, and `/api/tags` for model listing. Anthropic text/vision uses Messages. Doubao text/vision can use its compatible chat API; a Doubao-specific mobile audio streaming protocol is not implemented, and unsupported ASR configurations return an error. Images must be JPEG, PNG, WebP or GIF and at most 20 MiB. Mobile PDF recognition is explicitly deferred to the desktop or prior conversion to images.

Model responses are read with a 120-second timeout, cancellation, and response size limits of 8 MiB for JSON or 256 MiB for generated audio. Tasks have at most two concurrent operations. Interrupted tasks are marked failed on the next launch with their original material retained. Native ASR/TTS has an additional serial engine queue; see [native model setup](../../NATIVE_MODELS.md).

Teacher review boundaries are enforced in code:

- Organization discards model-proposed student IDs. Only an exact candidate name/alias actually present in the original text and unique in the selected class can derive a student ID. Duplicate names remain unresolved candidates.
- Summaries reject missing, empty, malformed, or unknown source IDs. They never invent a list of citations. Evidence contains actual records, events, scores and todos with dates.
- Assessment review rejects references outside the selected paper and invalid suggested scores. It returns `reviewed:false` and actual paper/attachment source IDs without saving a grade.
- Recognition returns validated question drafts with `reviewed:false`. No model response automatically writes a reviewed question, event, grade or student summary.
- Stopping TTS cancels running and queued synthesis and stops native playback; a late HTTP response cannot restart speech.

Provider profiles and model paths are in a private local table, outside the business change log. API keys and sync passwords/access keys/passphrases use device-only SecureStore entries, and public listings return only presence flags. Omitting a secret preserves it; clearing is explicit. Models/weights, local paths, task history and secrets do not enter synchronization objects.

## Build and verification

Dependencies are locked for Expo 58.1.0, React Native 0.88.1 and React 19.3.0. Expo module versions are aligned with the published Expo package's `bundledNativeModules.json`. The mobile package is installed independently from the desktop npm workspace. Metro watches shared source and permits normal nested dependency resolution.

From the repository root, build the real worker required by the interoperability test:

```sh
cargo build -p classmemo-worker
cd apps/mobile
npm ci
npm test
npm run typecheck
npm run export
```

The test command includes native-boundary and UI workflow tests. Actual Node SQLite files test offline reopen, transaction rollback, filters, review confirmation and validation. Real local HTTP servers test provider requests, ASR multipart bytes, streaming-response cancellation, S3 continuation/conditional writes, and WebDAV object transfer. The interoperability test starts the compiled Rust worker and exchanges encrypted entities, attachments, edit/delete conflicts, and a resolution with the mobile engine. AES is independently decrypted with Node crypto; SigV4 is checked against the official AWS lifecycle example.

These tests and JavaScript exports do not replace physical-device validation. A development/native build is required for Sherpa; Expo Go cannot provide that engine. Native compilation, real mobile model inference, long recordings, foreground/background transitions, OS permissions, keychain access while locked, device memory limits, and actual user cloud accounts remain device/service acceptance work. See [NATIVE_MODELS.md](../../NATIVE_MODELS.md) for the precise native SDK and cancellation limits. On-device model download/import convenience UI is not implemented; an accessible unpacked model directory is required.

Primary references: [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/), [Expo SQLite](https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/), [Expo Crypto](https://docs.expo.dev/versions/v58.0.0/sdk/crypto/), [Expo build properties](https://docs.expo.dev/versions/latest/sdk/build-properties/), [Apple local network privacy](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy), [AWS SigV4](https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sig-v4-header-based-auth.html).

手机设置中的「版本与更新」读取安装包的原生版本和构建号。正式上架后，在 Expo 配置中填写对应的 `ios.appStoreUrl`、`android.playStoreUrl` 或国内安卓渠道的 `extra.androidStoreUrl`（腾讯应用宝、小米应用商店），即可从对应构建打开应用详情。开发版由本地重新构建更新。
