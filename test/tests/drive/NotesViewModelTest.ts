import o from "@tutao/otest"
import { DriveFileTypeRef, DriveFolderTypeRef } from "@tutao/entities/drive"
import { matchers, object, when } from "testdouble"
import { createTestEntity } from "../TestUtils.js"
import { DriveFacade, DriveFolderType } from "../../../src/applications/common/api/worker/facades/lazy/DriveFacade.js"
import { EntityClient } from "../../../src/platform-kit/network/EntityClient.js"
import { FileController } from "../../../src/applications/common/file/FileController.js"
import { LoginController } from "../../../src/applications/common/api/main/LoginController.js"
import { Router } from "../../../src/ui/ScopedThrottledRouter.js"
import { canonicalNoteKey, NotesViewModel } from "../../../src/applications/drive-app/notes/NotesViewModel.js"
import { InMemoryNotesDraftStore } from "../../../src/applications/drive-app/notes/NotesDraftStore.js"
import { NotesStorageService } from "../../../src/applications/drive-app/notes/NotesStorageService.js"

o.spec("NotesViewModel", function () {
	function makeMocks() {
		const driveFacade = object<DriveFacade>()
		const entityClient = object<EntityClient>()
		const fileController = object<FileController>()
		const loginController = object<LoginController>()
		const router = object<Router>()
		const vm = new NotesViewModel(driveFacade, entityClient, fileController, loginController, router, () => {})

		const driveRootFolder = createTestEntity(DriveFolderTypeRef, {
			_id: ["folderList", "driveRoot"],
			name: "My Drive",
			type: DriveFolderType.Root,
		})
		const notesRootFolder = createTestEntity(DriveFolderTypeRef, {
			_id: ["folderList", "notesRoot"],
			name: "Notes",
			type: DriveFolderType.Regular,
		})
		const roots = {
			root: driveRootFolder._id,
			trash: ["folderList", "trash"] as IdTuple,
		}

		when(driveFacade.loadRootFolders(matchers.anything())).thenResolve(roots)
		when(driveFacade.getFolderContents(driveRootFolder._id)).thenResolve({
			files: [],
			folders: [notesRootFolder],
		})

		return { vm, driveFacade, fileController, notesRootFolder }
	}

	o.test("deduplicates notes by canonical listId/elementId across refreshes and selects via isSameId", async function () {
		const { vm, driveFacade, notesRootFolder } = makeMocks()

		const fileA = createTestEntity(DriveFileTypeRef, {
			_id: ["fileList1", "elemA"],
			name: "Alpha.md",
			mimeType: "text/markdown",
			size: "0",
			folder: notesRootFolder._id,
			createdDate: new Date(1000),
			updatedDate: new Date(2000),
		})
		const fileB = createTestEntity(DriveFileTypeRef, {
			_id: ["fileList1", "elemB"],
			name: "Beta.md",
			mimeType: "text/markdown",
			size: "0",
			folder: notesRootFolder._id,
			createdDate: new Date(1500),
			updatedDate: new Date(3000),
		})

		// Simulate folder contents returning duplicate references to fileA
		when(driveFacade.getFolderContents(notesRootFolder._id)).thenResolve({
			files: [fileA, fileB, fileA],
			folders: [],
		})

		await vm.refreshWorkspace()
		o.check(vm.notes.length).equals(2)
		o.check(vm.notes.map((n) => n.key).sort()).deepEquals(["fileList1/elemA", "fileList1/elemB"])

		// Refresh again and ensure count remains 2
		await vm.refreshWorkspace()
		o.check(vm.notes.length).equals(2)

		// Select using a fresh IdTuple array instance (not reference-equal to fileA._id)
		await vm.selectNote(["fileList1", "elemA"])
		o.check(vm.activeNote?.key).equals(canonicalNoteKey(fileA._id))
		const activeMatches = vm.notes.filter((n) => vm.isNoteActive(n))
		o.check(activeMatches.length).equals(1)
		o.check(activeMatches[0].key).equals("fileList1/elemA")
	})

	o.test("single-flight createNewNote prevents duplicate creation on concurrent clicks and increments titles", async function () {
		const { vm, driveFacade, notesRootFolder } = makeMocks()

		let uploadCounter = 0
		when(driveFacade.getFolderContents(notesRootFolder._id)).thenResolve({
			files: [],
			folders: [],
		})
		when(driveFacade.uploadFile(matchers.anything(), matchers.anything(), matchers.anything(), notesRootFolder._id)).thenDo(
			async (_dataFile: unknown, _transferId: unknown, fileName: string) => {
				uploadCounter++
				await new Promise((r) => setTimeout(r, 15))
				return createTestEntity(DriveFileTypeRef, {
					_id: ["fileList1", `created${uploadCounter}`],
					name: fileName,
					mimeType: "text/markdown",
					size: "0",
					folder: notesRootFolder._id,
					createdDate: new Date(4000 + uploadCounter),
					updatedDate: new Date(4000 + uploadCounter),
				})
			},
		)

		// Fire two concurrent createNewNote calls
		const [first, second] = await Promise.all([vm.createNewNote(), vm.createNewNote()])
		o.check(first != null).equals(true)
		o.check(second).equals(null)
		o.check(uploadCounter).equals(1)
		o.check(vm.notes.length).equals(1)
		o.check(vm.notes[0].title).equals("Untitled Note")

		// Sequential second creation increments title cleanly
		const third = await vm.createNewNote()
		o.check(third != null).equals(true)
		o.check(uploadCounter).equals(2)
		o.check(vm.notes.length).equals(2)
		o.check(third?.title).equals("Untitled Note 2")
	})

	o.test("readNoteContent handles 0-byte empty markdown files without downloading", async function () {
		const driveFacade = object<DriveFacade>()
		const entityClient = object<EntityClient>()
		const fileController = object<FileController>()
		const storage = new NotesStorageService(driveFacade, entityClient, fileController)

		const emptyFile = createTestEntity(DriveFileTypeRef, {
			_id: ["fileList1", "empty1"],
			name: "Empty.md",
			mimeType: "text/markdown",
			size: "0",
			folder: ["folderList", "notesRoot"],
			createdDate: new Date(1000),
			updatedDate: new Date(1000),
		})

		const content = await storage.readNoteContent(emptyFile)
		o.check(content).equals("")
	})

	o.test("restores offline draft from NotesDraftStore on refresh and clears it after remote save", async function () {
		const driveFacade = object<DriveFacade>()
		const entityClient = object<EntityClient>()
		const fileController = object<FileController>()
		const loginController = object<LoginController>()
		const router = object<Router>()
		const draftStore = new InMemoryNotesDraftStore()
		const vm = new NotesViewModel(driveFacade, entityClient, fileController, loginController, router, () => {}, draftStore)

		const driveRootFolder = createTestEntity(DriveFolderTypeRef, {
			_id: ["folderList", "driveRoot"],
			name: "My Drive",
			type: DriveFolderType.Root,
		})
		const notesRootFolder = createTestEntity(DriveFolderTypeRef, {
			_id: ["folderList", "notesRoot"],
			name: "Notes",
			type: DriveFolderType.Regular,
		})
		const noteFile = createTestEntity(DriveFileTypeRef, {
			_id: ["fileList1", "note1"],
			name: "Ideas.md",
			mimeType: "text/markdown",
			size: "20",
			folder: notesRootFolder._id,
			createdDate: new Date(1000),
			updatedDate: new Date(2000),
		})
		const updatedFile = createTestEntity(DriveFileTypeRef, {
			_id: ["fileList1", "note1-v2"],
			name: "Ideas.md",
			mimeType: "text/markdown",
			size: "40",
			folder: notesRootFolder._id,
			createdDate: new Date(1000),
			updatedDate: new Date(3000),
		})

		when(driveFacade.loadRootFolders(matchers.anything())).thenResolve({
			root: driveRootFolder._id,
			trash: ["folderList", "trash"] as IdTuple,
		})
		when(driveFacade.getFolderContents(driveRootFolder._id)).thenResolve({
			files: [],
			folders: [notesRootFolder],
		})
		when(driveFacade.getFolderContents(notesRootFolder._id)).thenResolve({
			files: [noteFile],
			folders: [],
		})
		;(driveFacade as any).uploadFile = async () => updatedFile
		;(driveFacade as any).moveToTrash = async () => {}

		const noteKey = canonicalNoteKey(noteFile._id)
		await draftStore.saveDraft({
			noteKey,
			noteFileId: noteFile._id,
			folderId: notesRootFolder._id,
			title: "Ideas (Offline)",
			body: "Draft saved offline while on airplane mode",
			tags: ["draft-tag"],
			pinned: true,
			extraFrontmatter: [],
			expectedUpdatedMs: 2000,
			savedAt: 2500,
		})

		await vm.refreshWorkspace()
		o.check(vm.hasOfflineDraft(noteKey)).equals(true)
		o.check(vm.notes[0].title).equals("Ideas (Offline)")
		o.check(vm.notes[0].body).equals("Draft saved offline while on airplane mode")
		o.check(vm.notes[0].pinned).equals(true)

		await vm.syncOfflineDrafts()
		o.check(vm.hasOfflineDraft(noteKey)).equals(false)
		o.check((await draftStore.getAllDrafts()).length).equals(0)
	})
})
