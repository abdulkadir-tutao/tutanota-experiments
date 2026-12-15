import m, { Children, Component, Vnode, VnodeDOM } from "mithril"
import { copyToClipboard } from "../../../../../ui/utils/ClipboardUtils.js"
import { renderSanitizedMarkdownHtml } from "../PreviewSanitizer.js"

export interface MarkdownPreviewRendererAttrs {
	cacheKey: string
	markdownText: string
}

export class MarkdownPreviewRenderer implements Component<MarkdownPreviewRendererAttrs> {
	private currentKey: string = ""
	private sanitizedHtml: string = ""
	private containerDom: HTMLElement | null = null

	oninit(vnode: Vnode<MarkdownPreviewRendererAttrs>) {
		this.updateContent(vnode.attrs)
	}

	onbeforeupdate(vnode: Vnode<MarkdownPreviewRendererAttrs>) {
		if (vnode.attrs.cacheKey !== this.currentKey || this.sanitizedHtml === "") {
			this.updateContent(vnode.attrs)
		}
	}

	onremove() {
		this.containerDom = null
	}

	private updateContent(attrs: MarkdownPreviewRendererAttrs): void {
		this.currentKey = attrs.cacheKey
		this.sanitizedHtml = renderSanitizedMarkdownHtml(attrs.markdownText)
	}

	private enhanceCodeBlocks(): void {
		if (this.containerDom == null) return
		const blocks = this.containerDom.querySelectorAll("pre.preview-code-block")
		for (const pre of Array.from(blocks)) {
			if (pre.querySelector(".preview-code-copy-btn") != null) continue
			const btn = document.createElement("button")
			btn.type = "button"
			btn.className = "preview-code-copy-btn"
			btn.textContent = "Copy"
			btn.addEventListener("click", (e) => {
				e.stopPropagation()
				const codeEl = pre.querySelector("code")
				const text = codeEl?.textContent ?? ""
				void copyToClipboard(text)
				btn.textContent = "Copied"
				setTimeout(() => {
					btn.textContent = "Copy"
				}, 1500)
			})
			pre.appendChild(btn)
		}
	}

	view(): Children {
		return m(
			".preview-markdown-scroll",
			m(".preview-markdown-body", {
				oncreate: (vnode: VnodeDOM) => {
					this.containerDom = vnode.dom as HTMLElement
					this.containerDom.innerHTML = this.sanitizedHtml
					this.enhanceCodeBlocks()
				},
				onupdate: () => {
					if (this.containerDom != null) {
						this.containerDom.innerHTML = this.sanitizedHtml
						this.enhanceCodeBlocks()
					}
				},
			}),
		)
	}
}
