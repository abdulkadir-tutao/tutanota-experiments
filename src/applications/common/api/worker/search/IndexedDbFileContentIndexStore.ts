import { Aes, Aes256Key } from "@tutao/crypto"
import { isSameId } from "@tutao/meta"
import { stringToUtf8Uint8Array, tokenize, utf8Uint8ArrayToString } from "@tutao/utils"
import { DbTransaction } from "./DbFacade"
import { EncryptedDbWrapper } from "./EncryptedDbWrapper"
import {
	computeFileContentKey,
	FileContentEntryInput,
	FileContentIndexStats,
	FileContentIndexStore,
	FileContentSearchOptions,
	FileContentSkippedInput,
} from "./FileContentIndexStore"
import { IndexEncryptionUtils } from "./IndexEncryptionUtils"
import { FileContentCursorOS, FileContentIndexOS, FileContentMetaOS } from "./IndexTables"
import { DbEncryptionData, FileContentMatch, FileContentParentType } from "./SearchTypes"

type StoredFileContentMeta = {
	fileKey: string
	fileId: IdTuple
	version: string
	parentType: FileContentParentType
	parentId: IdTuple
	folderId: IdTuple | null
	fileName: string
	ownerGroup: Id
	timestamp: number
	status: "indexed" | "skipped"
	estimatedBytes: number
	lastAccessedMs: number
	encTokens: Base64[]
}

type StoredPostingMap = Record<string, number[]>

const PER_TOKEN_INDEX_OVERHEAD_BYTES = 64

export function initFileContentObjectStores(db: IDBDatabase): void {
	const hasStore = (name: string) => db.objectStoreNames != null && db.objectStoreNames.contains(name)
	if (!hasStore(FileContentIndexOS)) {
		db.createObjectStore(FileContentIndexOS)
	}
	if (!hasStore(FileContentMetaOS)) {
		db.createObjectStore(FileContentMetaOS)
	}
	if (!hasStore(FileContentCursorOS)) {
		db.createObjectStore(FileContentCursorOS)
	}
}

export class IndexedDbFileContentIndexStore implements FileContentIndexStore {
	constructor(
		private readonly db: EncryptedDbWrapper,
		private readonly aes: Aes,
		private readonly indexEncryptionUtils: IndexEncryptionUtils,
		readonly budgetBytes: number,
		private readonly nowProvider: () => number = () => Date.now(),
	) {}

	async hasVersion(parentType: FileContentParentType, fileId: IdTuple, version: string): Promise<"indexed" | "skipped" | null> {
		const { key, initializationVector } = await this.db.encryptionData()
		const fileKey = computeFileContentKey(parentType, fileId)
		const encFileKey = this.indexEncryptionUtils.encryptIndexKeyBase64(key, fileKey, initializationVector)
		const tx = await this.db.dbFacade.createTransaction(true, [FileContentMetaOS])
		const encMeta = await tx.get<Uint8Array<ArrayBuffer>>(FileContentMetaOS, encFileKey)
		if (encMeta == null) {
			return null
		}
		const meta = this.decryptJson<StoredFileContentMeta>(key, encMeta)
		return meta.version === version ? meta.status : null
	}

