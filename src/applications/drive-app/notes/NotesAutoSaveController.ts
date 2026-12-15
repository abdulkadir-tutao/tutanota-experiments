export type AutoSaveStatus = "idle" | "dirty" | "saved_offline" | "saving" | "saved" | "conflict" | "error"

export interface AutoSaveTimerAdapter {
	setTimeout(fn: () => void, ms: number): unknown
	clearTimeout(id: unknown): void
}

const defaultTimerAdapter: AutoSaveTimerAdapter = {
	setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
	clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
}

/** Matches MailEditor's AUTOSAVE_LOCAL_TIMEOUT (5s): checkpoints edits to offline storage while typing. */
export const LOCAL_AUTOSAVE_TIMEOUT_MS = 5_000

/** Matches MailEditor's AUTOSAVE_REMOTE_TIMEOUT (5m): syncs idle note draft to Drive without uploading while typing. */
export const REMOTE_AUTOSAVE_TIMEOUT_MS = 5 * 60 * 1_000

export interface NotesAutoSaveResult {
	conflict?: boolean
	savedOfflineOnly?: boolean
}

export interface NotesAutoSaveOptions<Payload> {
	saveRemoteFn: (payload: Payload) => Promise<NotesAutoSaveResult | void>
	saveLocalFn?: (payload: Payload) => Promise<void>
	onStatusChange: (status: AutoSaveStatus, error?: unknown) => void
	localThrottleMs?: number
	remoteDebounceMs?: number
	timer?: AutoSaveTimerAdapter
}

/**
 * Two-tier draft-style autosave controller modeled on MailEditor:
 * - Local tier (throttled, default 5s): checkpoints edits into encrypted SQLCipher offline storage while typing.
 * - Remote tier (debounced, default 5m idle): uploads to Tuta Drive only after inactivity or explicit flush
 *   (Save button, Ctrl+S, note switch, or leaving the editor), never on every keystroke.
 */
export class NotesAutoSaveController<Payload> {
	private localTimerId: unknown = null
	private remoteTimerId: unknown = null
	private pendingLocalPayload: Payload | null = null
	private pendingRemotePayload: Payload | null = null
	private inFlightLocalPromise: Promise<void> | null = null
	private inFlightRemotePromise: Promise<void> | null = null
	private queuedRemoteFollowUp: boolean = false
	private disposed: boolean = false
	private _status: AutoSaveStatus = "idle"

	private readonly saveRemoteFn: (payload: Payload) => Promise<NotesAutoSaveResult | void>
	private readonly saveLocalFn: ((payload: Payload) => Promise<void>) | null
	private readonly onStatusChange: (status: AutoSaveStatus, error?: unknown) => void
	private readonly localThrottleMs: number
	private readonly remoteDebounceMs: number
	private readonly timer: AutoSaveTimerAdapter

	constructor(options: NotesAutoSaveOptions<Payload>) {
		this.saveRemoteFn = options.saveRemoteFn
		this.saveLocalFn = options.saveLocalFn ?? null
		this.onStatusChange = options.onStatusChange
		this.localThrottleMs = options.localThrottleMs ?? LOCAL_AUTOSAVE_TIMEOUT_MS
		this.remoteDebounceMs = options.remoteDebounceMs ?? REMOTE_AUTOSAVE_TIMEOUT_MS
		this.timer = options.timer ?? defaultTimerAdapter
	}

	get status(): AutoSaveStatus {
		return this._status
	}

	get hasPendingChanges(): boolean {
		return this.pendingRemotePayload != null || this.pendingLocalPayload != null || this.queuedRemoteFollowUp
	}

	markDirty(payload: Payload): void {
		if (this.disposed) return
		this.pendingLocalPayload = payload
		this.pendingRemotePayload = payload
		if (this.inFlightRemotePromise != null) {
			this.queuedRemoteFollowUp = true
		}
		this.setStatus("dirty")

		// Throttled local checkpoint: start timer only if not already running so continuous typing saves every 5s.
		if (this.saveLocalFn != null && this.localTimerId == null) {
			this.localTimerId = this.timer.setTimeout(() => {
				this.localTimerId = null
				void this.flushLocalNow()
			}, this.localThrottleMs)
		}

		// Debounced remote Drive save: resets on every edit so Drive is never hit while actively typing.
		if (this.remoteTimerId != null) {
			this.timer.clearTimeout(this.remoteTimerId)
			this.remoteTimerId = null
		}
		this.remoteTimerId = this.timer.setTimeout(() => {
			this.remoteTimerId = null
			void this.flushNow()
		}, this.remoteDebounceMs)
	}

