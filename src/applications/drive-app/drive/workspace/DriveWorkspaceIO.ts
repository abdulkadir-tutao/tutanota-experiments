import type { DriveFile } from "@tutao/entities/drive"
import { DriveFileTypeRef } from "@tutao/entities/drive"
import { assertNotNull } from "@tutao/utils"
import { ArchiveDataType } from "../../../../entities/sys/Utils"
import { DataFile } from "../../../../entities/tutanota/Utils"
import { EntityClient } from "../../../../platform-kit/network/EntityClient"
import type { BlobFacade } from "../../../common/api/worker/facades/lazy/BlobFacade"
import type { DriveFacade } from "../../../common/api/worker/facades/lazy/DriveFacade"
import { createDataFile } from "../../../common/api/worker/utils/DataFile"
import type { FileController } from "../../../common/file/FileController"
import { makeDuplicateFileName, pickNewFileName } from "../view/DriveUtils"

export interface SaveDriveFileParams {
	readonly existingFile: DriveFile | null
	readonly parentFolderId: IdTuple
	readonly fileName: string
	readonly mimeType: string
	readonly data: Uint8Array<ArrayBuffer>
	readonly isRenameOnly: boolean
}

export interface SaveDriveFileCopyParams {
	readonly parentFolderId: IdTuple
	readonly fileName: string
	readonly mimeType: string
	readonly data: Uint8Array<ArrayBuffer>
}

export interface DriveWorkspaceFileIO {
	loadDriveFile(file: DriveFile): Promise<DataFile>
	saveFile(params: SaveDriveFileParams): Promise<DriveFile>
	saveAsCopy(params: SaveDriveFileCopyParams): Promise<DriveFile>
	pickAvailableNewFileName(parentFolderId: IdTuple, defaultName: string): Promise<string>
	downloadLocal(fileName: string, mimeType: string, data: Uint8Array<ArrayBuffer>): Promise<void>
	downloadDriveFileFallback(file: DriveFile): Promise<void>
	openInNativeViewer(fileName: string, mimeType: string, data: Uint8Array<ArrayBuffer>): Promise<void>
}

export class DriveWorkspaceIOImpl implements DriveWorkspaceFileIO {
	constructor(
		private readonly driveFacade: DriveFacade,
		private readonly blobFacade: BlobFacade,
		private readonly fileController: FileController,
		private readonly entityClient: EntityClient,
	) {}

	async loadDriveFile(file: DriveFile): Promise<DataFile> {
		return await this.fileController.getAsDataFile(file, ArchiveDataType.DriveFile)
	}

	async saveFile({ existingFile, parentFolderId, fileName, mimeType, data, isRenameOnly }: SaveDriveFileParams): Promise<DriveFile> {
		if (existingFile != null && isRenameOnly) {
			await this.driveFacade.rename(existingFile, fileName)
			try {
				return await this.entityClient.load(DriveFileTypeRef, existingFile._id)
			} catch {
				return { ...existingFile, name: fileName }
			}
		}

		const transferId = await this.blobFacade.generateTransferId()
		const dataFile = createDataFile(fileName, mimeType, data)
		const createdFile = assertNotNull(
			await this.driveFacade.uploadFile(dataFile, transferId, fileName, parentFolderId),
			"Drive upload did not return a created file",
		)

		if (existingFile != null) {
			try {
				await this.driveFacade.moveToTrash([existingFile._id], [])
			} catch (e) {
				console.warn("Failed to move superseded Drive file to trash after save", e)
			}
		}

		return createdFile
	}

	async saveAsCopy({ parentFolderId, fileName, mimeType, data }: SaveDriveFileCopyParams): Promise<DriveFile> {
		const takenNames = await this.getTakenNames(parentFolderId)
		const targetName = pickNewFileName(makeDuplicateFileName(fileName), takenNames)
		const transferId = await this.blobFacade.generateTransferId()
		const dataFile = createDataFile(targetName, mimeType, data)
		return assertNotNull(
			await this.driveFacade.uploadFile(dataFile, transferId, targetName, parentFolderId),
			"Drive copy upload did not return a created file",
		)
	}

	async pickAvailableNewFileName(parentFolderId: IdTuple, defaultName: string): Promise<string> {
		try {
			const takenNames = await this.getTakenNames(parentFolderId)
			return pickNewFileName(defaultName, takenNames)
		} catch {
			return defaultName
		}
	}

	async downloadLocal(fileName: string, mimeType: string, data: Uint8Array<ArrayBuffer>): Promise<void> {
		await this.fileController.saveDataFile(createDataFile(fileName, mimeType, data))
	}

	async downloadDriveFileFallback(file: DriveFile): Promise<void> {
		const download = await this.fileController.download(file, ArchiveDataType.DriveFile)
		await download.promise
	}

	async openInNativeViewer(fileName: string, mimeType: string, data: Uint8Array<ArrayBuffer>): Promise<void> {
		await this.fileController.openDataFile(createDataFile(fileName, mimeType, data))
	}

	private async getTakenNames(folderId: IdTuple): Promise<Set<string>> {
		const contents = await this.driveFacade.getFolderContents(folderId)
		return new Set([...contents.files.map((f) => f.name), ...contents.folders.map((f) => f.name)])
	}
}
