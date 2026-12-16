CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE entities(
 id TEXT PRIMARY KEY,kind TEXT NOT NULL,data TEXT NOT NULL CHECK(json_valid(data)),
 revision INTEGER NOT NULL CHECK(revision>0),updated_at TEXT NOT NULL,deleted_at TEXT,
 change_id TEXT NOT NULL,device_id TEXT NOT NULL,search_text TEXT NOT NULL
);
CREATE INDEX entities_kind_updated ON entities(kind,deleted_at,updated_at DESC,id);
CREATE INDEX entities_calendar ON entities(kind,json_extract(data,'$.date'),deleted_at);
CREATE INDEX entities_status ON entities(kind,json_extract(data,'$.status'),deleted_at);
CREATE INDEX entities_done ON entities(kind,json_extract(data,'$.done'),deleted_at);
CREATE TABLE entity_links(entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,relation TEXT NOT NULL,target_id TEXT NOT NULL,PRIMARY KEY(entity_id,relation,target_id));
CREATE INDEX entity_links_target ON entity_links(relation,target_id,entity_id);
CREATE TABLE changes(change_id TEXT PRIMARY KEY,entity_id TEXT NOT NULL,device_id TEXT NOT NULL,base_change_id TEXT,payload TEXT NOT NULL CHECK(json_valid(payload)),uploaded INTEGER NOT NULL DEFAULT 0);
CREATE INDEX changes_entity ON changes(entity_id);
CREATE INDEX changes_pending ON changes(uploaded);
CREATE TABLE conflicts(id TEXT PRIMARY KEY,entity_id TEXT NOT NULL,local_payload TEXT NOT NULL,remote_payload TEXT NOT NULL,remote_change_id TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL);
CREATE TABLE attachments(id TEXT PRIMARY KEY,name TEXT NOT NULL,mime_type TEXT NOT NULL,size INTEGER NOT NULL,sha256 TEXT NOT NULL,created_at TEXT NOT NULL,uploaded INTEGER NOT NULL DEFAULT 0);
CREATE INDEX attachments_hash ON attachments(sha256);
CREATE TABLE demo_entities(entity_id TEXT PRIMARY KEY);
PRAGMA user_version=1;
