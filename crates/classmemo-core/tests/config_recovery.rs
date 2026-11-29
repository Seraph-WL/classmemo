use classmemo_core::Store;
use serde_json::json;

#[test]
fn damaged_sync_configuration_does_not_block_offline_work_and_original_is_retained() {
    let directory = tempfile::tempdir().unwrap();
    let data = directory.path();
    {
        let store = Store::open(data).unwrap();
        store
            .dispatch(
                "entity.put",
                json!({"id":"local-class","kind":"class","data":{"name":"本地班级"}}),
            )
            .unwrap();
    }
    let broken = b"{\"enabled\":true,\"password\":\"private-value\", BROKEN";
    let path = data.join("private/sync.json");
    std::fs::write(&path, broken).unwrap();

    let store =
        Store::open(data).expect("damaged optional sync config must not disable local data");
    let status = store.dispatch("sync.status", json!({})).unwrap();
    assert_eq!(status["enabled"], false);
    assert_eq!(status["status"], "error");
    assert!(status["error"].as_str().unwrap().contains("configuration"));
    assert!(!status.to_string().contains("private-value"));
    assert_eq!(std::fs::read(&path).unwrap(), broken);
    assert_eq!(
        store
            .dispatch("entity.get", json!({"id":"local-class"}))
            .unwrap()["data"]["name"],
        "本地班级"
    );
    store
        .dispatch(
            "entity.put",
            json!({"id":"new-local-class","kind":"class","data":{"name":"仍可离线编辑"}}),
        )
        .unwrap();

    // An explicit settings save can replace the bad file, but must preserve a
    // private recovery copy of the original bytes before doing so.
    store
        .dispatch("sync.configure", json!({"config":{"enabled":false}}))
        .unwrap();
    let copies = std::fs::read_dir(data.join("private"))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| {
            path.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("sync-damaged-")
        })
        .collect::<Vec<_>>();
    assert_eq!(copies.len(), 1);
    assert_eq!(std::fs::read(&copies[0]).unwrap(), broken);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(&copies[0]).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
    drop(store);
    let store = Store::open(data).unwrap();
    assert_eq!(
        store.dispatch("sync.status", json!({})).unwrap()["status"],
        "idle"
    );
    assert!(store
        .dispatch("entity.get", json!({"id":"new-local-class"}))
        .unwrap()
        .is_object());
}

#[test]
fn semantically_invalid_sync_configuration_is_disabled_without_exposing_secrets() {
    let directory = tempfile::tempdir().unwrap();
    let store = Store::open(directory.path()).unwrap();
    drop(store);
    std::fs::write(
        directory.path().join("private/sync.json"),
        br#"{"enabled":true,"backend":"not-supported","password":"private-value"}"#,
    )
    .unwrap();
    let store =
        Store::open(directory.path()).expect("invalid remote settings must remain optional");
    let status = store.dispatch("sync.status", json!({})).unwrap();
    assert_eq!(status["enabled"], false);
    assert_eq!(status["status"], "error");
    assert!(!status.to_string().contains("private-value"));
}
