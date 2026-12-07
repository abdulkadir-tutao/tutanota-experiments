use std::time::Instant;

use crate::error::CoreResult;
use crate::models::{AttachmentMeta, Folder, MailBody, MailSummary};
use crate::search::SearchIndex;
use crate::storage::StorageBackend;

/// Telemetry returned by [`seed_mock_dataset`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SeedStats {
    pub mail_count: usize,
    pub folder_count: usize,
    pub storage_ms: u64,
    pub search_index_ms: u64,
}

struct XorShift64(u64);

impl XorShift64 {
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        let idx = usize::try_from(self.next() % (items.len() as u64)).unwrap_or(0);
        &items[idx]
    }
}

/// Default folder set matching standard Tuta Mail accounts.
#[must_use]
pub fn default_folders() -> Vec<Folder> {
    vec![
        Folder {
            id: "inbox".to_owned(),
            name: "Inbox".to_owned(),
            folder_type: "inbox".to_owned(),
            unread_count: 0,
            total_count: 0,
        },
        Folder {
            id: "sent".to_owned(),
            name: "Sent".to_owned(),
            folder_type: "sent".to_owned(),
            unread_count: 0,
            total_count: 0,
        },
        Folder {
            id: "drafts".to_owned(),
            name: "Drafts".to_owned(),
            folder_type: "drafts".to_owned(),
            unread_count: 0,
            total_count: 0,
        },
        Folder {
            id: "archive".to_owned(),
            name: "Archive".to_owned(),
            folder_type: "archive".to_owned(),
            unread_count: 0,
            total_count: 0,
        },
        Folder {
            id: "trash".to_owned(),
            name: "Trash".to_owned(),
            folder_type: "trash".to_owned(),
            unread_count: 0,
            total_count: 0,
        },
        Folder {
            id: "spam".to_owned(),
            name: "Spam".to_owned(),
            folder_type: "spam".to_owned(),
            unread_count: 0,
            total_count: 0,
        },
    ]
}

const SENDERS: &[(&str, &str)] = &[
    ("Alice Lindqvist", "alice@tutao.de"),
    ("Marcus Weber", "m.weber@tutanota.com"),
    ("Elena Rostova", "elena@pqcrypto.org"),
    ("Jonas Meyer", "jonas.meyer@rust-lang.example"),
    ("Priya Nair", "priya@tauri-apps.example"),
    ("Clara Moreau", "clara@billing.example"),
    ("Henrik Bauer", "henrik@infra.example"),
    ("Sofia Conti", "sofia@security.example"),
];

const SUBJECT_TOPICS: &[&str] = &[
    "Post-quantum key rotation rollout",
    "SQLCipher WAL checkpoint tuning",
    "Tauri v2 zero-copy IPC benchmark",
    "Quarterly infrastructure invoice #4821",
    "Migration plan for encrypted mail cache",
    "Weekly engineering architecture review",
    "Tantivy full-text index segment compaction",
    "Mobile viewport virtualization notes",
];

const BODY_CLAUSES: &[&str] = &[
    "We completed the post-quantum ML-KEM handshake verification across desktop and mobile targets.",
    "The local SQLCipher database maintains sub-millisecond paginated slice queries under 10k rows.",
    "Tauri v2 Channel streaming coalesces WebSocket updates to prevent main-thread event storms.",
    "Please review the attached quarterly invoice before Friday's finance sync.",
    "Database migration v1 creates covering indexes for date, sender, and subject sorting.",
    "Tantivy search indexing runs asynchronously on the dedicated Tokio sync runtime.",
];

/// Generate `count` deterministic mock `(MailSummary, MailBody)` pairs.
#[must_use]
pub fn generate_mock_mails(count: usize) -> Vec<(MailSummary, MailBody)> {
    let mut rng = XorShift64(0x5EED_707A_2026_0001);
    let base_ts: i64 = 1_765_100_000_000;
    let mut mails = Vec::with_capacity(count);

    for i in 0..count {
        let folder_id = match i % 10 {
            0..=5 => "inbox",
            6..=7 => "archive",
            8 => "sent",
            _ => match i % 3 {
                0 => "drafts",
                1 => "trash",
                _ => "spam",
            },
        };

        let (sender_name, sender_address) = *rng.pick(SENDERS);
        let topic = *rng.pick(SUBJECT_TOPICS);
        let clause_a = *rng.pick(BODY_CLAUSES);
        let clause_b = *rng.pick(BODY_CLAUSES);
        let mail_id = format!("mail-{i:06}");
        let subject = format!("{topic} [{i:05}]");
        let timestamp_ms = base_ts - i64::try_from(i).unwrap_or(0) * 60_000;
        let is_read = (rng.next() % 4) != 0;
        let has_attachments = (rng.next() % 5) == 0;
        let is_starred = (rng.next() % 17) == 0;

        let plain_text = format!("{clause_a} {clause_b} Reference ID: {mail_id}.");
        let snippet = plain_text.chars().take(120).collect::<String>();

        let raw_html = if i % 100 == 0 {
            format!(
                "<p>{clause_a}</p><script>alert('xss')</script><img src=\"https://example.com/pixel.png\" onerror=\"alert(1)\"><p>{clause_b}</p>"
            )
        } else {
            format!("<p>{clause_a}</p><p>{clause_b}</p>")
        };

        let attachments = if has_attachments {
            vec![AttachmentMeta {
                id: format!("att-{i:06}-1"),
                name: "report.pdf".to_owned(),
                mime_type: "application/pdf".to_owned(),
                size_bytes: 42_180,
            }]
        } else {
            Vec::new()
        };

        let summary = MailSummary {
            id: mail_id.clone(),
            folder_id: folder_id.to_owned(),
            sender_name: sender_name.to_owned(),
            sender_address: sender_address.to_owned(),
            subject,
            timestamp_ms,
            snippet,
            is_read,
            has_attachments,
            is_starred,
        };

        let body = MailBody {
            mail_id,
            sanitized_html: raw_html,
            plain_text,
            attachments,
        };

        mails.push((summary, body));
    }

    mails
}

/// Seed `count` deterministic mock emails into `storage` and `search`, returning timing telemetry.
pub async fn seed_mock_dataset(
    storage: &dyn StorageBackend,
    search: &dyn SearchIndex,
    count: usize,
) -> CoreResult<SeedStats> {
    let folders = default_folders();
    let folder_count = folders.len();
    let generated = generate_mock_mails(count);

    let storage_start = Instant::now();
    storage.upsert_folders(&folders).await?;

    let summaries: Vec<MailSummary> = generated.iter().map(|(s, _)| s.clone()).collect();
    storage.upsert_mail_summaries(&summaries).await?;

    let body_cache_limit = count.min(100);
    for (_, body) in generated.iter().take(body_cache_limit) {
        storage.put_mail_body(body).await?;
    }
    let storage_ms = u64::try_from(storage_start.elapsed().as_millis()).unwrap_or(u64::MAX);

    let search_start = Instant::now();
    let batch: Vec<(MailSummary, Option<MailBody>)> = generated
        .into_iter()
        .map(|(s, b)| (s, Some(b)))
        .collect();
    search.index_mails_batch(&batch).await?;
    search.commit().await?;
    let search_index_ms = u64::try_from(search_start.elapsed().as_millis()).unwrap_or(u64::MAX);

    Ok(SeedStats {
        mail_count: count,
        folder_count,
        storage_ms,
        search_index_ms,
    })
}
