use std::collections::{BTreeMap, HashMap, VecDeque};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;

use crate::error::{CoreError, CoreResult};
use crate::models::{
    Folder, MailBody, MailSlice, MailSortOrder, MailSummary, OfflineMutation, QueuedMutation,
};
use crate::sanitizer::EmailHtmlSanitizer;
use crate::storage::{SliceQuery, StorageBackend};

#[derive(Default)]
struct WasmStoreState {
    initialized: bool,
    folders: BTreeMap<String, Folder>,
    mails: HashMap<String, MailSummary>,
    bodies: HashMap<String, MailBody>,
    mutations: VecDeque<QueuedMutation>,
    next_queue_id: u64,
}

impl WasmStoreState {
    fn refresh_folder_counts(&mut self) {
        for folder in self.folders.values_mut() {
            folder.total_count = 0;
            folder.unread_count = 0;
        }
        for mail in self.mails.values() {
            if let Some(folder) = self.folders.get_mut(&mail.folder_id) {
                folder.total_count = folder.total_count.saturating_add(1);
                if !mail.is_read {
                    folder.unread_count = folder.unread_count.saturating_add(1);
                }
            }
        }
    }
}

/// Web/WASM local-first storage backend (in-worker store backed by OPFS/IndexedDB persistence hooks).
#[derive(Clone)]
pub struct WasmStorage {
    db_name: String,
    state: Arc<Mutex<WasmStoreState>>,
    sanitizer: EmailHtmlSanitizer,
}

impl std::fmt::Debug for WasmStorage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WasmStorage")
            .field("db_name", &self.db_name)
            .finish_non_exhaustive()
    }
}

impl WasmStorage {
    /// Create a new `WasmStorage` handle for a browser origin database name.
    #[must_use]
    pub fn new(db_name: impl Into<String>) -> Self {
        Self {
            db_name: db_name.into(),
            state: Arc::new(Mutex::new(WasmStoreState {
                next_queue_id: 1,
                ..WasmStoreState::default()
            })),
            sanitizer: EmailHtmlSanitizer::new(),
        }
    }

    /// Database identifier in OPFS / IndexedDB.
    #[must_use]
    pub fn db_name(&self) -> &str {
        &self.db_name
    }
}

#[async_trait]
impl StorageBackend for WasmStorage {
    async fn initialize(&self) -> CoreResult<()> {
        let mut guard = self
            .state
            .lock()
            .map_err(|_| CoreError::Storage("wasm storage mutex poisoned".to_owned()))?;
        guard.initialized = true;
        Ok(())
    }

    async fn upsert_folders(&self, folders: &[Folder]) -> CoreResult<()> {
        let mut guard = self
            .state
            .lock()
            .map_err(|_| CoreError::Storage("wasm storage mutex poisoned".to_owned()))?;
        for folder in folders {
            guard.folders.insert(folder.id.clone(), folder.clone());
        }
        Ok(())
    }

    async fn list_folders(&self) -> CoreResult<Vec<Folder>> {
        let guard = self
            .state
            .lock()
            .map_err(|_| CoreError::Storage("wasm storage mutex poisoned".to_owned()))?;
        Ok(guard.folders.values().cloned().collect())
    }

    async fn get_mail_slice(&self, query: SliceQuery) -> CoreResult<MailSlice> {
        let guard = self
            .state
            .lock()
            .map_err(|_| CoreError::Storage("wasm storage mutex poisoned".to_owned()))?;

        let mut filtered: Vec<MailSummary> = guard
            .mails
            .values()
            .filter(|m| m.folder_id == query.folder_id)
            .cloned()
            .collect();

        filtered.sort_by(|a, b| match query.sort {
            MailSortOrder::DateDesc => b
                .timestamp_ms
                .cmp(&a.timestamp_ms)
                .then_with(|| b.id.cmp(&a.id)),
            MailSortOrder::DateAsc => a
                .timestamp_ms
                .cmp(&b.timestamp_ms)
                .then_with(|| a.id.cmp(&b.id)),
            MailSortOrder::SenderAsc => a
                .sender_name
                .cmp(&b.sender_name)
                .then_with(|| b.timestamp_ms.cmp(&a.timestamp_ms)),
            MailSortOrder::SubjectAsc => a
                .subject
                .cmp(&b.subject)
                .then_with(|| b.timestamp_ms.cmp(&a.timestamp_ms)),
        });

        let total_count = u32::try_from(filtered.len()).unwrap_or(u32::MAX);
        let start = usize::try_from(query.offset).unwrap_or(usize::MAX);
        let limit = usize::try_from(query.limit).unwrap_or(0);
        let items = if start >= filtered.len() {
            Vec::new()
        } else {
            filtered.into_iter().skip(start).take(limit).collect()
        };

        Ok(MailSlice {
            folder_id: query.folder_id,
            offset: query.offset,
            total_count,
            items,
        })
    }

