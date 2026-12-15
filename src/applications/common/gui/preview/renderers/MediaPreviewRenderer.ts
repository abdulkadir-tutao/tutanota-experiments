import m, { Children, Component, Vnode, VnodeDOM } from "mithril"
import { previewBlobCache } from "../PreviewBlobCache.js"

export interface MediaPreviewRendererAttrs {
	cacheKey: string
	bytes: Uint8Array<ArrayBuffer>
	mimeType: string
	kind: "audio" | "video"
	name: string
}

export class MediaPreviewRenderer implements Component<MediaPreviewRendererAttrs> {
	private currentKey: string = ""
	private objectUrl: string = ""
	private transientUrl: string | null = null
	private mediaDom: HTMLMediaElement | null = null

	oninit(vnode: Vnode<MediaPreviewRendererAttrs>) {
		this.prepareUrl(vnode.attrs)
	}

	onbeforeupdate(vnode: Vnode<MediaPreviewRendererAttrs>) {
		if (vnode.attrs.cacheKey !== this.currentKey) {
			this.pauseAndCleanup()
			this.prepareUrl(vnode.attrs)
		}
	}

	onremove() {
		this.pauseAndCleanup()
	}

	private prepareUrl(attrs: MediaPreviewRendererAttrs): void {
		this.currentKey = attrs.cacheKey
		const { url, cached } = previewBlobCache.getOrCreateObjectUrl(attrs.cacheKey, attrs.bytes, attrs.mimeType)
		this.objectUrl = url
		this.transientUrl = cached ? null : url
	}

	private pauseAndCleanup(): void {
		if (this.mediaDom != null) {
			try {
				this.mediaDom.pause()
				this.mediaDom.removeAttribute("src")
				this.mediaDom.load()
			} catch {
				// ignore media teardown errors in test/detached DOM
			}
			this.mediaDom = null
		}
		if (this.transientUrl != null) {
			previewBlobCache.revokeTransientUrl(this.transientUrl)
			this.transientUrl = null
		}
	}

	view({ attrs }: Vnode<MediaPreviewRendererAttrs>): Children {
		return m(".preview-media-stage", [
			attrs.kind === "video"
				? m("video", {
						controls: true,
						src: this.objectUrl,
						style: {
							maxWidth: "100%",
							maxHeight: "100%",
							borderRadius: "10px",
							outline: "none",
						},
						oncreate: (vnode: VnodeDOM) => {
							this.mediaDom = vnode.dom as HTMLMediaElement
						},
					})
				: m(".flex.col.items-center.gap-12", { style: { width: "min(520px, 90%)" } }, [
						m(".b.text-center", attrs.name),
						m("audio", {
							controls: true,
							src: this.objectUrl,
							style: { width: "100%" },
							oncreate: (vnode: VnodeDOM) => {
								this.mediaDom = vnode.dom as HTMLMediaElement
							},
						}),
					]),
		])
	}
}
