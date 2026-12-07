import type { Folder, MailBody, MailSlice, MailSortOrder, OfflineMutation, SearchQuery, SearchResponse, SyncDelta } from "./types"

/**
 * Unified transport facade implemented by both the native Tauri v2 shell
 * and the browser WASM Web Worker backend.
 *
 * The UI reads strictly from local storage via this interface and never blocks on network calls.
 */
export interface BackendBridge {
	/** Load translation key/value pairs for `locale` from Tuta's translation catalog. */
	getTranslations(locale: string): Promise<Record<string, string>>

	/** List supported locale codes. */
	listLocales(): Promise<string[]>

	/** Authenticate against a Tuta server (e.g. `https://app.tuta.com`) and return the user ID. */
	login(baseUrl: string, mailAddress: string, passphrase: string): Promise<string>

	/** Trigger an immediate incremental sync pass and flush queued offline mutations. */
	triggerSync(): Promise<void>

	/** Fetch folder tree with cached unread/total counts from local storage. */
	listFolders(): Promise<Folder[]>

	/**
	 * Fetch a paginated viewport window of mail headers.
	 * Native transport receives a raw binary ArrayBuffer (CBOR) via `tauri::ipc::Response`
	 * and decodes it without giant JSON strings.
	 */
	getMailSlice(folderId: string, offset: number, limit: number, sort?: MailSortOrder): Promise<MailSlice>

	/** Fetch raw binary-encoded slice directly for zero-copy worker/virtualizer pipelines. */
	getMailSliceRaw(folderId: string, offset: number, limit: number, sort?: MailSortOrder): Promise<ArrayBuffer>

	/** Full-text local search via Tantivy (native) or WASM index (web). */
	searchMails(query: SearchQuery): Promise<SearchResponse>

	/** Fetch sanitized HTML body + metadata for a single mail ID. */
	getMailBody(mailId: string): Promise<MailBody | null>

	/** Stream or fetch a binary attachment payload without JSON base64 overhead. */
	getAttachmentBytes(mailId: string, attachmentId: string): Promise<ArrayBuffer>

	/** Enqueue an offline-first mutation (optimistic local update + durable sync queue). */
	enqueueMutation(mutation: OfflineMutation): Promise<number>

	/**
	 * Subscribe to coalesced delta notifications (e.g. "folder X updated, refetch visible slice").
	 * Backed by Tauri v2 `Channel` on native and Worker `MessagePort` on web.
	 * Returns an unsubscribe cleanup function.
	 */
	subscribeUpdates(callback: (delta: SyncDelta) => void): Promise<() => void>
}
