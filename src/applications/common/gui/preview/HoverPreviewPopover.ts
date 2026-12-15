import { utf8Uint8ArrayToString } from "@tutao/utils"
import { ensurePreviewStyles } from "./PreviewStyles.js"
import { previewBlobCache } from "./PreviewBlobCache.js"
import { sanitizeSvgBytes } from "./PreviewSanitizer.js"
import { classifyPreviewKind, getEffectiveMimeType, HOVER_PREVIEW_MAX_BYTES, isHoverPreviewable, isTextBasedPreview, PreviewItem } from "./PreviewTypes.js"

const HOVER_DEBOUNCE_MS = 350

/**
 * Non-blocking hover preview popover (pointer-events: none) for Drive rows and Mail attachment chips.
 */
export class HoverPreviewController {
	private timerId: ReturnType<typeof setTimeout> | null = null
	private popoverEl: HTMLElement | null = null
	private activeTransientUrl: string | null = null
	private activeToken: number = 0
	private activeAnchor: HTMLElement | null = null

	constructor() {
		ensurePreviewStyles()
	}

	schedule(item: PreviewItem, anchorEl: HTMLElement): void {
		this.cancel()
		const kind = classifyPreviewKind(item.name, item.mimeType)
		if (!isHoverPreviewable(kind) || item.size > HOVER_PREVIEW_MAX_BYTES) {
			return
		}

		this.activeAnchor = anchorEl
		const token = ++this.activeToken
		this.timerId = setTimeout(() => {
			this.timerId = null
			void this.loadAndShow(item, anchorEl, token)
		}, HOVER_DEBOUNCE_MS)
	}

	cancel(): void {
		this.activeToken++
		if (this.timerId != null) {
			clearTimeout(this.timerId)
			this.timerId = null
		}
		this.activeAnchor = null
		this.hidePopover()
	}

	destroy(): void {
		this.cancel()
	}

	private hidePopover(): void {
		if (this.activeTransientUrl != null) {
			previewBlobCache.revokeTransientUrl(this.activeTransientUrl)
			this.activeTransientUrl = null
		}
		if (this.popoverEl != null) {
			this.popoverEl.remove()
			this.popoverEl = null
		}
	}

	private async loadAndShow(item: PreviewItem, anchorEl: HTMLElement, token: number): Promise<void> {
		if (typeof document === "undefined" || !anchorEl.isConnected) return
		const kind = classifyPreviewKind(item.name, item.mimeType)
		const ts = item.updatedDate?.getTime() ?? 0
		const cacheKey = `${item.source}:${item.id}:${item.size}:${ts}`
		const mimeType = getEffectiveMimeType(item.name, item.mimeType, kind)

		let bytes = previewBlobCache.getBytes(cacheKey)
		if (bytes == null) {
			try {
				bytes = await item.loadData()
				if (token !== this.activeToken || !anchorEl.isConnected) return
				if (bytes.byteLength <= HOVER_PREVIEW_MAX_BYTES) {
					previewBlobCache.putBytes(cacheKey, bytes, mimeType)
				}
			} catch {
				return
			}
		}

		if (token !== this.activeToken || this.activeAnchor !== anchorEl || !anchorEl.isConnected) {
			return
		}

		this.hidePopover()

		const el = document.createElement("div")
		el.className = "hover-preview-popover"

		if (kind === "image" || kind === "svg") {
			const safeBytes = kind === "svg" ? sanitizeSvgBytes(bytes) : bytes
			const { url, cached } = previewBlobCache.getOrCreateObjectUrl(cacheKey, safeBytes, mimeType)
			if (!cached) {
				this.activeTransientUrl = url
			}
			const img = document.createElement("img")
			img.className = "hover-preview-img"
			img.src = url
			img.alt = item.name
			el.appendChild(img)
		} else if (isTextBasedPreview(kind)) {
			const text = utf8Uint8ArrayToString(bytes)
			const lines = text.split(/\r?\n/).slice(0, 8)
			const snippet = lines.join("\n").slice(0, 600)
			const pre = document.createElement("div")
			pre.className = "hover-preview-text"
			pre.textContent = snippet || "(empty file)"
			el.appendChild(pre)
		} else {
			return
		}

		const caption = document.createElement("div")
		caption.className = "hover-preview-caption"
		caption.textContent = item.name
		el.appendChild(caption)

		document.body.appendChild(el)
		this.popoverEl = el
		this.positionPopover(el, anchorEl)
	}

	private positionPopover(el: HTMLElement, anchorEl: HTMLElement): void {
		const rect = anchorEl.getBoundingClientRect()
		const popRect = el.getBoundingClientRect()
		const vw = window.innerWidth
		const vh = window.innerHeight
		const margin = 10

		let left = rect.left
		if (left + popRect.width > vw - margin) {
			left = Math.max(margin, vw - popRect.width - margin)
		}
		if (left < margin) left = margin

		let top = rect.bottom + 8
		if (top + popRect.height > vh - margin) {
			top = Math.max(margin, rect.top - popRect.height - 8)
		}

		el.style.left = `${Math.round(left)}px`
		el.style.top = `${Math.round(top)}px`
	}
}
