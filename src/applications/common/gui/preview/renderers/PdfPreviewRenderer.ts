import m, { Children, Component, Vnode, VnodeDOM } from "mithril"

export interface PdfPreviewRendererAttrs {
	cacheKey: string
	bytes: Uint8Array<ArrayBuffer>
}

interface PdfPageProxyLike {
	getViewport(opts: { scale: number }): { width: number; height: number }
	render(opts: { canvasContext: CanvasRenderingContext2D; viewport: unknown }): { promise: Promise<void>; cancel(): void }
}

interface PdfDocumentProxyLike {
	numPages: number
	getPage(pageNumber: number): Promise<PdfPageProxyLike>
	destroy(): Promise<void>
}

export class PdfPreviewRenderer implements Component<PdfPreviewRendererAttrs> {
	private currentKey: string = ""
	private pdfDoc: PdfDocumentProxyLike | null = null
	private numPages: number = 0
	private pageNumber: number = 1
	private scale: number = 1.2
	private fitWidth: boolean = true
	private loading: boolean = true
	private errorMessage: string | null = null

	private canvasDom: HTMLCanvasElement | null = null
	private stageDom: HTMLElement | null = null
	private activeRenderTask: { cancel(): void } | null = null
	private loadToken: number = 0

	oninit(vnode: Vnode<PdfPreviewRendererAttrs>) {
		void this.loadPdf(vnode.attrs)
	}

	onbeforeupdate(vnode: Vnode<PdfPreviewRendererAttrs>) {
		if (vnode.attrs.cacheKey !== this.currentKey) {
			void this.loadPdf(vnode.attrs)
		}
	}

	onremove() {
		this.loadToken++
		this.activeRenderTask?.cancel()
		this.activeRenderTask = null
		void this.pdfDoc?.destroy()
		this.pdfDoc = null
	}

	private async loadPdf(attrs: PdfPreviewRendererAttrs): Promise<void> {
		this.currentKey = attrs.cacheKey
		const token = ++this.loadToken
		this.loading = true
		this.errorMessage = null
		this.pageNumber = 1
		this.numPages = 0
		this.activeRenderTask?.cancel()
		this.activeRenderTask = null
		if (this.pdfDoc != null) {
			await this.pdfDoc.destroy().catch(() => {})
			this.pdfDoc = null
		}
		m.redraw()

		try {
			const pdfjs = await import("pdfjs-dist")
			if (token !== this.loadToken) return

			if (pdfjs.GlobalWorkerOptions) {
				pdfjs.GlobalWorkerOptions.workerSrc = "./pdf.worker.mjs"
			}

			// Pass a cloned buffer so pdf.js worker transfer does not detach the caller's cached Uint8Array
			const dataCopy = new Uint8Array(attrs.bytes)
			const loadingTask = pdfjs.getDocument({ data: dataCopy })
			const doc = (await loadingTask.promise) as unknown as PdfDocumentProxyLike
			if (token !== this.loadToken) {
				await doc.destroy().catch(() => {})
				return
			}

			this.pdfDoc = doc
			this.numPages = doc.numPages
			this.loading = false
			m.redraw()
			await this.renderCurrentPage(token)
		} catch (e) {
			if (token !== this.loadToken) return
			this.loading = false
			this.errorMessage = e?.message ? `Could not render PDF: ${e.message}` : "Could not render PDF document."
			m.redraw()
		}
	}

