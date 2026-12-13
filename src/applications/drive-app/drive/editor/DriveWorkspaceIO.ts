import { DriveFile } from "@tutao/entities/drive"
import { ArchiveDataType } from "../../../../entities/sys/Utils"
import { DriveFacade } from "../../../common/api/worker/facades/lazy/DriveFacade"
import { BlobFacade } from "../../../common/api/worker/facades/lazy/BlobFacade"
import { FileController } from "../../../common/file/FileController"
import { createDataFile } from "../../../common/api/worker/utils/DataFile"
import { makeDuplicateFileName, pickNewFileName } from "../view/DriveUtils"
import { toArrayBufferBytes } from "./DriveEditorTypes"

export interface SaveDriveFileParams {
	readonly existingFile: DriveFile | null
	readonly parentFolderId: IdTuple
	readonly fileName: string
	readonly mimeType: string
	readonly bytes: Uint8Array<ArrayBuffer>
}

export interface SaveAsCopyParams {
	readonly parentFolderId: IdTuple
	readonly fileName: string
	readonly mimeType: string
	readonly bytes: Uint8Array<ArrayBuffer>
}

export class DriveWorkspaceIO {
	constructor(
		private readonly driveFacade: DriveFacade,
		private readonly blobFacade: BlobFacade,
		private readonly fileController: FileController,
	) {}

	async downloadFileBytes(file: DriveFile): Promise<Uint8Array<ArrayBuffer>> {
		const dataFile = await this.fileController.getAsDataFile(file, ArchiveDataType.DriveFile)
		return toArrayBufferBytes(dataFile.data)
	}

	async saveFile({ existingFile, parentFolderId, fileName, mimeType, bytes }: SaveDriveFileParams): Promise<DriveFile> {
		const cleanName = fileName.trim()
		if (cleanName === "") {
			throw new Error("File name cannot be empty")
		}

		const dataFile = createDataFile(cleanName, mimeType, toArrayBufferBytes(bytes))
		const transferId = await this.blobFacade.generateTransferId()
		const createdFile = await this.driveFacade.uploadFile(dataFile, transferId, cleanName, parentFolderId)
		if (createdFile == null) {
			throw new Error("Upload was cancelled")
		}

		if (existingFile != null) {
			try {
				await this.driveFacade.moveToTrash([existingFile._id], [])
			} catch (e) {
				console.warn("Could not move superseded file version to trash after save:", e)
			}
		}

		return createdFile
	}

	async saveAsCopy({ parentFolderId, fileName, mimeType, bytes }: SaveAsCopyParams): Promise<DriveFile> {
		const cleanName = fileName.trim()
		if (cleanName === "") {
			throw new Error("File name cannot be empty")
		}

		const folderContents = await this.driveFacade.getFolderContents(parentFolderId)
		const takenNames = new Set<string>([...folderContents.files.map((f) => f.name), ...folderContents.folders.map((f) => f.name)])
		const candidate = makeDuplicateFileName(cleanName, "copy")
		const copyName = pickNewFileName(candidate, takenNames)

		const dataFile = createDataFile(copyName, mimeType, toArrayBufferBytes(bytes))
		const transferId = await this.blobFacade.generateTransferId()
		const createdFile = await this.driveFacade.uploadFile(dataFile, transferId, copyName, parentFolderId)
		if (createdFile == null) {
			throw new Error("Upload was cancelled")
		}
		return createdFile
	}

	async downloadLocally(fileName: string, mimeType: string, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
		const dataFile = createDataFile(fileName, mimeType, toArrayBufferBytes(bytes))
		await this.fileController.saveDataFile(dataFile)
	}

	async openNativeMobile(file: DriveFile): Promise<void> {
		const download = await this.fileController.open(file, ArchiveDataType.DriveFile)
		await download.promise
	}
}
