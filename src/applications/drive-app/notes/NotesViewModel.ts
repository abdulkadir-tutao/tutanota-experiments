import { DriveFile, DriveFolder } from "@tutao/entities/drive"
import { elementIdPart, getElementId, isSameId, listIdPart } from "@tutao/meta"
import { isOfflineError } from "@tutao/rest-client/error"
import { LoginController } from "../../common/api/main/LoginController.js"
import { DriveFacade } from "../../common/api/worker/facades/lazy/DriveFacade.js"
import { isDriveSectionAvailable } from "../../common/misc/DriveUtils.js"
import { EntityClient } from "../../../platform-kit/network/EntityClient.js"
import { FileController } from "../../common/file/FileController.js"
import { Router } from "../../../ui/ScopedThrottledRouter.js"
import {
	computeNoteStats,
	extractNoteHeadings,
	extractNoteSnippet,
	normalizeTag,
	NoteHeading,
	NoteStats,
	parseNoteFrontmatter,
	sanitizeNoteFilename,
	serializeNoteFrontmatter,
	stripMdExtension,
} from "./NoteFrontmatter.js"
import { AutoSaveStatus, NotesAutoSaveController } from "./NotesAutoSaveController.js"
import { NoteFolderNode, NotesStorageService } from "./NotesStorageService.js"

export type NotesFilter =
	| { type: "all" }
	| { type: "pinned" }
	| { type: "recent" }
	| { type: "untagged" }
	| { type: "folder"; folderId: IdTuple }
	| { type: "tag"; tag: string }

export type NotesSortOrder = "updatedDesc" | "createdDesc" | "titleAsc"
export type NoteEditorMode = "live" | "source"

export function canonicalNoteKey(id: IdTuple): string {
	return `${listIdPart(id)}/${elementIdPart(id)}`
}

export interface NoteRecord {
	key: string
	id: Id
	file: DriveFile
	folderId: IdTuple
	folderPath: string[]
	title: string
	body: string
	snippet: string
	tags: string[]
	pinned: boolean
	extraFrontmatter: string[]
	loaded: boolean
	loading: boolean
	loadError: string | null
	expectedUpdatedMs: number
}

interface PendingSavePayload {
	noteKey: string
	noteFileId: IdTuple
	file: DriveFile
	folderId: IdTuple
	title: string
	body: string
	tags: string[]
	pinned: boolean
	extraFrontmatter: string[]
	expectedUpdatedMs: number
}

export type NotesLoadState = "init" | "loading" | "noDrive" | "ready" | "error"

export class NotesViewModel {
	readonly storage: NotesStorageService

	loadState: NotesLoadState = "init"
	errorMessage: string | null = null
	planIncludesDrive: boolean = false

	rootFolder: DriveFolder | null = null
	folderTree: NoteFolderNode[] = []
	private readonly notesByKey = new Map<string, NoteRecord>()

	filter: NotesFilter = { type: "all" }
	sortOrder: NotesSortOrder = "updatedDesc"
	searchQuery: string = ""

	activeNoteFileId: IdTuple | null = null
	creatingNote: boolean = false
	editorMode: NoteEditorMode = "live"
	focusMode: boolean = false
	autoSaveStatus: AutoSaveStatus = "idle"
	conflictMessage: string | null = null

	// Used to signal editor canvas when active note or external content reload happens
	editorSyncVersion: number = 0

	private readonly autoSave: NotesAutoSaveController<PendingSavePayload>
	private hydrating: boolean = false
	private activeLoadToken: number = 0

	constructor(
		private readonly driveFacade: DriveFacade,
		entityClient: EntityClient,
		fileController: FileController,
		private readonly loginController: LoginController,
		private readonly router: Router,
		private readonly updateUi: () => unknown,
	) {
		this.storage = new NotesStorageService(driveFacade, entityClient, fileController)
		this.autoSave = new NotesAutoSaveController<PendingSavePayload>(
			(payload) => this.performSave(payload),
			(status, err) => {
				this.autoSaveStatus = status
				if (status === "error") {
					this.errorMessage = err instanceof Error ? err.message : err ? String(err) : "Failed to save note"
				}
				this.updateUi()
			},
			1500,
		)
	}

	isNotesAvailable(): boolean {
		return isDriveSectionAvailable(this.loginController)
	}

	get notes(): NoteRecord[] {
		return Array.from(this.notesByKey.values())
	}

