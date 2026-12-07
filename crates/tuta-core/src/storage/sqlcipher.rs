use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use async_trait::async_trait;
use rusqlite::{params, Connection, OptionalExtension, Transaction};

use crate::error::{CoreError, CoreResult};
use crate::models::{
    AttachmentMeta, Folder, MailBody, MailSlice, MailSortOrder, MailSummary, OfflineMutation,
    QueuedMutation,
};
use crate::sanitizer::EmailHtmlSanitizer;
use crate::storage::{SliceQuery, StorageBackend};

const MIGRATION_1_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    folder_type TEXT NOT NULL,
    unread_count INTEGER NOT NULL DEFAULT 0,
    total_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS mails (
    id TEXT PRIMARY KEY,
    folder_id TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    sender_address TEXT NOT NULL,
    subject TEXT NOT NULL,
    timestamp_ms INTEGER NOT NULL,
    snippet TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    has_attachments INTEGER NOT NULL DEFAULT 0,
    is_starred INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_mails_folder_ts
    ON mails(folder_id, timestamp_ms DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_mails_folder_sender
    ON mails(folder_id, sender_name ASC, timestamp_ms DESC);

CREATE INDEX IF NOT EXISTS idx_mails_folder_subject
    ON mails(folder_id, subject ASC, timestamp_ms DESC);

CREATE TABLE IF NOT EXISTS mail_bodies (
    mail_id TEXT PRIMARY KEY,
    sanitized_html TEXT NOT NULL,
    plain_text TEXT NOT NULL,
    attachments_json TEXT NOT NULL,
    updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS offline_mutations (
    queue_id INTEGER PRIMARY KEY AUTOINCREMENT,
    mutation_json TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_retry_at_ms INTEGER NOT NULL DEFAULT 0,
    created_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mutations_pending
    ON offline_mutations(next_retry_at_ms ASC, queue_id ASC);
"#;

/// Configuration for opening an encrypted local SQLCipher database.
#[derive(Debug, Clone)]
pub struct SqlCipherConfig {
    pub db_path: PathBuf,
    pub cipher_key: String,
}

/// Native encrypted SQLite storage backend powered by `rusqlite` + `SQLCipher`.
#[derive(Clone)]
pub struct SqlCipherStorage {
    config: SqlCipherConfig,
    conn: Arc<Mutex<Option<Connection>>>,
    sanitizer: EmailHtmlSanitizer,
}

impl std::fmt::Debug for SqlCipherStorage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SqlCipherStorage")
            .field("db_path", &self.config.db_path)
            .finish_non_exhaustive()
    }
}

impl SqlCipherStorage {
    /// Create a new `SqlCipherStorage` handle for the configured database path and key.
    #[must_use]
    pub fn new(config: SqlCipherConfig) -> Self {
        Self {
            config,
            conn: Arc::new(Mutex::new(None)),
            sanitizer: EmailHtmlSanitizer::new(),
        }
    }

    /// Inspect the configured database path and key settings.
    #[must_use]
    pub fn config(&self) -> &SqlCipherConfig {
        &self.config
    }

    async fn with_conn<F, R>(&self, f: F) -> CoreResult<R>
    where
        F: FnOnce(&mut Connection) -> CoreResult<R> + Send + 'static,
        R: Send + 'static,
    {
        let conn_arc = Arc::clone(&self.conn);
        tokio::task::spawn_blocking(move || {
            let mut guard = conn_arc
                .lock()
                .map_err(|_| CoreError::Storage("storage mutex poisoned".to_owned()))?;
            let Some(conn) = guard.as_mut() else {
                return Err(CoreError::Storage("database not initialized".to_owned()));
            };
            f(conn)
        })
        .await
        .map_err(|err| CoreError::Storage(format!("storage task panicked: {err}")))?
    }
}

fn now_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

fn map_sqlite_err(err: rusqlite::Error) -> CoreError {
    CoreError::Storage(err.to_string())
}

fn run_migrations(conn: &mut Connection) -> CoreResult<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            applied_at_ms INTEGER NOT NULL
        );",
    )
    .map_err(map_sqlite_err)?;

    let already_applied: Option<i64> = conn
        .query_row(
            "SELECT version FROM schema_migrations WHERE version = 1",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(map_sqlite_err)?;

    if already_applied.is_none() {
        let tx = conn.transaction().map_err(map_sqlite_err)?;
        tx.execute_batch(MIGRATION_1_SQL).map_err(map_sqlite_err)?;
        tx.execute(
            "INSERT INTO schema_migrations (version, applied_at_ms) VALUES (1, ?1)",
            params![now_epoch_ms()],
        )
        .map_err(map_sqlite_err)?;
        tx.commit().map_err(map_sqlite_err)?;
    }

    Ok(())
}

