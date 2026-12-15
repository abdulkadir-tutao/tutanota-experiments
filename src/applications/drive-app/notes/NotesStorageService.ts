import { DriveFile, DriveFileTypeRef, DriveFolder, DriveFolderTypeRef } from "@tutao/entities/drive"
import { isSameId } from "@tutao/meta"
import { stringToUtf8Uint8Array, utf8Uint8ArrayToString } from "@tutao/utils"
import { ArchiveDataType } from "../../../entities/sys/Utils.js"
import { DataFile } from "../../../entities/tutanota/Utils.js"
import { EntityClient } from "../../../platform-kit/network/EntityClient.js"
import { DriveFacade } from "../../common/api/worker/facades/lazy/DriveFacade.js"
import { createDataFile } from "../../common/api/worker/utils/DataFile.js"
import { FileController } from "../../common/file/FileController.js"
import { sanitizeNoteFilename, stripMdExtension } from "./NoteFrontmatter.js"

export const NOTES_ROOT_FOLDER_NAME = "Notes"

export interface NoteFolderNode {
	folder: DriveFolder
	parentId: IdTuple | null
	path: string[]
	children: NoteFolderNode[]
}

export interface NoteFileEntry {
	file: DriveFile
	folderId: IdTuple
	folderPath: string[]
}

export interface WorkspaceTreeResult {
	rootFolder: DriveFolder | null
	folders: NoteFolderNode[]
	files: NoteFileEntry[]
}

export interface SaveNoteResult {
	file: DriveFile
	conflictCopyCreated: boolean
	conflictFileName: string | null
}

export function isMarkdownFileName(name: string): boolean {
	const lower = name.trim().toLowerCase()
	return lower.endsWith(".md") || lower.endsWith(".markdown")
}

