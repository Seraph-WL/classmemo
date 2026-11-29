use classmemo_core::Store;
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::Duration,
};
use tiny_http::{Header, Response, Server};

fn reference_signature(
    method: &str,
    uri: &str,
    headers: &BTreeMap<String, String>,
    secret: &str,
) -> String {
    fn encode(s: &str) -> String {
        s.bytes()
            .map(|b| {
                if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
                    (b as char).to_string()
                } else {
                    format!("%{b:02X}")
                }
            })
            .collect()
    }
    fn mac(key: &[u8], value: &str) -> Vec<u8> {
        let mut h = Hmac::<Sha256>::new_from_slice(key).unwrap();
        h.update(value.as_bytes());
        h.finalize().into_bytes().to_vec()
    }
    let url = url::Url::parse(&format!("http://reference{uri}")).unwrap();
    let mut query: Vec<_> = url
        .query_pairs()
        .map(|(k, v)| format!("{}={}", encode(&k), encode(&v)))
        .collect();
    query.sort();
    let signed = ["host", "x-amz-content-sha256", "x-amz-date"];
    let canonical_headers = signed
        .iter()
        .map(|key| format!("{key}:{}\n", headers[*key].trim()))
        .collect::<String>();
    let canonical = format!(
        "{}\n{}\n{}\n{}\n{}\n{}",
        method,
        url.path(),
        query.join("&"),
        canonical_headers,
        signed.join(";"),
        headers["x-amz-content-sha256"]
    );
    let date = &headers["x-amz-date"];
    let day = &date[..8];
    let scope = format!("{day}/us-east-1/s3/aws4_request");
    let signing = mac(
        &mac(
            &mac(&mac(format!("AWS4{secret}").as_bytes(), day), "us-east-1"),
            "s3",
        ),
        "aws4_request",
    );
    hex::encode(mac(
        &signing,
        &format!(
            "AWS4-HMAC-SHA256\n{date}\n{scope}\n{}",
            hex::encode(Sha256::digest(canonical.as_bytes()))
        ),
    ))
}

#[test]
fn s3_service_checks_signatures_against_aws_published_reference() {
    // AWS S3 Developer Guide, "Example: GET Bucket Lifecycle".
    let headers = BTreeMap::from([
        ("host".into(), "examplebucket.s3.amazonaws.com".into()),
        ("x-amz-date".into(), "20130524T000000Z".into()),
        (
            "x-amz-content-sha256".into(),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855".into(),
        ),
    ]);
    assert_eq!(
        reference_signature(
            "GET",
            "/?lifecycle",
            &headers,
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
        ),
        "fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543"
    );
}

