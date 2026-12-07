#[cfg(all(feature = "native-search", not(target_arch = "wasm32")))]
pub mod tantivy_index;

use async_trait::async_trait;

use crate::error::CoreResult;
use crate::models::{MailBody, MailSummary, SearchQuery, SearchResponse};

/// Local full-text search index abstraction.
///
/// Native builds use `tantivy` for sub-millisecond search across subjects, senders, and decrypted bodies.
#[async_trait]
pub trait SearchIndex: Send + Sync {
    /// Open or initialize the on-disk (or in-memory) search index schema.
    async fn initialize(&self) -> CoreResult<()>;

    /// Index or update a decrypted mail summary and optional body text.
    async fn index_mail(&self, summary: &MailSummary, body: Option<&MailBody>) -> CoreResult<()>;

    /// Index or update a batch of mails in a single pass.
    async fn index_mails_batch(&self, mails: &[(MailSummary, Option<MailBody>)]) -> CoreResult<usize> {
        for (summary, body) in mails {
            self.index_mail(summary, body.as_ref()).await?;
        }
        Ok(mails.len())
    }

    /// Remove a deleted mail from the index.
    async fn remove_mail(&self, mail_id: &str) -> CoreResult<()>;

    /// Commit pending index writes so newly indexed mails become searchable.
    async fn commit(&self) -> CoreResult<()>;

    /// Execute a full-text search query and return ranked hits with latency telemetry.
    async fn search(&self, query: SearchQuery) -> CoreResult<SearchResponse>;
}
