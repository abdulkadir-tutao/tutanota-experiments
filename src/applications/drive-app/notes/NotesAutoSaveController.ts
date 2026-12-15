export type AutoSaveStatus = "idle" | "dirty" | "saving" | "saved" | "conflict" | "error"

export interface AutoSaveTimerAdapter {
	setTimeout(fn: () => void, ms: number): unknown
	clearTimeout(id: unknown): void
}

const defaultTimerAdapter: AutoSaveTimerAdapter = {
	setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
	clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
}

export class NotesAutoSaveController<Payload> {
	private timerId: unknown = null
	private pendingPayload: Payload | null = null
	private inFlightPromise: Promise<void> | null = null
	private queuedFollowUp: boolean = false
	private disposed: boolean = false
	private _status: AutoSaveStatus = "idle"

	constructor(
		private readonly saveFn: (payload: Payload) => Promise<{ conflict?: boolean } | void>,
		private readonly onStatusChange: (status: AutoSaveStatus, error?: unknown) => void,
		private readonly debounceMs: number = 1500,
		private readonly timer: AutoSaveTimerAdapter = defaultTimerAdapter,
	) {}

	get status(): AutoSaveStatus {
		return this._status
	}

	get hasPendingChanges(): boolean {
		return this.pendingPayload != null || this.queuedFollowUp
	}

	markDirty(payload: Payload): void {
		if (this.disposed) return
		this.pendingPayload = payload
		if (this.inFlightPromise != null) {
			this.queuedFollowUp = true
		}
		this.setStatus("dirty")

		if (this.timerId != null) {
			this.timer.clearTimeout(this.timerId)
			this.timerId = null
		}
		this.timerId = this.timer.setTimeout(() => {
			this.timerId = null
			void this.flushNow()
		}, this.debounceMs)
	}

	async flushNow(): Promise<void> {
		if (this.disposed) return
		if (this.timerId != null) {
			this.timer.clearTimeout(this.timerId)
			this.timerId = null
		}

		if (this.inFlightPromise != null) {
			if (this.pendingPayload != null) {
				this.queuedFollowUp = true
			}
			await this.inFlightPromise
			return
		}

		if (this.pendingPayload == null) {
			return
		}

		const payload = this.pendingPayload
		this.pendingPayload = null
		this.queuedFollowUp = false
		this.setStatus("saving")

		this.inFlightPromise = (async () => {
			try {
				const result = await this.saveFn(payload)
				if (this.disposed) return
				if (result && result.conflict) {
					this.setStatus("conflict")
				} else if (this.pendingPayload == null && !this.queuedFollowUp) {
					this.setStatus("saved")
				}
			} catch (e) {
				if (!this.disposed) {
					this.setStatus("error", e)
				}
			} finally {
				this.inFlightPromise = null
			}
		})()

		await this.inFlightPromise

		if (!this.disposed && (this.queuedFollowUp || this.pendingPayload != null)) {
			this.queuedFollowUp = false
			await this.flushNow()
		}
	}

	cancel(): void {
		if (this.timerId != null) {
			this.timer.clearTimeout(this.timerId)
			this.timerId = null
		}
		this.pendingPayload = null
		this.queuedFollowUp = false
		if (!this.disposed && this.inFlightPromise == null) {
			this.setStatus("idle")
		}
	}

	dispose(): void {
		this.disposed = true
		if (this.timerId != null) {
			this.timer.clearTimeout(this.timerId)
			this.timerId = null
		}
		this.pendingPayload = null
		this.queuedFollowUp = false
	}

	private setStatus(status: AutoSaveStatus, error?: unknown): void {
		this._status = status
		this.onStatusChange(status, error)
	}
}
