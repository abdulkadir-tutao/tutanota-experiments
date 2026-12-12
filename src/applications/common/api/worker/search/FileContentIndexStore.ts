import { elementIdPart, listIdPart } from "@tutao/meta"
import { FileContentMatch, FileContentParentType } from "./SearchTypes"

export const FILE_CONTENT_BUDGET_BYTES_MOBILE = 25 * 1024 * 1024 // 25 MB
export const FILE_CONTENT_BUDGET_BYTES_DESKTOP = 75 * 1024 * 1024 // 75 MB

export function getFileContentStorageBudgetBytes(isMobile: boolean): number {
	return isMobile ? FILE_CONTENT_BUDGET_BYTES_MOBILE : FILE_CONTENT_BUDGET_BYTES_DESKTOP
}

export function computeFileContentKey(parentType: FileContentParentType, fileId: IdTuple): string {
	return `${parentType}:${listIdPart(fileId)}/${elementIdPart(fileId)}`
}

export function computeFileVersion(file: {
	blobs: readonly { archiveId: Id; blobId: Id }[]
	size: NumberString
	name: string
	updatedDate?: Date | null
}): string {
	const blobsPart = file.blobs.map((b) => `${b.archiveId}:${b.blobId}`).join(",")
	const updatedPart = file.updatedDate ? String(file.updatedDate.getTime()) : ""
	if (blobsPart !== "") {
		return `${blobsPart}|${file.size}|${updatedPart}`
	}
	return `noblobs|${file.name}|${file.size}|${updatedPart}`
}

export type FileContentEntryInput = {
	fileId: IdTuple
	version: string
	parentType: FileContentParentType
	parentId: IdTuple
	folderId: IdTuple | null
	fileName: string
	ownerGroup: Id
	timestamp: number
	extractedText: string
}

export type FileContentSkippedInput = {
	fileId: IdTuple
	version: string
	parentType: FileContentParentType
	parentId: IdTuple
	folderId: IdTuple | null
	fileName: string
	ownerGroup: Id
	timestamp: number
}

export type FileContentIndexStats = {
	indexedCount: number
	skippedCount: number
	usedBytes: number
	budgetBytes: number
}

export type FileContentSearchOptions = {
	parentType: FileContentParentType
	startTimestamp?: number | null
	endTimestamp?: number | null
	folderIds?: readonly Id[] | null
	matchWordOrder?: boolean
}

/**
 * Encrypted local store for full-text extracted file content (mail attachments and Drive files),
 * supporting deduplication by (fileId, version), LRU storage-budget eviction, and cursor persistence.
 */
export interface FileContentIndexStore {
	readonly budgetBytes: number

	hasVersion(parentType: FileContentParentType, fileId: IdTuple, version: string): Promise<"indexed" | "skipped" | null>

	putIndexedFile(entry: FileContentEntryInput): Promise<void>

	markSkipped(entry: FileContentSkippedInput): Promise<void>

	deleteByFileId(parentType: FileContentParentType, fileId: IdTuple): Promise<void>

	deleteByParentId(parentType: FileContentParentType, parentId: IdTuple): Promise<void>

	deleteByOwnerGroup(ownerGroup: Id): Promise<void>

	search(tokens: readonly string[], options: FileContentSearchOptions): Promise<FileContentMatch[]>

	getCursor<T>(cursorKey: string): Promise<T | null>

	setCursor<T>(cursorKey: string, value: T): Promise<void>

	clear(): Promise<void>

	getStats(): Promise<FileContentIndexStats>
}
