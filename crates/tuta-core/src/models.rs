use minicbor::{Decode, Encode};
use serde::{Deserialize, Serialize};

/// Mail folder metadata displayed in the navigation sidebar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Encode, Decode)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    #[n(0)]
    pub id: String,
    #[n(1)]
    pub name: String,
    #[n(2)]
    pub folder_type: String,
    #[n(3)]
    pub unread_count: u32,
    #[n(4)]
    pub total_count: u32,
}

/// Sorting order applied in Rust/SQLite before returning a visible viewport slice.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, Encode, Decode)]
#[serde(rename_all = "camelCase")]
pub enum MailSortOrder {
    #[default]
    #[n(0)]
    DateDesc,
    #[n(1)]
    DateAsc,
    #[n(2)]
    SenderAsc,
    #[n(3)]
    SubjectAsc,
}

/// Compact mail row metadata stored in local encrypted SQLite and streamed to the virtualized list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Encode, Decode)]
#[serde(rename_all = "camelCase")]
pub struct MailSummary {
    #[n(0)]
    pub id: String,
    #[n(1)]
    pub folder_id: String,
    #[n(2)]
    pub sender_name: String,
    #[n(3)]
    pub sender_address: String,
    #[n(4)]
    pub subject: String,
    #[n(5)]
    pub timestamp_ms: i64,
    #[n(6)]
    pub snippet: String,
    #[n(7)]
    pub is_read: bool,
    #[n(8)]
    pub has_attachments: bool,
    #[n(9)]
    pub is_starred: bool,
}

/// Paginated window of mail headers for a folder viewport.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Encode, Decode)]
#[serde(rename_all = "camelCase")]
pub struct MailSlice {
    #[n(0)]
    pub folder_id: String,
    #[n(1)]
    pub offset: u32,
    #[n(2)]
    pub total_count: u32,
    #[n(3)]
    pub items: Vec<MailSummary>,
}

/// Metadata for a single mail attachment (binary content is fetched separately on demand).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Encode, Decode)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentMeta {
    #[n(0)]
    pub id: String,
    #[n(1)]
    pub name: String,
    #[n(2)]
    pub mime_type: String,
    #[n(3)]
    pub size_bytes: u64,
}

/// Cached, sanitized mail body ready for isolated WebView rendering.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Encode, Decode)]
#[serde(rename_all = "camelCase")]
pub struct MailBody {
    #[n(0)]
    pub mail_id: String,
    #[n(1)]
    pub sanitized_html: String,
    #[n(2)]
    pub plain_text: String,
    #[n(3)]
    pub attachments: Vec<AttachmentMeta>,
}

/// Full-text search parameters executed locally by `SearchIndex`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Encode, Decode)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    #[n(0)]
    pub query: String,
    #[n(1)]
    pub folder_id: Option<String>,
    #[n(2)]
    pub limit: u32,
    #[n(3)]
    pub offset: u32,
}

/// Single ranked search hit returned by `SearchIndex`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Encode, Decode)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    #[n(0)]
    pub mail_id: String,
    #[n(1)]
    pub folder_id: String,
    #[n(2)]
    pub score: f32,
    #[n(3)]
    pub snippet: String,
}

/// Full-text search response with timing telemetry.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Encode, Decode)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    #[n(0)]
    pub total_hits: u64,
    #[n(1)]
    pub elapsed_ms: u64,
    #[n(2)]
    pub hits: Vec<SearchHit>,
}

/// User actions persisted locally first and replayed asynchronously by `SyncEngine`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Encode, Decode)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum OfflineMutation {
    #[n(0)]
    #[serde(rename_all = "camelCase")]
    MarkRead {
        #[n(0)]
        mail_id: String,
        #[n(1)]
        is_read: bool,
    },
    #[n(1)]
    #[serde(rename_all = "camelCase")]
    MoveToFolder {
        #[n(0)]
        mail_id: String,
        #[n(1)]
        target_folder_id: String,
    },
    #[n(2)]
    #[serde(rename_all = "camelCase")]
    Archive {
        #[n(0)]
        mail_id: String,
    },
    #[n(3)]
    #[serde(rename_all = "camelCase")]
    Delete {
        #[n(0)]
        mail_id: String,
    },
    #[n(4)]
    #[serde(rename_all = "camelCase")]
    SendDraft {
        #[n(0)]
        draft_id: String,
    },
}

/// Durable outbox entry stored in local SQLite until acknowledged by the server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Encode, Decode)]
#[serde(rename_all = "camelCase")]
pub struct QueuedMutation {
    #[n(0)]
    pub queue_id: u64,
    #[n(1)]
    pub mutation: OfflineMutation,
    #[n(2)]
    pub attempts: u32,
    #[n(3)]
    pub next_retry_at_ms: i64,
    #[n(4)]
    pub created_at_ms: i64,
}

/// Lifecycle state of the background sync worker.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Encode, Decode)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum SyncState {
    #[n(0)]
    Idle,
    #[n(1)]
    Syncing,
    #[n(2)]
    Offline,
    #[n(3)]
    #[serde(rename_all = "camelCase")]
    Backoff {
        #[n(0)]
        retry_after_ms: u64,
    },
    #[n(4)]
    #[serde(rename_all = "camelCase")]
    Error {
        #[n(0)]
        message: String,
    },
}

/// Coalesced delta notification emitted to the UI to avoid main-thread event storms.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Encode, Decode)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SyncDelta {
    #[n(0)]
    #[serde(rename_all = "camelCase")]
    FolderUpdated {
        #[n(0)]
        folder_id: String,
        #[n(1)]
        affected_count: u32,
    },
    #[n(1)]
    #[serde(rename_all = "camelCase")]
    MailBodyReady {
        #[n(0)]
        mail_id: String,
    },
    #[n(2)]
    #[serde(rename_all = "camelCase")]
    SyncStateChanged {
        #[n(0)]
        state: SyncState,
    },
    #[n(3)]
    #[serde(rename_all = "camelCase")]
    MutationFlushed {
        #[n(0)]
        queue_id: u64,
    },
}
