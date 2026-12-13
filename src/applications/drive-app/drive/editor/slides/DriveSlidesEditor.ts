import m, { Children, ClassComponent, VnodeDOM } from "mithril"
import { createPptxEditor, EditorSnapshot, fitSlideToScreen, paintSlideshowSlide, PptxEditorInstance } from "@pptx-editor.dev/core/editor"
import { setHarfBuzzWasmUrl } from "@pptx-editor.dev/core/layout"
import "@pptx-editor.dev/core/styles/editor.css"
import { isDarkTheme, theme } from "../../../../../ui/theme"
import { Icon, IconSize } from "../../../../../ui/base/Icon"
import { Icons } from "../../../../../ui/base/icons/Icons"
import { DriveEditorMountProps, toArrayBufferBytes } from "../DriveEditorTypes"

let harfbuzzConfigured = false

function ensureHarfbuzzWasmUrl(): void {
	if (!harfbuzzConfigured) {
		setHarfBuzzWasmUrl(new URL("harfbuzz.wasm", import.meta.url).href)
		harfbuzzConfigured = true
	}
}

interface SlideThumbnailAttrs {
	readonly editor: PptxEditorInstance
	readonly slideIndex: number
	readonly renderKey: string
}

class SlideThumbnail implements ClassComponent<SlideThumbnailAttrs> {
	private disposeThumb: (() => void) | null = null
	private hostEl: HTMLElement | null = null
	private lastIndex: number = -1

	oncreate({ dom, attrs }: VnodeDOM<SlideThumbnailAttrs>): void {
		this.hostEl = dom as HTMLElement
		this.mountThumb(attrs)
	}

	onupdate({ attrs }: VnodeDOM<SlideThumbnailAttrs>): void {
		if (this.lastIndex !== attrs.slideIndex && this.hostEl != null) {
			this.mountThumb(attrs)
		}
	}

	onremove(): void {
		this.cleanupThumb()
		this.hostEl = null
	}

	private cleanupThumb(): void {
		const fn = this.disposeThumb
		this.disposeThumb = null
		if (fn != null) {
			try {
				fn()
			} catch {
				// ignore thumbnail cleanup error
			}
		}
	}

	private mountThumb(attrs: SlideThumbnailAttrs): void {
		this.cleanupThumb()
		this.lastIndex = attrs.slideIndex
		if (this.hostEl == null) return
		this.hostEl.replaceChildren()
		this.disposeThumb = attrs.editor.renderThumbnail(attrs.slideIndex, this.hostEl, { defer: true })
	}

	view(): Children {
		return m("div", {
			style: {
				width: "100%",
				aspectRatio: "16 / 9",
				background: "#ffffff",
				borderRadius: "4px",
				overflow: "hidden",
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				pointerEvents: "none",
			},
		})
	}
}

export class DriveSlidesEditor implements ClassComponent<DriveEditorMountProps> {
	private editor: PptxEditorInstance | null = null
	private snapshot: EditorSnapshot | null = null
	private unsubscribe: (() => void) | null = null
	private baseRevision: number = 0
	private isLoaded: boolean = false
	private zoomMode: number | "fit" = "fit"
	private isPresenting: boolean = false
	private presentSlideIndex: number = 0
	private presentRootEl: HTMLElement | null = null
	private presentStageEl: HTMLElement | null = null
	private imageInputEl: HTMLInputElement | null = null
	private readonly onPresentKeyDown = (e: KeyboardEvent) => this.handlePresentKey(e)
	private readonly onPresentResize = () => this.renderPresentSlide()
	private readonly onFullscreenChange = () => {
		if (this.isPresenting && document.fullscreenElement == null) {
			// Keep CSS fullscreen active until user presses Escape or clicks Exit
			this.renderPresentSlide()
		}
	}

	oncreate({ dom, attrs }: VnodeDOM<DriveEditorMountProps>): void {
		this.mountEditor(dom as HTMLElement, attrs)
	}

	onremove(): void {
		this.exitPresentMode()
		this.disposeEditor()
	}

