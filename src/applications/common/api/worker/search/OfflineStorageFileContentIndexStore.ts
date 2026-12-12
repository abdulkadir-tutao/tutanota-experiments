import { isEmpty, stringToUtf8Uint8Array, tokenize } from "@tutao/utils"
import { elementIdPart, listIdPart } from "@tutao/meta"
import { SqlCipherFacade } from "@tutao/native-bridge/generatedIpc/types"
import { OfflineStorageTable } from "../../../../../app-kit/local-store/OfflineStorage"
import { paramList, sql } from "../../../../../app-kit/local-store/Sql"
import { untagSqlObject, untagSqlValue } from "../../../../../app-kit/local-store/SqlValue"
import {
	computeFileContentKey,
	FileContentEntryInput,
	FileContentIndexStats,
	FileContentIndexStore,
	FileContentSearchOptions,
	FileContentSkippedInput,
} from "./FileContentIndexStore"
import { FileContentMatch, FileContentParentType } from "./SearchTypes"

export const FileContentTableDefinitions: Record<string, OfflineStorageTable> = Object.freeze({
	file_content_meta: {
		definition:
			"CREATE TABLE IF NOT EXISTS file_content_meta (id INTEGER PRIMARY KEY AUTOINCREMENT, fileKey TEXT NOT NULL UNIQUE, fileListId TEXT NOT NULL, fileElementId TEXT NOT NULL, version TEXT NOT NULL, parentType TEXT NOT NULL, parentListId TEXT NOT NULL, parentElementId TEXT NOT NULL, folderListId TEXT, folderElementId TEXT, fileName TEXT NOT NULL, ownerGroup TEXT NOT NULL, timestamp NUMBER NOT NULL, status TEXT NOT NULL, estimatedBytes NUMBER NOT NULL, lastAccessedMs NUMBER NOT NULL)",
		purgedWithCache: true,
	},
	file_content_index: {
		definition: "CREATE VIRTUAL TABLE IF NOT EXISTS file_content_index USING fts5(content, content='', contentless_delete=1, tokenize='signal_tokenizer')",
		purgedWithCache: true,
	},
	file_content_cursor: {
		definition: "CREATE TABLE IF NOT EXISTS file_content_cursor (cursorKey TEXT NOT NULL PRIMARY KEY, cursorValue TEXT NOT NULL)",
		purgedWithCache: true,
	},
})

export class OfflineStorageFileContentIndexStore implements FileContentIndexStore {
	constructor(
		private readonly sqlCipherFacade: SqlCipherFacade,
		readonly budgetBytes: number,
		private readonly nowProvider: () => number = () => Date.now(),
	) {}

	async hasVersion(parentType: FileContentParentType, fileId: IdTuple, version: string): Promise<"indexed" | "skipped" | null> {
		const fileKey = computeFileContentKey(parentType, fileId)
		const { query, params } = sql`SELECT version, status FROM file_content_meta WHERE fileKey = ${fileKey}`
		const row = await this.sqlCipherFacade.get(query, params)
		if (row == null) {
			return null
		}
		const obj = untagSqlObject(row)
		if (obj.version !== version) {
			return null
		}
		return obj.status as "indexed" | "skipped"
	}

	async putIndexedFile(entry: FileContentEntryInput): Promise<void> {
		const fileKey = computeFileContentKey(entry.parentType, entry.fileId)
		const estimatedBytes = Math.ceil(stringToUtf8Uint8Array(entry.extractedText).byteLength * 1.5) + 256
		const now = this.nowProvider()

		await this.deleteByFileKey(fileKey)

		const insertMeta = sql`INSERT INTO file_content_meta (
			fileKey, fileListId, fileElementId, version, parentType, parentListId, parentElementId,
			folderListId, folderElementId, fileName, ownerGroup, timestamp, status, estimatedBytes, lastAccessedMs
		) VALUES (
			${fileKey}, ${listIdPart(entry.fileId)}, ${elementIdPart(entry.fileId)}, ${entry.version},
			${entry.parentType}, ${listIdPart(entry.parentId)}, ${elementIdPart(entry.parentId)},
			${entry.folderId ? listIdPart(entry.folderId) : null}, ${entry.folderId ? elementIdPart(entry.folderId) : null},
			${entry.fileName}, ${entry.ownerGroup}, ${entry.timestamp}, ${"indexed"}, ${estimatedBytes}, ${now}
		)`
		await this.sqlCipherFacade.run(insertMeta.query, insertMeta.params)

		const selectId = sql`SELECT id FROM file_content_meta WHERE fileKey = ${fileKey}`
		const idRow = await this.sqlCipherFacade.get(selectId.query, selectId.params)
		if (idRow != null) {
			const rowId = untagSqlValue(idRow.id) as number
			const insertFts = sql`INSERT INTO file_content_index(rowid, content) VALUES (${rowId}, ${entry.extractedText})`
			await this.sqlCipherFacade.run(insertFts.query, insertFts.params)
		}

		await this.enforceStorageBudget(fileKey)
	}

