import o from "@tutao/otest"
import { DriveFile, DriveFileTypeRef, DriveFolder, DriveFolderTypeRef } from "@tutao/entities/drive"
import { object, when } from "testdouble"
import { createTestEntity } from "../TestUtils.js"
import {
	LOCAL_AUTOSAVE_TIMEOUT_MS,
	NotesAutoSaveController,
	REMOTE_AUTOSAVE_TIMEOUT_MS,
} from "../../../src/applications/drive-app/notes/NotesAutoSaveController.js"
import { NotesStorageService } from "../../../src/applications/drive-app/notes/NotesStorageService.js"
import { DriveFacade } from "../../../src/applications/common/api/worker/facades/lazy/DriveFacade.js"
import { EntityClient } from "../../../src/platform-kit/network/EntityClient.js"
import { FileController } from "../../../src/applications/common/file/FileController.js"

o.spec("NotesAutoSave & Conflict Protection", function () {
	o.test("checkpoints drafts locally on throttle while typing and only syncs to Drive on idle or explicit flush", async function () {
		const localPayloads: string[] = []
		const remotePayloads: string[] = []
		const statuses: string[] = []
		let nextTimerId = 1
		const scheduled = new Map<number, { fn: () => void; ms: number }>()

		const controller = new NotesAutoSaveController<string>({
			saveLocalFn: async (payload) => {
				localPayloads.push(payload)
			},
			saveRemoteFn: async (payload) => {
				remotePayloads.push(payload)
			},
			onStatusChange: (status) => {
				statuses.push(status)
			},
			localThrottleMs: LOCAL_AUTOSAVE_TIMEOUT_MS,
			remoteDebounceMs: REMOTE_AUTOSAVE_TIMEOUT_MS,
			timer: {
				setTimeout: (fn, ms) => {
					const id = nextTimerId++
					scheduled.set(id, { fn, ms })
					return id
				},
				clearTimeout: (id) => {
					scheduled.delete(id as number)
				},
			},
		})

		controller.markDirty("draft 1")
		controller.markDirty("draft 2")
		controller.markDirty("draft 3")

		// One throttled local timer (5s) and one debounced remote timer (5m)
		o.check(scheduled.size).equals(2)
		const msList = Array.from(scheduled.values())
			.map((v) => v.ms)
			.sort((a, b) => a - b)
		o.check(msList).deepEquals([LOCAL_AUTOSAVE_TIMEOUT_MS, REMOTE_AUTOSAVE_TIMEOUT_MS])
		o.check(localPayloads).deepEquals([])
		o.check(remotePayloads).deepEquals([])

		// Trigger local throttle timer (simulate 5s passing while still typing)
		const localEntry = Array.from(scheduled.entries()).find(([, v]) => v.ms === LOCAL_AUTOSAVE_TIMEOUT_MS)!
		scheduled.delete(localEntry[0])
		localEntry[1].fn()
		await new Promise((r) => setTimeout(r, 0))

		o.check(localPayloads).deepEquals(["draft 3"])
		o.check(remotePayloads).deepEquals([])
		o.check(controller.status).equals("saved_offline")

		// Trigger remote idle timer (simulate 5m inactivity)
		const remoteEntry = Array.from(scheduled.entries()).find(([, v]) => v.ms === REMOTE_AUTOSAVE_TIMEOUT_MS)!
		scheduled.delete(remoteEntry[0])
		remoteEntry[1].fn()
		await new Promise((r) => setTimeout(r, 0))

		o.check(remotePayloads).deepEquals(["draft 3"])
		o.check(controller.status).equals("saved")

		// Explicit flush (Save / Ctrl+S / note switch) writes locally then remotely
		controller.markDirty("final draft")
		await controller.flushNow()
		o.check(localPayloads).deepEquals(["draft 3", "final draft"])
		o.check(remotePayloads).deepEquals(["draft 3", "final draft"])
		o.check(scheduled.size).equals(0)
	})

	o.test("creates a timestamped conflict copy instead of overwriting externally modified note", async function () {
		const driveFacade = object<DriveFacade>()
		const entityClient = object<EntityClient>()
		const fileController = object<FileController>()
		const storage = new NotesStorageService(driveFacade, entityClient, fileController)

		const folderId: IdTuple = ["folderList", "notesRoot"]
		const localFile = createTestEntity(DriveFileTypeRef, {
			_id: ["fileList", "file1"],
			name: "Roadmap.md",
			mimeType: "text/markdown",
			size: "120",
			folder: folderId,
			createdDate: new Date(1000),
			updatedDate: new Date(1000),
		})
		const newerRemoteFile = createTestEntity(DriveFileTypeRef, {
			_id: ["fileList", "file1"],
			name: "Roadmap.md",
			mimeType: "text/markdown",
			size: "150",
			folder: folderId,
			createdDate: new Date(1000),
			updatedDate: new Date(5000),
		})
		const conflictFile = createTestEntity(DriveFileTypeRef, {
			_id: ["fileList", "file2"],
			name: "Roadmap (conflict 2026-12-14).md",
			mimeType: "text/markdown",
			size: "140",
			folder: folderId,
			createdDate: new Date(6000),
			updatedDate: new Date(6000),
		})

		when(driveFacade.getFolderContents(folderId)).thenResolve({
			files: [newerRemoteFile],
			folders: [],
		})

		let uploadedName = ""
		let trashCalled = false
		;(driveFacade as any).uploadFile = async (_data: any, _tid: any, fileName: string) => {
			uploadedName = fileName
			return conflictFile
		}
		;(driveFacade as any).moveToTrash = async () => {
			trashCalled = true
		}

		const result = await storage.saveNoteWithConflictCheck(localFile, folderId, "Roadmap", "# Updated locally", 1000)

		o.check(result.conflictCopyCreated).equals(true)
		o.check(uploadedName.startsWith("Roadmap (conflict ")).equals(true)
		o.check(uploadedName.endsWith(").md")).equals(true)
		o.check(trashCalled).equals(false)
	})
})