fn refresh_folder_counts(tx: &Transaction<'_>, folder_ids: &HashSet<String>) -> CoreResult<()> {
    if folder_ids.is_empty() {
        return Ok(());
    }

    let mut stmt = tx
        .prepare(
            "UPDATE folders
             SET total_count = (SELECT COUNT(*) FROM mails WHERE folder_id = ?1),
                 unread_count = (SELECT COUNT(*) FROM mails WHERE folder_id = ?1 AND is_read = 0)
             WHERE id = ?1",
        )
        .map_err(map_sqlite_err)?;

    for folder_id in folder_ids {
        stmt.execute(params![folder_id]).map_err(map_sqlite_err)?;
    }

    Ok(())
}

fn apply_optimistic_mutation(tx: &Transaction<'_>, mutation: &OfflineMutation) -> CoreResult<()> {
    let mut touched_folders = HashSet::new();

    match mutation {
        OfflineMutation::MarkRead { mail_id, is_read } => {
            let folder_id: Option<String> = tx
                .query_row(
                    "SELECT folder_id FROM mails WHERE id = ?1",
                    params![mail_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(map_sqlite_err)?;

            tx.execute(
                "UPDATE mails SET is_read = ?2 WHERE id = ?1",
                params![mail_id, i64::from(*is_read)],
            )
            .map_err(map_sqlite_err)?;

            if let Some(fid) = folder_id {
                touched_folders.insert(fid);
            }
        }
        OfflineMutation::MoveToFolder {
            mail_id,
            target_folder_id,
        } => {
            let old_folder_id: Option<String> = tx
                .query_row(
                    "SELECT folder_id FROM mails WHERE id = ?1",
                    params![mail_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(map_sqlite_err)?;

            tx.execute(
                "UPDATE mails SET folder_id = ?2 WHERE id = ?1",
                params![mail_id, target_folder_id],
            )
            .map_err(map_sqlite_err)?;

            if let Some(old_fid) = old_folder_id {
                touched_folders.insert(old_fid);
            }
            touched_folders.insert(target_folder_id.clone());
        }
        OfflineMutation::Archive { mail_id } => {
            let old_folder_id: Option<String> = tx
                .query_row(
                    "SELECT folder_id FROM mails WHERE id = ?1",
                    params![mail_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(map_sqlite_err)?;

            tx.execute(
                "UPDATE mails SET folder_id = 'archive' WHERE id = ?1",
                params![mail_id],
            )
            .map_err(map_sqlite_err)?;

            if let Some(old_fid) = old_folder_id {
                touched_folders.insert(old_fid);
            }
            touched_folders.insert("archive".to_owned());
        }
        OfflineMutation::Delete { mail_id } => {
            let old_folder_id: Option<String> = tx
                .query_row(
                    "SELECT folder_id FROM mails WHERE id = ?1",
                    params![mail_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(map_sqlite_err)?;

            tx.execute("DELETE FROM mails WHERE id = ?1", params![mail_id])
                .map_err(map_sqlite_err)?;
            tx.execute("DELETE FROM mail_bodies WHERE mail_id = ?1", params![mail_id])
                .map_err(map_sqlite_err)?;

            if let Some(old_fid) = old_folder_id {
                touched_folders.insert(old_fid);
            }
        }
        OfflineMutation::SendDraft { .. } => {}
    }

    refresh_folder_counts(tx, &touched_folders)
}

#[async_trait]
impl StorageBackend for SqlCipherStorage {
    async fn initialize(&self) -> CoreResult<()> {
        let db_path = self.config.db_path.clone();
        let cipher_key = self.config.cipher_key.clone();
        let conn_arc = Arc::clone(&self.conn);

        tokio::task::spawn_blocking(move || {
            if db_path != Path::new(":memory:") {
                if let Some(parent) = db_path.parent() {
                    if !parent.as_os_str().is_empty() {
                        std::fs::create_dir_all(parent).map_err(|err| {
                            CoreError::Storage(format!("failed to create db directory: {err}"))
                        })?;
                    }
                }
            }

            let mut conn = Connection::open(&db_path).map_err(map_sqlite_err)?;
            conn.pragma_update(None, "key", &cipher_key)
                .map_err(map_sqlite_err)?;

            // Force SQLCipher to read page 1 immediately so wrong keys fail fast.
            let _: i64 = conn
                .query_row("SELECT count(*) FROM sqlite_master", [], |row| row.get(0))
                .map_err(|err| CoreError::Storage(format!("SQLCipher key verification failed: {err}")))?;

            conn.execute_batch(
                "PRAGMA journal_mode = WAL;
                 PRAGMA synchronous = NORMAL;
                 PRAGMA temp_store = MEMORY;
                 PRAGMA foreign_keys = ON;
                 PRAGMA cache_size = -16000;",
            )
            .map_err(map_sqlite_err)?;

            run_migrations(&mut conn)?;

            let mut guard = conn_arc
                .lock()
                .map_err(|_| CoreError::Storage("storage mutex poisoned".to_owned()))?;
            *guard = Some(conn);
            Ok(())
        })
        .await
        .map_err(|err| CoreError::Storage(format!("initialize task panicked: {err}")))?
    }

    async fn upsert_folders(&self, folders: &[Folder]) -> CoreResult<()> {
        let folders = folders.to_vec();
        self.with_conn(move |conn| {
            let tx = conn.transaction().map_err(map_sqlite_err)?;
            {
                let mut stmt = tx
                    .prepare(
                        "INSERT INTO folders (id, name, folder_type, unread_count, total_count)
                         VALUES (?1, ?2, ?3, ?4, ?5)
                         ON CONFLICT(id) DO UPDATE SET
                             name = excluded.name,
                             folder_type = excluded.folder_type,
                             unread_count = excluded.unread_count,
                             total_count = excluded.total_count",
                    )
                    .map_err(map_sqlite_err)?;

                for folder in &folders {
                    stmt.execute(params![
                        folder.id,
                        folder.name,
                        folder.folder_type,
                        i64::from(folder.unread_count),
                        i64::from(folder.total_count),
                    ])
                    .map_err(map_sqlite_err)?;
                }
            }
            tx.commit().map_err(map_sqlite_err)?;
            Ok(())
        })
        .await
    }

    async fn list_folders(&self) -> CoreResult<Vec<Folder>> {
        self.with_conn(|conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT id, name, folder_type, unread_count, total_count
                     FROM folders
                     ORDER BY id ASC",
                )
                .map_err(map_sqlite_err)?;

            let rows = stmt
                .query_map([], |row| {
                    let unread: i64 = row.get(3)?;
                    let total: i64 = row.get(4)?;
                    Ok(Folder {
                        id: row.get(0)?,
                        name: row.get(1)?,
                        folder_type: row.get(2)?,
                        unread_count: u32::try_from(unread.max(0)).unwrap_or(u32::MAX),
                        total_count: u32::try_from(total.max(0)).unwrap_or(u32::MAX),
                    })
                })
                .map_err(map_sqlite_err)?;

            let mut folders = Vec::new();
            for row in rows {
                folders.push(row.map_err(map_sqlite_err)?);
            }
            Ok(folders)
        })
        .await
    }

    async fn get_mail_slice(&self, query: SliceQuery) -> CoreResult<MailSlice> {
        self.with_conn(move |conn| {
            let cached_total: Option<i64> = conn
                .query_row(
                    "SELECT total_count FROM folders WHERE id = ?1",
                    params![&query.folder_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(map_sqlite_err)?;

            let total_count_i64 = match cached_total {
                Some(total) => total,
                None => conn
                    .query_row(
                        "SELECT COUNT(*) FROM mails WHERE folder_id = ?1",
                        params![&query.folder_id],
                        |row| row.get(0),
                    )
                    .map_err(map_sqlite_err)?,
            };

            let sql = match query.sort {
                MailSortOrder::DateDesc => {
                    "SELECT id, folder_id, sender_name, sender_address, subject, timestamp_ms, snippet, is_read, has_attachments, is_starred
                     FROM mails
                     WHERE folder_id = ?1
                     ORDER BY timestamp_ms DESC, id DESC
                     LIMIT ?2 OFFSET ?3"
                }
                MailSortOrder::DateAsc => {
                    "SELECT id, folder_id, sender_name, sender_address, subject, timestamp_ms, snippet, is_read, has_attachments, is_starred
                     FROM mails
                     WHERE folder_id = ?1
                     ORDER BY timestamp_ms ASC, id ASC
                     LIMIT ?2 OFFSET ?3"
                }
                MailSortOrder::SenderAsc => {
                    "SELECT id, folder_id, sender_name, sender_address, subject, timestamp_ms, snippet, is_read, has_attachments, is_starred
                     FROM mails
                     WHERE folder_id = ?1
                     ORDER BY sender_name ASC, timestamp_ms DESC
                     LIMIT ?2 OFFSET ?3"
                }
                MailSortOrder::SubjectAsc => {
                    "SELECT id, folder_id, sender_name, sender_address, subject, timestamp_ms, snippet, is_read, has_attachments, is_starred
                     FROM mails
                     WHERE folder_id = ?1
                     ORDER BY subject ASC, timestamp_ms DESC
                     LIMIT ?2 OFFSET ?3"
                }
            };

            let mut stmt = conn.prepare_cached(sql).map_err(map_sqlite_err)?;
            let rows = stmt
                .query_map(
                    params![&query.folder_id, i64::from(query.limit), i64::from(query.offset)],
                    |row| {
                        let is_read: i64 = row.get(7)?;
                        let has_attachments: i64 = row.get(8)?;
                        let is_starred: i64 = row.get(9)?;
                        Ok(MailSummary {
                            id: row.get(0)?,
                            folder_id: row.get(1)?,
                            sender_name: row.get(2)?,
                            sender_address: row.get(3)?,
                            subject: row.get(4)?,
                            timestamp_ms: row.get(5)?,
                            snippet: row.get(6)?,
                            is_read: is_read != 0,
                            has_attachments: has_attachments != 0,
                            is_starred: is_starred != 0,
                        })
                    },
                )
                .map_err(map_sqlite_err)?;

            let mut items = Vec::with_capacity(query.limit as usize);
            for row in rows {
                items.push(row.map_err(map_sqlite_err)?);
            }

            Ok(MailSlice {
                folder_id: query.folder_id,
                offset: query.offset,
                total_count: u32::try_from(total_count_i64.max(0)).unwrap_or(u32::MAX),
                items,
            })
        })
        .await
    }

    async fn get_mail_body(&self, mail_id: &str) -> CoreResult<Option<MailBody>> {
        let mail_id = mail_id.to_owned();
        self.with_conn(move |conn| {
            let row: Option<(String, String, String, String)> = conn
                .query_row(
                    "SELECT mail_id, sanitized_html, plain_text, attachments_json
                     FROM mail_bodies
                     WHERE mail_id = ?1",
                    params![mail_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
                )
                .optional()
                .map_err(map_sqlite_err)?;

            match row {
                Some((id, sanitized_html, plain_text, attachments_json)) => {
                    let attachments: Vec<AttachmentMeta> = serde_json::from_str(&attachments_json)
                        .map_err(|err| CoreError::Serialization(err.to_string()))?;
                    Ok(Some(MailBody {
                        mail_id: id,
                        sanitized_html,
                        plain_text,
                        attachments,
                    }))
                }
                None => Ok(None),
            }
        })
        .await
    }

    async fn upsert_mail_summaries(&self, mails: &[MailSummary]) -> CoreResult<usize> {
        if mails.is_empty() {
            return Ok(0);
        }

        let mails = mails.to_vec();
        self.with_conn(move |conn| {
            let tx = conn.transaction().map_err(map_sqlite_err)?;
            let mut touched_folders = HashSet::new();

            {
                let mut stmt = tx
                    .prepare_cached(
                        "INSERT INTO mails (
                             id, folder_id, sender_name, sender_address, subject,
                             timestamp_ms, snippet, is_read, has_attachments, is_starred
                         )
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                         ON CONFLICT(id) DO UPDATE SET
                             folder_id = excluded.folder_id,
                             sender_name = excluded.sender_name,
                             sender_address = excluded.sender_address,
                             subject = excluded.subject,
                             timestamp_ms = excluded.timestamp_ms,
                             snippet = excluded.snippet,
                             is_read = excluded.is_read,
                             has_attachments = excluded.has_attachments,
                             is_starred = excluded.is_starred",
                    )
                    .map_err(map_sqlite_err)?;

                for mail in &mails {
                    touched_folders.insert(mail.folder_id.clone());
                    stmt.execute(params![
                        mail.id,
                        mail.folder_id,
                        mail.sender_name,
                        mail.sender_address,
                        mail.subject,
                        mail.timestamp_ms,
                        mail.snippet,
                        i64::from(mail.is_read),
                        i64::from(mail.has_attachments),
                        i64::from(mail.is_starred),
                    ])
                    .map_err(map_sqlite_err)?;
                }
            }

            refresh_folder_counts(&tx, &touched_folders)?;
            tx.commit().map_err(map_sqlite_err)?;
            Ok(mails.len())
        })
        .await
    }

    async fn put_mail_body(&self, body: &MailBody) -> CoreResult<()> {
        let sanitized_html = self.sanitizer.sanitize(&body.sanitized_html);
        let mail_id = body.mail_id.clone();
        let plain_text = body.plain_text.clone();
        let attachments_json = serde_json::to_string(&body.attachments)
            .map_err(|err| CoreError::Serialization(err.to_string()))?;

        self.with_conn(move |conn| {
            conn.execute(
                "INSERT INTO mail_bodies (
                     mail_id, sanitized_html, plain_text, attachments_json, updated_at_ms
                 )
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(mail_id) DO UPDATE SET
                     sanitized_html = excluded.sanitized_html,
                     plain_text = excluded.plain_text,
                     attachments_json = excluded.attachments_json,
                     updated_at_ms = excluded.updated_at_ms",
                params![
                    mail_id,
                    sanitized_html,
                    plain_text,
                    attachments_json,
                    now_epoch_ms(),
                ],
            )
            .map_err(map_sqlite_err)?;
            Ok(())
        })
        .await
    }

    async fn enqueue_mutation(&self, mutation: OfflineMutation) -> CoreResult<u64> {
        let mutation_json = serde_json::to_string(&mutation)
            .map_err(|err| CoreError::Serialization(err.to_string()))?;

        self.with_conn(move |conn| {
            let tx = conn.transaction().map_err(map_sqlite_err)?;
            let now_ms = now_epoch_ms();
            tx.execute(
                "INSERT INTO offline_mutations (
                     mutation_json, attempts, next_retry_at_ms, created_at_ms
                 ) VALUES (?1, 0, ?2, ?2)",
                params![mutation_json, now_ms],
            )
            .map_err(map_sqlite_err)?;

            let queue_id = u64::try_from(tx.last_insert_rowid().max(0)).unwrap_or(0);
            apply_optimistic_mutation(&tx, &mutation)?;
            tx.commit().map_err(map_sqlite_err)?;
            Ok(queue_id)
        })
        .await
    }

    async fn pending_mutations(&self, limit: usize) -> CoreResult<Vec<QueuedMutation>> {
        let limit_i64 = i64::try_from(limit).unwrap_or(i64::MAX);
        self.with_conn(move |conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT queue_id, mutation_json, attempts, next_retry_at_ms, created_at_ms
                     FROM offline_mutations
                     ORDER BY next_retry_at_ms ASC, queue_id ASC
                     LIMIT ?1",
                )
                .map_err(map_sqlite_err)?;

            let rows = stmt
                .query_map(params![limit_i64], |row| {
                    let queue_id: i64 = row.get(0)?;
                    let mutation_json: String = row.get(1)?;
                    let attempts: i64 = row.get(2)?;
                    let next_retry_at_ms: i64 = row.get(3)?;
                    let created_at_ms: i64 = row.get(4)?;
                    Ok((
                        queue_id,
                        mutation_json,
                        attempts,
                        next_retry_at_ms,
                        created_at_ms,
                    ))
                })
                .map_err(map_sqlite_err)?;

            let mut out = Vec::new();
            for row in rows {
                let (queue_id, mutation_json, attempts, next_retry_at_ms, created_at_ms) =
                    row.map_err(map_sqlite_err)?;
                let mutation: OfflineMutation = serde_json::from_str(&mutation_json)
                    .map_err(|err| CoreError::Serialization(err.to_string()))?;
                out.push(QueuedMutation {
                    queue_id: u64::try_from(queue_id.max(0)).unwrap_or(0),
                    mutation,
                    attempts: u32::try_from(attempts.max(0)).unwrap_or(u32::MAX),
                    next_retry_at_ms,
                    created_at_ms,
                });
            }
            Ok(out)
        })
        .await
    }

    async fn complete_mutation(&self, queue_id: u64) -> CoreResult<()> {
        let queue_id_i64 = i64::try_from(queue_id).unwrap_or(i64::MAX);
        self.with_conn(move |conn| {
            conn.execute(
                "DELETE FROM offline_mutations WHERE queue_id = ?1",
                params![queue_id_i64],
            )
            .map_err(map_sqlite_err)?;
            Ok(())
        })
        .await
    }
}
