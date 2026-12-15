import m, { Children, Vnode } from "mithril"
import { utf8Uint8ArrayToString } from "@tutao/utils"
import { modal, ModalComponent } from "../../../../ui/base/Modal.js"
import { Shortcut } from "../../../../ui/utils/KeyManager.js"
import { Keys } from "../../../../ui/utils/KeyboardKeys.js"
import { formatStorageSize } from "../../../../ui/utils/Formatter.js"
import { Icon, IconSize, progressIcon } from "../../../../ui/base/Icon.js"
import { Icons } from "../../../../ui/base/icons/Icons.js"
import { theme } from "../../../../ui/theme.js"
import { ensurePreviewStyles } from "./PreviewStyles.js"
import { previewBlobCache } from "./PreviewBlobCache.js"
import { classifyPreviewKind, getEffectiveMimeType, isTextBasedPreview, PREVIEW_MAX_BYTES, PreviewAiActions, PreviewItem, PreviewKind } from "./PreviewTypes.js"
import { ImagePreviewRenderer } from "./renderers/ImagePreviewRenderer.js"
import { PdfPreviewRenderer } from "./renderers/PdfPreviewRenderer.js"
import { MarkdownPreviewRenderer } from "./renderers/MarkdownPreviewRenderer.js"
import { CodeTextPreviewRenderer } from "./renderers/CodeTextPreviewRenderer.js"
import { MediaPreviewRenderer } from "./renderers/MediaPreviewRenderer.js"

type LoadedState =
	| { status: "loading"; itemId: string }
	| { status: "tooLarge"; itemId: string }
	| { status: "unsupported"; itemId: string }
	| { status: "error"; itemId: string; message: string }
	| { status: "ready"; itemId: string; kind: PreviewKind; bytes: Uint8Array<ArrayBuffer>; mimeType: string; text: string | null }

export class QuickLookModal implements ModalComponent {
	private currentIndex: number
	private loadState: LoadedState
	private activeLoadToken: number = 0
	private focusedBeforeShown: HTMLElement | null = null
	private summarizing: boolean = false
	private readonly _shortcuts: Shortcut[]

	constructor(
		private readonly items: readonly PreviewItem[],
		initialIndex: number,
		private readonly aiActions?: PreviewAiActions,
	) {
		ensurePreviewStyles()
		this.currentIndex = Math.max(0, Math.min(items.length - 1, initialIndex))
		const item = this.items[this.currentIndex]
		this.loadState = { status: "loading", itemId: item.id }

		this._shortcuts = [
			{
				key: Keys.ESC,
				exec: () => this.onClose(),
				help: "close_alt",
			},
			{
				key: Keys.LEFT,
				enabled: () => this.items.length > 1,
				exec: () => this.step(-1),
				help: "previous_action",
			},
			{
				key: Keys.RIGHT,
				enabled: () => this.items.length > 1,
				exec: () => this.step(1),
				help: "next_action",
			},
		]

		this.view = this.view.bind(this)
	}

	show(): void {
		this.focusedBeforeShown = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null
		modal.displayUnique(this, true)
		void this.loadCurrentItem()
	}

	private get currentItem(): PreviewItem {
		return this.items[this.currentIndex]
	}

	private getCacheKey(item: PreviewItem): string {
		const ts = item.updatedDate?.getTime() ?? 0
		return `${item.source}:${item.id}:${item.size}:${ts}`
	}

	private step(delta: -1 | 1): void {
		if (this.items.length <= 1) return
		const prevItem = this.currentItem
		previewBlobCache.revokeObjectUrl(this.getCacheKey(prevItem))
		this.currentIndex = (this.currentIndex + delta + this.items.length) % this.items.length
		void this.loadCurrentItem()
		m.redraw()
	}

