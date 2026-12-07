use std::time::{Duration, Instant};

use tempfile::TempDir;
use tuta_core::models::{
    Folder, MailBody, MailSortOrder, MailSummary, OfflineMutation, SearchQuery,
};
use tuta_core::search::tantivy_index::TantivySearchIndex;
use tuta_core::search::SearchIndex;
use tuta_core::seeder::seed_mock_dataset;
use tuta_core::storage::sqlcipher::{SqlCipherConfig, SqlCipherStorage};
use tuta_core::storage::{SliceQuery, StorageBackend};

#[tokio::test]
async fn sqlcipher_encryption_and_wrong_key_rejected() {
    let dir = TempDir::new().expect("tempdir");
    let db_path = dir.path().join("encrypted.db");

    let storage = SqlCipherStorage::new(SqlCipherConfig {
        db_path: db_path.clone(),
        cipher_key: "correct-horse-battery-staple".to_owned(),
    });
    storage.initialize().await.expect("initialize");

    storage
        .upsert_folders(&[Folder {
            id: "inbox".to_owned(),
            name: "Inbox".to_owned(),
            folder_type: "inbox".to_owned(),
            unread_count: 0,
            total_count: 0,
        }])
        .await
        .expect("upsert folder");

    let secret_subject = "SUPER_SECRET_PLAINTEXT_SUBJECT_MARKER";
    storage
        .upsert_mail_summaries(&[MailSummary {
            id: "mail-secret-1".to_owned(),
            folder_id: "inbox".to_owned(),
            sender_name: "Alice".to_owned(),
            sender_address: "alice@tutao.de".to_owned(),
            subject: secret_subject.to_owned(),
            timestamp_ms: 1_765_000_000_000,
            snippet: "SECRET_SNIPPET_MARKER".to_owned(),
            is_read: false,
            has_attachments: false,
            is_starred: false,
        }])
        .await
        .expect("upsert mail");

    drop(storage);

    let raw_bytes = std::fs::read(&db_path).expect("read db file");
    assert!(
        !raw_bytes
            .windows(secret_subject.len())
            .any(|w| w == secret_subject.as_bytes()),
        "encrypted SQLCipher database must not contain plaintext subject bytes"
    );

    let wrong_key_storage = SqlCipherStorage::new(SqlCipherConfig {
        db_path,
        cipher_key: "wrong-key".to_owned(),
    });
    let err = wrong_key_storage
        .initialize()
        .await
        .expect_err("wrong cipher key must be rejected");
    assert!(
        err.to_string().contains("SQLCipher") || err.to_string().contains("storage"),
        "unexpected error: {err}"
    );
}

