import type { BackendBridge } from "./bridge"
import { decodeMailSlice } from "./codec"
import type { Folder, MailBody, MailSlice, MailSortOrder, OfflineMutation, SearchQuery, SearchResponse, SyncDelta } from "./types"

interface TauriChannel<T> {
	onmessage: ((message: T) => void) | null
}

interface TauriCoreApi {
	invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>
	Channel: new <T>() => TauriChannel<T>
}

function toArrayBuffer(payload: ArrayBuffer | Uint8Array | number[]): ArrayBuffer {
	if (payload instanceof ArrayBuffer) {
		return payload
	}
	if (payload instanceof Uint8Array) {
		const copy = new Uint8Array(payload.byteLength)
		copy.set(payload)
		return copy.buffer
	}
	return new Uint8Array(payload).buffer
}

/**
 * Native Tauri v2 `BackendBridge` implementation using `invoke`,
 * binary `tauri::ipc::Response` (`ArrayBuffer`), and `Channel<SyncDelta>`.
 */
export class TauriBackendBridge implements BackendBridge {
	private readonly apiLoader: () => Promise<TauriCoreApi>

	constructor(apiLoader?: () => Promise<TauriCoreApi>) {
		this.apiLoader =
			apiLoader ??
			(async () => {
				try {
					const core = await import("@tauri-apps/api/core")
					return {
						invoke: core.invoke,
						Channel: core.Channel,
					}
				} catch {
					const tauri = (globalThis as { __TAURI__?: { core?: TauriCoreApi } }).__TAURI__
					if (tauri?.core) {
						return tauri.core
					}
					throw new Error("Tauri core API unavailable in this runtime")
				}
			})
	}

	async getTranslations(locale: string): Promise<Record<string, string>> {
		const api = await this.apiLoader()
		return api.invoke<Record<string, string>>("get_translations", { locale })
	}

	async listLocales(): Promise<string[]> {
		const api = await this.apiLoader()
		return api.invoke<string[]>("list_locales")
	}

	async login(baseUrl: string, mailAddress: string, passphrase: string): Promise<string> {
		const api = await this.apiLoader()
		return api.invoke<string>("login_tuta", {
			baseUrl,
			mailAddress,
			passphrase,
		})
	}

	async triggerSync(): Promise<void> {
		const api = await this.apiLoader()
		await api.invoke<void>("trigger_sync")
	}

	async listFolders(): Promise<Folder[]> {
		const api = await this.apiLoader()
		return api.invoke<Folder[]>("list_folders")
	}

	async getMailSlice(folderId: string, offset: number, limit: number, sort: MailSortOrder = "dateDesc"): Promise<MailSlice> {
		const buffer = await this.getMailSliceRaw(folderId, offset, limit, sort)
		return decodeMailSlice(buffer)
	}

	async getMailSliceRaw(folderId: string, offset: number, limit: number, sort: MailSortOrder = "dateDesc"): Promise<ArrayBuffer> {
		const api = await this.apiLoader()
		const raw = await api.invoke<ArrayBuffer | Uint8Array | number[]>("get_mail_slice_raw", {
			folderId,
			offset,
			limit,
			sort,
		})
		return toArrayBuffer(raw)
	}

	async searchMails(query: SearchQuery): Promise<SearchResponse> {
		const api = await this.apiLoader()
		return api.invoke<SearchResponse>("search_mails", { query })
	}

	async getMailBody(mailId: string): Promise<MailBody | null> {
		const api = await this.apiLoader()
		return api.invoke<MailBody | null>("get_mail_body", { mailId })
	}

	async getAttachmentBytes(mailId: string, attachmentId: string): Promise<ArrayBuffer> {
		const api = await this.apiLoader()
		const raw = await api.invoke<ArrayBuffer | Uint8Array | number[]>("get_attachment_bytes", {
			mailId,
			attachmentId,
		})
		return toArrayBuffer(raw)
	}

	async enqueueMutation(mutation: OfflineMutation): Promise<number> {
		const api = await this.apiLoader()
		return api.invoke<number>("enqueue_mutation", { mutation })
	}

	async subscribeUpdates(callback: (delta: SyncDelta) => void): Promise<() => void> {
		const api = await this.apiLoader()
		const channel = new api.Channel<SyncDelta>()
		channel.onmessage = callback
		await api.invoke<void>("subscribe_updates", { onDelta: channel })
		return () => {
			channel.onmessage = null
		}
	}
}