	private async loadCurrentItem(): Promise<void> {
		const item = this.currentItem
		const token = ++this.activeLoadToken
		const kind = classifyPreviewKind(item.name, item.mimeType)

		if (kind === "unsupported") {
			this.loadState = { status: "unsupported", itemId: item.id }
			m.redraw()
			return
		}

		if (item.size > PREVIEW_MAX_BYTES) {
			this.loadState = { status: "tooLarge", itemId: item.id }
			m.redraw()
			return
		}

		const cacheKey = this.getCacheKey(item)
		const effectiveMime = getEffectiveMimeType(item.name, item.mimeType, kind)
		const cachedBytes = previewBlobCache.getBytes(cacheKey)
		if (cachedBytes != null) {
			this.loadState = {
				status: "ready",
				itemId: item.id,
				kind,
				bytes: cachedBytes,
				mimeType: effectiveMime,
				text: isTextBasedPreview(kind) ? utf8Uint8ArrayToString(cachedBytes) : null,
			}
			m.redraw()
			return
		}

		this.loadState = { status: "loading", itemId: item.id }
		m.redraw()

		try {
			const bytes = await item.loadData()
			if (token !== this.activeLoadToken) return

			if (bytes.byteLength > PREVIEW_MAX_BYTES) {
				this.loadState = { status: "tooLarge", itemId: item.id }
				m.redraw()
				return
			}

			previewBlobCache.putBytes(cacheKey, bytes, effectiveMime)
			this.loadState = {
				status: "ready",
				itemId: item.id,
				kind,
				bytes,
				mimeType: effectiveMime,
				text: isTextBasedPreview(kind) ? utf8Uint8ArrayToString(bytes) : null,
			}
		} catch (e) {
			if (token !== this.activeLoadToken) return
			this.loadState = {
				status: "error",
				itemId: item.id,
				message: e?.message ? String(e.message) : "Failed to decrypt preview.",
			}
		}
		m.redraw()
	}

	view(_vnode: Vnode): Children {
		const item = this.currentItem
		const kind = classifyPreviewKind(item.name, item.mimeType)
		const cacheKey = this.getCacheKey(item)
		const canSummarize =
			this.aiActions?.summarize != null && this.loadState.status === "ready" && this.loadState.text != null && this.loadState.text.trim().length > 0

		return m(
			".quicklook-backdrop",
			{
				onclick: (e: MouseEvent) => {
					if (e.target === e.currentTarget) {
						this.onClose()
					}
				},
			},
			m(
				".quicklook-shell",
				{
					role: "dialog",
					"aria-modal": "true",
					"aria-label": item.name,
					onclick: (e: MouseEvent) => e.stopPropagation(),
				},
				[
					m(".quicklook-header", [
						m(".quicklook-title-group", [
							m(Icon, {
								icon: iconForPreviewKind(kind),
								size: IconSize.PX24,
								style: { fill: theme.primary, flexShrink: "0" },
							}),
							m(".flex.col.overflow-hidden", [
								m(".quicklook-filename", { title: item.name }, item.name),
								m(
									".quicklook-meta",
									`${formatStorageSize(item.size)}${this.items.length > 1 ? ` · ${this.currentIndex + 1} / ${this.items.length}` : ""}`,
								),
							]),
						]),
						m(".quicklook-actions", [
							item.onOpenInNotes
								? m(
										"button.quicklook-btn.quicklook-btn-primary",
										{
											type: "button",
											onclick: () => {
												const openFn = item.onOpenInNotes
												this.onClose()
												openFn?.()
											},
										},
										"Open in Notes",
									)
								: null,
							canSummarize
								? m(
										"button.quicklook-btn",
										{
											type: "button",
											disabled: this.summarizing,
											onclick: async () => {
												if (this.loadState.status !== "ready" || this.loadState.text == null || !this.aiActions?.summarize) return
												this.summarizing = true
												m.redraw()
												try {
													await this.aiActions.summarize(item, this.loadState.text)
												} finally {
													this.summarizing = false
													m.redraw()
												}
											},
										},
										this.summarizing ? "Summarizing..." : "AI Summarize",
									)
								: null,
							m(
								"button.quicklook-btn",
								{
									type: "button",
									onclick: () => item.onDownload(),
								},
								[m(Icon, { icon: Icons.DownloadFilled, size: IconSize.PX20, style: { fill: theme.on_surface } }), m("span", "Download")],
							),
							m(
								"button.quicklook-btn",
								{
									type: "button",
									"aria-label": "Close preview",
									onclick: () => this.onClose(),
								},
								m(Icon, { icon: Icons.X, size: IconSize.PX20, style: { fill: theme.on_surface } }),
							),
						]),
					]),
					m(".quicklook-body", [
						this.items.length > 1
							? m(
									"button.quicklook-nav-arrow.quicklook-nav-prev",
									{
										type: "button",
										title: "Previous (Left Arrow)",
										onclick: () => this.step(-1),
									},
									m(Icon, { icon: Icons.ChevronLeft, size: IconSize.PX24, style: { fill: theme.on_surface } }),
								)
							: null,
						this.items.length > 1
							? m(
									"button.quicklook-nav-arrow.quicklook-nav-next",
									{
										type: "button",
										title: "Next (Right Arrow)",
										onclick: () => this.step(1),
									},
									m(Icon, { icon: Icons.ChevronRight, size: IconSize.PX24, style: { fill: theme.on_surface } }),
								)
							: null,
						this.renderBody(item, cacheKey),
					]),
				],
			),
		)
	}

