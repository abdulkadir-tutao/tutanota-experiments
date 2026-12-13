import m, { Children, ClassComponent, Vnode } from "mithril"
import { theme } from "../../../../ui/theme"
import { DriveEditorMountProps, toArrayBufferBytes } from "./DriveEditorTypes"

export const MAX_EDITABLE_TEXT_BYTES = 2 * 1024 * 1024

export class DrivePlainTextEditor implements ClassComponent<DriveEditorMountProps> {
	private text: string = ""
	private isEditMode: boolean = false
	private isEditableSize: boolean = true
	private wordWrap: boolean = true
	private readonly encoder = new TextEncoder()

	oninit({ attrs }: Vnode<DriveEditorMountProps>): void {
		const decoder = new TextDecoder("utf-8", { fatal: false })
		this.text = decoder.decode(attrs.bytes)
		this.isEditableSize = attrs.bytes.byteLength <= MAX_EDITABLE_TEXT_BYTES
		this.isEditMode = attrs.isNewFile && this.isEditableSize

		attrs.onRegisterHandle({
			serialize: async () => toArrayBufferBytes(this.encoder.encode(this.text)),
			dispose: () => {},
		})
	}

	view({ attrs }: Vnode<DriveEditorMountProps>): Children {
		const lineCount = this.text === "" ? 0 : this.text.split("\n").length
		const charCount = this.text.length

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
							flexShrink: "0",
							height: "44px",
							display: "flex",
							alignItems: "center",
							justifyContent: "space-between",
							padding: "0 16px",
							gap: "12px",
							background: theme.surface,
							borderBottom: `1px solid ${theme.outline_variant}`,
						},
					},
					[
						m("div", { style: { display: "flex", alignItems: "center", gap: "8px" } }, [
							m(
								"button",
								{
									type: "button",
									onclick: () => {
										this.isEditMode = false
									},
									style: this.toggleButtonStyle(!this.isEditMode, false),
								},
								"Preview",
							),
							m(
								"button",
								{
									type: "button",
									disabled: !this.isEditableSize,
									title: this.isEditableSize ? "Switch to plain-text editor" : "Files larger than 2 MB are read-only",
									onclick: () => {
										if (this.isEditableSize) {
											this.isEditMode = true
										}
									},
									style: this.toggleButtonStyle(this.isEditMode, !this.isEditableSize),
								},
								"Edit",
							),
							!this.isEditableSize
								? m(
										"span",
										{
											style: {
												fontSize: "12px",
												padding: "2px 8px",
												borderRadius: "6px",
												background: theme.warning_container,
												color: theme.on_warning_container,
											},
										},
										"Read-only (> 2 MB)",
									)
								: null,
						]),
						m("div", { style: { display: "flex", alignItems: "center", gap: "12px", fontSize: "12px", color: theme.on_surface_variant } }, [
							m("span", `${lineCount} lines · ${charCount} chars`),
							m(
								"button",
								{
									type: "button",
									onclick: () => {
										this.wordWrap = !this.wordWrap
									},
									style: this.toggleButtonStyle(this.wordWrap, false),
								},
								this.wordWrap ? "Wrap: On" : "Wrap: Off",
							),
						]),
					],
				),
				m(
					"div",
					{
						style: {
							flex: "1",
							minHeight: "0",
							display: "flex",
							flexDirection: "column",
							overflow: "hidden",
							padding: "16px",
						},
					},
					m(
						"div",
						{
							style: {
								flex: "1",
								minHeight: "0",
								display: "flex",
								flexDirection: "column",
								overflow: "hidden",
								maxWidth: "960px",
								width: "100%",
								margin: "0 auto",
								borderRadius: "12px",
								background: theme.surface,
								border: `1px solid ${theme.outline_variant}`,
							},
						},
						this.isEditMode
							? m("textarea", {
									value: this.text,
									spellcheck: false,
									oninput: (e: InputEvent) => {
										this.text = (e.target as HTMLTextAreaElement).value
										attrs.onDirtyChange(true)
									},
									style: {
										flex: "1",
										minHeight: "0",
										width: "100%",
										height: "100%",
										border: "none",
										outline: "none",
										resize: "none",
										padding: "20px 24px",
										margin: "0",
										background: theme.surface,
										color: theme.on_surface,
										fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
										fontSize: "13px",
										lineHeight: "1.6",
										whiteSpace: this.wordWrap ? "pre-wrap" : "pre",
										overflow: "auto",
										boxSizing: "border-box",
									},
								})
							: m(
									"pre",
									{
										style: {
											flex: "1",
											minHeight: "0",
											margin: "0",
											padding: "20px 24px",
											overflow: "auto",
											color: theme.on_surface,
											fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
											fontSize: "13px",
											lineHeight: "1.6",
											whiteSpace: this.wordWrap ? "pre-wrap" : "pre",
											wordBreak: this.wordWrap ? "break-word" : "normal",
										},
									},
									this.text,
								),
					),
				),
			],
		)
	}

	private toggleButtonStyle(active: boolean, disabled: boolean): Record<string, string> {
		return {
			height: "28px",
			padding: "0 12px",
			borderRadius: "6px",
			border: `1px solid ${active ? theme.primary : theme.outline_variant}`,
			background: active ? theme.primary_container : theme.surface_container,
			color: active ? theme.on_primary_container : theme.on_surface,
			opacity: disabled ? "0.5" : "1",
			cursor: disabled ? "not-allowed" : "pointer",
			fontSize: "12px",
			fontWeight: active ? "600" : "500",
		}
	}
}