	async markSkipped(entry: FileContentSkippedInput): Promise<void> {
		const fileKey = computeFileContentKey(entry.parentType, entry.fileId)
		const now = this.nowProvider()

		await this.deleteByFileKey(fileKey)

		const insertMeta = sql`INSERT INTO file_content_meta (
			fileKey, fileListId, fileElementId, version, parentType, parentListId, parentElementId,
			folderListId, folderElementId, fileName, ownerGroup, timestamp, status, estimatedBytes, lastAccessedMs
		) VALUES (
			${fileKey}, ${listIdPart(entry.fileId)}, ${elementIdPart(entry.fileId)}, ${entry.version},
			${entry.parentType}, ${listIdPart(entry.parentId)}, ${elementIdPart(entry.parentId)},
			${entry.folderId ? listIdPart(entry.folderId) : null}, ${entry.folderId ? elementIdPart(entry.folderId) : null},
			${entry.fileName}, ${entry.ownerGroup}, ${entry.timestamp}, ${"skipped"}, ${0}, ${now}
		)`
		await this.sqlCipherFacade.run(insertMeta.query, insertMeta.params)
	}

	async deleteByFileId(parentType: FileContentParentType, fileId: IdTuple): Promise<void> {
		await this.deleteByFileKey(computeFileContentKey(parentType, fileId))
	}

	async deleteByParentId(parentType: FileContentParentType, parentId: IdTuple): Promise<void> {
		const { query, params } =
			sql`SELECT id FROM file_content_meta WHERE parentType = ${parentType} AND parentListId = ${listIdPart(parentId)} AND parentElementId = ${elementIdPart(parentId)}`
		const rows = await this.sqlCipherFacade.all(query, params)
		const ids = rows.map((r) => untagSqlValue(r.id) as number)
		await this.deleteByRowIds(ids)
	}

	async deleteByOwnerGroup(ownerGroup: Id): Promise<void> {
		const { query, params } = sql`SELECT id FROM file_content_meta WHERE ownerGroup = ${ownerGroup}`
		const rows = await this.sqlCipherFacade.all(query, params)
		const ids = rows.map((r) => untagSqlValue(r.id) as number)
		await this.deleteByRowIds(ids)
	}

	async search(tokens: readonly string[], options: FileContentSearchOptions): Promise<FileContentMatch[]> {
		const normalizedTokens = tokens.flatMap((t) => tokenize(t))
		if (isEmpty(normalizedTokens)) {
			return []
		}

		const ftsQuery = this.buildFtsQuery(normalizedTokens, Boolean(options.matchWordOrder))
		const startTs = options.startTimestamp ?? Number.MAX_SAFE_INTEGER
		const endTs = options.endTimestamp ?? 0

		const { query, params } = sql`SELECT file_content_meta.id,
											 file_content_meta.fileListId,
											 file_content_meta.fileElementId,
											 file_content_meta.parentType,
											 file_content_meta.parentListId,
											 file_content_meta.parentElementId,
											 file_content_meta.folderListId,
											 file_content_meta.folderElementId,
											 file_content_meta.fileName,
											 file_content_meta.timestamp
									  FROM file_content_index
											   INNER JOIN file_content_meta ON file_content_index.rowid = file_content_meta.id
									  WHERE file_content_index = ${ftsQuery}
										AND file_content_meta.parentType = ${options.parentType}
										AND file_content_meta.status = ${"indexed"}
										AND file_content_meta.timestamp <= ${startTs}
										AND file_content_meta.timestamp >= ${endTs}
									  ORDER BY file_content_meta.timestamp DESC`

		const rows = await this.sqlCipherFacade.all(query, params)
		if (isEmpty(rows)) {
			return []
		}

		const folderIdSet = options.folderIds && options.folderIds.length > 0 ? new Set(options.folderIds) : null
		const matchedIds: number[] = []
		const matches: FileContentMatch[] = []

		for (const row of rows) {
			const obj = untagSqlObject(row)
			const folderListId = obj.folderListId as Id | null
			const folderElementId = obj.folderElementId as Id | null
			const folderId: IdTuple | null = folderListId != null && folderElementId != null ? [folderListId, folderElementId] : null

			if (folderIdSet != null && (!folderElementId || !folderIdSet.has(folderElementId))) {
				continue
			}

			matchedIds.push(obj.id as number)
			matches.push({
				fileId: [obj.fileListId as Id, obj.fileElementId as Id],
				parentType: obj.parentType as FileContentParentType,
				parentId: [obj.parentListId as Id, obj.parentElementId as Id],
				folderId,
				fileName: obj.fileName as string,
				timestamp: obj.timestamp as number,
			})
		}

		if (matchedIds.length > 0) {
			const now = this.nowProvider()
			const updateLru = sql`UPDATE file_content_meta SET lastAccessedMs = ${now} WHERE id IN ${paramList(matchedIds)}`
			await this.sqlCipherFacade.run(updateLru.query, updateLru.params)
		}

		return matches
	}