fn call(s: &Store, m: &str, p: Value) -> Value {
    s.dispatch(m, p).unwrap()
}
fn xml(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;")
}
struct StorageServer {
    url: String,
    objects: Arc<Mutex<BTreeMap<String, Vec<u8>>>>,
    stop: Arc<AtomicBool>,
    join: Option<thread::JoinHandle<()>>,
}
impl StorageServer {
    fn start(s3: bool) -> Self {
        let server = Server::http("127.0.0.1:0").unwrap();
        let url = format!("http://{}", server.server_addr());
        let objects = Arc::new(Mutex::new(BTreeMap::<String, Vec<u8>>::new()));
        let files = objects.clone();
        let stop = Arc::new(AtomicBool::new(false));
        let halt = stop.clone();
        let join = thread::spawn(move || {
            while !halt.load(Ordering::Relaxed) {
                let Some(mut req) = server.recv_timeout(Duration::from_millis(30)).unwrap() else {
                    continue;
                };
                let url = url::Url::parse(&format!("http://localhost{}", req.url())).unwrap();
                let path = url.path().to_string();
                let method = req.method().as_str().to_string();
                let mut body = Vec::new();
                req.as_reader().read_to_end(&mut body).unwrap();
                let auth = req
                    .headers()
                    .iter()
                    .find(|h| h.field.equiv("Authorization"))
                    .map(|h| h.value.as_str())
                    .unwrap_or("");
                let authorized = if s3 {
                    let headers: BTreeMap<String, String> = req
                        .headers()
                        .iter()
                        .map(|h| {
                            (
                                h.field.as_str().as_str().to_ascii_lowercase(),
                                h.value.as_str().to_string(),
                            )
                        })
                        .collect();
                    auth.starts_with("AWS4-HMAC-SHA256 Credential=test-access/")
                        && auth.contains("SignedHeaders=host;x-amz-content-sha256;x-amz-date")
                        && headers.get("x-amz-content-sha256")
                            == Some(&hex::encode(Sha256::digest(&body)))
                        && auth.ends_with(&format!(
                            "Signature={}",
                            reference_signature(&method, req.url(), &headers, "test-secret")
                        ))
                } else {
                    auth == "Basic dGVhY2hlcjpwYXNz"
                };
                if !authorized {
                    req.respond(Response::from_string("Unauthorized").with_status_code(401))
                        .unwrap();
                    continue;
                }
                let (status, output) = match method.as_str() {
                    "MKCOL" => (201, Vec::new()),
                    "PUT" => {
                        let mut f = files.lock().unwrap();
                        if f.contains_key(&path) {
                            (412, Vec::new())
                        } else {
                            f.insert(path.clone(), body);
                            (201, Vec::new())
                        }
                    }
                    "PROPFIND" => {
                        let f = files.lock().unwrap();
                        let mut x =
                            String::from("<?xml version=\"1.0\"?><d:multistatus xmlns:d=\"DAV:\">");
                        for key in f
                            .keys()
                            .filter(|k| k.starts_with(&path) && !k[path.len()..].contains('/'))
                        {
                            x.push_str(&format!("<d:response><d:href>{}</d:href><d:propstat><d:prop><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>",xml(key)));
                        }
                        x.push_str("</d:multistatus>");
                        (207, x.into_bytes())
                    }
                    "GET" if s3 && url.query_pairs().any(|(k, _)| k == "list-type") => {
                        let pairs: BTreeMap<_, _> = url.query_pairs().into_owned().collect();
                        let prefix = pairs.get("prefix").cloned().unwrap_or_default();
                        let start: usize = pairs
                            .get("continuation-token")
                            .and_then(|v| v.parse().ok())
                            .unwrap_or(0);
                        let f = files.lock().unwrap();
                        let keys: Vec<_> = f
                            .keys()
                            .filter_map(|k| k.strip_prefix("/bucket/"))
                            .filter(|k| k.starts_with(&prefix))
                            .collect();
                        let end = (start + 2).min(keys.len());
                        let mut x = format!(
                            "<ListBucketResult><IsTruncated>{}</IsTruncated>",
                            end < keys.len()
                        );
                        for key in &keys[start.min(keys.len())..end] {
                            x.push_str(&format!("<Contents><Key>{}</Key></Contents>", xml(key)));
                        }
                        if end < keys.len() {
                            x.push_str(&format!(
                                "<NextContinuationToken>{end}</NextContinuationToken>"
                            ));
                        }
                        x.push_str("</ListBucketResult>");
                        (200, x.into_bytes())
                    }
                    "GET" => {
                        let f = files.lock().unwrap();
                        match f.get(&path) {
                            Some(v) => (200, v.clone()),
                            None => (404, Vec::new()),
                        }
                    }
                    _ => (405, Vec::new()),
                };
                let response = Response::from_data(output)
                    .with_status_code(status)
                    .with_header(
                        Header::from_bytes("Content-Type", "application/octet-stream").unwrap(),
                    );
                let _ = req.respond(response);
            }
        });
        Self {
            url,
            objects,
            stop,
            join: Some(join),
        }
    }
    fn configure(&self, s: &Store, s3: bool, encrypted: bool) {
        call(
            s,
            "sync.configure",
            json!({"config":{"enabled":true,"backend":if s3{"s3"}else{"webdav"},"endpoint":format!("{}/",self.url),"prefix":"teacher","bucket":"bucket","region":"us-east-1","username":"teacher","password":"pass","accessKeyId":"test-access","secretAccessKey":"test-secret","passphrase":if encrypted{"correct horse battery staple"}else{""},"syncAttachments":true}}),
        );
    }
}
impl Drop for StorageServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(t) = self.join.take() {
            t.join().unwrap();
        }
    }
}

