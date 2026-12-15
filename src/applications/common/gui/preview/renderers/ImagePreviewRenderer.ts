import m, { Children, Component, Vnode } from "mithril"
import { previewBlobCache } from "../PreviewBlobCache.js"
import { sanitizeSvgBytes } from "../PreviewSanitizer.js"

export interface ImagePreviewRendererAttrs {
	cacheKey: string
	bytes: Uint8Array<ArrayBuffer>
	mimeType: string
	isSvg: boolean
	name: string
}

export class ImagePreviewRenderer implements Component<ImagePreviewRendererAttrs> {
	private zoom: number = 1
	private fitMode: boolean = true
	private rotationDeg: number = 0
	private panX: number = 0
	private panY: number = 0
	private dragging: boolean = false
	private dragStartX: number = 0
	private dragStartY: number = 0

	private currentKey: string = ""
	private objectUrl: string = ""
	private transientUrl: string | null = null

	oninit(vnode: Vnode<ImagePreviewRendererAttrs>) {
		this.prepareUrl(vnode.attrs)
	}

	onbeforeupdate(vnode: Vnode<ImagePreviewRendererAttrs>) {
		if (vnode.attrs.cacheKey !== this.currentKey) {
			this.cleanupTransientUrl()
			this.zoom = 1
			this.fitMode = true
			this.rotationDeg = 0
			this.panX = 0
			this.panY = 0
			this.prepareUrl(vnode.attrs)
		}
	}

	onremove() {
		this.cleanupTransientUrl()
	}

	private prepareUrl(attrs: ImagePreviewRendererAttrs): void {
		this.currentKey = attrs.cacheKey
		const safeBytes = attrs.isSvg ? sanitizeSvgBytes(attrs.bytes) : attrs.bytes
		const { url, cached } = previewBlobCache.getOrCreateObjectUrl(attrs.cacheKey, safeBytes, attrs.mimeType)
		this.objectUrl = url
		this.transientUrl = cached ? null : url
	}

	private cleanupTransientUrl(): void {
		if (this.transientUrl != null) {
			previewBlobCache.revokeTransientUrl(this.transientUrl)
			this.transientUrl = null
		}
	}

	private setZoom(nextZoom: number): void {
		this.fitMode = false
		this.zoom = Math.max(0.1, Math.min(8, Number(nextZoom.toFixed(2))))
		if (this.zoom <= 1) {
			this.panX = 0
			this.panY = 0
		}
	}

	view({ attrs }: Vnode<ImagePreviewRendererAttrs>): Children {
		const transform = this.fitMode
			? `rotate(${this.rotationDeg}deg)`
			: `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom}) rotate(${this.rotationDeg}deg)`

		return m(".flex.col.flex-grow.overflow-hidden", [
			m(".preview-toolbar", [
				m(".preview-toolbar-group", [
					m(
						"button.quicklook-btn",
						{
							type: "button",
							onclick: () => this.setZoom((this.fitMode ? 1 : this.zoom) - 0.25),
						},
						"-",
					),
					m(
						"button.quicklook-btn",
						{
							type: "button",
							onclick: () => {
								this.fitMode = true
								this.zoom = 1
								this.panX = 0
								this.panY = 0
							},
						},
						"Fit",
					),
					m(
						"button.quicklook-btn",
						{
							type: "button",
							onclick: () => {
								this.fitMode = false
								this.zoom = 1
								this.panX = 0
								this.panY = 0
							},
						},
						"100%",
					),
					m(
						"button.quicklook-btn",
						{
							type: "button",
							onclick: () => this.setZoom((this.fitMode ? 1 : this.zoom) + 0.25),
						},
						"+",
					),
					m("span.quicklook-meta.ml-8", this.fitMode ? "Fit" : `${Math.round(this.zoom * 100)}%`),
				]),
				m(".preview-toolbar-group", [
					m(
						"button.quicklook-btn",
						{
							type: "button",
							onclick: () => {
								this.rotationDeg = (this.rotationDeg + 90) % 360
							},
						},
						"Rotate 90°",
					),
				]),
			]),
			m(
				".preview-image-stage",
				{
					class: this.dragging ? "dragging" : undefined,
					onwheel: (e: WheelEvent) => {
						e.preventDefault()
						const delta = e.deltaY < 0 ? 0.15 : -0.15
						this.setZoom((this.fitMode ? 1 : this.zoom) + delta)
					},
					onpointerdown: (e: PointerEvent) => {
						if (this.fitMode) return
						this.dragging = true
						this.dragStartX = e.clientX - this.panX
						this.dragStartY = e.clientY - this.panY
						;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
					},
					onpointermove: (e: PointerEvent) => {
						if (!this.dragging) return
						this.panX = e.clientX - this.dragStartX
						this.panY = e.clientY - this.dragStartY
					},
					onpointerup: (e: PointerEvent) => {
						if (!this.dragging) return
						this.dragging = false
						try {
							;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
						} catch {
							// ignore if already released
						}
					},
				},
				m("img.preview-image-el", {
					src: this.objectUrl,
					alt: attrs.name,
					draggable: false,
					style: {
						transform,
						maxWidth: this.fitMode ? "100%" : "none",
						maxHeight: this.fitMode ? "100%" : "none",
					},
				}),
			),
		])
	}
}
