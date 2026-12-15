import { SqlCipherFacade } from "@tutao/native-bridge/generatedIpc/types"
import { stringToUtf8Uint8Array, utf8Uint8ArrayToString } from "@tutao/utils"
import type { OfflineStorageTable } from "../../../app-kit/local-store/OfflineStorage.js"
import { sql } from "../../../app-kit/local-store/Sql.js"
import { untagSqlObject } from "../../../app-kit/local-store/SqlValue.js"

export interface LocalNoteDraft {
	noteKey: string
	noteFileId: IdTuple
	folderId: IdTuple
	title: string
	body: string
	tags: string[]
	pinned: boolean
	extraFrontmatter: string[]
	expectedUpdatedMs: number
	savedAt: number
}

export const NotesDraftsTableDefinitions: Record<string, OfflineStorageTable> = Object.freeze({
	notes_drafts: {
		definition: "CREATE TABLE IF NOT EXISTS notes_drafts (note_key TEXT NOT NULL PRIMARY KEY, data BLOB NOT NULL)",
		purgedWithCache: false,
	},
})

export interface NotesDraftStore {
	saveDraft(draft: LocalNoteDraft): Promise<void>
	getDraft(noteKey: string): Promise<LocalNoteDraft | null>
	getAllDrafts(): Promise<LocalNoteDraft[]>
	deleteDraft(noteKey: string): Promise<void>
}

function encodeDraft(draft: LocalNoteDraft): Uint8Array<ArrayBuffer> {
	return stringToUtf8Uint8Array(JSON.stringify(draft))
}

function decodeDraft(raw: string): LocalNoteDraft | null {
	try {
		const parsed = JSON.parse(raw) as Partial<LocalNoteDraft>
		if (
			typeof parsed.noteKey !== "string" ||
			!Array.isArray(parsed.noteFileId) ||
			parsed.noteFileId.length !== 2 ||
			!Array.isArray(parsed.folderId) ||
			parsed.folderId.length !== 2
		) {
			return null
		}
		return {
			noteKey: parsed.noteKey,
			noteFileId: [String(parsed.noteFileId[0]), String(parsed.noteFileId[1])],
			folderId: [String(parsed.folderId[0]), String(parsed.folderId[1])],
			title: typeof parsed.title === "string" ? parsed.title : "",
			body: typeof parsed.body === "string" ? parsed.body : "",
			tags: Array.isArray(parsed.tags) ? parsed.tags.filter((t): t is string => typeof t === "string") : [],
			pinned: Boolean(parsed.pinned),
			extraFrontmatter: Array.isArray(parsed.extraFrontmatter) ? parsed.extraFrontmatter.filter((l): l is string => typeof l === "string") : [],
			expectedUpdatedMs: typeof parsed.expectedUpdatedMs === "number" ? parsed.expectedUpdatedMs : 0,
			savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : Date.now(),
		}
	} catch {
		return null
	}
}

function decodeDraftBytes(bytes: Uint8Array): LocalNoteDraft | null {
	try {
		return decodeDraft(utf8Uint8ArrayToString(new Uint8Array(bytes)))
	} catch {
		return null
	}
}

/**
 * Encrypted SQLCipher-backed offline draft store for Tuta Notes.
 * Mirrors OfflineStorageAutosaveFacade so unsynced note edits survive app restarts
 * and offline usage without writing to Drive on every keystroke.
 */
export class SqlCipherNotesDraftStore implements NotesDraftStore {
	private tableEnsured: boolean = false

	constructor(private readonly sqlFacade: SqlCipherFacade) {}

	private async ensureTable(): Promise<void> {
		if (this.tableEnsured) return
		await this.sqlFacade.run(NotesDraftsTableDefinitions.notes_drafts.definition, [])
		this.tableEnsured = true
	}

	async saveDraft(draft: LocalNoteDraft): Promise<void> {
		try {
			await this.ensureTable()
			const { query, params } = sql`INSERT OR REPLACE INTO notes_drafts (note_key, data) VALUES (${draft.noteKey}, ${encodeDraft(draft)})`
			await this.sqlFacade.run(query, params)
		} catch (e) {
			console.warn("Failed to persist offline note draft in SQLCipher:", e)
		}
	}

