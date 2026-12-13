import m, { Children, Vnode } from "mithril"
import type { DriveFile } from "@tutao/entities/drive"
import type { DataFile } from "../../../../entities/tutanota/Utils"
import { Button, ButtonType } from "../../../../ui/base/Button"
import { Dialog } from "../../../../ui/base/Dialog"
import { Icon, IconSize } from "../../../../ui/base/Icon"
import { IconButton } from "../../../../ui/base/IconButton"
import { Icons } from "../../../../ui/base/icons/Icons"
import { modal, ModalComponent } from "../../../../ui/base/Modal"
import { showSnackBar } from "../../../../ui/base/SnackBar"
import { px } from "../../../../ui/size"
import { theme } from "../../../../ui/theme"
import { Keys } from "../../../../ui/utils/KeyboardKeys"
import type { Shortcut } from "../../../../ui/utils/KeyManager"
import { lang } from "../../../../ui/utils/LanguageViewModel"
import { DriveEditorDescriptor, resolveDriveEditor } from "./DriveEditorRegistry"
import { DriveNativePreview, DriveWorkspaceEditorHandle } from "./DriveNativePreviews"
import type { DriveWorkspaceFileIO } from "./DriveWorkspaceIO"

export type DriveWorkspaceSource =
	| {
			readonly mode: "existing"
			readonly file: DriveFile
			readonly descriptor: DriveEditorDescriptor
	  }
	| {
			readonly mode: "new"
			readonly dataFile: DataFile
			readonly parentFolderId: IdTuple
			readonly descriptor: DriveEditorDescriptor
	  }

export interface DriveWorkspaceDialogDeps {
	readonly io: DriveWorkspaceFileIO
	readonly source: DriveWorkspaceSource
	readonly onFileSaved?: (file: DriveFile) => unknown
	readonly confirmDiscard?: () => Promise<boolean>
	readonly modalHost?: Pick<typeof modal, "display" | "remove">
	readonly notifyToast?: (message: string) => void
	readonly loadOfficeEditorComponent?: () => Promise<typeof import("./DriveZetaOfficeEditor").DriveZetaOfficeEditor>
}

type WorkspaceLoadState = "loading" | "ready" | "error"
type WorkspaceSaveState = "saved" | "unsaved" | "saving"

export class DriveWorkspaceDialog implements ModalComponent {
	private existingFile: DriveFile | null
	private parentFolderId: IdTuple
	private descriptor: DriveEditorDescriptor
	private persistedFileName: string
	private currentFileName: string

	private loadState: WorkspaceLoadState = "loading"
	private saveState: WorkspaceSaveState = "saved"
	private contentDirty: boolean = false
	private errorMessage: string | null = null
	private loadedBytes: Uint8Array<ArrayBuffer> | null = null
	private activeEditorHandle: DriveWorkspaceEditorHandle | null = null
	private OfficeEditorComponent: typeof import("./DriveZetaOfficeEditor").DriveZetaOfficeEditor | null = null

	private readonly isNewUnsaved: boolean
	private readonly callingDomElement: HTMLElement | null
	private readonly confirmDiscard: () => Promise<boolean>
	private readonly modalHost: Pick<typeof modal, "display" | "remove">
	private readonly notifyToast: (message: string) => void
	private readonly loadOfficeEditorComponent: () => Promise<typeof import("./DriveZetaOfficeEditor").DriveZetaOfficeEditor>

	private isClosingPromptOpen: boolean = false
	private disposed: boolean = false

	private readonly modalShortcuts: Shortcut[]