#[tokio::test]
async fn sqlcipher_migrations_idempotent_and_offline_mutations() {
    let dir = TempDir::new().expect("tempdir");
    let db_path = dir.path().join("migrations.db");

    let storage = SqlCipherStorage::new(SqlCipherConfig {
        db_path,
        cipher_key: "test-key-123".to_owned(),
    });

    // Running initialize twice must be idempotent.
    storage.initialize().await.expect("first initialize");
    storage.initialize().await.expect("second initialize");

    storage
        .upsert_folders(&[
            Folder {
                id: "inbox".to_owned(),
                name: "Inbox".to_owned(),
                folder_type: "inbox".to_owned(),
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
        ])
        .await
        .expect("upsert folders");

    storage
        .upsert_mail_summaries(&[MailSummary {
            id: "mail-1".to_owned(),
            folder_id: "inbox".to_owned(),
            sender_name: "Bob".to_owned(),
            sender_address: "bob@tutao.de".to_owned(),
            subject: "XSS Check".to_owned(),
            timestamp_ms: 1_765_000_000_000,
            snippet: "Checking sanitization".to_owned(),
            is_read: false,
            has_attachments: false,
            is_starred: false,
        }])
        .await
        .expect("upsert mail");

    storage
        .put_mail_body(&MailBody {
            mail_id: "mail-1".to_owned(),
            sanitized_html:
                "<p>Hello</p><script>evil()</script><img src=\"https://tuta.com/a.png\" onerror=\"steal()\">"
                    .to_owned(),
            plain_text: "Hello".to_owned(),
            attachments: Vec::new(),
        })
        .await
        .expect("put body");

    let stored_body = storage
        .get_mail_body("mail-1")
        .await
        .expect("get body")
        .expect("body present");
    assert!(!stored_body.sanitized_html.contains("<script"));
    assert!(!stored_body.sanitized_html.contains("onerror"));
    assert!(stored_body.sanitized_html.contains("<p>Hello</p>"));

    // Optimistic MarkRead + Archive mutations
    let q1 = storage
        .enqueue_mutation(OfflineMutation::MarkRead {
            mail_id: "mail-1".to_owned(),
            is_read: true,
        })
        .await
        .expect("enqueue mark read");

    let q2 = storage
        .enqueue_mutation(OfflineMutation::Archive {
            mail_id: "mail-1".to_owned(),
        })
        .await
        .expect("enqueue archive");

    let pending = storage.pending_mutations(10).await.expect("pending");
    assert_eq!(pending.len(), 2);
    assert_eq!(pending[0].queue_id, q1);
    assert_eq!(pending[1].queue_id, q2);

    let inbox_slice = storage
        .get_mail_slice(SliceQuery {
            folder_id: "inbox".to_owned(),
            offset: 0,
            limit: 10,
            sort: MailSortOrder::DateDesc,
        })
        .await
        .expect("inbox slice");
    assert_eq!(inbox_slice.total_count, 0);

    let archive_slice = storage
        .get_mail_slice(SliceQuery {
            folder_id: "archive".to_owned(),
            offset: 0,
            limit: 10,
            sort: MailSortOrder::DateDesc,
        })
        .await
        .expect("archive slice");
    assert_eq!(archive_slice.total_count, 1);
    assert!(archive_slice.items[0].is_read);

    storage.complete_mutation(q1).await.expect("complete q1");
    storage.complete_mutation(q2).await.expect("complete q2");
    assert!(storage
        .pending_mutations(10)
        .await
        .expect("pending after complete")
        .is_empty());
}

#[tokio::test]
async fn benchmark_10k_emails_slice_and_search_under_5ms() {
    let dir = TempDir::new().expect("tempdir");
    let db_path = dir.path().join("bench_10k.db");
    let index_dir = dir.path().join("tantivy_10k");

    let storage = SqlCipherStorage::new(SqlCipherConfig {
        db_path,
        cipher_key: "bench-cipher-key-2026".to_owned(),
    });
    let search = TantivySearchIndex::new(index_dir);

    storage.initialize().await.expect("storage init");
    search.initialize().await.expect("search init");

    let stats = seed_mock_dataset(&storage, &search, 10_000)
        .await
        .expect("seed 10k");
    assert_eq!(stats.mail_count, 10_000);
    assert_eq!(stats.folder_count, 6);

    println!(
        "\n[10k Seed] folders={} mails={} storage_ms={} search_index_ms={}",
        stats.folder_count, stats.mail_count, stats.storage_ms, stats.search_index_ms
    );

    // Warm up SQLite prepared statements & Tantivy mmap pages once.
    let _ = storage
        .get_mail_slice(SliceQuery {
            folder_id: "inbox".to_owned(),
            offset: 0,
            limit: 30,
            sort: MailSortOrder::DateDesc,
        })
        .await
        .expect("warmup slice");
    let _ = search
        .search(SearchQuery {
            query: "post-quantum".to_owned(),
            folder_id: None,
            limit: 30,
            offset: 0,
        })
        .await
        .expect("warmup search");

    let max_budget = Duration::from_millis(5);

    // 1. Slice offset=0, DateDesc
    let t0 = Instant::now();
    let s1 = storage
        .get_mail_slice(SliceQuery {
            folder_id: "inbox".to_owned(),
            offset: 0,
            limit: 30,
            sort: MailSortOrder::DateDesc,
        })
        .await
        .expect("slice 0");
    let d1 = t0.elapsed();
    assert_eq!(s1.items.len(), 30);
    assert_eq!(s1.total_count, 6_000);

    // 2. Slice offset=2500, DateDesc
    let t1 = Instant::now();
    let s2 = storage
        .get_mail_slice(SliceQuery {
            folder_id: "inbox".to_owned(),
            offset: 2500,
            limit: 30,
            sort: MailSortOrder::DateDesc,
        })
        .await
        .expect("slice 2500");
    let d2 = t1.elapsed();
    assert_eq!(s2.items.len(), 30);

    // 3. Slice offset=1000, SenderAsc
    let t2 = Instant::now();
    let s3 = storage
        .get_mail_slice(SliceQuery {
            folder_id: "inbox".to_owned(),
            offset: 1000,
            limit: 30,
            sort: MailSortOrder::SenderAsc,
        })
        .await
        .expect("slice sender asc");
    let d3 = t2.elapsed();
    assert_eq!(s3.items.len(), 30);

    // 4. Tantivy search: "post-quantum"
    let t3 = Instant::now();
    let r1 = search
        .search(SearchQuery {
            query: "post-quantum".to_owned(),
            folder_id: None,
            limit: 30,
            offset: 0,
        })
        .await
        .expect("search post-quantum");
    let d4 = t3.elapsed();
    assert!(r1.total_hits > 0);
    assert_eq!(r1.hits.len(), 30);

    // 5. Tantivy multi-term search: "invoice quarterly"
    let t4 = Instant::now();
    let r2 = search
        .search(SearchQuery {
            query: "invoice quarterly".to_owned(),
            folder_id: None,
            limit: 30,
            offset: 0,
        })
        .await
        .expect("search invoice quarterly");
    let d5 = t4.elapsed();
    assert!(r2.total_hits > 0);

    // 6. Tantivy folder-scoped search: "Tauri" in "inbox"
    let t5 = Instant::now();
    let r3 = search
        .search(SearchQuery {
            query: "Tauri".to_owned(),
            folder_id: Some("inbox".to_owned()),
            limit: 30,
            offset: 0,
        })
        .await
        .expect("search tauri inbox");
    let d6 = t5.elapsed();
    assert!(r3.total_hits > 0);
    assert!(r3.hits.iter().all(|h| h.folder_id == "inbox"));

    println!(
        "[Benchmark Results]\n  \
         slice(offset=0, DateDesc):     {:.3} ms\n  \
         slice(offset=2500, DateDesc):  {:.3} ms\n  \
         slice(offset=1000, SenderAsc): {:.3} ms\n  \
         search('post-quantum'):        {:.3} ms (hits={})\n  \
         search('invoice quarterly'):   {:.3} ms (hits={})\n  \
         search('Tauri', inbox):        {:.3} ms (hits={})",
        d1.as_secs_f64() * 1000.0,
        d2.as_secs_f64() * 1000.0,
        d3.as_secs_f64() * 1000.0,
        d4.as_secs_f64() * 1000.0,
        r1.total_hits,
        d5.as_secs_f64() * 1000.0,
        r2.total_hits,
        d6.as_secs_f64() * 1000.0,
        r3.total_hits,
    );

    assert!(d1 < max_budget, "slice(0) exceeded 5ms: {d1:?}");
    assert!(d2 < max_budget, "slice(2500) exceeded 5ms: {d2:?}");
    assert!(d3 < max_budget, "slice(SenderAsc) exceeded 5ms: {d3:?}");
    assert!(d4 < max_budget, "search('post-quantum') exceeded 5ms: {d4:?}");
    assert!(d5 < max_budget, "search('invoice quarterly') exceeded 5ms: {d5:?}");
    assert!(d6 < max_budget, "search('Tauri', inbox) exceeded 5ms: {d6:?}");
}