    async fn get_mail_body(&self, mail_id: &str) -> CoreResult<Option<MailBody>> {
        let guard = self
            .state
            .lock()
            .map_err(|_| CoreError::Storage("wasm storage mutex poisoned".to_owned()))?;
        Ok(guard.bodies.get(mail_id).cloned())
    }

    async fn upsert_mail_summaries(&self, mails: &[MailSummary]) -> CoreResult<usize> {
        let mut guard = self
            .state
            .lock()
            .map_err(|_| CoreError::Storage("wasm storage mutex poisoned".to_owned()))?;
        for mail in mails {
            guard.mails.insert(mail.id.clone(), mail.clone());
        }
        guard.refresh_folder_counts();
        Ok(mails.len())
    }

    async fn put_mail_body(&self, body: &MailBody) -> CoreResult<()> {
        let sanitized = self.sanitizer.sanitize(&body.sanitized_html);
        let mut guard = self
            .state
            .lock()
            .map_err(|_| CoreError::Storage("wasm storage mutex poisoned".to_owned()))?;
        guard.bodies.insert(
            body.mail_id.clone(),
            MailBody {
                mail_id: body.mail_id.clone(),
                sanitized_html: sanitized,
                plain_text: body.plain_text.clone(),
                attachments: body.attachments.clone(),
            },
        );
        Ok(())
    }

    async fn enqueue_mutation(&self, mutation: OfflineMutation) -> CoreResult<u64> {
        let mut guard = self
            .state
            .lock()
            .map_err(|_| CoreError::Storage("wasm storage mutex poisoned".to_owned()))?;

        let queue_id = guard.next_queue_id;
        guard.next_queue_id = guard.next_queue_id.saturating_add(1);

        match &mutation {
            OfflineMutation::MarkRead { mail_id, is_read } => {
                if let Some(mail) = guard.mails.get_mut(mail_id) {
                    mail.is_read = *is_read;
                }
            }
            OfflineMutation::MoveToFolder {
                mail_id,
                target_folder_id,
            } => {
                if let Some(mail) = guard.mails.get_mut(mail_id) {
                    mail.folder_id = target_folder_id.clone();
                }
            }
            OfflineMutation::Archive { mail_id } => {
                if let Some(mail) = guard.mails.get_mut(mail_id) {
                    mail.folder_id = "archive".to_owned();
                }
            }
            OfflineMutation::Delete { mail_id } => {
                guard.mails.remove(mail_id);
                guard.bodies.remove(mail_id);
            }
            OfflineMutation::SendDraft { .. } => {}
        }

        guard.refresh_folder_counts();
        guard.mutations.push_back(QueuedMutation {
            queue_id,
            mutation,
            attempts: 0,
            next_retry_at_ms: 0,
            created_at_ms: 0,
        });
        Ok(queue_id)
    }

    async fn pending_mutations(&self, limit: usize) -> CoreResult<Vec<QueuedMutation>> {
        let guard = self
            .state
            .lock()
            .map_err(|_| CoreError::Storage("wasm storage mutex poisoned".to_owned()))?;
        Ok(guard.mutations.iter().take(limit).cloned().collect())
    }

    async fn complete_mutation(&self, queue_id: u64) -> CoreResult<()> {
        let mut guard = self
            .state
            .lock()
            .map_err(|_| CoreError::Storage("wasm storage mutex poisoned".to_owned()))?;
        guard.mutations.retain(|m| m.queue_id != queue_id);
        Ok(())
    }
}