	constructor(private readonly deps: DriveWorkspaceDialogDeps) {
		this.callingDomElement = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null
		this.confirmDiscard = deps.confirmDiscard ?? (() => Dialog.confirm(lang.makeTranslation("discardUnsavedChanges_msg", "Discard unsaved changes?")))
		this.modalHost = deps.modalHost ?? modal
		this.notifyToast =
			deps.notifyToast ??
			((message: string) => {
				showSnackBar({ message: lang.makeTranslation("driveWorkspaceToast_msg", message) })
			})
		this.loadOfficeEditorComponent =
			deps.loadOfficeEditorComponent ??
			(async () => {
				const mod = await import("./DriveZetaOfficeEditor.js")
				return mod.DriveZetaOfficeEditor
			})

		if (deps.source.mode === "existing") {
			this.existingFile = deps.source.file
			this.parentFolderId = deps.source.file.folder
			this.descriptor = deps.source.descriptor
			this.persistedFileName = deps.source.file.name
			this.currentFileName = deps.source.file.name
			this.isNewUnsaved = false
		} else {
			this.existingFile = null
			this.parentFolderId = deps.source.parentFolderId
			this.descriptor = deps.source.descriptor
			this.persistedFileName = deps.source.dataFile.name
			this.currentFileName = deps.source.dataFile.name
			this.isNewUnsaved = true
			this.contentDirty = true
			this.saveState = "unsaved"
		}

		this.modalShortcuts = [
			{
				key: Keys.ESC,
				shift: false,
				ctrl: false,
				alt: false,
				meta: false,
				exec: () => {
					void this.requestClose()
					return false
				},
				help: "close_alt",
			},
			{
				key: Keys.S,
				ctrlOrCmd: true,
				exec: () => {
					void this.save()
					return false
				},
				help: "save_action",
			},
		]
	}

	show(): this {
		this.modalHost.display(this)
		void this.initialize()
		return this
	}

	async initialize(): Promise<void> {
		this.loadState = "loading"
		this.errorMessage = null
		m.redraw()

		try {
			if (this.deps.source.mode === "existing") {
				const dataFile = await this.deps.io.loadDriveFile(this.deps.source.file)
				this.loadedBytes = dataFile.data
			} else {
				this.loadedBytes = this.deps.source.dataFile.data
			}

			if (this.descriptor.kind === "office") {
				this.OfficeEditorComponent = await this.loadOfficeEditorComponent()
			}

			if (!this.disposed) {
				this.loadState = "ready"
				m.redraw()
			}
		} catch (err) {
			if (!this.disposed) {
				this.loadState = "error"
				this.errorMessage = err instanceof Error ? err.message : String(err)
				m.redraw()
			}
		}
	}

	isDirty(): boolean {
		if (this.saveState === "saving") return true
		const filenameChanged = this.getEffectiveFileName() !== this.persistedFileName
		return this.isNewUnsaved && this.existingFile == null ? true : this.contentDirty || filenameChanged
	}

	private getEffectiveFileName(): string {
		const trimmed = this.currentFileName.trim()
		return trimmed.length > 0 ? trimmed : this.persistedFileName
	}

	private updateStatusPill(): WorkspaceSaveState {
		if (this.saveState === "saving") return "saving"
		return this.isDirty() ? "unsaved" : "saved"
	}

	async save(): Promise<void> {
		if (this.loadState !== "ready" || this.saveState === "saving" || this.disposed) {
			return
		}
		const targetName = this.getEffectiveFileName()
		const isFilenameChanged = targetName !== this.persistedFileName
		if (!this.descriptor.editable && !isFilenameChanged && this.existingFile != null) {
			return
		}

		this.saveState = "saving"
		m.redraw()

		try {
			const isRenameOnly = this.existingFile != null && !this.contentDirty && isFilenameChanged
			const bytes = isRenameOnly ? (this.loadedBytes ?? new Uint8Array(0)) : await this.exportCurrentBytes()
			const nextDescriptor = resolveDriveEditor(this.descriptor.mimeType, targetName) ?? this.descriptor

			const savedFile = await this.deps.io.saveFile({
				existingFile: this.existingFile,
				parentFolderId: this.parentFolderId,
				fileName: targetName,
				mimeType: nextDescriptor.mimeType,
				data: bytes,
				isRenameOnly,
			})

			this.existingFile = savedFile
			this.persistedFileName = savedFile.name
			this.currentFileName = savedFile.name
			this.descriptor = resolveDriveEditor(savedFile.mimeType, savedFile.name) ?? nextDescriptor
			this.loadedBytes = bytes
			this.contentDirty = false
			this.saveState = "saved"
			this.deps.onFileSaved?.(savedFile)
			this.notifyToast(`Saved "${savedFile.name}"`)
		} catch (err) {
			this.saveState = this.isDirty() ? "unsaved" : "saved"
			this.errorMessage = err instanceof Error ? err.message : String(err)
			this.notifyToast(`Save failed: ${this.errorMessage}`)
		} finally {
			m.redraw()
		}
	}