	async getCursor<T>(cursorKey: string): Promise<T | null> {
		const { query, params } = sql`SELECT cursorValue FROM file_content_cursor WHERE cursorKey = ${cursorKey}`
		const row = await this.sqlCipherFacade.get(query, params)
		if (row == null) {
			return null
		}
		const raw = untagSqlValue(row.cursorValue) as string
		return JSON.parse(raw) as T
	}

	async setCursor<T>(cursorKey: string, value: T): Promise<void> {
		const serialized = JSON.stringify(value)
		const { query, params } = sql`INSERT OR REPLACE INTO file_content_cursor (cursorKey, cursorValue) VALUES (${cursorKey}, ${serialized})`
		await this.sqlCipherFacade.run(query, params)
	}

	async clear(): Promise<void> {
		await this.sqlCipherFacade.run("DELETE FROM file_content_index", [])
		await this.sqlCipherFacade.run("DELETE FROM file_content_meta", [])
		await this.sqlCipherFacade.run("DELETE FROM file_content_cursor", [])
	}

	async getStats(): Promise<FileContentIndexStats> {
		const indexedQuery = sql`SELECT COUNT(*) as cnt, COALESCE(SUM(estimatedBytes), 0) as totalBytes FROM file_content_meta WHERE status = ${"indexed"}`
		const indexedRow = await this.sqlCipherFacade.get(indexedQuery.query, indexedQuery.params)
		const skippedQuery = sql`SELECT COUNT(*) as cnt FROM file_content_meta WHERE status = ${"skipped"}`
		const skippedRow = await this.sqlCipherFacade.get(skippedQuery.query, skippedQuery.params)

		const indexedObj = indexedRow ? untagSqlObject(indexedRow) : {}
		const skippedObj = skippedRow ? untagSqlObject(skippedRow) : {}
		return {
			indexedCount: Number(indexedObj.cnt ?? 0),
			skippedCount: Number(skippedObj.cnt ?? 0),
			usedBytes: Number(indexedObj.totalBytes ?? 0),
			budgetBytes: this.budgetBytes,
		}
	}

	private buildFtsQuery(tokens: readonly string[], matchWordOrder: boolean): string {
		const escaped = tokens.map((t) => t.replaceAll('"', '""'))
		if (matchWordOrder && escaped.length > 1) {
			return `"${escaped.join(" ")}"`
		}
		return escaped.map((t) => `"${t}"*`).join(" ")
	}

	private async deleteByFileKey(fileKey: string): Promise<void> {
		const { query, params } = sql`SELECT id FROM file_content_meta WHERE fileKey = ${fileKey}`
		const row = await this.sqlCipherFacade.get(query, params)
		if (row != null) {
			const rowId = untagSqlValue(row.id) as number
			await this.deleteByRowIds([rowId])
		}
	}

	private async deleteByRowIds(rowIds: readonly number[]): Promise<void> {
		if (isEmpty(rowIds)) {
			return
		}
		const mutableRowIds = [...rowIds]
		const deleteFts = sql`DELETE FROM file_content_index WHERE rowid IN ${paramList(mutableRowIds)}`
		await this.sqlCipherFacade.run(deleteFts.query, deleteFts.params)
		const deleteMeta = sql`DELETE FROM file_content_meta WHERE id IN ${paramList(mutableRowIds)}`
		await this.sqlCipherFacade.run(deleteMeta.query, deleteMeta.params)
	}

	private async enforceStorageBudget(protectedFileKey: string): Promise<void> {
		const sumQuery = sql`SELECT COALESCE(SUM(estimatedBytes), 0) as totalBytes FROM file_content_meta WHERE status = ${"indexed"}`
		const sumRow = await this.sqlCipherFacade.get(sumQuery.query, sumQuery.params)
		let totalBytes = Number(sumRow ? untagSqlValue(sumRow.totalBytes) : 0)

		while (totalBytes > this.budgetBytes) {
			const oldestQuery = sql`SELECT id, estimatedBytes
									FROM file_content_meta
									WHERE status = ${"indexed"}
									  AND fileKey != ${protectedFileKey}
									ORDER BY lastAccessedMs ASC, id ASC
									LIMIT 20`
			const victims = await this.sqlCipherFacade.all(oldestQuery.query, oldestQuery.params)
			if (isEmpty(victims)) {
				break
			}

			const idsToDelete: number[] = []
			for (const victim of victims) {
				if (totalBytes <= this.budgetBytes) {
					break
				}
				const obj = untagSqlObject(victim)
				idsToDelete.push(obj.id as number)
				totalBytes -= Number(obj.estimatedBytes ?? 0)
			}

			if (idsToDelete.length === 0) {
				break
			}
			await this.deleteByRowIds(idsToDelete)
		}
	}
}
