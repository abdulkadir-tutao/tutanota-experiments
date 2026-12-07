use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};

use tuta_core::codec::encode_cbor;
use tuta_core::models::{MailSlice, MailSummary};

#[test]
fn cbor_mail_slice_roundtrips_with_ts_bridge_decoder() {
    let slice = MailSlice {
        folder_id: "inbox".to_owned(),
        offset: 120,
        total_count: 6_000,
        items: vec![
            MailSummary {
                id: "mail-000120".to_owned(),
                folder_id: "inbox".to_owned(),
                sender_name: "Alice Lindqvist".to_owned(),
                sender_address: "alice@tutao.de".to_owned(),
                subject: "Post-quantum ML-KEM rollout — Phase 3".to_owned(),
                timestamp_ms: 1_765_100_000_123,
                snippet: "Zero-copy CBOR over Tauri IPC".to_owned(),
                is_read: false,
                has_attachments: true,
                is_starred: true,
            },
            MailSummary {
                id: "mail-000121".to_owned(),
                folder_id: "inbox".to_owned(),
                sender_name: "Marcus Weber".to_owned(),
                sender_address: "m.weber@tutanota.com".to_owned(),
                subject: "Pre-epoch timestamp check".to_owned(),
                timestamp_ms: -42_000,
                snippet: "Checks negative CBOR integers".to_owned(),
                is_read: true,
                has_attachments: false,
                is_starred: false,
            },
        ],
    };

    let bytes = encode_cbor(&slice).expect("encode_cbor");

    let repo_root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|p| p.parent())
        .expect("workspace root")
        .to_path_buf();

    let script = r#"
import fs from "node:fs";
import { decodeMailSlice } from "./packages/bridge/src/codec.ts";
const buf = fs.readFileSync(0);
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const decoded = decodeMailSlice(ab);
process.stdout.write(JSON.stringify(decoded));
"#;

    let mut child = Command::new("node")
        .current_dir(&repo_root)
        .args(["--input-type=module", "-e", script])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn node for CBOR bridge roundtrip");

    child
        .stdin
        .as_mut()
        .expect("stdin")
        .write_all(&bytes)
        .expect("write cbor bytes");

    let output = child.wait_with_output().expect("wait node");
    assert!(
        output.status.success(),
        "node CBOR decode failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );

    let decoded: serde_json::Value =
        serde_json::from_slice(&output.stdout).expect("parse decoded json");
    assert_eq!(decoded["folderId"], "inbox");
    assert_eq!(decoded["offset"], 120);
    assert_eq!(decoded["totalCount"], 6_000);
    assert_eq!(decoded["items"][0]["id"], "mail-000120");
    assert_eq!(decoded["items"][0]["timestampMs"], 1_765_100_000_123_i64);
    assert_eq!(decoded["items"][0]["isRead"], false);
    assert_eq!(decoded["items"][0]["hasAttachments"], true);
    assert_eq!(decoded["items"][0]["isStarred"], true);
    assert_eq!(decoded["items"][1]["timestampMs"], -42_000);
}