	private async mountEditor(rootEl: HTMLElement, attrs: DriveEditorMountProps): Promise<void> {
		try {
			ensureHarfbuzzWasmUrl()
			const editor = createPptxEditor({ zoom: "fit" })
			this.editor = editor

			const canvasHost = rootEl.querySelector("[data-pptx-canvas]") as HTMLElement | null
			if (canvasHost == null) {
				throw new Error("Missing PPTX canvas container")
			}

			editor.attach(canvasHost)

			this.unsubscribe = editor.subscribe(() => {
				const next = editor.snapshot()
				this.snapshot = next
				if (this.isLoaded && next.revision > this.baseRevision) {
					attrs.onDirtyChange(true)
				}
				m.redraw()
			})

			attrs.onRegisterHandle({
				serialize: async () => {
					const activeEditor = this.editor
					if (activeEditor == null) {
						throw new Error("Presentation editor is not initialized")
					}
					const bytes = activeEditor.save()
					if (bytes == null) {
						throw new Error("Failed to serialize presentation")
					}
					return toArrayBufferBytes(bytes)
				},
				dispose: () => {
					this.exitPresentMode()
					this.disposeEditor()
				},
				onEscape: () => {
					if (this.isPresenting) {
						this.exitPresentMode()
						m.redraw()
						return true
					}
					return false
				},
			})

			const loadResult = await editor.load(attrs.bytes)
			if (!loadResult.ok) {
				throw new Error(`Could not open presentation: ${loadResult.reason}`)
			}

			const initialSnap = editor.snapshot()
			this.snapshot = initialSnap
			this.baseRevision = initialSnap.revision
			this.isLoaded = true
			m.redraw()
		} catch (e) {
			this.disposeEditor()
			attrs.onFatalError(e)
		}
	}

	private disposeEditor(): void {
		const unsub = this.unsubscribe
		this.unsubscribe = null
		if (unsub != null) {
			try {
				unsub()
			} catch {
				// never block teardown
			}
		}

		const instance = this.editor
		this.editor = null
		this.snapshot = null
		if (instance != null) {
			try {
				instance.detach()
			} catch {
				// ignore detach errors
			}
			try {
				instance.destroy()
			} catch {
				// never block teardown
			}
		}
	}

