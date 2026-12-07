use std::collections::HashMap;

use tauri::ipc::{Channel, Response};
use tauri::State;
use tokio::sync::broadcast::error::RecvError;
use tuta_core::codec::encode_cbor;
use tuta_core::i18n::I18nCatalog;
use tuta_core::models::{
    Folder, MailBody, MailSortOrder, OfflineMutation, SearchQuery, SearchResponse, SyncDelta,
    SyncState,
};
use tuta_core::seeder::seed_mock_dataset;
use tuta_core::storage::SliceQuery;
use tuta_core::sync::tuta_adapter::{TutaAuthRequest, TutaSdkSession};
use tuta_core::sync::SyncEngine;

use crate::state::AppState;

/// Fetch folder tree with cached unread/total counts from local SQLite.
#[tauri::command]
pub async fn list_folders(state: State<'_, AppState>) -> Result<Vec<Folder>, String> {
    state
        .storage
        .list_folders()
        .await
        .map_err(|err| err.to_string())
}

/// Fetch a paginated viewport slice encoded as raw CBOR bytes (`tauri::ipc::Response`)
/// to avoid massive JSON serialization overhead across IPC.
#[tauri::command]
pub async fn get_mail_slice_raw(
    state: State<'_, AppState>,
    folder_id: String,
    offset: u32,
    limit: u32,
    sort: Option<MailSortOrder>,
) -> Result<Response, String> {
    let slice = state
        .storage
        .get_mail_slice(SliceQuery {
            folder_id,
            offset,
            limit,
            sort: sort.unwrap_or_default(),
        })
        .await
        .map_err(|err| err.to_string())?;

    let bytes = encode_cbor(&slice).map_err(|err| err.to_string())?;
    Ok(Response::new(bytes))
}

/// Run a local full-text search query via Tantivy.
#[tauri::command]
pub async fn search_mails(
    state: State<'_, AppState>,
    query: SearchQuery,
) -> Result<SearchResponse, String> {
    state
        .search
        .search(query)
        .await
        .map_err(|err| err.to_string())
}

/// Fetch a cached, sanitized email body for isolated WebView rendering,
/// falling back to the attached `tuta-sdk` session if not cached locally yet.
#[tauri::command]
pub async fn get_mail_body(
    state: State<'_, AppState>,
    mail_id: String,
) -> Result<Option<MailBody>, String> {
    if let Some(cached) = state
        .storage
        .get_mail_body(&mail_id)
        .await
        .map_err(|err| err.to_string())?
    {
        return Ok(Some(cached));
    }

    state
        .sync
        .fetch_and_cache_body(&mail_id)
        .await
        .map_err(|err| err.to_string())
}

/// Return raw binary attachment bytes via `tauri::ipc::Response`.
#[tauri::command]
pub async fn get_attachment_bytes(
    _state: State<'_, AppState>,
    mail_id: String,
    attachment_id: String,
) -> Result<Response, String> {
    let payload = format!(
        "%PDF-1.4\n% Tuta Mail Attachment Placeholder\n% mail_id={mail_id} attachment_id={attachment_id}\n%%EOF\n"
    );
    Ok(Response::new(payload.into_bytes()))
}

/// Persist an offline-first mutation to the durable local queue and emit a coalesced folder update.
#[tauri::command]
pub async fn enqueue_mutation(
    state: State<'_, AppState>,
    mutation: OfflineMutation,
) -> Result<u64, String> {
    let target_folder = match &mutation {
        OfflineMutation::MoveToFolder {
            target_folder_id, ..
        } => target_folder_id.clone(),
        OfflineMutation::Archive { .. } => "archive".to_owned(),
        _ => "inbox".to_owned(),
    };

    let queue_id = state
        .storage
        .enqueue_mutation(mutation)
        .await
        .map_err(|err| err.to_string())?;

    state.emit_delta(SyncDelta::FolderUpdated {
        folder_id: target_folder,
        affected_count: 1,
    });

    Ok(queue_id)
}

