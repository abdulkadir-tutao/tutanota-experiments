import m, { Children, ClassComponent, Vnode } from "mithril"
import { EnvProviderSingleton } from "@tutao/app-env"
import { Button, ButtonType } from "../../../../ui/base/Button"
import { Icon, IconSize } from "../../../../ui/base/Icon"
import { Icons } from "../../../../ui/base/icons/Icons"
import { px } from "../../../../ui/size"
import { theme } from "../../../../ui/theme"
import { formatStorageSize } from "../../../../ui/utils/Formatter"
import { lang } from "../../../../ui/utils/LanguageViewModel"
import { DriveEditorDescriptor, MAX_EDITABLE_TEXT_BYTES } from "./DriveEditorRegistry"

export interface DriveWorkspaceEditorHandle {
	exportBytes(): Promise<Uint8Array<ArrayBuffer>>
	dispose(): Promise<void>
}

export interface DriveNativePreviewAttrs {
	readonly descriptor: DriveEditorDescriptor
	readonly fileName: string
	readonly data: Uint8Array<ArrayBuffer>
	readonly initialEditMode: boolean
	readonly onDirtyChange: (dirty: boolean) => void
	readonly onError: (err: Error) => void
	readonly onRegisterHandle: (handle: DriveWorkspaceEditorHandle) => void
	readonly onOpenNative?: () => void
	readonly onDownload: () => void
}

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: false })
const UTF8_ENCODER = new TextEncoder()

export class DriveNativePreview implements ClassComponent<DriveNativePreviewAttrs> {
	private blobUrl: string | null = null
	private initialText: string = ""
	private text: string = ""
	private editMode: boolean = false
	private readonly isEditableTextSize: boolean
	private disposed: boolean = false

	constructor(vnode: Vnode<DriveNativePreviewAttrs>) {
		const { descriptor, data, initialEditMode, onError, onRegisterHandle } = vnode.attrs
		this.isEditableTextSize = data.byteLength <= MAX_EDITABLE_TEXT_BYTES

		try {
			if (descriptor.kind === "text") {
				this.initialText = UTF8_DECODER.decode(data)
				this.text = this.initialText
				this.editMode = initialEditMode && this.isEditableTextSize
			} else if (descriptor.kind === "image" || descriptor.kind === "pdf" || descriptor.kind === "audio" || descriptor.kind === "video") {
				const blob = new Blob([data], { type: descriptor.mimeType })
				this.blobUrl = URL.createObjectURL(blob)
			}
		} catch (err) {
			onError(err instanceof Error ? err : new Error(String(err)))
		}

		onRegisterHandle({
			exportBytes: async () => this.exportBytes(vnode.attrs.data, descriptor),
			dispose: async () => this.dispose(),
		})
	}

	onremove(): void {
		this.dispose()
	}

	private exportBytes(originalData: Uint8Array<ArrayBuffer>, descriptor: DriveEditorDescriptor): Uint8Array<ArrayBuffer> {
		if (descriptor.kind === "text") {
			const encoded = UTF8_ENCODER.encode(this.text)
			const out = new Uint8Array(encoded.byteLength)
			out.set(encoded)
			return out
		}
		return originalData
	}

	private dispose(): void {
		if (this.disposed) return
		this.disposed = true
		const urlToRevoke = this.blobUrl
		this.blobUrl = null
		try {
			if (urlToRevoke != null) {
				URL.revokeObjectURL(urlToRevoke)
			}
		} finally {
			// ensure disposal never throws out of try/finally
		}
	}

	view({ attrs }: Vnode<DriveNativePreviewAttrs>): Children {
		switch (attrs.descriptor.kind) {
			case "image":
				return this.renderImage(attrs.fileName)
			case "pdf":
				return this.renderPdf(attrs)
			case "audio":
				return this.renderAudio(attrs.fileName)
			case "video":
				return this.renderVideo(attrs.fileName)
			case "text":
				return this.renderText(attrs)
			default:
				return null
		}
	}

	private renderImage(fileName: string): Children {
		return m(
			"div",
			{
				style: {
					flex: "1",
					minHeight: "0",
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					overflow: "auto",
					padding: px(24),
					backgroundColor: theme.surface_container,
				},
			},
			this.blobUrl
				? m("img", {
						src: this.blobUrl,
						alt: fileName,
						style: {
							maxWidth: "100%",
							maxHeight: "100%",
							objectFit: "contain",
							borderRadius: px(6),
							boxShadow: `0 2px 12px ${theme.scrim}26`,
						},
					})
				: null,
		)
	}

