export interface UrlObjectAdapter {
	createObjectURL(blob: Blob): string
	revokeObjectURL(url: string): void
}

const defaultUrlAdapter: UrlObjectAdapter = {
	createObjectURL: (blob: Blob) => URL.createObjectURL(blob),
	revokeObjectURL: (url: string) => URL.revokeObjectURL(url),
}

interface CacheEntry {
	bytes: Uint8Array<ArrayBuffer>
	mimeType: string
	objectUrl: string | null
}

/**
 * Bounded LRU cache for decrypted preview byte buffers and their Object URLs.
 * Every eviction, deletion, or clear revokes any allocated Blob Object URL.
 */
export class PreviewBlobCache {
	private readonly entries = new Map<string, CacheEntry>()
	private readonly transientUrls = new Set<string>()
	private totalBytes = 0

	constructor(
		private readonly maxBytes: number = 50 * 1024 * 1024,
		private readonly maxItems: number = 20,
		private readonly urlAdapter: UrlObjectAdapter = defaultUrlAdapter,
	) {}

	get size(): number {
		return this.entries.size
	}

	get currentBytes(): number {
		return this.totalBytes
	}

	has(key: string): boolean {
		return this.entries.has(key)
	}

	getBytes(key: string): Uint8Array<ArrayBuffer> | null {
		const entry = this.entries.get(key)
		if (entry == null) {
			return null
		}
		// Refresh LRU position
		this.entries.delete(key)
		this.entries.set(key, entry)
		return entry.bytes
	}

	putBytes(key: string, bytes: Uint8Array<ArrayBuffer>, mimeType: string): void {
		if (this.entries.has(key)) {
			this.delete(key)
		}

		if (bytes.byteLength > this.maxBytes || this.maxItems <= 0) {
			return
		}

		while (this.entries.size >= this.maxItems || (this.entries.size > 0 && this.totalBytes + bytes.byteLength > this.maxBytes)) {
			const oldestKey = this.entries.keys().next().value
			if (oldestKey == null) break
			this.delete(oldestKey)
		}

		this.entries.set(key, {
			bytes,
			mimeType,
			objectUrl: null,
		})
		this.totalBytes += bytes.byteLength
	}

	/**
	 * Returns a Blob URL for the cached entry (or creates a transient URL if the item was too large to cache).
	 */
	getOrCreateObjectUrl(key: string, bytes: Uint8Array<ArrayBuffer>, mimeType: string): { url: string; cached: boolean } {
		const existing = this.entries.get(key)
		if (existing != null) {
			// Refresh LRU position
			this.entries.delete(key)
			this.entries.set(key, existing)
			if (existing.objectUrl == null) {
				existing.objectUrl = this.urlAdapter.createObjectURL(new Blob([existing.bytes], { type: mimeType || existing.mimeType }))
			}
			return { url: existing.objectUrl, cached: true }
		}

		const url = this.urlAdapter.createObjectURL(new Blob([bytes], { type: mimeType }))
		this.transientUrls.add(url)
		return { url, cached: false }
	}

	revokeTransientUrl(url: string): void {
		if (this.transientUrls.has(url)) {
			this.transientUrls.delete(url)
			this.urlAdapter.revokeObjectURL(url)
		}
	}

	revokeObjectUrl(key: string): void {
		const entry = this.entries.get(key)
		if (entry?.objectUrl != null) {
			this.urlAdapter.revokeObjectURL(entry.objectUrl)
			entry.objectUrl = null
		}
	}

	delete(key: string): void {
		const entry = this.entries.get(key)
		if (entry == null) {
			return
		}
		if (entry.objectUrl != null) {
			this.urlAdapter.revokeObjectURL(entry.objectUrl)
		}
		this.totalBytes -= entry.bytes.byteLength
		this.entries.delete(key)
	}

	clear(): void {
		for (const entry of this.entries.values()) {
			if (entry.objectUrl != null) {
				this.urlAdapter.revokeObjectURL(entry.objectUrl)
			}
		}
		this.entries.clear()
		this.totalBytes = 0

		for (const url of this.transientUrls) {
			this.urlAdapter.revokeObjectURL(url)
		}
		this.transientUrls.clear()
	}
}

export const previewBlobCache = new PreviewBlobCache()
