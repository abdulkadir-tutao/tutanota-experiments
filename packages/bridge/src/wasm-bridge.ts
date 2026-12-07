import type { BackendBridge } from "./bridge"
import type { Folder, MailBody, MailSlice, MailSortOrder, OfflineMutation, SearchQuery, SearchResponse, SyncDelta } from "./types"
import type { WorkerOutboundMessage, WorkerRpcRequest } from "./wasm-worker"

interface PendingCall {
	resolve: (value: unknown) => void
	reject: (reason: Error) => void
}

/**
 * Browser Web Worker + WASM `BackendBridge` implementation.
 *
 * Keeps all sorting, full-text search, sanitization, and binary slicing off the UI main thread.
 */
export class WasmWorkerBackendBridge implements BackendBridge {
	private readonly workerFactory: () => Worker
	private worker: Worker | null = null
	private nextRequestId = 1
	private readonly pending = new Map<number, PendingCall>()
	private readonly deltaListeners = new Set<(delta: SyncDelta) => void>()

	constructor(workerFactory?: () => Worker) {
		this.workerFactory =
			workerFactory ??
			(() =>
				new Worker(new URL("./wasm-worker.ts", import.meta.url), {
					type: "module",
				}))
	}

	protected ensureWorker(): Worker {
		if (!this.worker) {
			const worker = this.workerFactory()
			worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
				const msg = event.data
				if (msg.type === "delta") {
					for (const listener of this.deltaListeners) {
						listener(msg.delta)
					}
					return
				}
				const entry = this.pending.get(msg.id)
				if (!entry) {
					return
				}
				this.pending.delete(msg.id)
				if (msg.ok) {
					entry.resolve(msg.result)
				} else {
					entry.reject(new Error(msg.error))
				}
			}
			worker.onerror = (event) => {
				const err = new Error(event.message || "WASM worker error")
				for (const entry of this.pending.values()) {
					entry.reject(err)
				}
				this.pending.clear()
			}
			this.worker = worker
		}
		return this.worker
	}

	private call<T>(method: WorkerRpcRequest["method"], params: Record<string, unknown> = {}): Promise<T> {
		const worker = this.ensureWorker()
		const id = this.nextRequestId++
		return new Promise<T>((resolve, reject) => {
			this.pending.set(id, {
				resolve: resolve as (value: unknown) => void,
				reject,
			})
			const req: WorkerRpcRequest = { id, method, params }
			worker.postMessage(req)
		})
	}

	async getTranslations(locale: string): Promise<Record<string, string>> {
		return this.call<Record<string, string>>("getTranslations", { locale })
	}

	async listLocales(): Promise<string[]> {
		return this.call<string[]>("listLocales")
	}

	async login(baseUrl: string, mailAddress: string, passphrase: string): Promise<string> {
		return this.call<string>("login", { baseUrl, mailAddress, passphrase })
	}

	async triggerSync(): Promise<void> {
		await this.call<void>("triggerSync")
	}

	async listFolders(): Promise<Folder[]> {
		return this.call<Folder[]>("listFolders")
	}

	async getMailSlice(folderId: string, offset: number, limit: number, sort: MailSortOrder = "dateDesc"): Promise<MailSlice> {
		return this.call<MailSlice>("getMailSlice", {
			folderId,
			offset,
			limit,
			sort,
		})
	}

	async getMailSliceRaw(folderId: string, offset: number, limit: number, sort: MailSortOrder = "dateDesc"): Promise<ArrayBuffer> {
		return this.call<ArrayBuffer>("getMailSliceRaw", {
			folderId,
			offset,
			limit,
			sort,
		})
	}

	async searchMails(query: SearchQuery): Promise<SearchResponse> {
		return this.call<SearchResponse>("searchMails", { query })
	}

	async getMailBody(mailId: string): Promise<MailBody | null> {
		return this.call<MailBody | null>("getMailBody", { mailId })
	}

	async getAttachmentBytes(mailId: string, attachmentId: string): Promise<ArrayBuffer> {
		return this.call<ArrayBuffer>("getAttachmentBytes", {
			mailId,
			attachmentId,
		})
	}

	async enqueueMutation(mutation: OfflineMutation): Promise<number> {
		return this.call<number>("enqueueMutation", { mutation })
	}

	async subscribeUpdates(callback: (delta: SyncDelta) => void): Promise<() => void> {
		this.ensureWorker()
		this.deltaListeners.add(callback)
		callback({ kind: "syncStateChanged", state: { status: "idle" } })
		return () => {
			this.deltaListeners.delete(callback)
		}
	}

	dispose(): void {
		if (this.worker) {
			this.worker.terminate()
			this.worker = null
		}
		this.pending.clear()
		this.deltaListeners.clear()
	}
}
