import m, { Children, ClassComponent, Vnode } from "mithril"
import { EnvProviderSingleton } from "@tutao/app-env"
import { theme } from "../../../../ui/theme"
import { Icon, IconSize } from "../../../../ui/base/Icon"
import { Icons } from "../../../../ui/base/icons/Icons"
import { DriveEditorKind, DriveEditorMountProps } from "./DriveEditorTypes"

export interface DriveMediaPreviewAttrs extends DriveEditorMountProps {
	readonly kind: Extract<DriveEditorKind, "image" | "pdf" | "audio" | "video">
}

export class DriveMediaPreview implements ClassComponent<DriveMediaPreviewAttrs> {
	private blobUrl: string | null = null
	private imageZoom: number | "fit" = "fit"

	oncreate({ attrs }: Vnode<DriveMediaPreviewAttrs>): void {
		try {
			const blob = new Blob([attrs.bytes], { type: attrs.mimeType || "application/octet-stream" })
			this.blobUrl = URL.createObjectURL(blob)
			attrs.registerBlobUrl(this.blobUrl)
			attrs.onRegisterHandle({
				serialize: async () => attrs.bytes,
				dispose: () => this.revokeUrl(),
			})
			m.redraw()
		} catch (e) {
			attrs.onFatalError(e)
		}
	}

	onremove(): void {
		this.revokeUrl()
	}

	private revokeUrl(): void {
		const url = this.blobUrl
		this.blobUrl = null
		if (url != null) {
			try {
				URL.revokeObjectURL(url)
			} catch {
				// never block teardown on revoke errors
			}
		}
	}

	view({ attrs }: Vnode<DriveMediaPreviewAttrs>): Children {
		if (this.blobUrl == null) {
			return m(".flex.items-center.justify-center", { style: { flex: "1", minHeight: "0" } }, "Loading preview...")
		}

		switch (attrs.kind) {
			case "image":
				return this.renderImage(attrs, this.blobUrl)
			case "pdf":
				return this.renderPdf(attrs, this.blobUrl)
			case "audio":
				return this.renderAudio(attrs, this.blobUrl)
			case "video":
				return this.renderVideo(attrs, this.blobUrl)
		}
	}

	private renderImage(attrs: DriveMediaPreviewAttrs, url: string): Children {
		const zoomLabel = this.imageZoom === "fit" ? "Fit" : `${Math.round(this.imageZoom * 100)}%`
		const imgStyle: Record<string, string> =
			this.imageZoom === "fit"
				? {
						maxWidth: "100%",
						maxHeight: "100%",
						objectFit: "contain",
						borderRadius: "4px",
						boxShadow: "0 4px 24px rgba(0,0,0,0.12)",
					}
				: {
						width: `${Math.round(this.imageZoom * 100)}%`,
						maxWidth: "none",
						height: "auto",
						borderRadius: "4px",
						boxShadow: "0 4px 24px rgba(0,0,0,0.12)",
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
					background: theme.surface_container,
				},
			},
			[
				m(
					"div",
					{
						style: {
							flex: "1",
							minHeight: "0",
							overflow: "auto",
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
							padding: "24px",
						},
					},
					m("img", {
						src: url,
						alt: attrs.fileName,
						style: imgStyle,
						onerror: () => attrs.onFatalError(new Error("Could not render image preview")),
					}),
				),
				m(
					"div",
					{
						style: {
							flexShrink: "0",
							height: "44px",
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
							gap: "8px",
							background: theme.surface,
							borderTop: `1px solid ${theme.outline_variant}`,
						},
					},
					[
						this.zoomButton("−", () => {
							const current = this.imageZoom === "fit" ? 1 : this.imageZoom
							this.imageZoom = Math.max(0.25, Number((current - 0.25).toFixed(2)))
						}),
						m("span", { style: { minWidth: "56px", textAlign: "center", fontSize: "13px", color: theme.on_surface } }, zoomLabel),
						this.zoomButton("+", () => {
							const current = this.imageZoom === "fit" ? 1 : this.imageZoom
							this.imageZoom = Math.min(4, Number((current + 0.25).toFixed(2)))
						}),
						this.zoomButton("Fit", () => {
							this.imageZoom = "fit"
						}),
						this.zoomButton("100%", () => {
							this.imageZoom = 1
						}),
					],
				),
			],
		)
	}

	private zoomButton(label: string, onclick: () => void): Children {
		return m(
			"button",
			{
				type: "button",
				onclick,
				style: {
					height: "28px",
					padding: "0 10px",
					borderRadius: "6px",
					border: `1px solid ${theme.outline_variant}`,
					background: theme.surface_container,
					color: theme.on_surface,
					cursor: "pointer",
					fontSize: "12px",
				},
			},
			label,
		)
	}

	private renderPdf(attrs: DriveMediaPreviewAttrs, url: string): Children {
		if (EnvProviderSingleton.envProvider.isApp() && attrs.onOpenNativeMobile != null) {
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
							maxWidth: "420px",
							width: "100%",
							padding: "28px",
							borderRadius: "12px",
							background: theme.surface,
							border: `1px solid ${theme.outline_variant}`,
							display: "flex",
							flexDirection: "column",
							alignItems: "center",
							gap: "16px",
							textAlign: "center",
						},
					},
					[
						m(Icon, {
							icon: Icons.PDFFilled,
							size: IconSize.PX40,
							style: { fill: theme.drive_document },
						}),
						m("div", { style: { fontWeight: "600", color: theme.on_surface, wordBreak: "break-word" } }, attrs.fileName),
						m(
							"button",
							{
								type: "button",
								onclick: () => {
									attrs.onOpenNativeMobile?.()
								},
								style: {
									padding: "10px 20px",
									borderRadius: "8px",
									border: "none",
									background: theme.primary,
									color: theme.on_primary,
									cursor: "pointer",
									fontWeight: "600",
								},
							},
							"Open in Native PDF Viewer",
						),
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
					background: theme.surface_container,
				},
			},
			m("iframe", {
				src: url,
				title: attrs.fileName,
				style: {
					flex: "1",
					minHeight: "0",
					width: "100%",
					height: "100%",
					border: "none",
					background: theme.surface,
				},
			}),
		)
	}

	private renderAudio(attrs: DriveMediaPreviewAttrs, url: string): Children {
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
						width: "100%",
						maxWidth: "520px",
						padding: "32px",
						borderRadius: "16px",
						background: theme.surface,
						border: `1px solid ${theme.outline_variant}`,
						display: "flex",
						flexDirection: "column",
						alignItems: "center",
						gap: "20px",
						boxShadow: "0 4px 20px rgba(0,0,0,0.08)",
					},
				},
				[
					m(Icon, {
						icon: Icons.AudioFilled,
						size: IconSize.PX40,
						style: { fill: theme.drive_audio },
					}),
					m("div", { style: { fontWeight: "600", color: theme.on_surface, textAlign: "center", wordBreak: "break-word" } }, attrs.fileName),
					m("audio", {
						controls: true,
						src: url,
						style: { width: "100%" },
					}),
				],
			),
		)
	}

	private renderVideo(attrs: DriveMediaPreviewAttrs, url: string): Children {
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
					overflow: "hidden",
					background: theme.surface_container,
				},
			},
			m("video", {
				controls: true,
				src: url,
				style: {
					maxWidth: "100%",
					maxHeight: "100%",
					borderRadius: "8px",
					background: "#000",
					boxShadow: "0 4px 24px rgba(0,0,0,0.2)",
				},
			}),
		)
	}
}
