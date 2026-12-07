use js_sys::Uint8Array;
use wasm_bindgen::prelude::*;

use crate::codec::encode_cbor;
use crate::models::{MailSortOrder, OfflineMutation};
use crate::sanitizer::EmailHtmlSanitizer;
use crate::storage::wasm::WasmStorage;
use crate::storage::{SliceQuery, StorageBackend};

fn js_err(err: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&err.to_string())
}

fn parse_sort(sort: &str) -> MailSortOrder {
    match sort {
        "dateAsc" => MailSortOrder::DateAsc,
        "senderAsc" => MailSortOrder::SenderAsc,
        "subjectAsc" => MailSortOrder::SubjectAsc,
        _ => MailSortOrder::DateDesc,
    }
}

/// WebAssembly Worker facade exposing `tuta-core` storage, CBOR slicing, and HTML sanitization.
#[wasm_bindgen]
pub struct WasmTutaCore {
    storage: WasmStorage,
    sanitizer: EmailHtmlSanitizer,
}

#[wasm_bindgen]
impl WasmTutaCore {
    /// Construct a new WASM core instance bound to `db_name`.
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new(db_name: String) -> Self {
        Self {
            storage: WasmStorage::new(db_name),
            sanitizer: EmailHtmlSanitizer::new(),
        }
    }

    /// Initialize local browser storage.
    pub async fn initialize(&self) -> Result<(), JsValue> {
        self.storage.initialize().await.map_err(js_err)
    }

    /// Sanitize untrusted email HTML inside WASM before touching the DOM.
    #[must_use]
    pub fn sanitize_html(&self, raw_html: &str) -> String {
        self.sanitizer.sanitize(raw_html)
    }

    /// Return cached folder metadata as JSON.
    pub async fn list_folders_json(&self) -> Result<String, JsValue> {
        let folders = self.storage.list_folders().await.map_err(js_err)?;
        serde_json::to_string(&folders).map_err(js_err)
    }

    /// Return a paginated mail slice encoded as CBOR `Uint8Array` (matching native IPC).
    pub async fn get_mail_slice_cbor(
        &self,
        folder_id: String,
        offset: u32,
        limit: u32,
        sort: String,
    ) -> Result<Uint8Array, JsValue> {
        let slice = self
            .storage
            .get_mail_slice(SliceQuery {
                folder_id,
                offset,
                limit,
                sort: parse_sort(&sort),
            })
            .await
            .map_err(js_err)?;

        let bytes = encode_cbor(&slice).map_err(js_err)?;
        Ok(Uint8Array::from(bytes.as_slice()))
    }

    /// Return a cached, sanitized mail body as JSON (`"null"` if absent).
    pub async fn get_mail_body_json(&self, mail_id: String) -> Result<String, JsValue> {
        let body = self.storage.get_mail_body(&mail_id).await.map_err(js_err)?;
        serde_json::to_string(&body).map_err(js_err)
    }

    /// Enqueue an offline mutation serialized as JSON and return its durable queue ID.
    pub async fn enqueue_mutation_json(&self, mutation_json: String) -> Result<u64, JsValue> {
        let mutation: OfflineMutation =
            serde_json::from_str(&mutation_json).map_err(js_err)?;
        self.storage
            .enqueue_mutation(mutation)
            .await
            .map_err(js_err)
    }
}