	async flushLocalNow(): Promise<void> {
		if (this.disposed || this.saveLocalFn == null) return
		if (this.localTimerId != null) {
			this.timer.clearTimeout(this.localTimerId)
			this.localTimerId = null
		}

		if (this.inFlightLocalPromise != null) {
			await this.inFlightLocalPromise
		}

		if (this.disposed || this.pendingLocalPayload == null) {
			return
		}

		const payload = this.pendingLocalPayload
		this.pendingLocalPayload = null
		const localFn = this.saveLocalFn

		this.inFlightLocalPromise = (async () => {
			try {
				await localFn(payload)
				if (!this.disposed && this.inFlightRemotePromise == null && this.pendingLocalPayload == null) {
					if (this.pendingRemotePayload != null) {
						this.setStatus("saved_offline")
					}
				}
			} catch (e) {
				console.warn("Failed to save local note draft:", e)
			} finally {
				this.inFlightLocalPromise = null
			}
		})()

		await this.inFlightLocalPromise
	}

	async flushNow(): Promise<void> {
		if (this.disposed) return
		if (this.remoteTimerId != null) {
			this.timer.clearTimeout(this.remoteTimerId)
			this.remoteTimerId = null
		}

		await this.flushLocalNow()

		if (this.inFlightRemotePromise != null) {
			if (this.pendingRemotePayload != null) {
				this.queuedRemoteFollowUp = true
			}
			await this.inFlightRemotePromise
			return
		}

		if (this.pendingRemotePayload == null) {
			return
		}

		const payload = this.pendingRemotePayload
		this.pendingRemotePayload = null
		this.queuedRemoteFollowUp = false
		this.setStatus("saving")

		this.inFlightRemotePromise = (async () => {
			try {
				const result = await this.saveRemoteFn(payload)
				if (this.disposed) return
				if (result && result.conflict) {
					this.setStatus("conflict")
				} else if (result && result.savedOfflineOnly) {
					this.setStatus("saved_offline")
				} else if (this.pendingRemotePayload == null && !this.queuedRemoteFollowUp) {
					this.setStatus("saved")
				}
			} catch (e) {
				if (!this.disposed) {
					this.setStatus("error", e)
				}
			} finally {
				this.inFlightRemotePromise = null
			}
		})()

		await this.inFlightRemotePromise

		if (!this.disposed && (this.queuedRemoteFollowUp || this.pendingRemotePayload != null)) {
			this.queuedRemoteFollowUp = false
			await this.flushNow()
		}
	}

	cancel(): void {
		if (this.localTimerId != null) {
			this.timer.clearTimeout(this.localTimerId)
			this.localTimerId = null
		}
		if (this.remoteTimerId != null) {
			this.timer.clearTimeout(this.remoteTimerId)
			this.remoteTimerId = null
		}
		this.pendingLocalPayload = null
		this.pendingRemotePayload = null
		this.queuedRemoteFollowUp = false
		if (!this.disposed && this.inFlightRemotePromise == null) {
			this.setStatus("idle")
		}
	}

	dispose(): void {
		this.disposed = true
		if (this.localTimerId != null) {
			this.timer.clearTimeout(this.localTimerId)
			this.localTimerId = null
		}
		if (this.remoteTimerId != null) {
			this.timer.clearTimeout(this.remoteTimerId)
			this.remoteTimerId = null
		}
		this.pendingLocalPayload = null
		this.pendingRemotePayload = null
		this.queuedRemoteFollowUp = false
	}

	private setStatus(status: AutoSaveStatus, error?: unknown): void {
		this._status = status
		this.onStatusChange(status, error)
	}
}