	private renderBody(item: PreviewItem, cacheKey: string): Children {
		switch (this.loadState.status) {
			case "loading":
				return m(".flex.col.items-center.justify-center.flex-grow.gap-12", [progressIcon(), m(".quicklook-meta", "Decrypting preview...")])
			case "tooLarge":
				return this.renderFallbackCard(
					item,
					`Preview unavailable for files over ${formatStorageSize(PREVIEW_MAX_BYTES)}`,
					"Download the file to open it locally.",
				)
			case "unsupported":
				return this.renderFallbackCard(item, "Preview not available for this file type", `MIME type: ${item.mimeType || "unknown"}`)
			case "error":
				return this.renderFallbackCard(item, "Could not load preview", this.loadState.message)
			case "ready": {
				const { kind, bytes, mimeType, text } = this.loadState
				switch (kind) {
					case "image":
					case "svg":
						return m(ImagePreviewRenderer, {
							cacheKey,
							bytes,
							mimeType,
							isSvg: kind === "svg",
							name: item.name,
						})
					case "pdf":
						return m(PdfPreviewRenderer, {
							cacheKey,
							bytes,
						})
					case "markdown":
						return m(MarkdownPreviewRenderer, {
							cacheKey,
							markdownText: text ?? "",
						})
					case "code":
					case "json":
					case "csv":
					case "text":
						return m(CodeTextPreviewRenderer, {
							cacheKey,
							text: text ?? "",
							kind,
						})
					case "audio":
					case "video":
						return m(MediaPreviewRenderer, {
							cacheKey,
							bytes,
							mimeType,
							kind,
							name: item.name,
						})
					case "unsupported":
						return this.renderFallbackCard(item, "Preview not available for this file type", "")
				}
			}
		}
	}

	private renderFallbackCard(item: PreviewItem, title: string, subtitle: string): Children {
		return m(
			".flex.col.items-center.justify-center.flex-grow.p-24.center",
			m(
				".flex.col.items-center.gap-12.p-24.border-radius-12",
				{
					style: {
						background: theme.surface,
						border: `1px solid ${theme.outline_variant}`,
						maxWidth: "420px",
					},
				},
				[
					m(Icon, {
						icon: Icons.EmptyDocumentFilled,
						size: IconSize.PX40,
						style: { fill: theme.on_surface_variant },
					}),
					m(".b", title),
					subtitle ? m(".small", { style: { color: theme.on_surface_variant } }, subtitle) : null,
					m(".small", { style: { color: theme.on_surface_variant } }, `${item.name} · ${formatStorageSize(item.size)}`),
					m(
						"button.quicklook-btn.quicklook-btn-primary.mt-8",
						{
							type: "button",
							onclick: () => item.onDownload(),
						},
						[m(Icon, { icon: Icons.DownloadFilled, size: IconSize.PX20, style: { fill: theme.on_primary } }), m("span", "Download")],
					),
				],
			),
		)
	}

	async hideAnimation(): Promise<void> {}

	onClose(): void {
		this.activeLoadToken++
		previewBlobCache.revokeObjectUrl(this.getCacheKey(this.currentItem))
		modal.remove(this)
	}

	onremove(): void {
		this.activeLoadToken++
		previewBlobCache.revokeObjectUrl(this.getCacheKey(this.currentItem))
	}

	shortcuts(): Shortcut[] {
		return this._shortcuts
	}

	backgroundClick(_e: MouseEvent): void {
		this.onClose()
	}

	popState(_e: Event): boolean {
		this.onClose()
		return false
	}

	callingElement(): HTMLElement | null {
		return this.focusedBeforeShown
	}
}

function iconForPreviewKind(kind: PreviewKind): Icons {
	switch (kind) {
		case "image":
		case "svg":
			return Icons.PictureFilled
		case "pdf":
			return Icons.PDFFilled
		case "markdown":
		case "text":
		case "code":
		case "json":
		case "csv":
			return Icons.TextFilled
		case "audio":
			return Icons.AudioFilled
		case "video":
			return Icons.VideoFilled
		default:
			return Icons.EmptyDocumentFilled
	}
}

export function showQuickLookPreview(items: readonly PreviewItem[], initialIndex: number, aiActions?: PreviewAiActions): QuickLookModal | null {
	if (items.length === 0) return null
	const quickLook = new QuickLookModal(items, initialIndex, aiActions)
	quickLook.show()
	return quickLook
}