	isNoteActive(note: NoteRecord): boolean {
		return this.activeNoteFileId != null && isSameId(note.file._id, this.activeNoteFileId)
	}

	get activeNote(): NoteRecord | null {
		if (this.activeNoteFileId == null) return null
		const key = canonicalNoteKey(this.activeNoteFileId)
		const direct = this.notesByKey.get(key)
		if (direct != null && isSameId(direct.file._id, this.activeNoteFileId)) {
			return direct
		}
		for (const note of this.notesByKey.values()) {
			if (isSameId(note.file._id, this.activeNoteFileId)) {
				return note
			}
		}
		return null
	}

	get allTags(): Array<{ tag: string; count: number }> {
		const counts = new Map<string, number>()
		for (const note of this.notes) {
			for (const tag of note.tags) {
				counts.set(tag, (counts.get(tag) ?? 0) + 1)
			}
		}
		return Array.from(counts.entries())
			.map(([tag, count]) => ({ tag, count }))
			.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
	}

	get activeNoteStats(): NoteStats {
		const note = this.activeNote
		return computeNoteStats(note?.body ?? "")
	}

	get activeNoteHeadings(): NoteHeading[] {
		const note = this.activeNote
		return extractNoteHeadings(note?.body ?? "")
	}

	async init(forceReload: boolean = false): Promise<void> {
		if (this.loadState === "loading") return
		if (this.loadState === "ready" && !forceReload) return

		this.loadState = "loading"
		this.errorMessage = null
		this.updateUi()

		try {
			await this.loginController.waitForFullLogin()
			const roots = await this.driveFacade.loadRootFolders("withNetwork")
			if (roots == null) {
				this.planIncludesDrive = (await this.loginController.getUserController().getPlanConfig()).drive
				this.loadState = "noDrive"
				this.updateUi()
				return
			}

			await this.refreshWorkspace()
			this.loadState = "ready"
		} catch (e) {
			if (isOfflineError(e)) {
				this.errorMessage = "Offline: cannot load encrypted notes."
			} else {
				this.errorMessage = e?.message ? String(e.message) : "Failed to load notes."
			}
			this.loadState = "error"
		}
		this.updateUi()
	}

	async enrollDrive(): Promise<void> {
		await this.driveFacade.createGroupRoot()
		this.loadState = "init"
		await this.init(true)
	}

	async refreshWorkspace(): Promise<void> {
		const tree = await this.storage.loadWorkspaceTree()
		this.rootFolder = tree.rootFolder
		this.folderTree = tree.folders

		const existingByKey = new Map(this.notesByKey)
		this.notesByKey.clear()

		for (const entry of tree.files) {
			const key = canonicalNoteKey(entry.file._id)
			const id = getElementId(entry.file)
			const prev = existingByKey.get(key)
			const remoteUpdated = entry.file.updatedDate.getTime()
			if (prev != null && prev.loaded && prev.expectedUpdatedMs === remoteUpdated) {
				prev.folderId = entry.folderId
				prev.folderPath = entry.folderPath
				this.notesByKey.set(key, prev)
			} else {
				const title = stripMdExtension(entry.file.name)
				this.notesByKey.set(key, {
					key,
					id,
					file: entry.file,
					folderId: entry.folderId,
					folderPath: entry.folderPath,
					title,
					body: prev?.body ?? "",
					snippet: prev?.snippet ?? "",
					tags: prev?.tags ?? [],
					pinned: prev?.pinned ?? false,
					extraFrontmatter: prev?.extraFrontmatter ?? [],
					loaded: false,
					loading: false,
					loadError: null,
					expectedUpdatedMs: remoteUpdated,
				})
			}
		}

		if (this.activeNoteFileId != null && this.activeNote == null) {
			this.activeNoteFileId = null
		}
		if (this.activeNoteFileId == null && this.notesByKey.size > 0) {
			const sorted = this.getFilteredNotes()
			const target = sorted[0] ?? this.notes[0]
			if (target != null) {
				await this.selectNote(target.file._id)
			}
		}

		void this.hydrateNotesInBackground()
		this.updateUi()
	}

