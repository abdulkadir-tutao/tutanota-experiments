pub mod codec;
pub mod error;
pub mod i18n;
pub mod models;
pub mod sanitizer;
pub mod search;
pub mod seeder;
pub mod storage;
pub mod sync;
#[cfg(all(target_arch = "wasm32", feature = "wasm"))]
pub mod wasm_api;

pub use error::{CoreError, CoreResult};
pub use models::{
    AttachmentMeta, Folder, MailBody, MailSlice, MailSortOrder, MailSummary, OfflineMutation,
    QueuedMutation, SearchHit, SearchQuery, SearchResponse, SyncDelta, SyncState,
};
pub use sanitizer::EmailHtmlSanitizer;
pub use search::SearchIndex;
pub use storage::{SliceQuery, StorageBackend};
pub use sync::{BackoffPolicy, SyncEngine};