	view(): Children {
		const snap = this.snapshot
		const editor = this.editor
		const slides = snap?.slides ?? []
		const currentSlide = snap?.currentSlide ?? 0
		const canUndo = snap?.canUndo ?? false
		const canRedo = snap?.canRedo ?? false
		const isDark = isDarkTheme()

		return m(
			"div",
			{
				style: {
					flex: "1",
					minHeight: "0",
					display: "flex",
					flexDirection: "column",
					overflow: "hidden",
					background: theme.surface_container,
				},
			},
			[
				this.renderToolbar(editor, snap, slides.length, currentSlide, canUndo, canRedo),
				m(
					"div",
					{
						style: {
							flex: "1",
							minHeight: "0",
							display: "flex",
							flexDirection: "row",
							overflow: "hidden",
						},
					},
					[
						m(
							"div",
							{
								style: {
									width: "196px",
									flexShrink: "0",
									overflowY: "auto",
									padding: "12px 10px",
									display: "flex",
									flexDirection: "column",
									gap: "10px",
									background: theme.surface,
									borderRight: `1px solid ${theme.outline_variant}`,
								},
							},
							editor != null
								? slides.map((slide) => {
										const isActive = slide.index === currentSlide
										return m(
											"div",
											{
												key: slide.id,
												onclick: () => editor.goToSlide(slide.index),
												style: {
													padding: "8px",
													borderRadius: "8px",
													cursor: "pointer",
													border: isActive ? `2px solid ${theme.primary}` : `1px solid ${theme.outline_variant}`,
													background: isActive ? theme.primary_container : theme.surface_container,
													display: "flex",
													flexDirection: "column",
													gap: "6px",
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
															fontSize: "11px",
															fontWeight: "600",
															color: isActive ? theme.on_primary_container : theme.on_surface_variant,
														},
													},
													[
														m("span", `${slide.index + 1}`),
														m("div", { style: { display: "flex", gap: "2px" } }, [
															m(
																"button",
																{
																	type: "button",
																	title: "Move slide up",
																	disabled: slide.index === 0,
																	onclick: (e: MouseEvent) => {
																		e.stopPropagation()
																		editor.exec({ type: "moveSlide", from: slide.index, to: slide.index - 1 })
																	},
																	style: this.miniSlideActionStyle(slide.index === 0),
																},
																m(Icon, {
																	icon: Icons.ChevronUp,
																	size: IconSize.PX12,
																	style: { fill: theme.on_surface },
																}),
															),
															m(
																"button",
																{
																	type: "button",
																	title: "Move slide down",
																	disabled: slide.index >= slides.length - 1,
																	onclick: (e: MouseEvent) => {
																		e.stopPropagation()
																		editor.exec({ type: "moveSlide", from: slide.index, to: slide.index + 1 })
																	},
																	style: this.miniSlideActionStyle(slide.index >= slides.length - 1),
																},
																m(Icon, {
																	icon: Icons.ChevronDown,
																	size: IconSize.PX12,
																	style: { fill: theme.on_surface },
																}),
															),
															m(
																"button",
																{
																	type: "button",
																	title: "Delete slide",
																	disabled: slides.length <= 1,
																	onclick: (e: MouseEvent) => {
																		e.stopPropagation()
																		if (slides.length > 1) {
																			editor.exec({ type: "deleteSlide", index: slide.index })
																		}
																	},
																	style: this.miniSlideActionStyle(slides.length <= 1),
																},
																m(Icon, {
																	icon: Icons.TrashOutline,
																	size: IconSize.PX12,
																	style: { fill: theme.on_surface },
																}),
															),
														]),
													],
												),
												m(SlideThumbnail, {
													editor,
													slideIndex: slide.index,
													renderKey: slide.key,
												}),
											],
										)
									})
								: [],
						),
						m("div", {
							"data-pptx-canvas": "true",
							class: isDark ? "pptx-editor dark" : "pptx-editor",
							style: {
								flex: "1",
								minHeight: "0",
								width: "100%",
								height: "100%",
								position: "relative",
								overflow: "hidden",
								background: theme.surface_container,
							},
						}),
					],
				),
				m("input", {
					type: "file",
					accept: "image/png,image/jpeg,image/webp,image/gif",
					style: { display: "none" },
					oncreate: (vnode) => {
						this.imageInputEl = vnode.dom as HTMLInputElement
					},
					onchange: (e: Event) => this.handleInsertImage(e),
				}),
				this.isPresenting ? this.renderPresentOverlay(slides.length) : null,
			],
		)
	}

	private renderToolbar(
		editor: PptxEditorInstance | null,
		snap: EditorSnapshot | null,
		slideCount: number,
		currentSlide: number,
		canUndo: boolean,
		canRedo: boolean,
	): Children {
		const isReady = editor != null && this.isLoaded
		const fmt = snap?.format

		return m(
			"div",
			{
				style: {
					flexShrink: "0",
					display: "flex",
					flexWrap: "wrap",
					alignItems: "center",
					justifyContent: "space-between",
					padding: "6px 16px",
					gap: "8px",
					background: theme.surface,
					borderBottom: `1px solid ${theme.outline_variant}`,
				},
			},
			[
				m("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px" } }, [
					this.iconBtn(Icons.ArrowBackFilled, "Undo", false, () => editor?.exec({ type: "undo" }), !isReady || !canUndo),
					this.iconBtn(Icons.ArrowForwardFilled, "Redo", false, () => editor?.exec({ type: "redo" }), !isReady || !canRedo),
					this.divider(),
					this.textBtn("+ Slide", "Add slide", false, () => editor?.exec({ type: "addSlide" }), !isReady, {
						width: "auto",
						padding: "0 10px",
					}),
					this.iconBtn(Icons.CopyOutline, "Duplicate slide", false, () => editor?.exec({ type: "duplicateSlide", index: currentSlide }), !isReady),
					this.iconBtn(
						Icons.TrashOutline,
						"Delete slide",
						false,
						() => editor?.exec({ type: "deleteSlide", index: currentSlide }),
						!isReady || slideCount <= 1,
					),
					this.divider(),
					this.iconBtn(Icons.TextOutline, "Insert text box", false, () => editor?.exec({ type: "insertTextBox" }), !isReady),
					this.textBtn("Rect", "Insert rectangle", false, () => editor?.exec({ type: "insertShape", preset: "rect" }), !isReady, {
						width: "auto",
						padding: "0 8px",
					}),
					this.textBtn("Oval", "Insert ellipse", false, () => editor?.exec({ type: "insertShape", preset: "ellipse" }), !isReady, {
						width: "auto",
						padding: "0 8px",
					}),
					this.iconBtn(Icons.PictureOutline, "Insert image", false, () => this.imageInputEl?.click(), !isReady),
					this.iconBtn(Icons.GridOutline, "Insert table (3×3)", false, () => editor?.exec({ type: "insertTable", rows: 3, cols: 3 }), !isReady),
					this.divider(),
					this.iconBtn(Icons.Bold, "Bold", fmt?.bold === true, () => editor?.exec({ type: "toggleBold" }), !isReady),
					this.iconBtn(Icons.Italic, "Italic", fmt?.italic === true, () => editor?.exec({ type: "toggleItalic" }), !isReady),
					this.iconBtn(Icons.Underline, "Underline", fmt?.underline === true, () => editor?.exec({ type: "toggleUnderline" }), !isReady),
					this.divider(),
					this.textBtn("−", "Zoom out", false, () => this.stepZoom(-0.2), !isReady),
					this.textBtn(
						this.zoomMode === "fit" ? "Fit" : `${Math.round(this.zoomMode * 100)}%`,
						"Fit slide to window",
						this.zoomMode === "fit",
						() => this.setZoom("fit"),
						!isReady,
						{ width: "auto", padding: "0 8px" },
					),
					this.textBtn("+", "Zoom in", false, () => this.stepZoom(0.2), !isReady),
				]),
				m(
					"button",
					{
						type: "button",
						disabled: !isReady || slideCount === 0,
						onclick: () => this.enterPresentMode(currentSlide),
						style: {
							height: "32px",
							padding: "0 14px",
							borderRadius: "8px",
							border: "none",
							background: theme.primary,
							color: theme.on_primary,
							display: "flex",
							alignItems: "center",
							gap: "6px",
							fontSize: "13px",
							fontWeight: "600",
							cursor: isReady && slideCount > 0 ? "pointer" : "not-allowed",
							opacity: isReady && slideCount > 0 ? "1" : "0.5",
						},
					},
					[m(Icon, { icon: Icons.PlayFilled, size: IconSize.PX20, style: { fill: theme.on_primary } }), m("span", "Present")],
				),
			],
		)
	}

	private renderPresentOverlay(slideCount: number): Children {
		return m(
			"div",
			{
				tabindex: "0",
				oncreate: (vnode) => {
					this.presentRootEl = vnode.dom as HTMLElement
					this.presentStageEl = this.presentRootEl.querySelector("[data-present-stage]") as HTMLElement | null
					window.addEventListener("keydown", this.onPresentKeyDown, true)
					window.addEventListener("resize", this.onPresentResize)
					document.addEventListener("fullscreenchange", this.onFullscreenChange)
					this.presentRootEl.focus()
					this.presentRootEl.requestFullscreen?.().catch(() => {})
					this.renderPresentSlide()
				},
				onupdate: () => {
					this.renderPresentSlide()
				},
				onremove: () => {
					window.removeEventListener("keydown", this.onPresentKeyDown, true)
					window.removeEventListener("resize", this.onPresentResize)
					document.removeEventListener("fullscreenchange", this.onFullscreenChange)
					this.presentRootEl = null
					this.presentStageEl = null
				},
				style: {
					position: "fixed",
					inset: "0",
					zIndex: "10000",
					background: "#000000",
					display: "flex",
					flexDirection: "column",
					overflow: "hidden",
					outline: "none",
				},
			},
			[
				m("div", {
					"data-present-stage": "true",
					onclick: () => this.nextPresentSlide(),
					style: {
						flex: "1",
						minHeight: "0",
						position: "relative",
						width: "100%",
						height: "100%",
						cursor: "pointer",
					},
				}),
				m(
					"div",
					{
						style: {
							position: "fixed",
							bottom: "20px",
							left: "50%",
							transform: "translateX(-50%)",
							display: "flex",
							alignItems: "center",
							gap: "12px",
							padding: "8px 14px",
							borderRadius: "999px",
							background: "rgba(24, 24, 28, 0.82)",
							color: "#ffffff",
							border: "1px solid rgba(255, 255, 255, 0.16)",
						},
					},
					[
						m(
							"button",
							{
								type: "button",
								disabled: this.presentSlideIndex <= 0,
								onclick: (e: MouseEvent) => {
									e.stopPropagation()
									this.prevPresentSlide()
								},
								style: this.presentHudButtonStyle(this.presentSlideIndex <= 0),
							},
							"Prev",
						),
						m(
							"span",
							{ style: { fontSize: "13px", fontWeight: "600", minWidth: "56px", textAlign: "center" } },
							`${this.presentSlideIndex + 1} / ${slideCount}`,
						),
						m(
							"button",
							{
								type: "button",
								disabled: this.presentSlideIndex >= slideCount - 1,
								onclick: (e: MouseEvent) => {
									e.stopPropagation()
									this.nextPresentSlide()
								},
								style: this.presentHudButtonStyle(this.presentSlideIndex >= slideCount - 1),
							},
							"Next",
						),
						m(
							"button",
							{
								type: "button",
								onclick: (e: MouseEvent) => {
									e.stopPropagation()
									this.exitPresentMode()
									m.redraw()
								},
								style: this.presentHudButtonStyle(false),
							},
							"Exit",
						),
					],
				),
			],
		)
	}

	private renderPresentSlide(): void {
		const stage = this.presentStageEl
		const editor = this.editor
		const snap = this.snapshot
		if (stage == null || editor?.session == null || snap == null) return

		const svg = paintSlideshowSlide(document, editor.session, this.presentSlideIndex)
		stage.replaceChildren()
		if (svg == null) return

		const rect = stage.getBoundingClientRect()
		const width = rect.width > 0 ? rect.width : window.innerWidth
		const height = rect.height > 0 ? rect.height : window.innerHeight
		const fit = fitSlideToScreen(width, height, snap.slideWidth, snap.slideHeight, window.devicePixelRatio || 1)

		svg.style.position = "absolute"
		svg.style.left = `${fit.left}px`
		svg.style.top = `${fit.top}px`
		svg.style.width = `${fit.width}px`
		svg.style.height = `${fit.height}px`
		svg.style.background = "#ffffff"
		stage.appendChild(svg)
	}

	private enterPresentMode(startSlide: number): void {
		const slideCount = this.snapshot?.slides.length ?? 0
		if (slideCount === 0) return
		this.presentSlideIndex = Math.max(0, Math.min(startSlide, slideCount - 1))
		this.isPresenting = true
	}

	private exitPresentMode(): void {
		if (!this.isPresenting) return
		this.isPresenting = false
		if (document.fullscreenElement != null) {
			document.exitFullscreen?.().catch(() => {})
		}
	}

	private prevPresentSlide(): void {
		if (this.presentSlideIndex > 0) {
			this.presentSlideIndex--
			this.renderPresentSlide()
			m.redraw()
		}
	}

	private nextPresentSlide(): void {
		const slideCount = this.snapshot?.slides.length ?? 0
		if (this.presentSlideIndex < slideCount - 1) {
			this.presentSlideIndex++
			this.renderPresentSlide()
			m.redraw()
		}
	}

	private handlePresentKey(e: KeyboardEvent): void {
		if (!this.isPresenting) return
		if (e.key === "Escape") {
			e.preventDefault()
			e.stopPropagation()
			this.exitPresentMode()
			m.redraw()
		} else if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") {
			e.preventDefault()
			e.stopPropagation()
			this.nextPresentSlide()
		} else if (e.key === "ArrowLeft" || e.key === "PageUp") {
			e.preventDefault()
			e.stopPropagation()
			this.prevPresentSlide()
		}
	}

	private setZoom(zoom: number | "fit"): void {
		this.zoomMode = zoom
		this.editor?.setZoom(zoom)
	}

	private stepZoom(delta: number): void {
		const base = this.zoomMode === "fit" ? (this.snapshot?.zoom ?? 1) : this.zoomMode
		const next = Math.max(0.25, Math.min(3, Number((base + delta).toFixed(2))))
		this.setZoom(next)
	}

	private async handleInsertImage(e: Event): Promise<void> {
		const input = e.target as HTMLInputElement
		const file = input.files?.[0]
		input.value = ""
		if (file == null || this.editor == null) return

		const bytes = new Uint8Array(await file.arrayBuffer())
		const mime = file.type || "image/png"
		const url = URL.createObjectURL(file)
		try {
			const dims = await new Promise<{ width: number; height: number }>((resolve) => {
				const img = new Image()
				img.onload = () => resolve({ width: img.naturalWidth || 400, height: img.naturalHeight || 300 })
				img.onerror = () => resolve({ width: 400, height: 300 })
				img.src = url
			})
			this.editor.exec({
				type: "insertImage",
				bytes,
				mime,
				width: dims.width,
				height: dims.height,
			})
		} finally {
			try {
				URL.revokeObjectURL(url)
			} catch {
				// ignore
			}
		}
	}

	private iconBtn(icon: Icons, title: string, active: boolean, onclick: () => void, disabled: boolean = false): Children {
		return m(
			"button",
			{
				type: "button",
				title,
				disabled,
				onclick,
				style: {
					width: "32px",
					height: "32px",
					padding: "0",
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					borderRadius: "6px",
					border: active ? `1px solid ${theme.primary}` : "1px solid transparent",
					background: active ? theme.primary_container : "transparent",
					opacity: disabled ? "0.4" : "1",
					cursor: disabled ? "default" : "pointer",
				},
			},
			m(Icon, {
				icon,
				size: IconSize.PX20,
				style: { fill: active ? theme.on_primary_container : theme.on_surface },
			}),
		)
	}

	private textBtn(
		label: string,
		title: string,
		active: boolean,
		onclick: () => void,
		disabled: boolean = false,
		extraStyle: Record<string, string> = {},
	): Children {
		return m(
			"button",
			{
				type: "button",
				title,
				disabled,
				onclick,
				style: {
					width: "32px",
					height: "32px",
					padding: "0",
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					borderRadius: "6px",
					border: active ? `1px solid ${theme.primary}` : "1px solid transparent",
					background: active ? theme.primary_container : "transparent",
					color: active ? theme.on_primary_container : theme.on_surface,
					opacity: disabled ? "0.4" : "1",
					fontSize: "12px",
					fontWeight: "600",
					cursor: disabled ? "default" : "pointer",
					...extraStyle,
				},
			},
			label,
		)
	}

	private divider(): Children {
		return m("div", {
			style: {
				width: "1px",
				height: "20px",
				background: theme.outline_variant,
				margin: "0 4px",
			},
		})
	}

	private miniSlideActionStyle(disabled: boolean): Record<string, string> {
		return {
			width: "20px",
			height: "20px",
			padding: "0",
			display: "flex",
			alignItems: "center",
			justifyContent: "center",
			border: "none",
			borderRadius: "4px",
			background: "transparent",
			opacity: disabled ? "0.3" : "0.8",
			cursor: disabled ? "default" : "pointer",
		}
	}

	private presentHudButtonStyle(disabled: boolean): Record<string, string> {
		return {
			height: "30px",
			padding: "0 12px",
			borderRadius: "999px",
			border: "1px solid rgba(255,255,255,0.22)",
			background: "rgba(255,255,255,0.12)",
			color: "#ffffff",
			fontSize: "12px",
			fontWeight: "600",
			opacity: disabled ? "0.4" : "1",
			cursor: disabled ? "default" : "pointer",
		}
	}
}
