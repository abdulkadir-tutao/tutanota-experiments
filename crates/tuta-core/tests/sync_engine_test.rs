use std::sync::Arc;

use tempfile::TempDir;
use tuta_core::models::{OfflineMutation, SyncDelta, SyncState};
use tuta_core::search::tantivy_index::TantivySearchIndex;
use tuta_core::search::SearchIndex;
use tuta_core::storage::sqlcipher::{SqlCipherConfig, SqlCipherStorage};
use tuta_core::storage::StorageBackend;
use tuta_core::sync::engine::TutaSyncEngine;
use tuta_core::sync::{BackoffPolicy, DeltaCoalescer, SyncEngine};

#[test]
fn delta_coalescer_batches_burst_updates() {
    let mut coalescer = DeltaCoalescer::new();
    for _ in 0..300 {
        coalescer.record_folder_update("inbox", 1);
    }
    for _ in 0..200 {
        coalescer.record_folder_update("archive", 1);
    }
    coalescer.record_body_ready("mail-1");
    coalescer.record_body_ready("mail-1");

    let drained = coalescer.drain();
    assert_eq!(drained.len(), 3);
    assert!(drained.contains(&SyncDelta::FolderUpdated {
        folder_id: "archive".to_owned(),
        affected_count: 200,
    }));
    assert!(drained.contains(&SyncDelta::FolderUpdated {
        folder_id: "inbox".to_owned(),
        affected_count: 300,
    }));
    assert!(drained.contains(&SyncDelta::MailBodyReady {
        mail_id: "mail-1".to_owned(),
    }));
    assert!(coalescer.drain().is_empty());
}

#[test]
fn exponential_backoff_policy_is_capped() {
    let policy = BackoffPolicy {
        initial_delay_ms: 1_000,
        max_delay_ms: 30_000,
        multiplier: 2,
    };
    assert_eq!(policy.delay_for_attempt(0), 1_000);
    assert_eq!(policy.delay_for_attempt(1), 2_000);
    assert_eq!(policy.delay_for_attempt(4), 16_000);
    assert_eq!(policy.delay_for_attempt(5), 30_000);
    assert_eq!(policy.delay_for_attempt(20), 30_000);
}

#[tokio::test]
async fn sync_engine_flushes_offline_mutations_and_tracks_state() {
    let dir = TempDir::new().expect("tempdir");
    let storage: Arc<dyn StorageBackend> = Arc::new(SqlCipherStorage::new(SqlCipherConfig {
        db_path: dir.path().join("sync.db"),
        cipher_key: "sync-test-key".to_owned(),
    }));
    let search: Arc<dyn SearchIndex> =
        Arc::new(TantivySearchIndex::new(dir.path().join("tantivy")));

    storage.initialize().await.expect("storage init");
    search.initialize().await.expect("search init");

    storage
        .enqueue_mutation(OfflineMutation::MarkRead {
            mail_id: "mail-1".to_owned(),
            is_read: true,
        })
        .await
        .expect("enqueue 1");
    storage
        .enqueue_mutation(OfflineMutation::Archive {
            mail_id: "mail-2".to_owned(),
        })
        .await
        .expect("enqueue 2");

    let engine = TutaSyncEngine::new(
        Arc::clone(&storage),
        Arc::clone(&search),
        BackoffPolicy::default(),
    );

    engine.start().await.expect("start");
    assert_eq!(engine.state().await, SyncState::Idle);

    engine.trigger_sync().await.expect("trigger_sync");
    assert_eq!(engine.state().await, SyncState::Idle);
    assert!(storage
        .pending_mutations(10)
        .await
        .expect("pending")
        .is_empty());

    engine.stop().await.expect("stop");
    assert_eq!(engine.state().await, SyncState::Offline);
}
