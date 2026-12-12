export interface AiStreamListener {
	onChunk(chunk: string): void
	onEnd(): void
	onError(errorMessage: string): void
}

class AiStreamRegistry {
	private readonly listeners = new Map<string, AiStreamListener>()

	register(requestId: string, listener: AiStreamListener): void {
		this.listeners.set(requestId, listener)
	}

	unregister(requestId: string): void {
		this.listeners.delete(requestId)
	}

	handleChunk(requestId: string, chunk: string): void {
		this.listeners.get(requestId)?.onChunk(chunk)
	}

	handleEnd(requestId: string): void {
		const listener = this.listeners.get(requestId)
		this.listeners.delete(requestId)
		listener?.onEnd()
	}

	handleError(requestId: string, errorMessage: string): void {
		const listener = this.listeners.get(requestId)
		this.listeners.delete(requestId)
		listener?.onError(errorMessage)
	}
}

export const aiStreamRegistry = new AiStreamRegistry()
