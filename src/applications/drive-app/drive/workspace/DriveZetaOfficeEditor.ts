import m, { Children, ClassComponent, Vnode } from "mithril"
import { Button, ButtonType } from "../../../../ui/base/Button"
import { Icon, IconSize } from "../../../../ui/base/Icon"
import { Icons } from "../../../../ui/base/icons/Icons"
import { px } from "../../../../ui/size"
import { theme } from "../../../../ui/theme"
import { lang } from "../../../../ui/utils/LanguageViewModel"
import type { DriveWorkspaceEditorHandle } from "./DriveNativePreviews"

export interface DriveZetaOfficeEditorAttrs {
	readonly fileName: string
	readonly data: Uint8Array<ArrayBuffer>
	readonly onDirtyChange: (dirty: boolean) => void
	readonly onRequestSave: () => void
	readonly onRequestClose: () => void
	readonly onDownload: () => void
	readonly onError: (err: Error) => void
	readonly onRegisterHandle: (handle: DriveWorkspaceEditorHandle) => void
}

interface PendingSave {
	resolve: (bytes: Uint8Array<ArrayBuffer>) => void
	reject: (err: Error) => void
	timer: ReturnType<typeof setTimeout>
}

export function isSharedArrayBufferSupported(): boolean {
	return typeof SharedArrayBuffer !== "undefined"
}

export function resolveZetaOfficeHostUrl(): string {
	return new URL("/zetaoffice/host.html", window.location.origin).toString()
}

export class DriveZetaOfficeEditor implements ClassComponent<DriveZetaOfficeEditorAttrs> {
	private iframeDom: HTMLIFrameElement | null = null
	private loading: boolean = true
	private progressPercent: number = 5
	private statusText: string = "Initializing LibreOffice WebAssembly..."
	private sabUnsupported: boolean = !isSharedArrayBufferSupported()
	private disposed: boolean = false
	private pendingSave: PendingSave | null = null
	private pendingDisposeResolve: (() => void) | null = null
	private messageListener: ((event: MessageEvent) => void) | null = null

	constructor(vnode: Vnode<DriveZetaOfficeEditorAttrs>) {
		vnode.attrs.onRegisterHandle({
			exportBytes: () => this.exportBytes(),
			dispose: () => this.dispose(),
		})
	}

	oncreate(vnode: Vnode<DriveZetaOfficeEditorAttrs>): void {
		if (this.sabUnsupported) {
			return
		}
		this.messageListener = (event: MessageEvent) => this.handleWindowMessage(event, vnode.attrs)
		window.addEventListener("message", this.messageListener)
	}

	onremove(): void {
		void this.dispose()
	}

	private handleWindowMessage(event: MessageEvent, attrs: DriveZetaOfficeEditorAttrs): void {
		if (this.disposed) return
		if (this.iframeDom == null || event.source !== this.iframeDom.contentWindow) {
			return
		}
		const expectedOrigin = this.getExpectedOrigin()
		if (expectedOrigin !== null && event.origin !== expectedOrigin) {
			return
		}
		const msg = event.data
		if (!msg || typeof msg !== "object" || msg.source !== "tuta-zetaoffice") {
			return
		}

		switch (msg.type) {
			case "host-ready": {
				const copy = new Uint8Array(attrs.data.byteLength)
				copy.set(attrs.data)
				const buffer = copy.buffer
				this.iframeDom.contentWindow?.postMessage(
					{
						type: "load",
						filename: attrs.fileName,
						buffer,
					},
					this.getTargetOrigin(),
					[buffer],
				)
				break
			}
			case "progress": {
				if (typeof msg.percent === "number") {
					this.progressPercent = Math.max(0, Math.min(100, msg.percent))
				}
				if (typeof msg.message === "string" && msg.message.length > 0) {
					this.statusText = msg.message
				}
				m.redraw()
				break
			}
			case "ready": {
				this.loading = false
				this.progressPercent = 100
				m.redraw()
				break
			}
			case "dirty": {
				attrs.onDirtyChange(Boolean(msg.isDirty))
				break
			}
			case "saved": {
				const pending = this.pendingSave
				if (pending) {
					clearTimeout(pending.timer)
					this.pendingSave = null
					pending.resolve(new Uint8Array(msg.buffer as ArrayBuffer))
				}
				break
			}
			case "shortcut-save": {
				attrs.onRequestSave()
				break
			}
			case "shortcut-escape": {
				attrs.onRequestClose()
				break
			}
			case "disposed": {
				if (this.pendingDisposeResolve) {
					this.pendingDisposeResolve()
					this.pendingDisposeResolve = null
				}
				break
			}
			case "error": {
				const err = new Error(typeof msg.message === "string" ? msg.message : "ZetaOffice error")
				const pending = this.pendingSave
				if (pending) {
					clearTimeout(pending.timer)
					this.pendingSave = null
					pending.reject(err)
				}
				this.loading = false
				attrs.onError(err)
				break
			}
		}
	}

	private getExpectedOrigin(): string | null {
		return window.location.origin && window.location.origin !== "null" ? window.location.origin : null
	}

	private getTargetOrigin(): string {
		return this.getExpectedOrigin() ?? "*"
	}

