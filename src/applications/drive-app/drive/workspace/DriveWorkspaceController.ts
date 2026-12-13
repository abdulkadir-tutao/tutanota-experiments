import type { DriveFile } from "@tutao/entities/drive"
import type { EntityClient } from "../../../../platform-kit/network/EntityClient"
import type { BlobFacade } from "../../../common/api/worker/facades/lazy/BlobFacade"
import type { DriveFacade } from "../../../common/api/worker/facades/lazy/DriveFacade"
import type { FileController } from "../../../common/file/FileController"
import type { DriveWorkspaceOpener } from "../model/DriveModel"
import { DriveNewFileTemplateId, getTemplateById, resolveDriveEditor } from "./DriveEditorRegistry"

export class DriveWorkspaceController implements DriveWorkspaceOpener {
	constructor(
		private readonly driveFacade: DriveFacade,
		private readonly blobFacade: BlobFacade,
		private readonly fileController: FileController,
		private readonly entityClient: EntityClient,
	) {}

	async openExistingFile(file: DriveFile, onFileSaved?: (savedFile: DriveFile) => unknown): Promise<void> {
		const descriptor = resolveDriveEditor(file.mimeType, file.name)
		if (descriptor == null) {
			return
		}

		const [{ DriveWorkspaceIOImpl }, { DriveWorkspaceDialog }] = await Promise.all([import("./DriveWorkspaceIO.js"), import("./DriveWorkspaceDialog.js")])

		const io = new DriveWorkspaceIOImpl(this.driveFacade, this.blobFacade, this.fileController, this.entityClient)
		new DriveWorkspaceDialog({
			io,
			source: {
				mode: "existing",
				file,
				descriptor,
			},
			onFileSaved,
		}).show()
	}

	async openNewFile(templateId: DriveNewFileTemplateId, targetFolderId: IdTuple, onFileSaved?: (savedFile: DriveFile) => unknown): Promise<void> {
		const [{ DriveWorkspaceIOImpl }, { createBlankDriveFile }, { DriveWorkspaceDialog }] = await Promise.all([
			import("./DriveWorkspaceIO.js"),
			import("./DriveBlankTemplates.js"),
			import("./DriveWorkspaceDialog.js"),
		])

		const io = new DriveWorkspaceIOImpl(this.driveFacade, this.blobFacade, this.fileController, this.entityClient)
		const template = getTemplateById(templateId)
		const availableName = await io.pickAvailableNewFileName(targetFolderId, template.defaultFileName)
		const dataFile = await createBlankDriveFile(templateId, availableName)
		const descriptor = resolveDriveEditor(dataFile.mimeType, dataFile.name)
		if (descriptor == null) {
			throw new Error(`Unsupported template type: ${templateId}`)
		}

		new DriveWorkspaceDialog({
			io,
			source: {
				mode: "new",
				dataFile,
				parentFolderId: targetFolderId,
				descriptor,
			},
			onFileSaved,
		}).show()
	}
}
