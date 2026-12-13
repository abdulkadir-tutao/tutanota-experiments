import m, { Children, Vnode } from "mithril"
import Stream from "mithril/stream"
import { DriveFile } from "@tutao/entities/drive"
import { theme } from "../../../../ui/theme"
import { ThemeController } from "../../../../ui/ThemeController"
import { Icon, IconSize } from "../../../../ui/base/Icon"
import { Icons } from "../../../../ui/base/icons/Icons"
import { Dialog } from "../../../../ui/base/Dialog"
import { modal, ModalComponent } from "../../../../ui/base/Modal"
import { showSnackBar } from "../../../../ui/base/SnackBar"
import { Shortcut } from "../../../../ui/utils/KeyManager"
import { Keys } from "../../../../ui/utils/KeyboardKeys"
import { lang } from "../../../../ui/utils/LanguageViewModel"
import { DriveEditorComponent, DriveEditorHandle, DriveEditorKind, DriveEditorRoute, DriveWorkspaceStatus } from "./DriveEditorTypes"
import { getEditorBadgeMeta } from "./DriveEditorRegistry"
import { DriveMediaPreview } from "./DriveMediaPreview"
import { DrivePlainTextEditor, MAX_EDITABLE_TEXT_BYTES } from "./DrivePlainTextEditor"
import { DriveWorkspaceIO } from "./DriveWorkspaceIO"

export interface DriveWorkspaceDialogConfig {
	readonly route: DriveEditorRoute
	readonly fileName: string
	readonly mimeType: string
	readonly parentFolderId: IdTuple
	readonly existingFile: DriveFile | null
	readonly isNewFile: boolean
	readonly initialBytes?: Uint8Array<ArrayBuffer>
	readonly loadBytes?: () => Promise<Uint8Array<ArrayBuffer>>
	readonly io: DriveWorkspaceIO
	readonly themeController: ThemeController
	readonly onSaved?: (savedFile: DriveFile) => unknown
}

export interface DriveWorkspaceDialogDeps {
	readonly confirmDiscard?: () => Promise<boolean>
	readonly closeModal?: (component: ModalComponent) => void
	readonly showToast?: (message: string) => void
	readonly revokeObjectUrl?: (url: string) => void
}

async function loadLazyEditorComponent(kind: DriveEditorKind): Promise<DriveEditorComponent | null> {
	switch (kind) {
		case "docs": {
			const { DriveDocEditor } = await import("./docs/DriveDocEditor.js")
			return DriveDocEditor
		}
		case "sheets": {
			const { DriveSheetEditor } = await import("./sheets/DriveSheetEditor.js")
			return DriveSheetEditor
		}
		case "slides": {
			const { DriveSlidesEditor } = await import("./slides/DriveSlidesEditor.js")
			return DriveSlidesEditor
		}
		default:
			return null
	}
}

export class DriveWorkspaceDialog implements ModalComponent {
	private driveFile: DriveFile | null
	private isNewFile: boolean
	private fileName: string
	private isEditingFilename: boolean = false
	private filenameDraft: string = ""
	private bytes: Uint8Array<ArrayBuffer> | null
	private loadedEditorComponent: DriveEditorComponent | null = null
	private isLoading: boolean = true
	private fatalError: string | null = null
	private isDirty: boolean
	private status: DriveWorkspaceStatus
	private isClosing: boolean = false
	private isConfirmingClose: boolean = false
	private editorHandle: DriveEditorHandle | null = null
	private readonly trackedBlobUrls: Set<string> = new Set()
	private themeSubscription: Stream<unknown> | null = null
	private callingEl: HTMLElement | null = null

	private readonly confirmDiscard: () => Promise<boolean>
	private readonly closeModal: (component: ModalComponent) => void
	private readonly showToast: (message: string) => void
	private readonly revokeObjectUrl: (url: string) => void