fn two_device_roundtrip(s3: bool, encrypted: bool) {
    let remote = StorageServer::start(s3);
    let da = tempfile::tempdir().unwrap();
    let db = tempfile::tempdir().unwrap();
    let a = Store::open(da.path()).unwrap();
    let b = Store::open(db.path()).unwrap();
    remote.configure(&a, s3, encrypted);
    remote.configure(&b, s3, encrypted);
    let original = call(
        &a,
        "entity.put",
        json!({"kind":"class","data":{"name":"Initial class"}}),
    );
    let id = original["id"].clone();
    let f = da.path().join("source.txt");
    std::fs::write(&f, "attachment roundtrip").unwrap();
    let attachment = a.import_attachment(&f).unwrap();
    assert_eq!(call(&a, "sync.run", json!({}))["status"], "idle");
    assert_eq!(call(&b, "sync.run", json!({}))["status"], "idle");
    assert_eq!(
        call(&b, "entity.get", json!({"id":id}))["data"]["name"],
        "Initial class"
    );
    assert_eq!(
        std::fs::read(
            b.resolve_attachment(attachment["id"].as_str().unwrap())
                .unwrap()
        )
        .unwrap(),
        b"attachment roundtrip"
    );
    call(
        &a,
        "entity.put",
        json!({"kind":"class","id":id,"expectedRevision":1,"data":{"name":"Alice revision"}}),
    );
    call(&b, "entity.delete", json!({"id":id,"expectedRevision":1}));
    call(&a, "sync.run", json!({}));
    call(&b, "sync.run", json!({}));
    call(&a, "sync.run", json!({}));
    assert_eq!(
        call(&a, "sync.conflicts", json!({}))
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        call(&b, "sync.conflicts", json!({}))
            .as_array()
            .unwrap()
            .len(),
        1
    );
    call(
        &a,
        "entity.put",
        json!({"kind":"class","id":id,"expectedRevision":2,"data":{"name":"Alice revised while reviewing conflict"}}),
    );
    assert_eq!(
        call(&a, "sync.conflicts", json!({}))[0]["local"]["data"]["name"],
        "Alice revised while reviewing conflict"
    );
    let conflict = call(&a, "sync.conflicts", json!({}))[0].clone();
    call(
        &a,
        "sync.resolve",
        json!({"id":conflict["id"],"choice":"local"}),
    );
    call(&a, "sync.run", json!({}));
    call(&b, "sync.run", json!({}));
    call(&a, "sync.run", json!({}));
    assert_eq!(
        call(&a, "entity.get", json!({"id":id})),
        call(&b, "entity.get", json!({"id":id}))
    );
    assert_eq!(call(&b, "sync.conflicts", json!({})), json!([]));
    assert_eq!(call(&a, "entity.list", json!({}))["total"], 1);
    assert_eq!(call(&a, "sync.status", json!({}))["pending"], 0);
    let status = call(&a, "sync.status", json!({})).to_string();
    assert!(!status.contains("test-secret"));
    assert!(!status.contains("battery staple"));
    assert!(!status.contains("\"password\":\"pass\""));
    if encrypted {
        for bytes in remote.objects.lock().unwrap().values() {
            let text = String::from_utf8_lossy(bytes);
            assert!(!text.contains("Initial class"));
            assert!(!text.contains("attachment roundtrip"));
        }
    }
    call(&a, "entity.delete", json!({"id":id}));
    call(&a, "sync.run", json!({}));
    call(&b, "sync.run", json!({}));
    assert_eq!(call(&b, "entity.list", json!({}))["total"], 0);
}

#[test]
fn webdav_conflicts_tombstones_attachments_and_resolution_converge() {
    two_device_roundtrip(false, false);
}
#[test]
fn s3_pagination_encryption_and_resolution_converge() {
    two_device_roundtrip(true, true);
}

