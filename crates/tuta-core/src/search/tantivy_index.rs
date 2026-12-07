use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use async_trait::async_trait;
use tantivy::collector::{Count, TopDocs};
use tantivy::directory::MmapDirectory;
use tantivy::query::{BooleanQuery, Occur, Query, QueryParser, TermQuery};
use tantivy::schema::{Field, IndexRecordOption, Schema, Value, STORED, STRING, TEXT};
use tantivy::snippet::SnippetGenerator;
use tantivy::{doc, Index, IndexReader, IndexWriter, ReloadPolicy, TantivyDocument, Term};

use crate::error::{CoreError, CoreResult};
use crate::models::{MailBody, MailSummary, SearchHit, SearchQuery, SearchResponse};
use crate::search::SearchIndex;

#[derive(Debug, Clone, Copy)]
struct MailFields {
    mail_id: Field,
    folder_id: Field,
    sender: Field,
    subject: Field,
    body: Field,
}

struct TantivyState {
    index: Index,
    reader: IndexReader,
    writer: IndexWriter,
    fields: MailFields,
}

/// Native full-text search backend powered by `tantivy`.
#[derive(Clone)]
pub struct TantivySearchIndex {
    index_dir: Option<PathBuf>,
    state: Arc<Mutex<Option<TantivyState>>>,
}

impl std::fmt::Debug for TantivySearchIndex {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TantivySearchIndex")
            .field("index_dir", &self.index_dir)
            .finish_non_exhaustive()
    }
}

impl TantivySearchIndex {
    /// Create a new `TantivySearchIndex` handle rooted at `index_dir`.
    #[must_use]
    pub fn new(index_dir: impl Into<PathBuf>) -> Self {
        Self {
            index_dir: Some(index_dir.into()),
            state: Arc::new(Mutex::new(None)),
        }
    }

    /// Create an in-memory `TantivySearchIndex` (useful for ephemeral sessions and tests).
    #[must_use]
    pub fn in_memory() -> Self {
        Self {
            index_dir: None,
            state: Arc::new(Mutex::new(None)),
        }
    }

    /// Return the directory where Tantivy index segments are stored (`None` for in-memory).
    #[must_use]
    pub fn index_dir(&self) -> Option<&PathBuf> {
        self.index_dir.as_ref()
    }

    async fn with_state<F, R>(&self, f: F) -> CoreResult<R>
    where
        F: FnOnce(&mut TantivyState) -> CoreResult<R> + Send + 'static,
        R: Send + 'static,
    {
        let state_arc = Arc::clone(&self.state);
        tokio::task::spawn_blocking(move || {
            let mut guard = state_arc
                .lock()
                .map_err(|_| CoreError::Search("search mutex poisoned".to_owned()))?;
            let Some(state) = guard.as_mut() else {
                return Err(CoreError::Search("search index not initialized".to_owned()));
            };
            f(state)
        })
        .await
        .map_err(|err| CoreError::Search(format!("search task panicked: {err}")))?
    }
}

fn build_schema() -> (Schema, MailFields) {
    let mut builder = Schema::builder();
    let mail_id = builder.add_text_field("mail_id", STRING | STORED);
    let folder_id = builder.add_text_field("folder_id", STRING | STORED);
    let sender = builder.add_text_field("sender", TEXT | STORED);
    let subject = builder.add_text_field("subject", TEXT | STORED);
    let body = builder.add_text_field("body", TEXT | STORED);

    let schema = builder.build();
    let fields = MailFields {
        mail_id,
        folder_id,
        sender,
        subject,
        body,
    };
    (schema, fields)
}

fn map_tantivy_err(err: tantivy::TantivyError) -> CoreError {
    CoreError::Search(err.to_string())
}

fn add_mail_doc(
    writer: &IndexWriter,
    fields: MailFields,
    summary: &MailSummary,
    body: Option<&MailBody>,
) -> CoreResult<()> {
    writer.delete_term(Term::from_field_text(fields.mail_id, &summary.id));

    let sender_text = format!("{} {}", summary.sender_name, summary.sender_address);
    let body_text = match body {
        Some(b) if !b.plain_text.is_empty() => format!("{} {}", summary.snippet, b.plain_text),
        _ => summary.snippet.clone(),
    };

    writer
        .add_document(doc!(
            fields.mail_id => summary.id.as_str(),
            fields.folder_id => summary.folder_id.as_str(),
            fields.sender => sender_text,
            fields.subject => summary.subject.as_str(),
            fields.body => body_text,
        ))
        .map_err(map_tantivy_err)?;

    Ok(())
}