	private readonly onWindowKeyDown = (e: KeyboardEvent) => {
		if (e.key === "Escape") {
			if (this.editorHandle?.onEscape?.()) {
				e.preventDefault()
				e.stopPropagation()
				return
			}
			if (!this.isConfirmingClose && !this.isClosing) {
				e.preventDefault()
				e.stopPropagation()
				this.requestClose()
			}
			return
		}

		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
			e.preventDefault()
			e.stopPropagation()
			if (this.canSave()) {
				this.save()
			}
		}
	}

	constructor(
		private readonly config: DriveWorkspaceDialogConfig,
		deps: DriveWorkspaceDialogDeps = {},
	) {
		this.driveFile = config.existingFile
		this.isNewFile = config.isNewFile
		this.fileName = config.fileName
		this.bytes = config.initialBytes ?? null
		this.isDirty = config.isNewFile
		this.status = !config.route.editable ? "readonly" : config.isNewFile ? "unsaved" : "saved"

		this.confirmDiscard = deps.confirmDiscard ?? (() => Dialog.confirm(lang.makeTranslation("discardUnsavedChanges_msg", "Discard unsaved changes?")))
		this.closeModal = deps.closeModal ?? ((component) => modal.remove(component))
		this.showToast =
			deps.showToast ??
			((message) => {
				showSnackBar({
					message: lang.makeTranslation("driveWorkspaceToast_msg", message),
					showingTime: 3000,
				})
			})
		this.revokeObjectUrl = deps.revokeObjectUrl ?? ((url) => URL.revokeObjectURL(url))

		if (typeof document !== "undefined") {
			this.callingEl = document.activeElement as HTMLElement | null
		}
	}

	show(): void {
		modal.display(this, true)
		this.bootstrap()
	}

	private async bootstrap(): Promise<void> {
		try {
			this.themeSubscription = this.config.themeController.observableThemeId.map(() => {
				this.editorHandle?.onThemeChange?.()
				m.redraw()
			})

			if (typeof window !== "undefined") {
				window.addEventListener("keydown", this.onWindowKeyDown, true)
			}

			if (this.bytes == null) {
				if (this.config.loadBytes == null) {
					throw new Error("No file source provided")
				}
				this.bytes = await this.config.loadBytes()
			}

			if (this.config.route.kind === "plaintext" && this.bytes.byteLength > MAX_EDITABLE_TEXT_BYTES) {
				this.status = "readonly"
			}

			if (this.config.route.kind === "docs" || this.config.route.kind === "sheets" || this.config.route.kind === "slides") {
				this.loadedEditorComponent = await loadLazyEditorComponent(this.config.route.kind)
			}

			this.isLoading = false
			m.redraw()
		} catch (e) {
			this.fatalError = e instanceof Error ? e.message : String(e)
			this.status = "error"
			this.isLoading = false
			m.redraw()
		}
	}

	// Exposed for testing
	setDirtyForTest(dirty: boolean): void {
		this.isDirty = dirty
		this.status = dirty ? "unsaved" : "saved"
	}

	// Exposed for testing
	registerHandleForTest(handle: DriveEditorHandle): void {
		this.editorHandle = handle
	}

	// Exposed for testing
	registerBlobUrlForTest(url: string): void {
		this.trackedBlobUrls.add(url)
	}

	private canSave(): boolean {
		if (!this.config.route.editable) return false
		if (this.isLoading || this.fatalError != null || this.status === "saving") return false
		if (this.config.route.kind === "plaintext" && this.bytes != null && this.bytes.byteLength > MAX_EDITABLE_TEXT_BYTES) {
			return false
		}
		return this.editorHandle != null
	}

	async save(): Promise<void> {
		if (!this.canSave() || this.editorHandle == null) return
		this.status = "saving"
		m.redraw()

		try {
			const serialized = await this.editorHandle.serialize()
			const saved = await this.config.io.saveFile({
				existingFile: this.driveFile,
				parentFolderId: this.config.parentFolderId,
				fileName: this.fileName,
				mimeType: this.config.mimeType,
				bytes: serialized,
			})
			this.driveFile = saved
			this.fileName = saved.name
			this.bytes = serialized
			this.isNewFile = false
			this.isDirty = false
			this.status = "saved"
			this.config.onSaved?.(saved)
			this.showToast(`Saved "${saved.name}"`)
		} catch (e) {
			this.status = this.isDirty ? "unsaved" : "saved"
			const msg = e instanceof Error ? e.message : String(e)
			this.showToast(`Failed to save: ${msg}`)
		} finally {
			m.redraw()
		}
	}

	async saveAsCopy(): Promise<void> {
		if (!this.canSave() || this.editorHandle == null) return
		const previousStatus = this.status
		this.status = "saving"
		m.redraw()

		try {
			const serialized = await this.editorHandle.serialize()
			const copy = await this.config.io.saveAsCopy({
				parentFolderId: this.config.parentFolderId,
				fileName: this.fileName,
				mimeType: this.config.mimeType,
				bytes: serialized,
			})
			this.config.onSaved?.(copy)
			this.status = this.isDirty ? "unsaved" : "saved"
			this.showToast(`Saved copy "${copy.name}"`)
		} catch (e) {
			this.status = previousStatus
			const msg = e instanceof Error ? e.message : String(e)
			this.showToast(`Failed to save copy: ${msg}`)
		} finally {
			m.redraw()
		}
	}

	async downloadCurrent(): Promise<void> {
		try {
			let dataToDownload: Uint8Array<ArrayBuffer>
			if (this.config.route.editable && this.editorHandle != null && this.fatalError == null) {
				dataToDownload = await this.editorHandle.serialize()
			} else if (this.bytes != null) {
				dataToDownload = this.bytes
			} else if (this.driveFile != null) {
				dataToDownload = await this.config.io.downloadFileBytes(this.driveFile)
			} else {
				throw new Error("No file data available to download")
			}
			await this.config.io.downloadLocally(this.fileName, this.config.mimeType, dataToDownload)
		} catch (e) {
			const msg = e instanceof Error ? e.message : String(e)
			this.showToast(`Download failed: ${msg}`)
		}
	}

	async requestClose(): Promise<boolean> {
		if (this.isClosing || this.isConfirmingClose) {
			return false
		}
		if (this.isDirty) {
			this.isConfirmingClose = true
			try {
				const discard = await this.confirmDiscard()
				if (!discard) {
					return false
				}
			} finally {
				this.isConfirmingClose = false
			}
		}

		this.disposeAndClose()
		return true
	}

	private disposeAndClose(): void {
		if (this.isClosing) return
		this.isClosing = true

		try {
			if (typeof window !== "undefined") {
				try {
					window.removeEventListener("keydown", this.onWindowKeyDown, true)
				} catch {
					// ignore
				}
			}

			if (this.themeSubscription != null) {
				try {
					this.themeSubscription.end(true)
				} catch {
					// ignore
				}
				this.themeSubscription = null
			}

			const handle = this.editorHandle
			this.editorHandle = null
			if (handle != null) {
				try {
					handle.dispose()
				} catch (e) {
					console.warn("Editor dispose failed:", e)
				}
			}

			for (const url of this.trackedBlobUrls) {
				try {
					this.revokeObjectUrl(url)
				} catch {
					// never block closing on revokeObjectURL errors
				}
			}
			this.trackedBlobUrls.clear()
		} finally {
			this.closeModal(this)
		}
	}

	// ModalComponent lifecycle
	async hideAnimation(): Promise<void> {}

	onClose(): void {
		this.disposeAndClose()
	}

	shortcuts(): Shortcut[] {
		return [
			{
				key: Keys.ESC,
				exec: () => {
					if (this.editorHandle?.onEscape?.()) {
						return false
					}
					this.requestClose()
					return false
				},
				help: "close_alt",
			},
			{
				key: Keys.S,
				ctrlOrCmd: true,
				exec: () => {
					if (this.canSave()) {
						this.save()
					}
					return false
				},
				help: "save_action",
			},
		]
	}

	backgroundClick(_e: MouseEvent): void {
		this.requestClose()
	}

	popState(_e: Event): boolean {
		this.requestClose()
		return false
	}

	callingElement(): HTMLElement | null {
		return this.callingEl
	}

	view(_vnode: Vnode): Children {
		const badge = getEditorBadgeMeta(this.config.route.kind)

		return m(
			"div",
			{
				onclick: (e: MouseEvent) => e.stopPropagation(),
				style: {
					position: "fixed",
					inset: "0",
					display: "flex",
					flexDirection: "column",
					overflow: "hidden",
					background: theme.surface_container,
					color: theme.on_surface,
				},
			},
			[
				this.renderHeaderBar(badge),
				m(
					"div",
					{
						style: {
							flex: "1",
							minHeight: "0",
							display: "flex",
							flexDirection: "column",
							overflow: "hidden",
							position: "relative",
						},
					},
					this.renderBody(),
				),
			],
		)
	}

	private renderHeaderBar(badge: { icon: Icons; color: () => string }): Children {
		const isEditable = this.config.route.editable
		const canSave = this.canSave()

		return m(
			"header",
			{
				style: {
					height: "56px",
					flexShrink: "0",
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					padding: "0 16px",
					gap: "12px",
					background: theme.surface,
					borderBottom: `1px solid ${theme.outline_variant}`,
				},
			},
			[
				m("div", { style: { display: "flex", alignItems: "center", gap: "10px", minWidth: "0", flex: "1" } }, [
					m(
						"div",
						{
							title: this.config.route.badgeLabel,
							style: {
								width: "32px",
								height: "32px",
								borderRadius: "8px",
								flexShrink: "0",
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								background: theme.surface_container,
								border: `1px solid ${theme.outline_variant}`,
							},
						},
						m(Icon, {
							icon: badge.icon,
							size: IconSize.PX20,
							style: { fill: badge.color() },
						}),
					),
					this.renderFilenameControl(isEditable),
					this.renderStatusPill(),
				]),
				m("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexShrink: "0" } }, [
					isEditable
						? m(
								"button",
								{
									type: "button",
									disabled: !canSave,
									onclick: () => this.save(),
									style: {
										height: "34px",
										padding: "0 14px",
										borderRadius: "8px",
										border: "none",
										background: theme.primary,
										color: theme.on_primary,
										fontSize: "13px",
										fontWeight: "600",
										opacity: canSave ? "1" : "0.5",
										cursor: canSave ? "pointer" : "not-allowed",
									},
								},
								this.status === "saving" ? "Saving..." : "Save",
							)
						: null,
					isEditable
						? m(
								"button",
								{
									type: "button",
									disabled: !canSave,
									onclick: () => this.saveAsCopy(),
									style: this.secondaryHeaderButtonStyle(!canSave),
								},
								"Save as Copy",
							)
						: null,
					m(
						"button",
						{
							type: "button",
							onclick: () => this.downloadCurrent(),
							style: this.secondaryHeaderButtonStyle(false),
						},
						[m(Icon, { icon: Icons.DownloadOutline, size: IconSize.PX20, style: { fill: theme.on_surface } }), m("span", "Download")],
					),
					m(
						"button",
						{
							type: "button",
							title: "Close (Esc)",
							"aria-label": "Close",
							onclick: () => this.requestClose(),
							style: {
								width: "34px",
								height: "34px",
								padding: "0",
								borderRadius: "8px",
								border: `1px solid ${theme.outline_variant}`,
								background: theme.surface_container,
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								cursor: "pointer",
							},
						},
						m(Icon, { icon: Icons.X, size: IconSize.PX20, style: { fill: theme.on_surface } }),
					),
				]),
			],
		)
	}

	private renderFilenameControl(isEditable: boolean): Children {
		if (!isEditable) {
			return m(
				"span",
				{
					style: {
						fontSize: "15px",
						fontWeight: "600",
						color: theme.on_surface,
						overflow: "hidden",
						textOverflow: "ellipsis",
						whiteSpace: "nowrap",
					},
				},
				this.fileName,
			)
		}

		if (this.isEditingFilename) {
			return m("input", {
				type: "text",
				value: this.filenameDraft,
				oncreate: (vnode) => {
					const input = vnode.dom as HTMLInputElement
					input.focus()
					const dotIdx = this.filenameDraft.lastIndexOf(".")
					input.setSelectionRange(0, dotIdx > 0 ? dotIdx : this.filenameDraft.length)
				},
				oninput: (e: InputEvent) => {
					this.filenameDraft = (e.target as HTMLInputElement).value
				},
				onkeydown: (e: KeyboardEvent) => {
					if (e.key === "Enter") {
						e.preventDefault()
						this.commitFilenameEdit()
					} else if (e.key === "Escape") {
						e.preventDefault()
						e.stopPropagation()
						this.isEditingFilename = false
					}
				},
				onblur: () => this.commitFilenameEdit(),
				style: {
					fontSize: "15px",
					fontWeight: "600",
					color: theme.on_surface,
					background: theme.surface_container,
					border: `1px solid ${theme.primary}`,
					borderRadius: "6px",
					padding: "4px 8px",
					minWidth: "180px",
					maxWidth: "360px",
					outline: "none",
				},
			})
		}

		return m(
			"button",
			{
				type: "button",
				title: "Click to rename file",
				onclick: () => {
					this.filenameDraft = this.fileName
					this.isEditingFilename = true
				},
				style: {
					border: "1px solid transparent",
					background: "transparent",
					color: theme.on_surface,
					fontSize: "15px",
					fontWeight: "600",
					padding: "4px 8px",
					borderRadius: "6px",
					cursor: "text",
					overflow: "hidden",
					textOverflow: "ellipsis",
					whiteSpace: "nowrap",
					maxWidth: "360px",
					textAlign: "left",
				},
			},
			this.fileName,
		)
	}

	private commitFilenameEdit(): void {
		const trimmed = this.filenameDraft.trim()
		this.isEditingFilename = false
		if (trimmed !== "" && trimmed !== this.fileName) {
			this.fileName = trimmed
			this.isDirty = true
			if (this.status !== "saving") {
				this.status = "unsaved"
			}
		}
	}

	private renderStatusPill(): Children {
		let label: string
		let bg: string
		let fg: string

		switch (this.status) {
			case "saved":
				label = "Saved"
				bg = theme.success_container
				fg = theme.on_success_container
				break
			case "unsaved":
				label = "Unsaved"
				bg = theme.warning_container
				fg = theme.on_warning_container
				break
			case "saving":
				label = "Saving..."
				bg = theme.primary_container
				fg = theme.on_primary_container
				break
			case "error":
				label = "Error"
				bg = theme.error_container
				fg = theme.on_error_container
				break
			case "readonly":
				label = "Read-only"
				bg = theme.surface_container
				fg = theme.on_surface_variant
				break
		}

		return m(
			"span",
			{
				style: {
					flexShrink: "0",
					fontSize: "11px",
					fontWeight: "600",
					padding: "3px 8px",
					borderRadius: "999px",
					background: bg,
					color: fg,
					border: `1px solid ${theme.outline_variant}`,
				},
			},
			label,
		)
	}

	private renderBody(): Children {
		if (this.fatalError != null) {
			return this.renderErrorBoundary(this.fatalError)
		}

		if (this.isLoading || this.bytes == null) {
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
						fontSize: "14px",
					},
				},
				`Loading ${this.fileName}...`,
			)
		}

		const kind = this.config.route.kind
		const mountProps = {
			bytes: this.bytes,
			fileName: this.fileName,
			mimeType: this.config.mimeType,
			extension: this.config.route.extension,
			isNewFile: this.isNewFile,
			onDirtyChange: (dirty: boolean) => {
				if (this.status === "readonly" && kind === "plaintext" && this.bytes != null && this.bytes.byteLength > MAX_EDITABLE_TEXT_BYTES) {
					return
				}
				this.isDirty = dirty
				if (this.status !== "saving") {
					this.status = dirty ? "unsaved" : "saved"
				}
				m.redraw()
			},
			onRegisterHandle: (handle: DriveEditorHandle) => {
				this.editorHandle = handle
			},
			onSaveAsCopy: () => this.saveAsCopy(),
			onFatalError: (err: unknown) => {
				this.fatalError = err instanceof Error ? err.message : String(err)
				this.status = "error"
				m.redraw()
			},
			registerBlobUrl: (url: string) => {
				this.trackedBlobUrls.add(url)
			},
			onOpenNativeMobile:
				this.driveFile != null
					? async () => {
							if (this.driveFile != null) {
								await this.config.io.openNativeMobile(this.driveFile)
							}
						}
					: undefined,
		}

		if (kind === "image" || kind === "pdf" || kind === "audio" || kind === "video") {
			return m(DriveMediaPreview, {
				...mountProps,
				kind,
			})
		}

		if (kind === "plaintext") {
			return m(DrivePlainTextEditor, mountProps)
		}

		if (this.loadedEditorComponent != null) {
			return m(this.loadedEditorComponent, mountProps)
		}

		return this.renderErrorBoundary("Editor failed to initialize.")
	}

	private renderErrorBoundary(message: string): Children {
		return m(
			"div",
			{
				style: {
					flex: "1",
					minHeight: "0",
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					padding: "24px",
					background: theme.surface_container,
				},
			},
			m(
				"div",
				{
					style: {
						maxWidth: "460px",
						width: "100%",
						padding: "28px",
						borderRadius: "12px",
						background: theme.surface,
						border: `1px solid ${theme.outline_variant}`,
						display: "flex",
						flexDirection: "column",
						alignItems: "center",
						gap: "14px",
						textAlign: "center",
					},
				},
				[
					m(Icon, {
						icon: Icons.ExclamationOutline,
						size: IconSize.PX40,
						style: { fill: theme.error },
					}),
					m("div", { style: { fontSize: "16px", fontWeight: "700", color: theme.on_surface } }, "Could not open file in workspace"),
					m("div", { style: { fontSize: "13px", color: theme.on_surface_variant, wordBreak: "break-word" } }, message),
					m("div", { style: { display: "flex", gap: "10px", marginTop: "6px" } }, [
						m(
							"button",
							{
								type: "button",
								onclick: () => this.downloadCurrent(),
								style: {
									height: "36px",
									padding: "0 16px",
									borderRadius: "8px",
									border: "none",
									background: theme.primary,
									color: theme.on_primary,
									fontSize: "13px",
									fontWeight: "600",
									cursor: "pointer",
								},
							},
							"Download File",
						),
						m(
							"button",
							{
								type: "button",
								onclick: () => this.disposeAndClose(),
								style: this.secondaryHeaderButtonStyle(false),
							},
							"Close",
						),
					]),
				],
			),
		)
	}

	private secondaryHeaderButtonStyle(disabled: boolean): Record<string, string> {
		return {
			height: "34px",
			padding: "0 12px",
			borderRadius: "8px",
			border: `1px solid ${theme.outline_variant}`,
			background: theme.surface_container,
			color: theme.on_surface,
			display: "flex",
			alignItems: "center",
			gap: "6px",
			fontSize: "13px",
			fontWeight: "500",
			opacity: disabled ? "0.5" : "1",
			cursor: disabled ? "not-allowed" : "pointer",
		}
	}
}
