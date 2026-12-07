use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, RwLock};

use async_trait::async_trait;

use crate::error::CoreResult;
use crate::models::SyncState;
use crate::search::SearchIndex;
use crate::storage::StorageBackend;
use crate::sync::{BackoffPolicy, SyncEngine};

#[cfg(all(feature = "sdk", not(target_arch = "wasm32")))]
use crate::sync::tuta_adapter::TutaSdkSession;

/// Default `SyncEngine` implementation wrapping `tuta-sdk/rust`, `StorageBackend`, and `SearchIndex`.
pub struct TutaSyncEngine {
    storage: Arc<dyn StorageBackend>,
    search: Arc<dyn SearchIndex>,
    backoff: BackoffPolicy,
    state: Arc<RwLock<SyncState>>,
    running: Arc<AtomicBool>,
    retry_attempt: Arc<AtomicU32>,
    #[cfg(all(feature = "sdk", not(target_arch = "wasm32")))]
    session: Arc<tokio::sync::RwLock<Option<TutaSdkSession>>>,
}

impl TutaSyncEngine {
    /// Construct a new sync engine backed by local storage and search indices.
    #[must_use]
    pub fn new(
        storage: Arc<dyn StorageBackend>,
        search: Arc<dyn SearchIndex>,
        backoff: BackoffPolicy,
    ) -> Self {
        Self {
            storage,
            search,
            backoff,
            state: Arc::new(RwLock::new(SyncState::Idle)),
            running: Arc::new(AtomicBool::new(false)),
            retry_attempt: Arc::new(AtomicU32::new(0)),
            #[cfg(all(feature = "sdk", not(target_arch = "wasm32")))]
            session: Arc::new(tokio::sync::RwLock::new(None)),
        }
    }

    /// Access the underlying local storage backend.
    #[must_use]
    pub fn storage(&self) -> &Arc<dyn StorageBackend> {
        &self.storage
    }

    /// Access the underlying search index.
    #[must_use]
    pub fn search(&self) -> &Arc<dyn SearchIndex> {
        &self.search
    }

    /// Return the configured exponential backoff policy.
    #[must_use]
    pub fn backoff(&self) -> BackoffPolicy {
        self.backoff
    }

    /// Attach an authenticated `tuta-sdk` session for live mailbox synchronization.
    #[cfg(all(feature = "sdk", not(target_arch = "wasm32")))]
    pub async fn attach_session(&self, session: TutaSdkSession) {
        let mut guard = self.session.write().await;
        *guard = Some(session);
    }

    /// Fetch a mail body from the attached `tuta-sdk` session and cache it locally.
    #[cfg(all(feature = "sdk", not(target_arch = "wasm32")))]
    pub async fn fetch_and_cache_body(
        &self,
        mail_id: &str,
    ) -> CoreResult<Option<crate::models::MailBody>> {
        let guard = self.session.read().await;
        let Some(session) = guard.as_ref() else {
            return Ok(None);
        };
        let Some(body) = session.fetch_mail_body(mail_id).await? else {
            return Ok(None);
        };
        self.storage.put_mail_body(&body).await?;
        Ok(Some(body))
    }

    fn set_state(&self, next: SyncState) {
        if let Ok(mut guard) = self.state.write() {
            *guard = next;
        }
    }
}

#[async_trait]
impl SyncEngine for TutaSyncEngine {
    async fn start(&self) -> CoreResult<()> {
        self.running.store(true, Ordering::SeqCst);
        self.set_state(SyncState::Idle);
        Ok(())
    }

    async fn stop(&self) -> CoreResult<()> {
        self.running.store(false, Ordering::SeqCst);
        self.set_state(SyncState::Offline);
        Ok(())
    }

    async fn trigger_sync(&self) -> CoreResult<()> {
        self.set_state(SyncState::Syncing);

        #[cfg(all(feature = "sdk", not(target_arch = "wasm32")))]
        {
            let guard = self.session.read().await;
            if let Some(session) = guard.as_ref() {
                match session.fetch_folders_and_mails(100).await {
                    Ok((folders, mails)) => {
                        if !folders.is_empty() {
                            self.storage.upsert_folders(&folders).await?;
                        }
                        if !mails.is_empty() {
                            self.storage.upsert_mail_summaries(&mails).await?;
                            let batch: Vec<(
                                crate::models::MailSummary,
                                Option<crate::models::MailBody>,
                            )> = mails.into_iter().map(|m| (m, None)).collect();
                            self.search.index_mails_batch(&batch).await?;
                            self.search.commit().await?;
                        }
                        self.retry_attempt.store(0, Ordering::SeqCst);
                    }
                    Err(err) => {
                        let attempt = self.retry_attempt.fetch_add(1, Ordering::SeqCst);
                        let retry_after_ms = self.backoff.delay_for_attempt(attempt);
                        self.set_state(SyncState::Backoff { retry_after_ms });
                        return Err(err);
                    }
                }
            }
        }

        let _ = self.flush_mutations().await?;
        self.retry_attempt.store(0, Ordering::SeqCst);
        self.set_state(SyncState::Idle);
        Ok(())
    }

    async fn flush_mutations(&self) -> CoreResult<usize> {
        let pending = self.storage.pending_mutations(64).await?;
        let mut flushed = 0usize;

        #[cfg(all(feature = "sdk", not(target_arch = "wasm32")))]
        let session_guard = self.session.read().await;

        for entry in pending {
            #[cfg(all(feature = "sdk", not(target_arch = "wasm32")))]
            if let Some(session) = session_guard.as_ref() {
                session.replay_mutation(&entry.mutation).await?;
            }
            self.storage.complete_mutation(entry.queue_id).await?;
            flushed += 1;
        }
        Ok(flushed)
    }

    async fn state(&self) -> SyncState {
        self.state
            .read()
            .map_or(SyncState::Idle, |guard| guard.clone())
    }
}
