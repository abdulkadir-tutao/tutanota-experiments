use thiserror::Error;

/// Unified error type for all `tuta-core` operations across storage, search, sync, and codecs.
#[derive(Debug, Error)]
pub enum CoreError {
    #[error("storage error: {0}")]
    Storage(String),

    #[error("search error: {0}")]
    Search(String),

    #[error("sync error: {0}")]
    Sync(String),

    #[error("serialization error: {0}")]
    Serialization(String),

    #[error("sanitization error: {0}")]
    Sanitization(String),

    #[error("not implemented: {0}")]
    NotImplemented(&'static str),

    #[error("not found: {0}")]
    NotFound(String),
}

/// Convenience result alias for `tuta-core`.
pub type CoreResult<T> = Result<T, CoreError>;