	private exportBytes(): Promise<Uint8Array<ArrayBuffer>> {
		if (this.disposed || this.iframeDom?.contentWindow == null) {
			return Promise.reject(new Error("ZetaOffice editor is not active."))
		}
		if (this.pendingSave != null) {
			return Promise.reject(new Error("A save operation is already in progress."))
		}

		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				if (this.pendingSave) {
					this.pendingSave = null
					reject(new Error("Timed out waiting for ZetaOffice to save the document."))
				}
			}, 30_000)

			this.pendingSave = { resolve, reject, timer }
			this.iframeDom?.contentWindow?.postMessage({ type: "save" }, this.getTargetOrigin())
		})
	}

	private async dispose(): Promise<void> {
		if (this.disposed) return
		this.disposed = true

		if (this.pendingSave) {
			clearTimeout(this.pendingSave.timer)
			this.pendingSave.reject(new Error("Editor closed before save completed."))
			this.pendingSave = null
		}

		try {
			const contentWindow = this.iframeDom?.contentWindow
			if (contentWindow) {
				await new Promise<void>((resolve) => {
					const timer = setTimeout(() => {
						this.pendingDisposeResolve = null
						resolve()
					}, 1000)
					this.pendingDisposeResolve = () => {
						clearTimeout(timer)
						resolve()
					}
					try {
						contentWindow.postMessage({ type: "dispose" }, this.getTargetOrigin())
					} catch {
						clearTimeout(timer)
						this.pendingDisposeResolve = null
						resolve()
					}
				})
			}
		} finally {
			if (this.messageListener) {
				window.removeEventListener("message", this.messageListener)
				this.messageListener = null
			}
			if (this.iframeDom) {
				try {
					this.iframeDom.src = "about:blank"
				} catch {
					// ignore iframe reset errors
				}
				this.iframeDom = null
			}
			this.pendingDisposeResolve = null
		}
	}

	view({ attrs }: Vnode<DriveZetaOfficeEditorAttrs>): Children {
		if (this.sabUnsupported) {
			return m(
				"div",
				{
					"data-testid": "zetaoffice-sab-fallback",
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
							maxWidth: px(460),
							width: "100%",
							padding: px(24),
							borderRadius: px(12),
							backgroundColor: theme.surface,
							border: `1px solid ${theme.outline}`,
							color: theme.on_surface,
							display: "flex",
							flexDirection: "column",
							alignItems: "center",
							textAlign: "center",
							gap: px(12),
						},
					},
					[
						m(Icon, {
							icon: Icons.ExclamationFilled,
							size: IconSize.PX40,
							style: { fill: theme.warning },
						}),
						m("div.b", "In-app Office editing is unavailable here"),
						m(
							"div.small",
							{ style: { color: theme.on_surface_variant } },
							"SharedArrayBuffer (Cross-Origin Isolation via COOP/COEP) is not available in this browser or context. You can still download the file securely.",
						),
						m(Button, {
							label: lang.makeTranslation("downloadOfficeFallback_action", "Download"),
							type: ButtonType.Primary,
							click: () => attrs.onDownload(),
						}),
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
					width: "100%",
					height: "100%",
					display: "flex",
					flexDirection: "column",
					position: "relative",
					overflow: "hidden",
					backgroundColor: theme.surface,
				},
			},
			[
				m("iframe", {
					src: resolveZetaOfficeHostUrl(),
					title: attrs.fileName,
					oncreate: (iframeVnode) => {
						this.iframeDom = iframeVnode.dom as HTMLIFrameElement
					},
					style: {
						flex: "1",
						minHeight: "0",
						width: "100%",
						height: "100%",
						border: "none",
						display: "block",
						backgroundColor: theme.surface,
					},
				}),
				this.loading
					? m(
							"div",
							{
								style: {
									position: "absolute",
									inset: "0",
									display: "flex",
									alignItems: "center",
									justifyContent: "center",
									backgroundColor: theme.surface,
									zIndex: "2",
									padding: px(24),
								},
							},
							m(
								"div",
								{
									style: {
										width: "100%",
										maxWidth: px(380),
										padding: px(24),
										borderRadius: px(12),
										backgroundColor: theme.surface_container,
										border: `1px solid ${theme.outline}`,
										display: "flex",
										flexDirection: "column",
										gap: px(12),
										color: theme.on_surface,
									},
								},
								[
									m("div.b", "Loading Office Suite"),
									m("div.small", { style: { color: theme.on_surface_variant } }, this.statusText),
									m(
										"div",
										{
											style: {
												width: "100%",
												height: px(8),
												borderRadius: px(999),
												backgroundColor: theme.surface,
												border: `1px solid ${theme.outline}`,
												overflow: "hidden",
											},
										},
										m("div", {
											style: {
												width: `${this.progressPercent}%`,
												height: "100%",
												backgroundColor: theme.primary,
												transition: "width 150ms ease",
											},
										}),
									),
									m("div.small", { style: { color: theme.on_surface_variant, textAlign: "right" } }, `${this.progressPercent}%`),
								],
							),
						)
					: null,
			],
		)
	}
}