	private renderPdf(attrs: DriveNativePreviewAttrs): Children {
		if (EnvProviderSingleton.envProvider.isApp()) {
			return m(
				"div",
				{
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
							maxWidth: px(420),
							width: "100%",
							padding: px(24),
							borderRadius: px(12),
							backgroundColor: theme.surface,
							border: `1px solid ${theme.outline}`,
							color: theme.on_surface,
							display: "flex",
							flexDirection: "column",
							alignItems: "center",
							gap: px(16),
							textAlign: "center",
						},
					},
					[
						m(Icon, {
							icon: Icons.PDFFilled,
							size: IconSize.PX40,
							style: { fill: theme.primary },
						}),
						m("div.b", attrs.fileName),
						m(
							"div.small",
							{ style: { color: theme.on_surface_variant } },
							"Inline PDF iframe preview is unavailable on mobile. Open in the device PDF viewer or download.",
						),
						m("div.flex.gap-8.wrap.justify-center", [
							attrs.onOpenNative
								? m(Button, {
										label: lang.makeTranslation("openPdfViewer_action", "Open in PDF Viewer"),
										type: ButtonType.Primary,
										click: () => attrs.onOpenNative?.(),
									})
								: null,
							m(Button, {
								label: lang.makeTranslation("downloadPdf_action", "Download"),
								type: ButtonType.Secondary,
								click: () => attrs.onDownload(),
							}),
						]),
					],
				),
			)
		}

		return m(
			"div",
			{
				style: {
					flex: "1",
					minHeight: "0",
					display: "flex",
					flexDirection: "column",
					overflow: "hidden",
					backgroundColor: theme.surface_container,
				},
			},
			this.blobUrl
				? m("iframe", {
						src: this.blobUrl,
						title: attrs.fileName,
						style: {
							flex: "1",
							minHeight: "0",
							width: "100%",
							height: "100%",
							border: "0",
							backgroundColor: theme.surface,
						},
					})
				: null,
		)
	}

	private renderAudio(fileName: string): Children {
		return m(
			"div",
			{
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
						width: "100%",
						maxWidth: px(520),
						padding: px(24),
						borderRadius: px(12),
						backgroundColor: theme.surface,
						border: `1px solid ${theme.outline}`,
						color: theme.on_surface,
						display: "flex",
						flexDirection: "column",
						alignItems: "center",
						gap: px(16),
					},
				},
				[
					m(Icon, {
						icon: Icons.AudioFilled,
						size: IconSize.PX40,
						style: { fill: theme.primary },
					}),
					m("div.b.text-ellipsis", { style: { maxWidth: "100%" } }, fileName),
					this.blobUrl
						? m("audio", {
								controls: true,
								src: this.blobUrl,
								style: { width: "100%" },
							})
						: null,
				],
			),
		)
	}

	private renderVideo(fileName: string): Children {
		return m(
			"div",
			{
				style: {
					flex: "1",
					minHeight: "0",
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					padding: px(16),
					backgroundColor: theme.surface_container,
					overflow: "hidden",
				},
			},
			this.blobUrl
				? m("video", {
						controls: true,
						src: this.blobUrl,
						"aria-label": fileName,
						style: {
							maxWidth: "100%",
							maxHeight: "100%",
							width: "100%",
							height: "100%",
							borderRadius: px(8),
							backgroundColor: "#000000",
						},
					})
				: null,
		)
	}

	private renderText(attrs: DriveNativePreviewAttrs): Children {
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
			[
				m(
					"div",
					{
						style: {
							display: "flex",
							alignItems: "center",
							justifyContent: "space-between",
							padding: "8px 16px",
							flexShrink: "0",
							backgroundColor: theme.surface_container,
							borderBottom: `1px solid ${theme.outline}`,
							color: theme.on_surface_variant,
							fontSize: px(12),
						},
					},
					[
						m("span", `${attrs.descriptor.badgeLabel} · UTF-8 · ${formatStorageSize(attrs.data.byteLength)}`),
						this.isEditableTextSize
							? m(Button, {
									label: lang.makeTranslation("toggleTextEditMode_action", this.editMode ? "Preview" : "Edit"),
									type: ButtonType.Secondary,
									click: () => {
										this.editMode = !this.editMode
									},
								})
							: m(
									"span",
									{
										style: {
											padding: "2px 8px",
											borderRadius: px(999),
											backgroundColor: theme.surface,
											border: `1px solid ${theme.outline}`,
											color: theme.on_surface_variant,
										},
									},
									"Read-only (file exceeds 2 MB editable cap)",
								),
					],
				),
				this.editMode
					? m("textarea", {
							value: this.text,
							"data-testid": "drive-text-editor",
							spellcheck: false,
							oninput: (event: InputEvent) => {
								this.text = (event.target as HTMLTextAreaElement).value
								attrs.onDirtyChange(this.text !== this.initialText)
							},
							style: {
								flex: "1",
								minHeight: "0",
								width: "100%",
								height: "100%",
								boxSizing: "border-box",
								resize: "none",
								border: "0",
								outline: "none",
								padding: px(20),
								fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
								fontSize: px(13),
								lineHeight: "1.55",
								color: theme.on_surface,
								backgroundColor: theme.surface,
							},
						})
					: m(
							"pre",
							{
								"data-testid": "drive-text-preview",
								style: {
									flex: "1",
									minHeight: "0",
									margin: "0",
									overflow: "auto",
									padding: px(20),
									fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
									fontSize: px(13),
									lineHeight: "1.55",
									whiteSpace: "pre-wrap",
									wordBreak: "break-word",
									color: theme.on_surface,
									backgroundColor: theme.surface,
									userSelect: "text",
								},
							},
							this.text,
						),
			],
		)
	}
}
