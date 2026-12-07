use std::path::PathBuf;
use std::sync::Arc;

use tutasdk::bindings::native_file_client::NativeFileClient;
use tutasdk::entities::generated::tutanota::{Mail, MailDetailsBlob, MailSetEntry};
use tutasdk::folder_system::MailSetKind;
use tutasdk::login::{CredentialType, Credentials};
use tutasdk::net::native_rest_client::NativeRestClient;
use tutasdk::{CustomId, GeneratedId, IdTupleGenerated, ListLoadDirection, LoggedInSdk, Sdk};

use crate::error::{CoreError, CoreResult};
use crate::models::{Folder, MailBody, MailSummary, OfflineMutation};
use crate::sanitizer::EmailHtmlSanitizer;

/// Passphrase login parameters for establishing a `tuta-sdk` session.
#[derive(Debug, Clone)]
pub struct TutaAuthRequest {
    pub base_url: String,
    pub mail_address: String,
    pub passphrase: String,
    pub data_dir: PathBuf,
}

/// Stored credential parameters for resuming an existing `tuta-sdk` session.
#[derive(Debug, Clone)]
pub struct TutaSessionResume {
    pub base_url: String,
    pub login: String,
    pub user_id: String,
    pub access_token: String,
    pub encrypted_passphrase_key: Vec<u8>,
    pub data_dir: PathBuf,
}

/// Authenticated `tuta-sdk/rust` session adapter used by `TutaSyncEngine`.
pub struct TutaSdkSession {
    sdk: Arc<LoggedInSdk>,
    sanitizer: EmailHtmlSanitizer,
}

impl std::fmt::Debug for TutaSdkSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TutaSdkSession")
            .field("user_id", &self.user_id())
            .finish()
    }
}

fn build_sdk(base_url: String, data_dir: PathBuf) -> CoreResult<Sdk> {
    std::fs::create_dir_all(&data_dir)
        .map_err(|err| CoreError::Sync(format!("failed to create SDK data dir: {err}")))?;
    let rest_client = Arc::new(
        NativeRestClient::try_new()
            .map_err(|err| CoreError::Sync(format!("failed to init NativeRestClient: {err}")))?,
    );
    let file_client = Arc::new(
        NativeFileClient::try_new(data_dir)
            .map_err(|err| CoreError::Sync(format!("failed to init NativeFileClient: {err}")))?,
    );
    Ok(Sdk::new_without_suspension(base_url, rest_client, file_client))
}

fn format_id_tuple(id: &IdTupleGenerated) -> String {
    format!("{}/{}", id.list_id, id.element_id)
}

fn parse_id_tuple(raw: &str) -> Option<IdTupleGenerated> {
    let (list_id, element_id) = raw.split_once('/')?;
    if list_id.is_empty() || element_id.is_empty() {
        return None;
    }
    Some(IdTupleGenerated::new(
        GeneratedId(list_id.to_owned()),
        GeneratedId(element_id.to_owned()),
    ))
}

impl TutaSdkSession {
    /// Authenticate with mail address + passphrase and create a Tuta session.
    pub async fn login_with_passphrase(req: TutaAuthRequest) -> CoreResult<Self> {
        let sdk = build_sdk(req.base_url, req.data_dir)?;
        let logged_in = sdk
            .create_session(&req.mail_address, &req.passphrase)
            .await
            .map_err(|err| CoreError::Sync(format!("tuta-sdk login failed: {err}")))?;
        Ok(Self {
            sdk: logged_in,
            sanitizer: EmailHtmlSanitizer::new(),
        })
    }

    /// Resume a persisted Tuta session using stored encrypted credentials.
    pub async fn resume_session(req: TutaSessionResume) -> CoreResult<Self> {
        let sdk = build_sdk(req.base_url, req.data_dir)?;
        let credentials = Credentials {
            login: req.login,
            user_id: GeneratedId(req.user_id),
            access_token: req.access_token,
            encrypted_passphrase_key: req.encrypted_passphrase_key,
            credential_type: CredentialType::Internal,
        };
        let logged_in = sdk
            .login(credentials)
            .await
            .map_err(|err| CoreError::Sync(format!("tuta-sdk resume_session failed: {err}")))?;
        Ok(Self {
            sdk: logged_in,
            sanitizer: EmailHtmlSanitizer::new(),
        })
    }

    /// Return the authenticated Tuta user ID if available.
    #[must_use]
    pub fn user_id(&self) -> Option<String> {
        self.sdk.get_user_id().map(|id| id.to_string())
    }

    /// Fetch the user's mailbox folders via `tuta-sdk::MailFacade` and map them to `Folder` DTOs.
    pub async fn fetch_folders(&self) -> CoreResult<Vec<Folder>> {
        let (folders, _) = self.fetch_folders_and_mails(0).await?;
        Ok(folders)
    }