	private async hydrateNotesInBackground(): Promise<void> {
		if (this.hydrating) return
		this.hydrating = true
		try {
			const queue = this.notes.filter((n) => !n.loaded && !n.loading)
			const concurrency = 3
			let index = 0

			const worker = async () => {
				while (index < queue.length) {
					const note = queue[index++]
					if (note == null || note.loaded || note.loading) continue
					await this.loadNoteBody(note)
				}
			}

			await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()))
		} finally {
			this.hydrating = false
			this.updateUi()
		}
	}

	private async loadNoteBody(note: NoteRecord): Promise<void> {
		if (note.loading) return
		note.loading = true
		note.loadError = null
		try {
			const raw = (await this.storage.readNoteContent(note.file)) ?? ""
			const parsed = parseNoteFrontmatter(raw)
			note.body = parsed.body
			note.tags = parsed.meta.tags
			note.pinned = parsed.meta.pinned
			note.extraFrontmatter = parsed.extraFrontmatter
			note.snippet = extractNoteSnippet(parsed.body)
			note.loaded = true
			note.loadError = null
			note.expectedUpdatedMs = note.file.updatedDate.getTime()
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e ?? "Failed to decrypt note")
			note.loadError = msg
			console.warn(`Failed to decrypt note ${note.file.name}:`, e)
		} finally {
			note.loading = false
			this.updateUi()
		}
	}

	async retryLoadActiveNote(): Promise<void> {
		const note = this.activeNote
		if (note == null) return
		note.loaded = false
		note.loadError = null
		this.updateUi()
		await this.loadNoteBody(note)
		this.editorSyncVersion++
		this.updateUi()
	}

	async selectNote(fileId: IdTuple): Promise<void> {
		if (this.activeNoteFileId != null && isSameId(this.activeNoteFileId, fileId) && this.activeNote?.loaded) {
			return
		}
		if (this.autoSave.hasPendingChanges) {
			await this.autoSave.flushNow()
		}
		const note = this.notesByKey.get(canonicalNoteKey(fileId)) ?? this.notes.find((n) => isSameId(n.file._id, fileId))
		if (note == null) return

		this.activeNoteFileId = note.file._id
		this.conflictMessage = null
		this.autoSaveStatus = "idle"
		const token = ++this.activeLoadToken

		if (!note.loaded) {
			this.updateUi()
			await this.loadNoteBody(note)
			if (token !== this.activeLoadToken) return
		}

		this.editorSyncVersion++
		this.router.routeTo("/notes/:noteListId/:noteElementId", {
			noteListId: listIdPart(note.file._id),
			noteElementId: elementIdPart(note.file._id),
		})
		this.updateUi()
	}

	async openDriveFileById(fileId: IdTuple): Promise<void> {
		if (this.loadState === "init") {
			await this.init()
		}
		const existing = this.notesByKey.get(canonicalNoteKey(fileId)) ?? this.notes.find((n) => isSameId(n.file._id, fileId))
		if (existing != null) {
			await this.selectNote(existing.file._id)
			return
		}

		// Load external markdown file from anywhere in Drive
		try {
			const { file, folder, folderPath } = await this.storage.loadFileAndFolderPath(fileId)
			const key = canonicalNoteKey(file._id)
			const record: NoteRecord = {
				key,
				id: getElementId(file),
				file,
				folderId: folder._id,
				folderPath,
				title: stripMdExtension(file.name),
				body: "",
				snippet: "",
				tags: [],
				pinned: false,
				extraFrontmatter: [],
				loaded: false,
				loading: false,
				loadError: null,
				expectedUpdatedMs: file.updatedDate.getTime(),
			}
			this.notesByKey.set(key, record)
			this.activeNoteFileId = file._id
			this.updateUi()
			await this.loadNoteBody(record)
			this.editorSyncVersion++
			this.updateUi()
		} catch (e) {
			this.errorMessage = e?.message ? String(e.message) : "Could not open Markdown file."
			this.updateUi()
		}
	}

	async createNewNote(targetFolderId?: IdTuple): Promise<NoteRecord | null> {
		if (this.creatingNote) {
			return null
		}
		this.creatingNote = true
		this.updateUi()

		try {
			if (this.autoSave.hasPendingChanges) {
				await this.autoSave.flushNow()
			}

			const root = await this.storage.ensureNotesRootFolder()
			this.rootFolder = root
			const folderId = targetFolderId ?? (this.filter.type === "folder" ? this.filter.folderId : root._id)

			const existingNames = new Set(this.notes.filter((n) => isSameId(n.folderId, folderId)).map((n) => n.file.name.toLowerCase()))
			let title = "Untitled Note"
			let fileName = sanitizeNoteFilename(title)
			let counter = 2
			while (existingNames.has(fileName.toLowerCase())) {
				title = `Untitled Note ${counter++}`
				fileName = sanitizeNoteFilename(title)
			}

			const initialBody = ""
			const file = await this.storage.createNote(folderId, fileName, initialBody)
			const folderPath = this.resolveFolderPath(folderId)
			const key = canonicalNoteKey(file._id)

			const record: NoteRecord = {
				key,
				id: getElementId(file),
				file,
				folderId,
				folderPath,
				title,
				body: initialBody,
				snippet: "",
				tags: [],
				pinned: false,
				extraFrontmatter: [],
				loaded: true,
				loading: false,
				loadError: null,
				expectedUpdatedMs: file.updatedDate.getTime(),
			}

			this.notesByKey.set(key, record)
			this.activeNoteFileId = file._id
			this.conflictMessage = null
			this.autoSaveStatus = "saved"
			this.editorSyncVersion++
			this.router.routeTo("/notes/:noteListId/:noteElementId", {
				noteListId: listIdPart(file._id),
				noteElementId: elementIdPart(file._id),
			})
			return record
		} finally {
			this.creatingNote = false
			this.updateUi()
		}
	}

	async createNotebook(name: string, parentFolderId?: IdTuple): Promise<void> {
		const folder = await this.storage.createNotebook(name, parentFolderId)
		await this.refreshWorkspace()
		this.filter = { type: "folder", folderId: folder._id }
		this.updateUi()
	}

	updateActiveNoteTitle(newTitle: string): void {
		const note = this.activeNote
		if (note == null) return
		note.title = newTitle
		this.scheduleSave(note)
		this.updateUi()
	}

	updateActiveNoteBody(newBody: string): void {
		const note = this.activeNote
		if (note == null) return
		if (note.body === newBody) return
		note.body = newBody
		note.snippet = extractNoteSnippet(newBody)
		this.scheduleSave(note)
	}

	togglePinNote(fileId?: IdTuple): void {
		const target = fileId ? (this.notesByKey.get(canonicalNoteKey(fileId)) ?? this.notes.find((n) => isSameId(n.file._id, fileId))) : this.activeNote
		if (target == null) return
		target.pinned = !target.pinned
		this.scheduleSave(target)
		this.updateUi()
	}

	addTagToActiveNote(rawTag: string): void {
		const note = this.activeNote
		if (note == null) return
		const tag = normalizeTag(rawTag)
		if (!tag || note.tags.includes(tag)) return
		note.tags = [...note.tags, tag]
		this.scheduleSave(note)
		this.updateUi()
	}

	removeTagFromActiveNote(tag: string): void {
		const note = this.activeNote
		if (note == null) return
		note.tags = note.tags.filter((t) => t !== tag)
		this.scheduleSave(note)
		this.updateUi()
	}

	async deleteNote(fileId: IdTuple): Promise<void> {
		const key = canonicalNoteKey(fileId)
		const note = this.notesByKey.get(key) ?? this.notes.find((n) => isSameId(n.file._id, fileId))
		if (note == null) return
		const wasActive = this.activeNoteFileId != null && isSameId(this.activeNoteFileId, note.file._id)
		if (wasActive) {
			this.autoSave.cancel()
		}
		await this.storage.trashNote(note.file)
		this.notesByKey.delete(note.key)
		if (wasActive) {
			const next = this.getFilteredNotes()[0] ?? null
			this.activeNoteFileId = next?.file._id ?? null
			if (next != null && !next.loaded) {
				await this.loadNoteBody(next)
			}
			this.editorSyncVersion++
		}
		this.updateUi()
	}

	async flushSaveNow(): Promise<void> {
		await this.autoSave.flushNow()
	}

	setEditorMode(mode: NoteEditorMode): void {
		if (this.editorMode === mode) return
		this.editorMode = mode
		this.editorSyncVersion++
		this.updateUi()
	}

	toggleFocusMode(): void {
		this.focusMode = !this.focusMode
		this.updateUi()
	}

	setFilter(filter: NotesFilter): void {
		this.filter = filter
		this.updateUi()
	}

	setSortOrder(sortOrder: NotesSortOrder): void {
		this.sortOrder = sortOrder
		this.updateUi()
	}

	setSearchQuery(query: string): void {
		this.searchQuery = query
		this.updateUi()
	}

	getFilteredNotes(): NoteRecord[] {
		const query = this.searchQuery.trim().toLowerCase()
		const recentCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000

		let list = this.notes.filter((note) => {
			switch (this.filter.type) {
				case "pinned":
					if (!note.pinned) return false
					break
				case "recent":
					if (note.file.updatedDate.getTime() < recentCutoff) return false
					break
				case "untagged":
					if (note.tags.length > 0) return false
					break
				case "folder":
					if (!isSameId(note.folderId, this.filter.folderId)) return false
					break
				case "tag":
					if (!note.tags.includes(this.filter.tag)) return false
					break
				case "all":
					break
			}

			if (query) {
				const inTitle = note.title.toLowerCase().includes(query)
				const inTags = note.tags.some((t) => t.toLowerCase().includes(query))
				const inBody = note.body.toLowerCase().includes(query)
				if (!inTitle && !inTags && !inBody) return false
			}

			return true
		})

		list = [...list].sort((a, b) => {
			if (a.pinned !== b.pinned) {
				return a.pinned ? -1 : 1
			}
			switch (this.sortOrder) {
				case "createdDesc":
					return b.file.createdDate.getTime() - a.file.createdDate.getTime()
				case "titleAsc":
					return a.title.localeCompare(b.title, undefined, { sensitivity: "base" })
				case "updatedDesc":
				default:
					return b.file.updatedDate.getTime() - a.file.updatedDate.getTime()
			}
		})

		return list
	}

	private scheduleSave(note: NoteRecord): void {
		this.autoSave.markDirty({
			noteKey: note.key,
			noteFileId: note.file._id,
			file: note.file,
			folderId: note.folderId,
			title: note.title,
			body: note.body,
			tags: [...note.tags],
			pinned: note.pinned,
			extraFrontmatter: [...note.extraFrontmatter],
			expectedUpdatedMs: note.expectedUpdatedMs,
		})
	}

	private async performSave(payload: PendingSavePayload): Promise<{ conflict?: boolean }> {
		const rawMarkdown = serializeNoteFrontmatter({ tags: payload.tags, pinned: payload.pinned }, payload.body, payload.extraFrontmatter)
		const result = await this.storage.saveNoteWithConflictCheck(payload.file, payload.folderId, payload.title, rawMarkdown, payload.expectedUpdatedMs)

		const targetNote = this.notesByKey.get(payload.noteKey) ?? this.notes.find((n) => isSameId(n.file._id, payload.noteFileId))
		if (result.conflictCopyCreated) {
			const conflictKey = canonicalNoteKey(result.file._id)
			const conflictRecord: NoteRecord = {
				key: conflictKey,
				id: getElementId(result.file),
				file: result.file,
				folderId: payload.folderId,
				folderPath: targetNote?.folderPath ?? this.resolveFolderPath(payload.folderId),
				title: stripMdExtension(result.file.name),
				body: payload.body,
				snippet: extractNoteSnippet(payload.body),
				tags: [...payload.tags],
				pinned: payload.pinned,
				extraFrontmatter: [...payload.extraFrontmatter],
				loaded: true,
				loading: false,
				loadError: null,
				expectedUpdatedMs: result.file.updatedDate.getTime(),
			}
			this.notesByKey.set(conflictKey, conflictRecord)
			this.conflictMessage = `Modified externally. Saved your changes as "${result.conflictFileName}".`
			return { conflict: true }
		}

		if (targetNote != null) {
			const oldKey = targetNote.key
			const oldFileId = targetNote.file._id
			const newKey = canonicalNoteKey(result.file._id)
			const newId = getElementId(result.file)
			targetNote.key = newKey
			targetNote.id = newId
			targetNote.file = result.file
			targetNote.expectedUpdatedMs = result.file.updatedDate.getTime()
			if (oldKey !== newKey) {
				this.notesByKey.delete(oldKey)
			}
			this.notesByKey.set(newKey, targetNote)
			if (this.activeNoteFileId != null && isSameId(this.activeNoteFileId, oldFileId)) {
				this.activeNoteFileId = result.file._id
			}
		}

		return { conflict: false }
	}

	private resolveFolderPath(folderId: IdTuple): string[] {
		const findInTree = (nodes: NoteFolderNode[]): string[] | null => {
			for (const node of nodes) {
				if (isSameId(node.folder._id, folderId)) return node.path
				const child = findInTree(node.children)
				if (child != null) return child
			}
			return null
		}
		return findInTree(this.folderTree) ?? []
	}

	async deinit(): Promise<void> {
		await this.autoSave.flushNow()
		this.autoSave.dispose()
	}
}
