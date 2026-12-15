import o from "@tutao/otest"
import { DriveFile, DriveFileTypeRef, DriveFolder, DriveFolderTypeRef } from "@tutao/entities/drive"
import { object, when } from "testdouble"
import { createTestEntity } from "../TestUtils.js"
import { NotesAutoSaveController } from "../../../src/applications/drive-app/notes/NotesAutoSaveController.js"
import { NotesStorageService } from "../../../src/applications/drive-app/notes/NotesStorageService.js"
import { DriveFacade } from "../../../src/applications/common/api/worker/facades/lazy/DriveFacade.js"
import { EntityClient } from "../../../src/platform-kit/network/EntityClient.js"
import { FileController } from "../../../src/applications/common/file/FileController.js"

o.spec("NotesAutoSave & Conflict Protection", function () {
	o.test("debounces rapid edits into a single save and flushes immediately on demand", async function () {
		const savedPayloads: string[] = []
		const statuses: string[] = []
		let nextTimerId = 1
		const scheduled = new Map<number, { fn: () => void; ms: number }>()

		const controller = new NotesAutoSaveController<string>(
			async (payload) => {
				savedPayloads.push(payload)
			},
			(status) => {
				statuses.push(status)
			},
			1500,
			{
				setTimeout: (fn, ms) => {
					const id = nextTimerId++
					scheduled.set(id, { fn, ms })
					return id
				},
				clearTimeout: (id) => {
					scheduled.delete(id as number)
				},
			},
		)

		controller.markDirty("draft 1")
		controller.markDirty("draft 2")
		controller.markDirty("draft 3")

		o.check(scheduled.size).equals(1)
		o.check(Array.from(scheduled.values())[0].ms).equals(1500)
		o.check(savedPayloads).deepEquals([])

		// Trigger debounce timer (simulate timer firing)
		const [timerId, entry] = Array.from(scheduled.entries())[0]
		scheduled.delete(timerId)
		entry.fn()
		await new Promise((r) => setTimeout(r, 0))

		o.check(savedPayloads).deepEquals(["draft 3"])
		o.check(controller.status).equals("saved")

		// Mark dirty and flush immediately (e.g. note switch or unmount)
		controller.markDirty("final draft")
		await controller.flushNow()
		o.check(savedPayloads).deepEquals(["draft 3", "final draft"])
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
