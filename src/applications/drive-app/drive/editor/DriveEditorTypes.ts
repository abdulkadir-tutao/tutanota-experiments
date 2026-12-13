import { ClassComponent } from "mithril"

export type DriveEditorKind = "image" | "pdf" | "audio" | "video" | "plaintext" | "docs" | "sheets" | "slides"

export type NewDriveFileKind = "txt" | "md" | "docx" | "xlsx" | "pptx"

export type DriveWorkspaceStatus = "saved" | "unsaved" | "saving" | "readonly" | "error"

export interface DriveEditorRoute {
	readonly kind: DriveEditorKind
	readonly editable: boolean
	readonly mimeType: string
	readonly extension: string
	readonly badgeLabel: string
}

export interface DriveEditorHandle {
	serialize(): Promise<Uint8Array<ArrayBuffer>>
	dispose(): void
	onEscape?(): boolean
	onThemeChange?(): void
}

export interface DriveEditorMountProps {
	readonly bytes: Uint8Array<ArrayBuffer>
	readonly fileName: string
	readonly mimeType: string
	readonly extension: string
	readonly isNewFile: boolean
	readonly onDirtyChange: (dirty: boolean) => void
	readonly onRegisterHandle: (handle: DriveEditorHandle) => void
	readonly onSaveAsCopy: () => Promise<void>
	readonly onFatalError: (err: unknown) => void
	readonly registerBlobUrl: (url: string) => void
	readonly onOpenNativeMobile?: () => Promise<void>
}

export type DriveEditorComponent = Class<ClassComponent<DriveEditorMountProps>>

export function toArrayBufferBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
	if (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
		return bytes as Uint8Array<ArrayBuffer>
	}
	const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength))
	copy.set(bytes)
	return copy
}
