import type { BackendBridge } from "./bridge"
import { MockBackendBridge } from "./mock-bridge"
import { TauriBackendBridge } from "./tauri-bridge"
import { WasmWorkerBackendBridge } from "./wasm-bridge"

export type { BackendBridge } from "./bridge"
export { decodeCbor, decodeMailSlice } from "./codec"
export { MockBackendBridge } from "./mock-bridge"
export { TauriBackendBridge } from "./tauri-bridge"
export { WasmWorkerBackendBridge } from "./wasm-bridge"
export type {
	AttachmentMeta,
	Folder,
	MailBody,
	MailSlice,
	MailSortOrder,
	MailSummary,
	OfflineMutation,
	SearchHit,
	SearchQuery,
	SearchResponse,
	SyncDelta,
	SyncState,
} from "./types"

/** Returns true when executing inside a Tauri v2 WebView. */
export function isTauriEnvironment(): boolean {
	return typeof globalThis !== "undefined" && "__TAURI_INTERNALS__" in globalThis
}

/**
 * Instantiate the appropriate `BackendBridge` for the active runtime:
 * - Native Tauri v2 shell (`TauriBackendBridge`) on Desktop/Android/iOS
 * - Dedicated Web Worker (`WasmWorkerBackendBridge`) in browser environments
 * - In-memory fallback (`MockBackendBridge`) in headless/SSR environments without Workers
 */
export function createBackendBridge(): BackendBridge {
	if (isTauriEnvironment()) {
		return new TauriBackendBridge()
	}
	if (typeof Worker !== "undefined") {
		return new WasmWorkerBackendBridge()
	}
	return new MockBackendBridge(10_000)
}
