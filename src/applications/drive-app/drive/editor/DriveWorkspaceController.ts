import { DriveFile } from "@tutao/entities/drive"
import { assertNotNull } from "@tutao/utils"
import { ThemeController } from "../../../../ui/ThemeController"
import { createBlankDriveFile } from "./DriveBlankTemplates"
import { resolveDriveEditor } from "./DriveEditorRegistry"
import { NewDriveFileKind } from "./DriveEditorTypes"
import { DriveWorkspaceDialog } from "./DriveWorkspaceDialog"
import { DriveWorkspaceIO } from "./DriveWorkspaceIO"

export class DriveWorkspaceController {
	constructor(
		private readonly io: DriveWorkspaceIO,
		private readonly themeController: ThemeController,
	) {}

	canOpenInWorkspace(file: DriveFile): boolean {
		return resolveDriveEditor(file.mimeType, file.name) != null
	}

	async openDriveFile(file: DriveFile, onSaved?: (savedFile: DriveFile) => unknown): Promise<boolean> {
		const route = resolveDriveEditor(file.mimeType, file.name)
		if (route == null) {
			return false
		}

		const dialog = new DriveWorkspaceDialog({
			route,
			fileName: file.name,
			mimeType: route.mimeType,
			parentFolderId: file.folder,
			existingFile: file,
			isNewFile: false,
			loadBytes: () => this.io.downloadFileBytes(file),
			io: this.io,
			themeController: this.themeController,
			onSaved,
		})
		dialog.show()
		return true
	}

	createNewFile(kind: NewDriveFileKind, parentFolderId: IdTuple, onSaved?: (savedFile: DriveFile) => unknown): void {
		const template = createBlankDriveFile(kind)
		const route = assertNotNull(resolveDriveEditor(template.mimeType, template.fileName))

		const dialog = new DriveWorkspaceDialog({
			route,
			fileName: template.fileName,
			mimeType: template.mimeType,
			parentFolderId,
			existingFile: null,
			isNewFile: true,
			initialBytes: template.bytes,
			io: this.io,
			themeController: this.themeController,
			onSaved,
		})
		dialog.show()
	}
}