	async saveAsCopy(): Promise<void> {
		if (this.loadState !== "ready" || this.saveState === "saving" || this.disposed) {
			return
		}
		this.saveState = "saving"
		m.redraw()

		try {
			const bytes = await this.exportCurrentBytes()
			const fileName = this.getEffectiveFileName()
			const copiedFile = await this.deps.io.saveAsCopy({
				parentFolderId: this.parentFolderId,
				fileName,
				mimeType: this.descriptor.mimeType,
				data: bytes,
			})
			this.deps.onFileSaved?.(copiedFile)
			this.notifyToast(`Saved copy "${copiedFile.name}"`)
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err)
			this.notifyToast(`Save as copy failed: ${msg}`)
		} finally {
			this.saveState = this.isDirty() ? "unsaved" : "saved"
			m.redraw()
		}
	}

	async download(): Promise<void> {
		try {
			if (this.loadState === "ready") {
				const bytes = await this.exportCurrentBytes()
				await this.deps.io.downloadLocal(this.getEffectiveFileName(), this.descriptor.mimeType, bytes)
			} else if (this.existingFile != null) {
				await this.deps.io.downloadDriveFileFallback(this.existingFile)
			}
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err)
			this.notifyToast(`Download failed: ${msg}`)
		}
	}

	private async exportCurrentBytes(): Promise<Uint8Array<ArrayBuffer>> {
		if (this.activeEditorHandle != null) {
			return await this.activeEditorHandle.exportBytes()
		}
		if (this.loadedBytes != null) {
			return this.loadedBytes
		}
		throw new Error("No file contents available")
	}

	async requestClose(): Promise<void> {
		if (this.disposed || this.isClosingPromptOpen) {
			return
		}
		if (!this.isDirty()) {
			await this.closeAndDispose()
			return
		}

		this.isClosingPromptOpen = true
		try {
			const confirmed = await this.confirmDiscard()
			if (confirmed) {
				await this.closeAndDispose()
			}
		} finally {
			this.isClosingPromptOpen = false
		}
	}

	private async closeAndDispose(): Promise<void> {
		if (this.disposed) return
		const handle = this.activeEditorHandle
		this.activeEditorHandle = null
		try {
			if (handle != null) {
				await handle.dispose()
			}
		} catch (err) {
			console.error("Failed to dispose Drive workspace editor cleanly", err)
		} finally {
			this.disposed = true
			this.loadedBytes = null
			this.OfficeEditorComponent = null
			this.modalHost.remove(this)
		}
	}

	hideAnimation(): Promise<void> {
		return Promise.resolve()
	}

	onClose(): void {
		void this.requestClose()
	}

	shortcuts(): Shortcut[] {
		return this.modalShortcuts
	}

	backgroundClick(_e: MouseEvent): void {
		void this.requestClose()
	}

	popState(_e: Event): boolean {
		void this.requestClose()
		return false
	}

	callingElement(): HTMLElement | null {
		return this.callingDomElement
	}

	view(_vnode: Vnode): Children {
		const status = this.updateStatusPill()
		const canSave =
			this.loadState === "ready" && status !== "saving" && (this.descriptor.editable || this.getEffectiveFileName() !== this.persistedFileName)

		return m(
			"div",
			{
				role: "dialog",
				"aria-modal": "true",
				"data-testid": "drive-workspace-dialog",
				onclick: (e: MouseEvent) => e.stopPropagation(),
				style: {
					position: "fixed",
					inset: "0",
					display: "flex",
					flexDirection: "column",
					width: "100%",
					height: "100%",
					backgroundColor: theme.surface,
					color: theme.on_surface,
					overflow: "hidden",
				},
			},
			[this.renderHeaderBar(status, canSave), this.renderBody()],
		)
	}

	private renderHeaderBar(status: WorkspaceSaveState, canSave: boolean): Children {
		let statusText: string
		let statusBg: string
		let statusFg: string

		if (status === "saving") {
			statusText = "Saving..."
			statusBg = theme.surface_container
			statusFg = theme.on_surface
		} else if (status === "unsaved") {
			statusText = "Unsaved"
			statusBg = theme.warning_container
			statusFg = theme.on_warning_container
		} else if (!this.descriptor.editable) {
			statusText = "Saved"
			statusBg = theme.surface_container
			statusFg = theme.on_surface_variant
		} else {
			statusText = "Saved"
			statusBg = theme.success_container
			statusFg = theme.on_success_container
		}

		return m(
			"div",
			{
				style: {
					height: px(56),
					flexShrink: "0",
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					gap: px(12),
					padding: "0 16px",
					backgroundColor: theme.surface_container,
					borderBottom: `1px solid ${theme.outline}`,
					color: theme.on_surface,
				},
			},
			[
				// Left: icon badge, inline-editable filename, status pill
				m(
					"div",
					{
						style: {
							display: "flex",
							alignItems: "center",
							gap: px(10),
							minWidth: "0",
							flex: "1",
						},
					},
					[
						m(
							"div",
							{
								style: {
									display: "inline-flex",
									alignItems: "center",
									gap: px(6),
									padding: "4px 8px",
									borderRadius: px(6),
									backgroundColor: theme.surface,
									border: `1px solid ${theme.outline}`,
									flexShrink: "0",
									fontSize: px(11),
									fontWeight: "600",
									color: theme.on_surface,
								},
							},
							[
								m(Icon, {
									icon: this.descriptor.icon,
									size: IconSize.PX20,
									style: { fill: theme.primary },
								}),
								m("span", this.descriptor.badgeLabel),
							],
						),
						m("input", {
							type: "text",
							"aria-label": "Filename",
							"data-testid": "drive-workspace-filename",
							value: this.currentFileName,
							oninput: (event: InputEvent) => {
								this.currentFileName = (event.target as HTMLInputElement).value
							},
							onblur: () => {
								if (this.currentFileName.trim().length === 0) {
									this.currentFileName = this.persistedFileName
								}
							},
							onkeydown: (event: KeyboardEvent) => {
								if (event.key === "Enter") {
									;(event.target as HTMLInputElement).blur()
								}
							},
							style: {
								minWidth: px(120),
								maxWidth: px(360),
								flex: "1",
								height: px(32),
								padding: "0 10px",
								borderRadius: px(6),
								border: `1px solid ${theme.outline}`,
								backgroundColor: theme.surface,
								color: theme.on_surface,
								fontSize: px(14),
								fontWeight: "500",
								outline: "none",
							},
						}),
						m(
							"span",
							{
								"data-testid": "drive-workspace-status",
								style: {
									padding: "3px 10px",
									borderRadius: px(999),
									fontSize: px(12),
									fontWeight: "600",
									backgroundColor: statusBg,
									color: statusFg,
									border: `1px solid ${theme.outline}`,
									flexShrink: "0",
								},
							},
							statusText,
						),
					],
				),
				// Right: Save, Save as Copy, Download, Close
				m(
					"div",
					{
						style: {
							display: "flex",
							alignItems: "center",
							gap: px(8),
							flexShrink: "0",
						},
					},
					[
						this.renderHeaderButton({
							testId: "drive-workspace-save",
							label: "Save",
							primary: true,
							disabled: !canSave,
							onclick: () => void this.save(),
						}),
						this.renderHeaderButton({
							testId: "drive-workspace-save-copy",
							label: "Save as Copy",
							primary: false,
							disabled: this.loadState !== "ready" || status === "saving",
							onclick: () => void this.saveAsCopy(),
						}),
						this.renderHeaderButton({
							testId: "drive-workspace-download",
							label: "Download",
							primary: false,
							disabled: false,
							onclick: () => void this.download(),
						}),
						m(IconButton, {
							icon: Icons.X,
							label: "close_alt",
							click: () => void this.requestClose(),
						}),
					],
				),
			],
		)
	}

	private renderHeaderButton(opts: {
		readonly testId: string
		readonly label: string
		readonly primary: boolean
		readonly disabled: boolean
		readonly onclick: () => void
	}): Children {
		return m(
			"button",
			{
				type: "button",
				"data-testid": opts.testId,
				disabled: opts.disabled,
				onclick: opts.onclick,
				style: {
					height: px(34),
					padding: "0 14px",
					borderRadius: px(8),
					border: opts.primary ? "none" : `1px solid ${theme.outline}`,
					backgroundColor: opts.primary ? theme.primary : theme.surface,
					color: opts.primary ? theme.on_primary : theme.on_surface,
					fontSize: px(13),
					fontWeight: "600",
					cursor: opts.disabled ? "not-allowed" : "pointer",
					opacity: opts.disabled ? "0.5" : "1",
				},
			},
			opts.label,
		)
	}

	private renderBody(): Children {
		return m(
			"div",
			{
				style: {
					flex: "1",
					minHeight: "0",
					display: "flex",
					flexDirection: "column",
					overflow: "hidden",
					backgroundColor: theme.surface,
				},
			},
			this.renderBodyContent(),
		)
	}

	private renderBodyContent(): Children {
		if (this.loadState === "loading") {
			return m(
				"div",
				{
					style: {
						flex: "1",
						minHeight: "0",
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
						color: theme.on_surface_variant,
						backgroundColor: theme.surface_container,
					},
				},
				"Decrypting file...",
			)
		}

		if (this.loadState === "error" || this.loadedBytes == null) {
			return this.renderErrorBoundary()
		}

		if (this.descriptor.kind === "office") {
			if (this.OfficeEditorComponent == null) {
				return this.renderErrorBoundary()
			}
			const OfficeEditor = this.OfficeEditorComponent
			return m(OfficeEditor, {
				fileName: this.getEffectiveFileName(),
				data: this.loadedBytes,
				onDirtyChange: (dirty) => {
					this.contentDirty = dirty
					m.redraw()
				},
				onRequestSave: () => void this.save(),
				onRequestClose: () => void this.requestClose(),
				onDownload: () => void this.download(),
				onError: (err) => {
					this.loadState = "error"
					this.errorMessage = err.message
					m.redraw()
				},
				onRegisterHandle: (handle) => {
					this.activeEditorHandle = handle
				},
			})
		}

		return m(DriveNativePreview, {
			descriptor: this.descriptor,
			fileName: this.getEffectiveFileName(),
			data: this.loadedBytes,
			initialEditMode: this.isNewUnsaved,
			onDirtyChange: (dirty) => {
				this.contentDirty = dirty
				m.redraw()
			},
			onError: (err) => {
				this.loadState = "error"
				this.errorMessage = err.message
				m.redraw()
			},
			onRegisterHandle: (handle) => {
				this.activeEditorHandle = handle
			},
			onOpenNative: () => {
				if (this.loadedBytes != null) {
					void this.deps.io.openInNativeViewer(this.getEffectiveFileName(), this.descriptor.mimeType, this.loadedBytes)
				}
			},
			onDownload: () => void this.download(),
		})
	}

	private renderErrorBoundary(): Children {
		return m(
			"div",
			{
				"data-testid": "drive-workspace-error",
				style: {
					flex: "1",
					minHeight: "0",
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					padding: px(24),
					backgroundColor: theme.surface_container,
				},
			},
			m(
				"div",
				{
					style: {
						maxWidth: px(460),
						width: "100%",
						padding: px(24),
						borderRadius: px(12),
						backgroundColor: theme.error_container,
						color: theme.on_error_container,
						border: `1px solid ${theme.outline}`,
						display: "flex",
						flexDirection: "column",
						alignItems: "center",
						textAlign: "center",
						gap: px(12),
					},
				},
				[
					m(Icon, {
						icon: Icons.FailureFilled,
						size: IconSize.PX40,
						style: { fill: theme.error },
					}),
					m("div.b", "Unable to open file in workspace"),
					m("div.small", this.errorMessage ?? "An unexpected error occurred while preparing this file."),
					m(Button, {
						label: lang.makeTranslation("downloadFallback_action", "Download"),
						type: ButtonType.Primary,
						click: () => void this.download(),
					}),
				],
			),
		)
	}
}