    /// Fetch system mailbox folders and up to `per_folder_limit` decrypted mail headers per folder.
    pub async fn fetch_folders_and_mails(
        &self,
        per_folder_limit: usize,
    ) -> CoreResult<(Vec<Folder>, Vec<MailSummary>)> {
        let mail_facade = self.sdk.mail_facade();
        let crypto_client = mail_facade.get_crypto_entity_client();
        let mailbox = mail_facade
            .load_user_mailbox()
            .await
            .map_err(|err| CoreError::Sync(format!("failed to load mailbox: {err}")))?;
        let folder_system = mail_facade
            .load_folders_for_mailbox(&mailbox)
            .await
            .map_err(|err| CoreError::Sync(format!("failed to load folders: {err}")))?;

        let kinds = [
            (MailSetKind::Inbox, "inbox"),
            (MailSetKind::Sent, "sent"),
            (MailSetKind::Draft, "drafts"),
            (MailSetKind::Archive, "archive"),
            (MailSetKind::Trash, "trash"),
            (MailSetKind::Spam, "spam"),
        ];

        let mut folders = Vec::new();
        let mut mails = Vec::new();

        for (kind, folder_type) in kinds {
            let Some(mail_set) = folder_system.system_folder_by_type(kind) else {
                continue;
            };
            let folder_id = mail_set
                ._id
                .as_ref()
                .map_or_else(|| folder_type.to_owned(), |id| id.element_id.to_string());

            folders.push(Folder {
                id: folder_id.clone(),
                name: mail_set.name.clone(),
                folder_type: folder_type.to_owned(),
                unread_count: 0,
                total_count: 0,
            });

            if per_folder_limit == 0 {
                continue;
            }

            let entries: Vec<MailSetEntry> = crypto_client
                .load_range::<MailSetEntry, CustomId>(
                    &mail_set.entries,
                    &CustomId("zzzzzzzzzzzz".to_owned()),
                    per_folder_limit,
                    ListLoadDirection::DESC,
                )
                .await
                .map_err(|err| {
                    CoreError::Sync(format!("failed to load entries for {folder_type}: {err}"))
                })?;

            for entry in entries {
                match crypto_client.load::<Mail, IdTupleGenerated>(&entry.mail).await {
                    Ok(mail) => {
                        let timestamp_ms = i64::try_from(mail.receivedDate.as_millis()).unwrap_or(0);
                        let sender_name = if mail.sender.name.is_empty() {
                            mail.sender.address.clone()
                        } else {
                            mail.sender.name.clone()
                        };
                        mails.push(MailSummary {
                            id: format_id_tuple(&entry.mail),
                            folder_id: folder_id.clone(),
                            sender_name,
                            sender_address: mail.sender.address,
                            subject: mail.subject.clone(),
                            timestamp_ms,
                            snippet: mail.subject,
                            is_read: !mail.unread,
                            has_attachments: !mail.attachments.is_empty(),
                            is_starred: false,
                        });
                    }
                    Err(err) => {
                        log::warn!("skipping mail {}: {err}", format_id_tuple(&entry.mail));
                    }
                }
            }
        }

        Ok((folders, mails))
    }

    /// Load and sanitize a single email's `MailDetailsBlob` body from the server.
    pub async fn fetch_mail_body(&self, mail_id: &str) -> CoreResult<Option<MailBody>> {
        let Some(id_tuple) = parse_id_tuple(mail_id) else {
            return Ok(None);
        };

        let crypto_client = self.sdk.mail_facade().get_crypto_entity_client();
        let mail: Mail = crypto_client
            .load::<Mail, IdTupleGenerated>(&id_tuple)
            .await
            .map_err(|err| CoreError::Sync(format!("failed to load mail {mail_id}: {err}")))?;

        let Some(details_id) = mail.mailDetails else {
            return Ok(None);
        };

        let blob: MailDetailsBlob = crypto_client
            .load::<MailDetailsBlob, IdTupleGenerated>(&details_id)
            .await
            .map_err(|err| {
                CoreError::Sync(format!("failed to load mailDetails for {mail_id}: {err}"))
            })?;

        let raw_html = blob
            .details
            .body
            .compressedText
            .or(blob.details.body.text)
            .unwrap_or_default();
        let sanitized_html = self.sanitizer.sanitize(&raw_html);

        Ok(Some(MailBody {
            mail_id: mail_id.to_owned(),
            sanitized_html,
            plain_text: raw_html,
            attachments: Vec::new(),
        }))
    }

    /// Replay a locally queued offline mutation against the live Tuta REST API.
    pub async fn replay_mutation(&self, mutation: &OfflineMutation) -> CoreResult<()> {
        let mail_facade = self.sdk.mail_facade();
        match mutation {
            OfflineMutation::MarkRead { mail_id, is_read } => {
                if let Some(id) = parse_id_tuple(mail_id) {
                    mail_facade
                        .set_unread_status_for_mails(vec![id], !*is_read)
                        .await
                        .map_err(|err| CoreError::Sync(format!("markRead replay failed: {err}")))?;
                }
            }
            OfflineMutation::Archive { mail_id } => {
                if let Some(id) = parse_id_tuple(mail_id) {
                    mail_facade
                        .archive_mails(vec![id])
                        .await
                        .map_err(|err| CoreError::Sync(format!("archive replay failed: {err}")))?;
                }
            }
            OfflineMutation::Delete { mail_id } => {
                if let Some(id) = parse_id_tuple(mail_id) {
                    mail_facade
                        .trash_mails(vec![id])
                        .await
                        .map_err(|err| CoreError::Sync(format!("delete replay failed: {err}")))?;
                }
            }
            OfflineMutation::MoveToFolder { .. } | OfflineMutation::SendDraft { .. } => {}
        }
        Ok(())
    }
}
