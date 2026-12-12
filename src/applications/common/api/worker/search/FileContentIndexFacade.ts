import { tokenize } from "@tutao/utils"
import { FileContentIndexQueue } from "./FileContentIndexQueue"
import { FileContentIndexStore } from "./FileContentIndexStore"
import { FileContentIndexStateInfo, FileContentMatch } from "./SearchTypes"

export type FileContentIndexConfig = {
	enabled: boolean
	allowOnMeteredConnection: boolean
}

export type FileContentQueryOptions = {
	startTimestamp?: number | null
	endTimestamp?: number | null
	folderIds?: readonly Id[] | null
	matchWordOrder?: boolean
}

export interface FileContentIndexFacade {
	configure(config: FileContentIndexConfig): Promise<void>

	setAppInBackground(inBackground: boolean): Promise<void>

	setMeteredConnection(isMetered: boolean): Promise<void>

	setLowMemory(lowMemory: boolean): Promise<void>

	setOffline(offline: boolean): Promise<void>

	notifyUserActivity(cooldownMs?: number): Promise<void>

	searchDriveContent(query: string, options?: FileContentQueryOptions): Promise<FileContentMatch[]>

	searchMailAttachmentContent(query: string, options?: FileContentQueryOptions): Promise<FileContentMatch[]>

	getIndexState(): Promise<FileContentIndexStateInfo>

	clearFileContentIndex(): Promise<void>
}

export class FileContentIndexFacadeImpl implements FileContentIndexFacade {
	constructor(
		private readonly queue: FileContentIndexQueue,
		private readonly store: FileContentIndexStore,
	) {}

	async configure(config: FileContentIndexConfig): Promise<void> {
		this.queue.setAllowOnMeteredConnection(config.allowOnMeteredConnection)
		this.queue.setEnabled(config.enabled)
	}

	async setAppInBackground(inBackground: boolean): Promise<void> {
		this.queue.setAppInBackground(inBackground)
	}

	async setMeteredConnection(isMetered: boolean): Promise<void> {
		this.queue.setMeteredConnection(isMetered)
	}

	async setLowMemory(lowMemory: boolean): Promise<void> {
		this.queue.setLowMemory(lowMemory)
	}

	async setOffline(offline: boolean): Promise<void> {
		this.queue.setOffline(offline)
	}

	async notifyUserActivity(cooldownMs?: number): Promise<void> {
		this.queue.notifyUserActivity(cooldownMs)
	}

	async searchDriveContent(query: string, options: FileContentQueryOptions = {}): Promise<FileContentMatch[]> {
		const tokens = tokenize(query)
		if (tokens.length === 0) {
			return []
		}
		const matchWordOrder = options.matchWordOrder ?? (tokens.length > 1 && query.startsWith('"') && query.endsWith('"'))
		return this.store.search(tokens, {
			parentType: "drive",
			startTimestamp: options.startTimestamp ?? null,
			endTimestamp: options.endTimestamp ?? null,
			folderIds: options.folderIds ?? null,
			matchWordOrder,
		})
	}

	async searchMailAttachmentContent(query: string, options: FileContentQueryOptions = {}): Promise<FileContentMatch[]> {
		const tokens = tokenize(query)
		if (tokens.length === 0) {
			return []
		}
		const matchWordOrder = options.matchWordOrder ?? (tokens.length > 1 && query.startsWith('"') && query.endsWith('"'))
		return this.store.search(tokens, {
			parentType: "mail",
			startTimestamp: options.startTimestamp ?? null,
			endTimestamp: options.endTimestamp ?? null,
			folderIds: options.folderIds ?? null,
			matchWordOrder,
		})
	}

	async getIndexState(): Promise<FileContentIndexStateInfo> {
		return this.queue.getLatestState()
	}

	async clearFileContentIndex(): Promise<void> {
		await this.queue.clearIndex()
	}
}
