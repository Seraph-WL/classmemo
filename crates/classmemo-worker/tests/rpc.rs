use serde_json::{json,Value};
use std::{io::Write,process::{Command,Stdio}};

fn exchange(directory:&std::path::Path,lines:&[String])->Vec<Value>{
    let mut child=Command::new(env!("CARGO_BIN_EXE_classmemo-worker")).env("CLASSMEMO_DATA_DIR",directory).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
    let mut input=child.stdin.take().unwrap();
    for line in lines {writeln!(input,"{line}").unwrap();} drop(input);
    let output=child.wait_with_output().unwrap();assert!(output.status.success(),"{}",String::from_utf8_lossy(&output.stderr));
    String::from_utf8(output.stdout).unwrap().lines().map(|line|serde_json::from_str(line).expect("stdout is protocol only")).collect()
}
fn request(id:&str,method:&str,params:Value)->String{json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}).to_string()}
#[test]
fn invalid_json_is_reported_without_losing_the_next_request(){
    let dir=tempfile::tempdir().unwrap();
    let messages=exchange(dir.path(),&["not JSON".into(),request("next","system.info",json!({}))]);
    assert!(messages.iter().any(|m|m["error"]["code"]==-32700));
    assert!(messages.iter().any(|m|m["id"]=="next"&&m["result"]["version"]=="0.2.0"));
}
#[test]
fn committed_data_survives_worker_restart(){
    let dir=tempfile::tempdir().unwrap();
    let first=exchange(dir.path(),&[request("save","entity.put",json!({"kind":"class","data":{"name":"七年级一班"}}))]);
    let entity=first.iter().find(|m|m["id"]=="save").expect("save response")["result"].clone();
    assert_eq!(entity["data"]["name"],"七年级一班");
    let second=exchange(dir.path(),&[request("list","entity.list",json!({"kind":"class"}))]);
    let result=&second.iter().find(|m|m["id"]=="list").expect("list response")["result"];
    assert_eq!(result["total"],1);assert_eq!(result["items"][0]["id"],entity["id"]);
}
#[test]
fn unsupported_methods_and_bad_params_do_not_crash_the_worker(){
    let dir=tempfile::tempdir().unwrap();
    let messages=exchange(dir.path(),&[request("bad","shell.exec",json!({})),request("params","entity.list",json!([]))]);
    assert!(messages.iter().any(|m|m["id"]=="bad"&&m["error"]["code"]==-32601));
    assert!(messages.iter().any(|m|m["id"]=="params"&&m["error"]["code"]==-32602));
}

#[test]
fn completion_rpc_requires_a_configured_provider_instead_of_an_arbitrary_endpoint() {
    let dir = tempfile::tempdir().unwrap();
    let messages = exchange(dir.path(), &[
        request("complete", "ai.complete", json!({"capability":"text","messages":[{"role":"user","content":"备课建议"}]})),
        request("unsafe", "ai.complete", json!({"capability":"text","baseUrl":"https://untrusted.invalid","apiKey":"private","messages":[{"role":"user","content":"备课建议"}]}))
    ]);
    let missing = &messages.iter().find(|m| m["id"] == "complete").unwrap()["error"];
    assert_ne!(missing["code"], -32601);
    assert!(missing["message"].as_str().unwrap().contains("尚未配置"));
    let unsafe_input = &messages.iter().find(|m| m["id"] == "unsafe").unwrap()["error"];
    assert!(unsafe_input["message"].as_str().unwrap().starts_with("Invalid params:"));
}

#[test]
fn damaged_model_configuration_does_not_block_offline_data() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("private")).unwrap();
    std::fs::write(dir.path().join("private/ai-providers.json"), b"{broken").unwrap();
    let messages = exchange(dir.path(), &[
        request("save", "entity.put", json!({"kind":"class","data":{"name":"仍能记录"}})),
        request("info", "system.info", json!({})),
        request("ai", "providers.list", json!({}))
    ]);
    assert_eq!(messages.iter().find(|m| m["id"] == "save").unwrap()["result"]["data"]["name"], "仍能记录");
    assert_eq!(messages.iter().find(|m| m["id"] == "info").unwrap()["result"]["aiAvailable"], false);
    assert!(messages.iter().find(|m| m["id"] == "ai").unwrap()["error"]["message"].is_string());
    assert_eq!(std::fs::read(dir.path().join("private/ai-providers.json")).unwrap(), b"{broken");
}