export function formatConflictTimestamp(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0")
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`
}

export function makeConflictFilename(fileName: string, now: Date = new Date()): string {
	const base = stripMdExtension(fileName)
	return `${base} (conflict ${formatConflictTimestamp(now)}).md`
}

export class NotesStorageService {
	constructor(
		private readonly driveFacade: DriveFacade,
		private readonly entityClient: EntityClient,
		private readonly fileController: FileController,
	) {}

	async findNotesRootFolder(): Promise<DriveFolder | null> {
		const roots = await this.driveFacade.loadRootFolders("withNetwork")
		if (roots == null) return null
		const contents = await this.driveFacade.getFolderContents(roots.root)
		return (
			contents.folders.find((f) => f.name === NOTES_ROOT_FOLDER_NAME) ??
			contents.folders.find((f) => f.name.trim().toLowerCase() === NOTES_ROOT_FOLDER_NAME.toLowerCase()) ??
			null
		)
	}

	async ensureNotesRootFolder(): Promise<DriveFolder> {
		const roots = await this.driveFacade.loadRootFolders("withNetwork")
		if (roots == null) {
			throw new Error("Drive is not initialized for this account")
		}
		const contents = await this.driveFacade.getFolderContents(roots.root)
		const existing =
			contents.folders.find((f) => f.name === NOTES_ROOT_FOLDER_NAME) ??
			contents.folders.find((f) => f.name.trim().toLowerCase() === NOTES_ROOT_FOLDER_NAME.toLowerCase())
		if (existing != null) {
			return existing
		}
		return await this.driveFacade.createFolder(NOTES_ROOT_FOLDER_NAME, roots.root)
	}

	async loadWorkspaceTree(): Promise<WorkspaceTreeResult> {
		const rootFolder = await this.findNotesRootFolder()
		if (rootFolder == null) {
			return { rootFolder: null, folders: [], files: [] }
		}

		const files: NoteFileEntry[] = []
		const walk = async (folder: DriveFolder, pathParts: string[]): Promise<NoteFolderNode[]> => {
			const contents = await this.driveFacade.getFolderContents(folder._id)
			for (const file of contents.files) {
				if (isMarkdownFileName(file.name)) {
					files.push({
						file,
						folderId: folder._id,
						folderPath: pathParts,
					})
				}
			}
			const childNodes: NoteFolderNode[] = []
			const sortedFolders = [...contents.folders].sort((a, b) => a.name.localeCompare(b.name))
			for (const sub of sortedFolders) {
				const subPath = [...pathParts, sub.name]
				const subChildren = await walk(sub, subPath)
				childNodes.push({
					folder: sub,
					parentId: folder._id,
					path: subPath,
					children: subChildren,
				})
			}
			return childNodes
		}

		const folders = await walk(rootFolder, [])
		return { rootFolder, folders, files }
	}

	async readNoteContent(file: DriveFile): Promise<string> {
		if (file.size === "0" || Number(file.size) === 0) {
			return ""
		}
		const dataFile = await this.fileController.getAsDataFile(file, ArchiveDataType.DriveFile)
		if (dataFile.data == null || dataFile.data.byteLength === 0) {
			return ""
		}
		return utf8Uint8ArrayToString(dataFile.data)
	}

	private makeMarkdownDataFile(fileName: string, rawMarkdown: string): DataFile {
		const bytes = stringToUtf8Uint8Array(rawMarkdown)
		return createDataFile(fileName, "text/markdown", bytes)
	}

	async createNote(folderId: IdTuple, fileName: string, rawMarkdown: string): Promise<DriveFile> {
		const safeName = sanitizeNoteFilename(fileName)
		const transferId = `note-create-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` as any
		const dataFile = this.makeMarkdownDataFile(safeName, rawMarkdown)
		const created = await this.driveFacade.uploadFile(dataFile, transferId, safeName, folderId)
		if (created == null) {
			throw new Error("Note upload was cancelled")
		}
		return created
	}

	/**
	 * Saves an updated note to Drive without backend entity changes.
	 * Checks remote revision/timestamp before replacing; if externally modified, writes a
	 * timestamped conflict copy in the same folder rather than overwriting external edits.
	 */
	async saveNoteWithConflictCheck(
		existingFile: DriveFile,
		folderId: IdTuple,
		desiredFileName: string,
		rawMarkdown: string,
		expectedUpdatedMs: number,
	): Promise<SaveNoteResult> {
		const safeTargetName = sanitizeNoteFilename(desiredFileName)
		const contents = await this.driveFacade.getFolderContents(folderId)
		const remoteSameId = contents.files.find((f) => isSameId(f._id, existingFile._id))
		const remoteSameName = contents.files.find((f) => f.name === safeTargetName && !isSameId(f._id, existingFile._id))

		const externallyModified =
			(remoteSameId != null && remoteSameId.updatedDate.getTime() > expectedUpdatedMs) ||
			(remoteSameId == null && remoteSameName != null && remoteSameName.updatedDate.getTime() > expectedUpdatedMs)

		if (externallyModified) {
			const conflictName = makeConflictFilename(safeTargetName)
			const conflictFile = await this.createNote(folderId, conflictName, rawMarkdown)
			return {
				file: conflictFile,
				conflictCopyCreated: true,
				conflictFileName: conflictFile.name,
			}
		}

		// Upload new revision first so data is never lost if cleanup fails
		const uploaded = await this.createNote(folderId, safeTargetName, rawMarkdown)

		if (remoteSameId != null) {
			try {
				await this.driveFacade.moveToTrash([remoteSameId._id], [])
				await this.driveFacade.deleteFromTrash([remoteSameId])
			} catch (e) {
				console.warn("Could not remove superseded note revision after upload:", e)
			}
		}

		return {
			file: uploaded,
			conflictCopyCreated: false,
			conflictFileName: null,
		}
	}

	async createNotebook(name: string, parentFolderId?: IdTuple): Promise<DriveFolder> {
		const root = await this.ensureNotesRootFolder()
		const targetParent = parentFolderId ?? root._id
		return await this.driveFacade.createFolder(name.trim() || "Untitled Notebook", targetParent)
	}

	async trashNote(file: DriveFile): Promise<void> {
		await this.driveFacade.moveToTrash([file._id], [])
	}

	async moveNote(file: DriveFile, destinationFolderId: IdTuple): Promise<void> {
		if (isSameId(file.folder, destinationFolderId)) return
		const contents = await this.driveFacade.getFolderContents(destinationFolderId)
		const taken = new Set(contents.files.map((f) => f.name))
		const renamed = new Map<Id, string>()
		if (taken.has(file.name)) {
			const base = stripMdExtension(file.name)
			let candidate = `${base} (copy).md`
			let n = 2
			while (taken.has(candidate)) {
				candidate = `${base} (copy ${n++}).md`
			}
			renamed.set(file._id[1], candidate)
		}
		await this.driveFacade.move([file], [], destinationFolderId, renamed)
	}

	async loadFileAndFolderPath(fileId: IdTuple): Promise<{ file: DriveFile; folder: DriveFolder; folderPath: string[] }> {
		const file = await this.entityClient.load(DriveFileTypeRef, fileId)
		const folder = await this.entityClient.load(DriveFolderTypeRef, file.folder)
		const parents = await this.driveFacade.getFolderParents(folder._id)
		const folderPath = [...parents.map((p) => p.name).filter(Boolean), folder.name].filter((n) => n !== NOTES_ROOT_FOLDER_NAME)
		return { file, folder, folderPath }
	}
}