	async getDraft(noteKey: string): Promise<LocalNoteDraft | null> {
		try {
			await this.ensureTable()
			const { query, params } = sql`SELECT data FROM notes_drafts WHERE note_key = ${noteKey}`
			const row = await this.sqlFacade.get(query, params)
			if (row == null) return null
			const data = untagSqlObject(row)["data"] as Uint8Array
			return decodeDraftBytes(data)
		} catch (e) {
			console.warn("Failed to read offline note draft from SQLCipher:", e)
			return null
		}
	}

	async getAllDrafts(): Promise<LocalNoteDraft[]> {
		try {
			await this.ensureTable()
			const { query, params } = sql`SELECT data FROM notes_drafts`
			const rows = await this.sqlFacade.all(query, params)
			const drafts: LocalNoteDraft[] = []
			for (const row of rows) {
				const data = untagSqlObject(row)["data"] as Uint8Array | undefined
				if (data == null) continue
				const decoded = decodeDraftBytes(data)
				if (decoded != null) {
					drafts.push(decoded)
				}
			}
			return drafts
		} catch (e) {
			console.warn("Failed to list offline note drafts from SQLCipher:", e)
			return []
		}
	}

	async deleteDraft(noteKey: string): Promise<void> {
		try {
			await this.ensureTable()
			const { query, params } = sql`DELETE FROM notes_drafts WHERE note_key = ${noteKey}`
			await this.sqlFacade.run(query, params)
		} catch (e) {
			console.warn("Failed to delete offline note draft from SQLCipher:", e)
		}
	}
}

const LOCAL_STORAGE_KEY = "tuta.notes.drafts.v1"

/**
 * Browser fallback draft store when SQLCipher offline storage is unavailable.
 */
export class LocalStorageNotesDraftStore implements NotesDraftStore {
	private readMap(): Record<string, LocalNoteDraft> {
		try {
			if (typeof localStorage === "undefined") return {}
			const raw = localStorage.getItem(LOCAL_STORAGE_KEY)
			if (!raw) return {}
			const parsed = JSON.parse(raw) as Record<string, unknown>
			if (parsed == null || typeof parsed !== "object") return {}
			const out: Record<string, LocalNoteDraft> = {}
			for (const [k, v] of Object.entries(parsed)) {
				const decoded = decodeDraft(JSON.stringify(v))
				if (decoded != null) {
					out[k] = decoded
				}
			}
			return out
		} catch {
			return {}
		}
	}

	private writeMap(map: Record<string, LocalNoteDraft>): void {
		try {
			if (typeof localStorage !== "undefined") {
				if (Object.keys(map).length === 0) {
					localStorage.removeItem(LOCAL_STORAGE_KEY)
				} else {
					localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(map))
				}
			}
		} catch {
			// Ignore quota errors
		}
	}

	async saveDraft(draft: LocalNoteDraft): Promise<void> {
		const map = this.readMap()
		map[draft.noteKey] = draft
		this.writeMap(map)
	}

	async getDraft(noteKey: string): Promise<LocalNoteDraft | null> {
		return this.readMap()[noteKey] ?? null
	}

	async getAllDrafts(): Promise<LocalNoteDraft[]> {
		return Object.values(this.readMap())
	}

	async deleteDraft(noteKey: string): Promise<void> {
		const map = this.readMap()
		if (noteKey in map) {
			delete map[noteKey]
			this.writeMap(map)
		}
	}
}

export class InMemoryNotesDraftStore implements NotesDraftStore {
	private readonly drafts = new Map<string, LocalNoteDraft>()

	async saveDraft(draft: LocalNoteDraft): Promise<void> {
		this.drafts.set(draft.noteKey, draft)
	}

	async getDraft(noteKey: string): Promise<LocalNoteDraft | null> {
		return this.drafts.get(noteKey) ?? null
	}

	async getAllDrafts(): Promise<LocalNoteDraft[]> {
		return Array.from(this.drafts.values())
	}

	async deleteDraft(noteKey: string): Promise<void> {
		this.drafts.delete(noteKey)
	}
}

export function createNotesDraftStore(sqlCipherFacade: SqlCipherFacade | null): NotesDraftStore {
	if (sqlCipherFacade != null) {
		return new SqlCipherNotesDraftStore(sqlCipherFacade)
	}
	return new LocalStorageNotesDraftStore()
}