	async putIndexedFile(entry: FileContentEntryInput): Promise<void> {
		const encData = await this.db.encryptionData()
		const fileKey = computeFileContentKey(entry.parentType, entry.fileId)
		const encFileKey = this.indexEncryptionUtils.encryptIndexKeyBase64(encData.key, fileKey, encData.initializationVector)

		const tokenPositions = new Map<string, number[]>()
		const tokens = tokenize(entry.extractedText)
		for (let i = 0; i < tokens.length; i++) {
			const token = tokens[i]
			let positions = tokenPositions.get(token)
			if (positions == null) {
				positions = []
				tokenPositions.set(token, positions)
			}
			positions.push(i)
		}

		const encTokens: Base64[] = []
		const encTokenToPositions = new Map<Base64, number[]>()
		for (const [token, positions] of tokenPositions.entries()) {
			const encToken = this.indexEncryptionUtils.encryptIndexKeyBase64(encData.key, token, encData.initializationVector)
			encTokens.push(encToken)
			encTokenToPositions.set(encToken, positions)
		}

		const now = this.nowProvider()
		const metaBase: StoredFileContentMeta = {
			fileKey,
			fileId: entry.fileId,
			version: entry.version,
			parentType: entry.parentType,
			parentId: entry.parentId,
			folderId: entry.folderId,
			fileName: entry.fileName,
			ownerGroup: entry.ownerGroup,
			timestamp: entry.timestamp,
			status: "indexed",
			estimatedBytes: 0,
			lastAccessedMs: now,
			encTokens,
		}
		const baseEncMeta = this.encryptJson(encData.key, metaBase)
		const postingByteEstimate =
			encTokens.length * PER_TOKEN_INDEX_OVERHEAD_BYTES + Array.from(tokenPositions.values()).reduce((sum, pos) => sum + pos.length * 4, 0)
		metaBase.estimatedBytes = baseEncMeta.byteLength + postingByteEstimate
		const encMetaBytes = this.encryptJson(encData.key, metaBase)

		const tx = await this.db.dbFacade.createTransaction(false, [FileContentMetaOS, FileContentIndexOS])
		const existingEncMeta = await tx.get<Uint8Array<ArrayBuffer>>(FileContentMetaOS, encFileKey)
		if (existingEncMeta != null) {
			const existingMeta = this.decryptJson<StoredFileContentMeta>(encData.key, existingEncMeta)
			await this.removeFilePostings(tx, encData.key, existingMeta.fileKey, existingMeta.encTokens)
		}

		for (const [encToken, positions] of encTokenToPositions.entries()) {
			const existingEncPostings = await tx.get<Uint8Array<ArrayBuffer>>(FileContentIndexOS, encToken)
			const postingMap: StoredPostingMap = existingEncPostings != null ? this.decryptJson<StoredPostingMap>(encData.key, existingEncPostings) : {}
			postingMap[fileKey] = positions
			await tx.put(FileContentIndexOS, encToken, this.encryptJson(encData.key, postingMap))
		}

		await tx.put(FileContentMetaOS, encFileKey, encMetaBytes)
		await this.enforceStorageBudgetInTx(tx, encData, fileKey)
		await tx.wait()
	}

	async markSkipped(entry: FileContentSkippedInput): Promise<void> {
		const { key, initializationVector } = await this.db.encryptionData()
		const fileKey = computeFileContentKey(entry.parentType, entry.fileId)
		const encFileKey = this.indexEncryptionUtils.encryptIndexKeyBase64(key, fileKey, initializationVector)

		const tx = await this.db.dbFacade.createTransaction(false, [FileContentMetaOS, FileContentIndexOS])
		const existingEncMeta = await tx.get<Uint8Array<ArrayBuffer>>(FileContentMetaOS, encFileKey)
		if (existingEncMeta != null) {
			const existingMeta = this.decryptJson<StoredFileContentMeta>(key, existingEncMeta)
			await this.removeFilePostings(tx, key, existingMeta.fileKey, existingMeta.encTokens)
		}

		const skippedMeta: StoredFileContentMeta = {
			fileKey,
			fileId: entry.fileId,
			version: entry.version,
			parentType: entry.parentType,
			parentId: entry.parentId,
			folderId: entry.folderId,
			fileName: entry.fileName,
			ownerGroup: entry.ownerGroup,
			timestamp: entry.timestamp,
			status: "skipped",
			estimatedBytes: 0,
			lastAccessedMs: this.nowProvider(),
			encTokens: [],
		}
		await tx.put(FileContentMetaOS, encFileKey, this.encryptJson(key, skippedMeta))
		await tx.wait()
	}

	async deleteByFileId(parentType: FileContentParentType, fileId: IdTuple): Promise<void> {
		const { key, initializationVector } = await this.db.encryptionData()
		const fileKey = computeFileContentKey(parentType, fileId)
		const encFileKey = this.indexEncryptionUtils.encryptIndexKeyBase64(key, fileKey, initializationVector)

		const tx = await this.db.dbFacade.createTransaction(false, [FileContentMetaOS, FileContentIndexOS])
		const existingEncMeta = await tx.get<Uint8Array<ArrayBuffer>>(FileContentMetaOS, encFileKey)
		if (existingEncMeta != null) {
			const existingMeta = this.decryptJson<StoredFileContentMeta>(key, existingEncMeta)
			await this.removeFilePostings(tx, key, existingMeta.fileKey, existingMeta.encTokens)
			await tx.delete(FileContentMetaOS, encFileKey)
		}
		await tx.wait()
	}

	async deleteByParentId(parentType: FileContentParentType, parentId: IdTuple): Promise<void> {
		await this.deleteMatchingMeta((meta) => meta.parentType === parentType && isSameId(meta.parentId, parentId))
	}

