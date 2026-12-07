#[cfg(all(feature = "native-storage", not(target_arch = "wasm32")))]
pub mod sqlcipher;

#[cfg(target_arch = "wasm32")]
pub mod wasm;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};

use crate::error::CoreResult;
use crate::models::{
    Folder, MailBody, MailSlice, MailSortOrder, MailSummary, OfflineMutation, QueuedMutation,
};

/// Paginated window query executed locally against encrypted storage.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SliceQuery {
    pub folder_id: String,
    pub offset: u32,
    pub limit: u32,
    pub sort: MailSortOrder,
}

/// Local-first encrypted storage abstraction.
///
/// Native builds use `rusqlite` + `SQLCipher`; Web/WASM builds use OPFS SQLite / IndexedDB.
/// The UI reads strictly from implementations of this trait and never blocks on network calls.
#[async_trait]
pub trait StorageBackend: Send + Sync {
    /// Run pending schema migrations and verify database integrity.
    async fn initialize(&self) -> CoreResult<()>;

    /// Insert or update mail folders atomically.
    async fn upsert_folders(&self, folders: &[Folder]) -> CoreResult<()>;

    /// Fetch all mail folders with unread/total counts for the sidebar.
    async fn list_folders(&self) -> CoreResult<Vec<Folder>>;

    /// Fetch a paginated, pre-sorted window of mail headers for a folder.
    /// The UI only ever requests the visible viewport slice.
    async fn get_mail_slice(&self, query: SliceQuery) -> CoreResult<MailSlice>;

    /// Fetch the decrypted, sanitized body and attachment metadata for a single mail.
    async fn get_mail_body(&self, mail_id: &str) -> CoreResult<Option<MailBody>>;

    /// Upsert a batch of decrypted mail summaries atomically (used by `SyncEngine`).
    async fn upsert_mail_summaries(&self, mails: &[MailSummary]) -> CoreResult<usize>;

    /// Cache a sanitized mail body locally.
    async fn put_mail_body(&self, body: &MailBody) -> CoreResult<()>;

    /// Persist an offline user mutation (archive, delete, mark read, send) to the durable queue.
    async fn enqueue_mutation(&self, mutation: OfflineMutation) -> CoreResult<u64>;

    /// Read pending offline mutations in FIFO order for replay by `SyncEngine`.
    async fn pending_mutations(&self, limit: usize) -> CoreResult<Vec<QueuedMutation>>;

    /// Mark a queued mutation as completed (or record retry backoff metadata on failure).
    async fn complete_mutation(&self, queue_id: u64) -> CoreResult<()>;
}