#[test]
fn failed_sync_keeps_offline_changes_pending_then_recovers() {
    let remote = StorageServer::start(false);
    let d = tempfile::tempdir().unwrap();
    let s = Store::open(d.path()).unwrap();
    remote.configure(&s, false, false);
    call(
        &s,
        "entity.put",
        json!({"kind":"class","data":{"name":"offline"}}),
    );
    call(&s, "sync.configure", json!({"config":{"password":"wrong"}}));
    let result = call(&s, "sync.run", json!({}));
    assert_eq!(result["status"], "error");
    assert_eq!(result["pending"], 1);
    call(&s, "sync.configure", json!({"config":{"password":"pass"}}));
    assert_eq!(call(&s, "sync.run", json!({}))["pending"], 0);
}

#[test]
fn wrong_encryption_passphrase_does_not_import_or_discard_local_records() {
    let remote = StorageServer::start(false);
    let da = tempfile::tempdir().unwrap();
    let db = tempfile::tempdir().unwrap();
    let a = Store::open(da.path()).unwrap();
    let b = Store::open(db.path()).unwrap();
    remote.configure(&a, false, true);
    remote.configure(&b, false, true);
    call(
        &a,
        "entity.put",
        json!({"kind":"class","data":{"name":"private class"}}),
    );
    call(&a, "sync.run", json!({}));
    call(
        &b,
        "sync.configure",
        json!({"config":{"passphrase":"wrong key"}}),
    );
    let r = call(&b, "sync.run", json!({}));
    assert_eq!(r["status"], "error");
    assert_eq!(call(&b, "entity.list", json!({}))["total"], 0);
    call(
        &b,
        "sync.configure",
        json!({"config":{"passphrase":"correct horse battery staple"}}),
    );
    assert_eq!(call(&b, "sync.run", json!({}))["status"], "idle");
    assert_eq!(call(&b, "entity.list", json!({}))["total"], 1);
}

#[test]
fn encrypted_workstation_changes_preserve_values_links_attachments_and_deletion() {
    let remote = StorageServer::start(false);
    let da = tempfile::tempdir().unwrap();
    let db = tempfile::tempdir().unwrap();
    let a = Store::open(da.path()).unwrap();
    let b = Store::open(db.path()).unwrap();
    remote.configure(&a, false, true);
    remote.configure(&b, false, true);
    call(&a, "entity.put", json!({"id":"work-class","kind":"class","data":{"name":"三班"}}));
    let image = da.path().join("worksheet.png");
    std::fs::write(&image, b"\x89PNG\r\n\x1a\nfixture").unwrap();
    let attachment = a.import_attachment(&image).unwrap();
    let data = json!({"namespace":"teacher-workbench-v3","collection":"homework","key":"week-1","value":{"title":"听写","unknown":{"marked":[1,true,null]}},"classId":"work-class","attachmentIds":[attachment["id"]]});
    let original = call(&a, "entity.put", json!({"id":"work-sync","kind":"workstation","data":data}));
    assert_eq!(call(&a,"sync.run",json!({}))["status"], "idle");
    assert_eq!(call(&b,"sync.run",json!({}))["status"], "idle");
    assert_eq!(call(&b,"entity.get",json!({"id":"work-sync"})), original);
    assert_eq!(call(&b,"entity.list",json!({"kind":"workstation","classId":"work-class"}))["total"],1);
    assert_eq!(std::fs::read(b.resolve_attachment(attachment["id"].as_str().unwrap()).unwrap()).unwrap(), b"\x89PNG\r\n\x1a\nfixture");
    call(&b,"entity.delete",json!({"id":"work-sync","expectedRevision":1}));
    assert_eq!(call(&b,"sync.run",json!({}))["status"], "idle");
    assert_eq!(call(&a,"sync.run",json!({}))["status"], "idle");
    let deleted = call(&a,"entity.get",json!({"id":"work-sync"}));
    assert_eq!(deleted["data"],data);
    assert_eq!(deleted["revision"],2);
    assert!(deleted["deletedAt"].is_string());
}