	async deleteByOwnerGroup(ownerGroup: Id): Promise<void> {
		await this.deleteMatchingMeta((meta) => meta.ownerGroup === ownerGroup)
	}

	async search(tokens: readonly string[], options: FileContentSearchOptions): Promise<FileContentMatch[]> {
		const normalizedTokens = tokens.flatMap((t) => tokenize(t))
		if (normalizedTokens.length === 0) {
			return []
		}

		const { key, initializationVector } = await this.db.encryptionData()
		const tx = await this.db.dbFacade.createTransaction(false, [FileContentIndexOS, FileContentMetaOS])

		const postingMaps: StoredPostingMap[] = []
		for (const token of normalizedTokens) {
			const encToken = this.indexEncryptionUtils.encryptIndexKeyBase64(key, token, initializationVector)
			const encPostings = await tx.get<Uint8Array<ArrayBuffer>>(FileContentIndexOS, encToken)
			if (encPostings == null) {
				await tx.wait()
				return []
			}
			postingMaps.push(this.decryptJson<StoredPostingMap>(key, encPostings))
		}

		let candidateKeys = Object.keys(postingMaps[0])
		for (let i = 1; i < postingMaps.length; i++) {
			const map = postingMaps[i]
			candidateKeys = candidateKeys.filter((fileKey) => Object.hasOwn(map, fileKey))
		}

		if (options.matchWordOrder && postingMaps.length > 1) {
			candidateKeys = candidateKeys.filter((fileKey) => {
				const firstPositions = postingMaps[0][fileKey]
				if (!firstPositions) return false
				return firstPositions.some((pos) => {
					for (let offset = 1; offset < postingMaps.length; offset++) {
						const positions = postingMaps[offset][fileKey]
						if (!positions || !positions.includes(pos + offset)) {
							return false
						}
					}
					return true
				})
			})
		}

		const now = this.nowProvider()
		const folderIdSet = options.folderIds && options.folderIds.length > 0 ? new Set(options.folderIds) : null
		const matches: FileContentMatch[] = []

		for (const fileKey of candidateKeys) {
			const encFileKey = this.indexEncryptionUtils.encryptIndexKeyBase64(key, fileKey, initializationVector)
			const encMeta = await tx.get<Uint8Array<ArrayBuffer>>(FileContentMetaOS, encFileKey)
			if (encMeta == null) continue
			const meta = this.decryptJson<StoredFileContentMeta>(key, encMeta)
			if (meta.status !== "indexed" || meta.parentType !== options.parentType) {
				continue
			}
			if (options.startTimestamp != null && meta.timestamp > options.startTimestamp) {
				continue
			}
			if (options.endTimestamp != null && meta.timestamp < options.endTimestamp) {
				continue
			}
			if (folderIdSet != null && (!meta.folderId || !folderIdSet.has(meta.folderId[1]))) {
				continue
			}

			// Refresh LRU access timestamp on hit
			if (meta.lastAccessedMs !== now) {
				meta.lastAccessedMs = now
				await tx.put(FileContentMetaOS, encFileKey, this.encryptJson(key, meta))
			}

			matches.push({
				fileId: meta.fileId,
				parentType: meta.parentType,
				parentId: meta.parentId,
				folderId: meta.folderId,
				fileName: meta.fileName,
				timestamp: meta.timestamp,
			})
		}

		await tx.wait()
		matches.sort((a, b) => b.timestamp - a.timestamp)
		return matches
	}

	async getCursor<T>(cursorKey: string): Promise<T | null> {
		const { key } = await this.db.encryptionData()
		const tx = await this.db.dbFacade.createTransaction(true, [FileContentCursorOS])
		const encValue = await tx.get<Uint8Array<ArrayBuffer>>(FileContentCursorOS, cursorKey)
		if (encValue == null) {
			return null
		}
		return this.decryptJson<T>(key, encValue)
	}

	async setCursor<T>(cursorKey: string, value: T): Promise<void> {
		const { key } = await this.db.encryptionData()
		const tx = await this.db.dbFacade.createTransaction(false, [FileContentCursorOS])
		await tx.put(FileContentCursorOS, cursorKey, this.encryptJson(key, value))
		await tx.wait()
	}