/// Subscribe to coalesced sync delta notifications over a Tauri v2 `Channel`.
#[tauri::command]
pub async fn subscribe_updates(
    state: State<'_, AppState>,
    on_delta: Channel<SyncDelta>,
) -> Result<(), String> {
    let current_state = state.sync.state().await;
    on_delta
        .send(SyncDelta::SyncStateChanged {
            state: current_state,
        })
        .map_err(|err| err.to_string())?;

    let mut rx = state.subscribe_deltas();
    state.sync_runtime.spawn(async move {
        loop {
            match rx.recv().await {
                Ok(delta) => {
                    if on_delta.send(delta).is_err() {
                        break;
                    }
                }
                Err(RecvError::Lagged(skipped)) => {
                    log::warn!("delta subscriber lagged by {skipped} events");
                }
                Err(RecvError::Closed) => break,
            }
        }
    });

    Ok(())
}

/// Seed `count` deterministic mock emails on demand and notify subscribed UI listeners.
#[tauri::command]
pub async fn seed_mock_data(
    state: State<'_, AppState>,
    count: Option<u32>,
) -> Result<u64, String> {
    let mail_count = usize::try_from(count.unwrap_or(10_000)).unwrap_or(10_000);
    let stats = seed_mock_dataset(&*state.storage, &*state.search, mail_count)
        .await
        .map_err(|err| err.to_string())?;

    state.emit_delta(SyncDelta::FolderUpdated {
        folder_id: "inbox".to_owned(),
        affected_count: u32::try_from(stats.mail_count).unwrap_or(u32::MAX),
    });

    Ok(u64::try_from(stats.mail_count).unwrap_or(u64::MAX))
}

/// Authenticate against a real Tuta server (e.g. `https://app.tuta.com`) and sync mailbox data.
#[tauri::command]
pub async fn login_tuta(
    state: State<'_, AppState>,
    base_url: String,
    mail_address: String,
    passphrase: String,
) -> Result<String, String> {
    state.emit_delta(SyncDelta::SyncStateChanged {
        state: SyncState::Syncing,
    });

    let session = TutaSdkSession::login_with_passphrase(TutaAuthRequest {
        base_url,
        mail_address,
        passphrase,
        data_dir: state.data_dir.join("sdk_cache"),
    })
    .await
    .map_err(|err| {
        state.emit_delta(SyncDelta::SyncStateChanged {
            state: SyncState::Error {
                message: err.to_string(),
            },
        });
        err.to_string()
    })?;

    let user_id = session.user_id().unwrap_or_default();
    state.sync.attach_session(session).await;

    trigger_sync_internal(&state).await?;
    Ok(user_id)
}

/// Trigger an immediate incremental sync pass and flush queued offline mutations.
#[tauri::command]
pub async fn trigger_sync(state: State<'_, AppState>) -> Result<(), String> {
    state.emit_delta(SyncDelta::SyncStateChanged {
        state: SyncState::Syncing,
    });
    trigger_sync_internal(&state).await
}

async fn trigger_sync_internal(state: &AppState) -> Result<(), String> {
    if let Err(err) = state.sync.trigger_sync().await {
        state.emit_delta(SyncDelta::SyncStateChanged {
            state: state.sync.state().await,
        });
        return Err(err.to_string());
    }

    if let Ok(folders) = state.storage.list_folders().await {
        for folder in folders {
            state.emit_delta(SyncDelta::FolderUpdated {
                folder_id: folder.id,
                affected_count: folder.total_count,
            });
        }
    }
    state.emit_delta(SyncDelta::SyncStateChanged {
        state: SyncState::Idle,
    });
    Ok(())
}

/// Resolve translation key/value pairs for `locale` from Tuta's existing translation files.
#[tauri::command]
pub async fn get_translations(locale: String) -> Result<HashMap<String, String>, String> {
    let catalog = I18nCatalog::load(&locale).map_err(|err| err.to_string())?;
    Ok(catalog.merged_keys())
}

/// List supported Tuta locale codes.
#[tauri::command]
pub async fn list_locales() -> Result<Vec<String>, String> {
    Ok(I18nCatalog::supported_locales())
}
