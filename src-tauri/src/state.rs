use std::path::{Path, PathBuf};
use std::sync::Arc;

use tokio::sync::broadcast;
use tuta_core::models::{SyncDelta, SyncState};
use tuta_core::search::tantivy_index::TantivySearchIndex;
use tuta_core::search::SearchIndex;
#[cfg(feature = "mock-seed")]
use tuta_core::seeder::seed_mock_dataset;
use tuta_core::storage::sqlcipher::{SqlCipherConfig, SqlCipherStorage};
use tuta_core::storage::StorageBackend;
use tuta_core::sync::engine::TutaSyncEngine;
use tuta_core::sync::BackoffPolicy;

/// Shared application state exposed to Tauri IPC commands.
///
/// Background sync and Tantivy indexing run on `sync_runtime`
/// so they never block IPC or UI rendering.
pub struct AppState {
    pub data_dir: PathBuf,
    pub storage: Arc<dyn StorageBackend>,
    pub search: Arc<dyn SearchIndex>,
    pub sync: Arc<TutaSyncEngine>,
    pub sync_runtime: Arc<tokio::runtime::Runtime>,
    delta_tx: broadcast::Sender<SyncDelta>,
}

impl AppState {
    /// Construct application state with native SQLCipher storage, Tantivy search, and a dedicated sync runtime.
    pub fn initialize(data_dir: &Path, cipher_key: String) -> Result<Self, String> {
        let storage: Arc<dyn StorageBackend> = Arc::new(SqlCipherStorage::new(SqlCipherConfig {
            db_path: data_dir.join("tuta_mail.db"),
            cipher_key,
        }));

        let search: Arc<dyn SearchIndex> =
            Arc::new(TantivySearchIndex::new(data_dir.join("tantivy_index")));

        let sync = Arc::new(TutaSyncEngine::new(
            Arc::clone(&storage),
            Arc::clone(&search),
            BackoffPolicy::default(),
        ));

        let sync_runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .thread_name("tuta-sync")
            .enable_all()
            .build()
            .map_err(|err| format!("failed to build sync runtime: {err}"))?;

        let (delta_tx, _) = broadcast::channel(256);

        Ok(Self {
            data_dir: data_dir.to_path_buf(),
            storage,
            search,
            sync,
            sync_runtime: Arc::new(sync_runtime),
            delta_tx,
        })
    }

    /// Broadcast a coalesced delta notification to all subscribed WebView channels.
    pub fn emit_delta(&self, delta: SyncDelta) {
        let _ = self.delta_tx.send(delta);
    }

    /// Subscribe to coalesced delta notifications.
    #[must_use]
    pub fn subscribe_deltas(&self) -> broadcast::Receiver<SyncDelta> {
        self.delta_tx.subscribe()
    }

    /// Initialize local SQLCipher + Tantivy indices (and optionally seed mock data when `mock-seed` is enabled).
    pub fn spawn_background_init(&self) {
        let storage = Arc::clone(&self.storage);
        let search = Arc::clone(&self.search);
        let delta_tx = self.delta_tx.clone();

        self.sync_runtime.spawn(async move {
            if let Err(err) = storage.initialize().await {
                log::error!("failed to initialize SQLCipher storage: {err}");
                let _ = delta_tx.send(SyncDelta::SyncStateChanged {
                    state: SyncState::Error {
                        message: err.to_string(),
                    },
                });
                return;
            }

            if let Err(err) = search.initialize().await {
                log::error!("failed to initialize Tantivy search index: {err}");
                let _ = delta_tx.send(SyncDelta::SyncStateChanged {
                    state: SyncState::Error {
                        message: err.to_string(),
                    },
                });
                return;
            }

            #[cfg(feature = "mock-seed")]
            if matches!(storage.list_folders().await, Ok(ref f) if f.is_empty()) {
                let _ = delta_tx.send(SyncDelta::SyncStateChanged {
                    state: SyncState::Syncing,
                });
                match seed_mock_dataset(&*storage, &*search, 10_000).await {
                    Ok(stats) => {
                        log::info!(
                            "seeded {} mock emails across {} folders (storage={}ms, search={}ms)",
                            stats.mail_count,
                            stats.folder_count,
                            stats.storage_ms,
                            stats.search_index_ms
                        );
                        let _ = delta_tx.send(SyncDelta::FolderUpdated {
                            folder_id: "inbox".to_owned(),
                            affected_count: 6_000,
                        });
                    }
                    Err(err) => {
                        log::error!("failed to seed 10k mock dataset: {err}");
                        let _ = delta_tx.send(SyncDelta::SyncStateChanged {
                            state: SyncState::Error {
                                message: err.to_string(),
                            },
                        });
                        return;
                    }
                }
            }

            let _ = delta_tx.send(SyncDelta::SyncStateChanged {
                state: SyncState::Idle,
            });
        });
    }
}