	private async renderCurrentPage(token: number = this.loadToken): Promise<void> {
		if (this.pdfDoc == null || this.canvasDom == null) return
		const page = await this.pdfDoc.getPage(this.pageNumber)
		if (token !== this.loadToken || this.canvasDom == null) return

		let targetScale = this.scale
		if (this.fitWidth && this.stageDom != null) {
			const baseViewport = page.getViewport({ scale: 1 })
			const availableWidth = Math.max(320, this.stageDom.clientWidth - 48)
			targetScale = Math.min(2.5, availableWidth / baseViewport.width)
			this.scale = Number(targetScale.toFixed(2))
		}

		const viewport = page.getViewport({ scale: targetScale })
		const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1
		const renderViewport = page.getViewport({ scale: targetScale * dpr })

		const canvas = this.canvasDom
		canvas.width = Math.max(1, Math.floor(renderViewport.width))
		canvas.height = Math.max(1, Math.floor(renderViewport.height))
		canvas.style.width = `${Math.floor(viewport.width)}px`
		canvas.style.height = `${Math.floor(viewport.height)}px`

		const ctx = canvas.getContext("2d")
		if (ctx == null) return

		this.activeRenderTask?.cancel()
		const task = page.render({ canvasContext: ctx, viewport: renderViewport })
		this.activeRenderTask = task
		try {
			await task.promise
		} catch {
			// Cancelled render tasks reject cleanly
		} finally {
			if (this.activeRenderTask === task) {
				this.activeRenderTask = null
			}
		}
	}

	private goToPage(nextPage: number): void {
		if (this.numPages <= 0) return
		const clamped = Math.max(1, Math.min(this.numPages, nextPage))
		if (clamped !== this.pageNumber) {
			this.pageNumber = clamped
			void this.renderCurrentPage()
		}
	}

	view(): Children {
		return m(".flex.col.flex-grow.overflow-hidden", [
			m(".preview-toolbar", [
				m(".preview-toolbar-group", [
					m(
						"button.quicklook-btn",
						{
							type: "button",
							disabled: this.pageNumber <= 1,
							onclick: () => this.goToPage(this.pageNumber - 1),
						},
						"Prev",
					),
					m("span.quicklook-meta.plr-8", this.numPages > 0 ? `Page ${this.pageNumber} of ${this.numPages}` : "Loading..."),
					m(
						"button.quicklook-btn",
						{
							type: "button",
							disabled: this.pageNumber >= this.numPages,
							onclick: () => this.goToPage(this.pageNumber + 1),
						},
						"Next",
					),
				]),
				m(".preview-toolbar-group", [
					m(
						"button.quicklook-btn",
						{
							type: "button",
							onclick: () => {
								this.fitWidth = false
								this.scale = Math.max(0.4, Number((this.scale - 0.2).toFixed(2)))
								void this.renderCurrentPage()
							},
						},
						"-",
					),
					m(
						"button.quicklook-btn",
						{
							type: "button",
							onclick: () => {
								this.fitWidth = true
								void this.renderCurrentPage()
							},
						},
						"Fit",
					),
					m(
						"button.quicklook-btn",
						{
							type: "button",
							onclick: () => {
								this.fitWidth = false
								this.scale = 1
								void this.renderCurrentPage()
							},
						},
						"100%",
					),
					m(
						"button.quicklook-btn",
						{
							type: "button",
							onclick: () => {
								this.fitWidth = false
								this.scale = Math.min(3.5, Number((this.scale + 0.2).toFixed(2)))
								void this.renderCurrentPage()
							},
						},
						"+",
					),
					m("span.quicklook-meta.ml-8", `${Math.round(this.scale * 100)}%`),
				]),
			]),
			m(
				".preview-pdf-stage",
				{
					oncreate: (vnode: VnodeDOM) => {
						this.stageDom = vnode.dom as HTMLElement
					},
				},
				this.errorMessage
					? m(".center.p-24", this.errorMessage)
					: [
							this.loading ? m(".center.p-24.quicklook-meta", "Rendering PDF...") : null,
							m("canvas.preview-pdf-canvas", {
								style: { display: this.loading ? "none" : "block" },
								oncreate: (vnode: VnodeDOM) => {
									this.canvasDom = vnode.dom as HTMLCanvasElement
									if (this.pdfDoc != null && !this.loading) {
										void this.renderCurrentPage()
									}
								},
							}),
						],
			),
		])
	}
}
