import o, { verify } from "@tutao/otest"
import { matchers, object, when } from "testdouble"
import { DriveFile, DriveFileTypeRef } from "@tutao/entities/drive"
import { createTestEntity } from "../TestUtils"
import { DriveFacade } from "../../../src/applications/common/api/worker/facades/lazy/DriveFacade"
import { BlobFacade } from "../../../src/applications/common/api/worker/facades/lazy/BlobFacade"
import { FileController } from "../../../src/applications/common/file/FileController"
import { DriveWorkspaceIO } from "../../../src/applications/drive-app/drive/editor/DriveWorkspaceIO"
import { ArchiveDataType } from "../../../src/entities/sys/Utils"
import { createDataFile } from "../../../src/applications/common/api/worker/utils/DataFile"

o.spec("DriveWorkspaceIO", function () {
	let driveFacade: DriveFacade
	let blobFacade: BlobFacade
	let fileController: FileController
	let io: DriveWorkspaceIO

	const parentFolderId: IdTuple = ["folderList", "folderEl"]

	o.beforeEach(function () {
		driveFacade = object()
		blobFacade = object()
		fileController = object()
		io = new DriveWorkspaceIO(driveFacade, blobFacade, fileController)
	})

	o.test("downloadFileBytes decrypts DriveFile via FileController.getAsDataFile", async function () {
		const driveFile = createTestEntity(DriveFileTypeRef, { _id: ["fl", "fe"], name: "hello.txt", mimeType: "text/plain" })
		const bytes = new Uint8Array([1, 2, 3])
		when(fileController.getAsDataFile(driveFile, ArchiveDataType.DriveFile)).thenResolve(createDataFile("hello.txt", "text/plain", bytes))

		const result = await io.downloadFileBytes(driveFile)
		o.check(Array.from(result)).deepEquals([1, 2, 3])
	})

	o.test("saveFile uploads new file and moves superseded DriveFile to trash", async function () {
		const existing = createTestEntity(DriveFileTypeRef, { _id: ["fl", "old"], name: "doc.md", folder: parentFolderId })
		const created = createTestEntity(DriveFileTypeRef, { _id: ["fl", "new"], name: "doc.md", folder: parentFolderId })
		when(blobFacade.generateTransferId()).thenResolve("transfer-1" as any)
		when(driveFacade.uploadFile(matchers.anything(), "transfer-1" as any, "doc.md", parentFolderId)).thenResolve(created)

		const saved = await io.saveFile({
			existingFile: existing,
			parentFolderId,
			fileName: "doc.md",
			mimeType: "text/markdown",
			bytes: new Uint8Array([65, 66]),
		})

		o.check(saved).equals(created)
		verify(driveFacade.moveToTrash([existing._id], []))
	})

	o.test("saveAsCopy picks deduplicated name and does not trash original", async function () {
		const existing = createTestEntity(DriveFileTypeRef, { _id: ["fl", "orig"], name: "sheet.xlsx", folder: parentFolderId })
		const existingCopy = createTestEntity(DriveFileTypeRef, { _id: ["fl", "c1"], name: "sheet (copy).xlsx", folder: parentFolderId })
		const createdCopy = createTestEntity(DriveFileTypeRef, { _id: ["fl", "c2"], name: "sheet (copy) (copy).xlsx", folder: parentFolderId })

		when(driveFacade.getFolderContents(parentFolderId)).thenResolve({
			files: [existing, existingCopy],
			folders: [],
		})
		when(blobFacade.generateTransferId()).thenResolve("transfer-2" as any)
		when(driveFacade.uploadFile(matchers.anything(), "transfer-2" as any, "sheet (copy) (copy).xlsx", parentFolderId)).thenResolve(createdCopy)

		const result = await io.saveAsCopy({
			parentFolderId,
			fileName: "sheet.xlsx",
			mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
			bytes: new Uint8Array([80, 75]),
		})

		o.check(result.name).equals("sheet (copy) (copy).xlsx")
		verify(driveFacade.moveToTrash(matchers.anything(), matchers.anything()), { times: 0 })
	})
})