#[async_trait]
impl SearchIndex for TantivySearchIndex {
    async fn initialize(&self) -> CoreResult<()> {
        let index_dir = self.index_dir.clone();
        let state_arc = Arc::clone(&self.state);

        tokio::task::spawn_blocking(move || {
            let (schema, fields) = build_schema();
            let index = match index_dir {
                Some(dir) => {
                    std::fs::create_dir_all(&dir).map_err(|err| {
                        CoreError::Search(format!("failed to create index directory: {err}"))
                    })?;
                    let mmap = MmapDirectory::open(&dir)
                        .map_err(|err| CoreError::Search(err.to_string()))?;
                    Index::open_or_create(mmap, schema).map_err(map_tantivy_err)?
                }
                None => Index::create_in_ram(schema),
            };

            let reader = index
                .reader_builder()
                .reload_policy(ReloadPolicy::Manual)
                .try_into()
                .map_err(map_tantivy_err)?;

            let writer = index.writer(50_000_000).map_err(map_tantivy_err)?;

            let mut guard = state_arc
                .lock()
                .map_err(|_| CoreError::Search("search mutex poisoned".to_owned()))?;
            *guard = Some(TantivyState {
                index,
                reader,
                writer,
                fields,
            });
            Ok(())
        })
        .await
        .map_err(|err| CoreError::Search(format!("initialize task panicked: {err}")))?
    }

    async fn index_mail(&self, summary: &MailSummary, body: Option<&MailBody>) -> CoreResult<()> {
        let summary = summary.clone();
        let body = body.cloned();
        self.with_state(move |state| {
            add_mail_doc(&state.writer, state.fields, &summary, body.as_ref())
        })
        .await
    }

    async fn index_mails_batch(&self, mails: &[(MailSummary, Option<MailBody>)]) -> CoreResult<usize> {
        let mails = mails.to_vec();
        self.with_state(move |state| {
            for (summary, body) in &mails {
                add_mail_doc(&state.writer, state.fields, summary, body.as_ref())?;
            }
            Ok(mails.len())
        })
        .await
    }

    async fn remove_mail(&self, mail_id: &str) -> CoreResult<()> {
        let mail_id = mail_id.to_owned();
        self.with_state(move |state| {
            state
                .writer
                .delete_term(Term::from_field_text(state.fields.mail_id, &mail_id));
            Ok(())
        })
        .await
    }

    async fn commit(&self) -> CoreResult<()> {
        self.with_state(|state| {
            state.writer.commit().map_err(map_tantivy_err)?;
            state.reader.reload().map_err(map_tantivy_err)?;
            Ok(())
        })
        .await
    }

    async fn search(&self, query: SearchQuery) -> CoreResult<SearchResponse> {
        self.with_state(move |state| {
            let trimmed = query.query.trim();
            if trimmed.is_empty() {
                return Ok(SearchResponse {
                    total_hits: 0,
                    elapsed_ms: 0,
                    hits: Vec::new(),
                });
            }

            let start = Instant::now();
            let fields = state.fields;

            let mut parser = QueryParser::for_index(
                &state.index,
                vec![fields.subject, fields.sender, fields.body],
            );
            parser.set_field_boost(fields.subject, 2.0);
            parser.set_field_boost(fields.sender, 1.5);

            let (parsed_query, _) = parser.parse_query_lenient(trimmed);

            let final_query: Box<dyn Query> = match query.folder_id.as_deref() {
                Some(fid) if !fid.is_empty() => Box::new(BooleanQuery::new(vec![
                    (Occur::Must, parsed_query),
                    (
                        Occur::Must,
                        Box::new(TermQuery::new(
                            Term::from_field_text(fields.folder_id, fid),
                            IndexRecordOption::Basic,
                        )),
                    ),
                ])),
                _ => parsed_query,
            };

            let searcher = state.reader.searcher();
            let limit = (query.limit as usize).max(1);
            let offset = query.offset as usize;

            let (count, top_docs) = searcher
                .search(&*final_query, &(Count, TopDocs::with_limit(limit).and_offset(offset)))
                .map_err(map_tantivy_err)?;

            let snippet_gen = SnippetGenerator::create(&searcher, &*final_query, fields.body)
                .map_err(map_tantivy_err)?;

            let mut hits = Vec::with_capacity(top_docs.len());
            for (score, doc_addr) in top_docs {
                let retrieved: TantivyDocument =
                    searcher.doc(doc_addr).map_err(map_tantivy_err)?;

                let mail_id = retrieved
                    .get_first(fields.mail_id)
                    .and_then(|v| v.as_str())
                    .unwrap_or_default()
                    .to_owned();
                let folder_id = retrieved
                    .get_first(fields.folder_id)
                    .and_then(|v| v.as_str())
                    .unwrap_or_default()
                    .to_owned();
                let subject = retrieved
                    .get_first(fields.subject)
                    .and_then(|v| v.as_str())
                    .unwrap_or_default();

                let snippet_frag = snippet_gen.snippet_from_doc(&retrieved).fragment().to_owned();
                let snippet = if snippet_frag.is_empty() {
                    subject.to_owned()
                } else {
                    snippet_frag
                };

                hits.push(SearchHit {
                    mail_id,
                    folder_id,
                    score,
                    snippet,
                });
            }

            let elapsed_ms = u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX);

            Ok(SearchResponse {
                total_hits: count as u64,
                elapsed_ms,
                hits,
            })
        })
        .await
    }
}
