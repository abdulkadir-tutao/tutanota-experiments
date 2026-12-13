import o from "@tutao/otest"
import { DriveFile, DriveFileTypeRef } from "@tutao/entities/drive"
import { matchers, object, verify, when } from "testdouble"
import { DriveFacade } from "../../../src/applications/common/api/worker/facades/lazy/DriveFacade"
import { BlobFacade } from "../../../src/applications/common/api/worker/facades/lazy/BlobFacade"
import { FileController } from "../../../src/applications/common/file/FileController"
import { EntityClient } from "../../../src/platform-kit/network/EntityClient"
import { ArchiveDataType } from "../../../src/entities/sys/Utils"
import { TransferId } from "../../../src/entities/drive/Utils"
import { createDataFile } from "../../../src/applications/common/api/worker/utils/DataFile"
import { DriveWorkspaceIOImpl } from "../../../src/applications/drive-app/drive/workspace/DriveWorkspaceIO"
import { createTestEntity } from "../TestUtils"

o.spec("DriveWorkspaceIO", function () {
	let driveFacade: DriveFacade
	let blobFacade: BlobFacade
	let fileController: FileController
	let entityClient: EntityClient
	let io: DriveWorkspaceIOImpl

	const parentFolderId: IdTuple = ["folderList", "folderElem"]

	o.beforeEach(function () {
		driveFacade = object()
		blobFacade = object()
		fileController = object()
		entityClient = object()
		io = new DriveWorkspaceIOImpl(driveFacade, blobFacade, fileController, entityClient)
	})

	o.test("loadDriveFile decrypts via FileController with ArchiveDataType.DriveFile", async function () {
		const driveFile = createTestEntity(DriveFileTypeRef, { _id: ["l", "e"], name: "notes.txt", mimeType: "text/plain", folder: parentFolderId })
		const expected = createDataFile("notes.txt", "text/plain", new Uint8Array([65, 66]))
		when(fileController.getAsDataFile(driveFile, ArchiveDataType.DriveFile)).thenResolve(expected)

		const actual = await io.loadDriveFile(driveFile)
		o.check(actual).equals(expected)
	})

	o.test("saveFile uploads updated bytes and moves superseded file to trash", async function () {
		const existing = createTestEntity(DriveFileTypeRef, {
			_id: ["l", "old"],
			name: "doc.docx",
			mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
			folder: parentFolderId,
		})
		const created = createTestEntity(DriveFileTypeRef, { _id: ["l", "new"], name: "doc.docx", mimeType: existing.mimeType, folder: parentFolderId })
		const transferId = "tx-1" as TransferId
		when(blobFacade.generateTransferId()).thenResolve(transferId)
		when(driveFacade.uploadFile(matchers.anything(), transferId, "doc.docx", parentFolderId)).thenResolve(created)

		const result = await io.saveFile({
			existingFile: existing,
			parentFolderId,
			fileName: "doc.docx",
			mimeType: existing.mimeType,
			data: new Uint8Array([1, 2, 3]),
			isRenameOnly: false,
		})

		o.check(result).equals(created)
		verify(driveFacade.moveToTrash([existing._id], []), { times: 1 })
	})

	o.test("saveFile performs rename-only without re-uploading when content is unchanged", async function () {
		const existing = createTestEntity(DriveFileTypeRef, { _id: ["l", "e1"], name: "old.txt", mimeType: "text/plain", folder: parentFolderId })
		const renamed = createTestEntity(DriveFileTypeRef, { _id: ["l", "e1"], name: "new.txt", mimeType: "text/plain", folder: parentFolderId })
		when(entityClient.load(DriveFileTypeRef, existing._id)).thenResolve(renamed)

		const result = await io.saveFile({
			existingFile: existing,
			parentFolderId,
			fileName: "new.txt",
			mimeType: "text/plain",
			data: new Uint8Array(0),
			isRenameOnly: true,
		})

		o.check(result.name).equals("new.txt")
		verify(driveFacade.rename(existing, "new.txt"), { times: 1 })
		verify(driveFacade.uploadFile(matchers.anything(), matchers.anything(), matchers.anything(), matchers.anything()), { times: 0 })
	})

	o.test("saveAsCopy deduplicates filename and does not trash original", async function () {
		const existingInFolder: DriveFile = createTestEntity(DriveFileTypeRef, { name: "notes (copy).txt" })
		when(driveFacade.getFolderContents(parentFolderId)).thenResolve({ files: [existingInFolder], folders: [] })
		const transferId = "tx-copy" as TransferId
		when(blobFacade.generateTransferId()).thenResolve(transferId)
		const copied = createTestEntity(DriveFileTypeRef, { name: "notes (copy) (copy).txt" })
		when(driveFacade.uploadFile(matchers.anything(), transferId, "notes (copy) (copy).txt", parentFolderId)).thenResolve(copied)

		const result = await io.saveAsCopy({
			parentFolderId,
			fileName: "notes.txt",
			mimeType: "text/plain",
			data: new Uint8Array([9]),
		})

		o.check(result.name).equals("notes (copy) (copy).txt")
		verify(driveFacade.moveToTrash(matchers.anything(), matchers.anything()), { times: 0 })
	})
})