	async clear(): Promise<void> {
		await this.db.encryptionData()
		const tx = await this.db.dbFacade.createTransaction(false, [FileContentIndexOS, FileContentMetaOS, FileContentCursorOS])
		for (const os of [FileContentIndexOS, FileContentMetaOS, FileContentCursorOS]) {
			const entries = await tx.getAll(os)
			for (const entry of entries) {
				await tx.delete(os, entry.key)
			}
		}
		await tx.wait()
	}

	async getStats(): Promise<FileContentIndexStats> {
		const { key } = await this.db.encryptionData()
		const tx = await this.db.dbFacade.createTransaction(true, [FileContentMetaOS])
		const entries = await tx.getAll(FileContentMetaOS)
		let indexedCount = 0
		let skippedCount = 0
		let usedBytes = 0
		for (const entry of entries) {
			const meta = this.decryptJson<StoredFileContentMeta>(key, entry.value)
			if (meta.status === "indexed") {
				indexedCount++
				usedBytes += meta.estimatedBytes
			} else {
				skippedCount++
			}
		}
		return {
			indexedCount,
			skippedCount,
			usedBytes,
			budgetBytes: this.budgetBytes,
		}
	}

	private async deleteMatchingMeta(predicate: (meta: StoredFileContentMeta) => boolean): Promise<void> {
		const { key } = await this.db.encryptionData()
		const tx = await this.db.dbFacade.createTransaction(false, [FileContentMetaOS, FileContentIndexOS])
		const allEntries = await tx.getAll(FileContentMetaOS)
		for (const entry of allEntries) {
			const meta = this.decryptJson<StoredFileContentMeta>(key, entry.value)
			if (predicate(meta)) {
				await this.removeFilePostings(tx, key, meta.fileKey, meta.encTokens)
				await tx.delete(FileContentMetaOS, entry.key)
			}
		}
		await tx.wait()
	}

	private async enforceStorageBudgetInTx(tx: DbTransaction, encData: DbEncryptionData, protectedFileKey: string): Promise<void> {
		const allEntries = await tx.getAll(FileContentMetaOS)
		const indexedEntries: Array<{ dbKey: string | number | Uint8Array<ArrayBuffer>; meta: StoredFileContentMeta }> = []
		let totalUsedBytes = 0

		for (const entry of allEntries) {
			const meta = this.decryptJson<StoredFileContentMeta>(encData.key, entry.value)
			if (meta.status === "indexed") {
				totalUsedBytes += meta.estimatedBytes
				indexedEntries.push({ dbKey: entry.key, meta })
			}
		}

		if (totalUsedBytes <= this.budgetBytes) {
			return
		}

		const evictable = indexedEntries
			.filter((entry) => entry.meta.fileKey !== protectedFileKey)
			.sort((a, b) => a.meta.lastAccessedMs - b.meta.lastAccessedMs)

		for (const victim of evictable) {
			if (totalUsedBytes <= this.budgetBytes) {
				break
			}
			await this.removeFilePostings(tx, encData.key, victim.meta.fileKey, victim.meta.encTokens)
			await tx.delete(FileContentMetaOS, victim.dbKey)
			totalUsedBytes -= victim.meta.estimatedBytes
		}
	}

	private async removeFilePostings(tx: DbTransaction, key: Aes256Key, fileKey: string, encTokens: readonly Base64[]): Promise<void> {
		for (const encToken of encTokens) {
			const existingEncPostings = await tx.get<Uint8Array<ArrayBuffer>>(FileContentIndexOS, encToken)
			if (existingEncPostings == null) continue
			const postingMap = this.decryptJson<StoredPostingMap>(key, existingEncPostings)
			if (Object.hasOwn(postingMap, fileKey)) {
				delete postingMap[fileKey]
				if (Object.keys(postingMap).length === 0) {
					await tx.delete(FileContentIndexOS, encToken)
				} else {
					await tx.put(FileContentIndexOS, encToken, this.encryptJson(key, postingMap))
				}
			}
		}
	}

	private encryptJson(key: Aes256Key, data: unknown): Uint8Array<ArrayBuffer> {
		const bytes = stringToUtf8Uint8Array(JSON.stringify(data))
		return this.aes.aes256EncryptSearchIndexEntry(key, bytes)
	}

	private decryptJson<T>(key: Aes256Key, encryptedBytes: Uint8Array<ArrayBuffer>): T {
		const plainBytes = this.aes.aesDecryptUnauthenticated(key, encryptedBytes)
		return JSON.parse(utf8Uint8ArrayToString(plainBytes)) as T
	}
}
