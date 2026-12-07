pub mod engine;

#[cfg(all(feature = "sdk", not(target_arch = "wasm32")))]
pub mod tuta_adapter;

use std::collections::{BTreeMap, BTreeSet};

use async_trait::async_trait;

use crate::error::CoreResult;
use crate::models::{SyncDelta, SyncState};

/// Exponential backoff configuration for resilient network and rate-limit recovery.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BackoffPolicy {
    pub initial_delay_ms: u64,
    pub max_delay_ms: u64,
    pub multiplier: u32,
}

impl Default for BackoffPolicy {
    fn default() -> Self {
        Self {
            initial_delay_ms: 1_000,
            max_delay_ms: 60_000,
            multiplier: 2,
        }
    }
}

impl BackoffPolicy {
    /// Compute the capped exponential delay in milliseconds for a 0-based retry attempt.
    #[must_use]
    pub fn delay_for_attempt(&self, attempt: u32) -> u64 {
        let factor = u64::from(self.multiplier).saturating_pow(attempt.min(16));
        self.initial_delay_ms
            .saturating_mul(factor)
            .min(self.max_delay_ms)
    }
}

/// Coalesces rapid bursts of WebSocket/entity updates in Rust so the WebView receives
/// compact folder-level invalidations instead of main-thread event storms.
#[derive(Debug, Default)]
pub struct DeltaCoalescer {
    folder_counts: BTreeMap<String, u32>,
    ready_bodies: BTreeSet<String>,
}

impl DeltaCoalescer {
    /// Create an empty delta coalescer.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Accumulate a folder update count into the current batch.
    pub fn record_folder_update(&mut self, folder_id: impl Into<String>, count: u32) {
        let entry = self.folder_counts.entry(folder_id.into()).or_insert(0);
        *entry = entry.saturating_add(count);
    }

    /// Record that a mail body has been decrypted, sanitized, and cached locally.
    pub fn record_body_ready(&mut self, mail_id: impl Into<String>) {
        self.ready_bodies.insert(mail_id.into());
    }

    /// Drain all accumulated deltas as a deduplicated, deterministic batch.
    pub fn drain(&mut self) -> Vec<SyncDelta> {
        let mut deltas = Vec::with_capacity(self.folder_counts.len() + self.ready_bodies.len());
        let folder_counts = std::mem::take(&mut self.folder_counts);
        for (folder_id, affected_count) in folder_counts {
            deltas.push(SyncDelta::FolderUpdated {
                folder_id,
                affected_count,
            });
        }
        let ready_bodies = std::mem::take(&mut self.ready_bodies);
        for mail_id in ready_bodies {
            deltas.push(SyncDelta::MailBodyReady { mail_id });
        }
        deltas
    }
}

/// Background synchronization and offline mutation replay engine.
#[async_trait]
pub trait SyncEngine: Send + Sync {
    /// Start background WebSocket/REST synchronization and mutation replay.
    async fn start(&self) -> CoreResult<()>;

    /// Gracefully stop background sync tasks.
    async fn stop(&self) -> CoreResult<()>;

    /// Trigger an immediate incremental sync pass (coalesced if already syncing).
    async fn trigger_sync(&self) -> CoreResult<()>;

    /// Replay queued offline mutations with exponential backoff.
    async fn flush_mutations(&self) -> CoreResult<usize>;

    /// Read the current sync lifecycle state.
    async fn state(&self) -> SyncState;
}
