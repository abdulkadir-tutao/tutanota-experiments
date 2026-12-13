import m, { Children, ClassComponent, Vnode, VnodeDOM } from "mithril"
import { Editor } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table"
import Underline from "@tiptap/extension-underline"
import TextAlign from "@tiptap/extension-text-align"
import { TextStyle } from "@tiptap/extension-text-style"
import Color from "@tiptap/extension-color"
import Highlight from "@tiptap/extension-highlight"
import Link from "@tiptap/extension-link"
import TaskList from "@tiptap/extension-task-list"
import TaskItem from "@tiptap/extension-task-item"
import Image from "@tiptap/extension-image"
import { theme } from "../../../../../ui/theme"
import { Icon, IconSize } from "../../../../../ui/base/Icon"
import { Icons } from "../../../../../ui/base/icons/Icons"
import { Dialog } from "../../../../../ui/base/Dialog"
import { CancelledError } from "@tutao/app-env"
import { lang } from "../../../../../ui/utils/LanguageViewModel"
import { DriveEditorMountProps } from "../DriveEditorTypes"
import { decodeDocument, DocFileFormat, encodeDocument } from "./DriveDocCodecs"
import "./DriveDocEditor.css"

function countWords(text: string): number {
	const trimmed = text.trim()
	if (trimmed === "") return 0
	return trimmed.split(/\s+/).length
}

export class DriveDocEditor implements ClassComponent<DriveEditorMountProps> {
	private editor: Editor | null = null
	private format: DocFileFormat = "md"
	private hasComplexFormatting: boolean = false
	private bannerDismissed: boolean = false
	private wordCount: number = 0
	private imageInputEl: HTMLInputElement | null = null
	private textColorInputEl: HTMLInputElement | null = null
	private highlightColorInputEl: HTMLInputElement | null = null

	oncreate({ dom, attrs }: VnodeDOM<DriveEditorMountProps>): void {
		try {
			const decoded = decodeDocument(attrs.bytes, attrs.extension, attrs.mimeType)
			this.format = decoded.format
			this.hasComplexFormatting = decoded.hasComplexFormatting

			const mountEl = (dom as HTMLElement).querySelector("[data-tiptap-mount]") as HTMLElement | null
			if (mountEl == null) {
				throw new Error("Missing TipTap mount container")
			}

			this.editor = new Editor({
				element: mountEl,
				content: decoded.html,
				extensions: [
					StarterKit.configure({
						link: false,
						underline: false,
					}),
					Table.configure({ resizable: false }),
					TableRow,
					TableHeader,
					TableCell,
					Underline,
					TextAlign.configure({ types: ["heading", "paragraph"] }),
					TextStyle,
					Color,
					Highlight.configure({ multicolor: true }),
					Link.configure({
						openOnClick: false,
						autolink: true,
						validate: (href) => /^(?:https?:|mailto:|tel:)/i.test(href),
					}),
					TaskList,
					TaskItem.configure({ nested: true }),
					Image.configure({ allowBase64: true }),
				],
				onUpdate: ({ editor }) => {
					this.wordCount = countWords(editor.getText())
					attrs.onDirtyChange(true)
					m.redraw()
				},
				onSelectionUpdate: () => {
					m.redraw()
				},
			})

			this.wordCount = countWords(this.editor.getText())

			attrs.onRegisterHandle({
				serialize: async () => {
					const html = this.editor?.getHTML() ?? "<p></p>"
					return encodeDocument(html, this.format)
				},
				dispose: () => this.disposeEditor(),
			})

			m.redraw()
		} catch (e) {
			attrs.onFatalError(e)
		}
	}

	onremove(): void {
		this.disposeEditor()
	}

	private disposeEditor(): void {
		const instance = this.editor
		this.editor = null
		if (instance != null) {
			try {
				instance.destroy()
			} catch {
				// never block teardown
			}
		}
	}

	view({ attrs }: Vnode<DriveEditorMountProps>): Children {
		const ed = this.editor
		const currentHeading = ed?.isActive("heading", { level: 1 })
			? "1"
			: ed?.isActive("heading", { level: 2 })
				? "2"
				: ed?.isActive("heading", { level: 3 })
					? "3"
					: "0"
		const inTable = ed?.isActive("table") ?? false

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
					"--doc-surface": theme.surface,
					"--doc-surface-container": theme.surface_container,
					"--doc-on-surface": theme.on_surface,
					"--doc-on-surface-variant": theme.on_surface_variant,
					"--doc-outline": theme.outline,
					"--doc-outline-variant": theme.outline_variant,
					"--doc-primary": theme.primary,
				},
			},
			[
				this.renderToolbar(ed, currentHeading, inTable),
				this.hasComplexFormatting && !this.bannerDismissed ? this.renderComplexDocxBanner(attrs) : null,
				m(
					"div",
					{
						style: {
							flex: "1",
							minHeight: "0",
							overflowY: "auto",
							padding: "24px 16px",
							background: theme.surface_container,
						},
					},
					m("div.drive-doc-prosemirror", {
						"data-tiptap-mount": "true",
						onclick: () => this.editor?.commands.focus(),
						style: {
							maxWidth: "816px",
							minHeight: "880px",
							margin: "0 auto",
							padding: "48px 56px",
							borderRadius: "12px",
							background: theme.surface,
							color: theme.on_surface,
							border: `1px solid ${theme.outline_variant}`,
							boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
							boxSizing: "border-box",
						},
					}),
				),
				m("input", {
					type: "file",
					accept: "image/png,image/jpeg,image/webp,image/gif",
					style: { display: "none" },
					oncreate: (vnode) => {
						this.imageInputEl = vnode.dom as HTMLInputElement
					},
					onchange: (e: Event) => this.handleImageSelected(e),
				}),
				m("input", {
					type: "color",
					value: theme.on_surface,
					style: { position: "fixed", opacity: "0", pointerEvents: "none", width: "0", height: "0" },
					oncreate: (vnode) => {
						this.textColorInputEl = vnode.dom as HTMLInputElement
					},
					oninput: (e: Event) => {
						const val = (e.target as HTMLInputElement).value
						this.editor?.chain().focus().setColor(val).run()
					},
				}),
				m("input", {
					type: "color",
					value: "#fef08a",
					style: { position: "fixed", opacity: "0", pointerEvents: "none", width: "0", height: "0" },
					oncreate: (vnode) => {
						this.highlightColorInputEl = vnode.dom as HTMLInputElement
					},
					oninput: (e: Event) => {
						const val = (e.target as HTMLInputElement).value
						this.editor?.chain().focus().toggleHighlight({ color: val }).run()
					},
				}),
			],
		)
	}

	private renderToolbar(ed: Editor | null, currentHeading: string, inTable: boolean): Children {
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
					m(
						"select",
						{
							value: currentHeading,
							title: "Block style",
							disabled: ed == null,
							onchange: (e: Event) => {
								if (ed == null) return
								const val = (e.target as HTMLSelectElement).value
								if (val === "0") {
									ed.chain().focus().setParagraph().run()
								} else {
									const level = Number(val) as 1 | 2 | 3
									ed.chain().focus().toggleHeading({ level }).run()
								}
							},
							style: {
								height: "32px",
								padding: "0 8px",
								borderRadius: "6px",
								border: `1px solid ${theme.outline_variant}`,
								background: theme.surface_container,
								color: theme.on_surface,
								fontSize: "13px",
								marginRight: "4px",
							},
						},
						[
							m("option", { value: "0" }, "Paragraph"),
							m("option", { value: "1" }, "Heading 1"),
							m("option", { value: "2" }, "Heading 2"),
							m("option", { value: "3" }, "Heading 3"),
						],
					),
					this.iconBtn(Icons.Bold, "Bold", ed?.isActive("bold") ?? false, () => ed?.chain().focus().toggleBold().run()),
					this.iconBtn(Icons.Italic, "Italic", ed?.isActive("italic") ?? false, () => ed?.chain().focus().toggleItalic().run()),
					this.iconBtn(Icons.Underline, "Underline", ed?.isActive("underline") ?? false, () => ed?.chain().focus().toggleUnderline().run()),
					this.textBtn("S", "Strikethrough", ed?.isActive("strike") ?? false, () => ed?.chain().focus().toggleStrike().run(), {
						textDecoration: "line-through",
					}),
					this.divider(),
					this.iconBtn(Icons.TextColor, "Text color", false, () => this.textColorInputEl?.click()),
					this.textBtn("HL", "Highlight color", ed?.isActive("highlight") ?? false, () => this.highlightColorInputEl?.click(), {
						fontSize: "11px",
						fontWeight: "700",
					}),
					this.divider(),
					this.iconBtn(Icons.TextAlignLeft, "Align left", ed?.isActive({ textAlign: "left" }) ?? false, () =>
						ed?.chain().focus().setTextAlign("left").run(),
					),
					this.iconBtn(Icons.TextAlignCenter, "Align center", ed?.isActive({ textAlign: "center" }) ?? false, () =>
						ed?.chain().focus().setTextAlign("center").run(),
					),
					this.iconBtn(Icons.TextAlignRight, "Align right", ed?.isActive({ textAlign: "right" }) ?? false, () =>
						ed?.chain().focus().setTextAlign("right").run(),
					),
					this.iconBtn(Icons.TextAlignJustify, "Justify", ed?.isActive({ textAlign: "justify" }) ?? false, () =>
						ed?.chain().focus().setTextAlign("justify").run(),
					),
					this.divider(),
					this.iconBtn(Icons.UnorderedList, "Bullet list", ed?.isActive("bulletList") ?? false, () => ed?.chain().focus().toggleBulletList().run()),
					this.iconBtn(Icons.OrderedList, "Numbered list", ed?.isActive("orderedList") ?? false, () => ed?.chain().focus().toggleOrderedList().run()),
					this.iconBtn(Icons.CheckboxChecked, "Checklist", ed?.isActive("taskList") ?? false, () => ed?.chain().focus().toggleTaskList().run()),
					this.divider(),
					this.iconBtn(Icons.GridOutline, "Insert table (3×3)", inTable, () =>
						ed?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
					),
					inTable ? this.textBtn("+R", "Add row below", false, () => ed?.chain().focus().addRowAfter().run(), { fontSize: "11px" }) : null,
					inTable ? this.textBtn("+C", "Add column after", false, () => ed?.chain().focus().addColumnAfter().run(), { fontSize: "11px" }) : null,
					inTable ? this.iconBtn(Icons.TrashOutline, "Delete table", false, () => ed?.chain().focus().deleteTable().run()) : null,
					this.iconBtn(Icons.Chainlink, "Insert link", ed?.isActive("link") ?? false, () => this.promptInsertLink()),
					this.iconBtn(Icons.PictureOutline, "Insert image", false, () => this.imageInputEl?.click()),
					this.divider(),
					this.iconBtn(Icons.ArrowBackFilled, "Undo", false, () => ed?.chain().focus().undo().run(), !(ed?.can().undo() ?? false)),
					this.iconBtn(Icons.ArrowForwardFilled, "Redo", false, () => ed?.chain().focus().redo().run(), !(ed?.can().redo() ?? false)),
				]),
				m(
					"div",
					{
						style: {
							fontSize: "12px",
							color: theme.on_surface_variant,
							whiteSpace: "nowrap",
							paddingLeft: "8px",
						},
					},
					`${this.wordCount} ${this.wordCount === 1 ? "word" : "words"}`,
				),
			],
		)
	}

	private renderComplexDocxBanner(attrs: DriveEditorMountProps): Children {
		return m(
			"div",
			{
				style: {
					flexShrink: "0",
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					gap: "12px",
					padding: "8px 16px",
					background: theme.warning_container,
					color: theme.on_warning_container,
					borderBottom: `1px solid ${theme.outline_variant}`,
					fontSize: "13px",
				},
			},
			[
				m(
					"span",
					"This Word document contains complex layout elements (e.g. headers, footers, or text boxes). Saving directly may simplify those elements; consider Save as Copy.",
				),
				m("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexShrink: "0" } }, [
					m(
						"button",
						{
							type: "button",
							onclick: () => {
								attrs.onSaveAsCopy()
							},
							style: {
								height: "28px",
								padding: "0 10px",
								borderRadius: "6px",
								border: `1px solid ${theme.outline}`,
								background: theme.surface,
								color: theme.on_surface,
								cursor: "pointer",
								fontSize: "12px",
								fontWeight: "600",
							},
						},
						"Save as Copy",
					),
					m(
						"button",
						{
							type: "button",
							title: "Dismiss",
							onclick: () => {
								this.bannerDismissed = true
							},
							style: {
								width: "28px",
								height: "28px",
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								borderRadius: "6px",
								border: "none",
								background: "transparent",
								color: theme.on_warning_container,
								cursor: "pointer",
							},
						},
						m(Icon, { icon: Icons.X, size: IconSize.PX20, style: { fill: theme.on_warning_container } }),
					),
				]),
			],
		)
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

	private textBtn(label: string, title: string, active: boolean, onclick: () => void, extraStyle: Record<string, string> = {}): Children {
		return m(
			"button",
			{
				type: "button",
				title,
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
					fontSize: "13px",
					fontWeight: "600",
					cursor: "pointer",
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

	private async promptInsertLink(): Promise<void> {
		const ed = this.editor
		if (ed == null) return
		const previousHref = (ed.getAttributes("link").href as string | undefined) ?? "https://"
		let result: string
		try {
			result = await Dialog.showTextInputDialog({
				title: lang.makeTranslation("insertLink_title", "Insert Link"),
				label: lang.makeTranslation("insertLink_label", "URL (https:// or mailto:)"),
				defaultValue: previousHref,
				inputValidator: (value) => {
					const trimmed = value.trim()
					if (trimmed === "") return null
					if (!/^(?:https?:|mailto:)/i.test(trimmed)) {
						return "invalidInputFormat_msg"
					}
					return null
				},
			})
		} catch (e) {
			if (e instanceof CancelledError) {
				return
			}
			throw e
		}
		const clean = result.trim()
		if (clean === "") {
			ed.chain().focus().unsetLink().run()
		} else {
			ed.chain().focus().extendMarkRange("link").setLink({ href: clean }).run()
		}
	}

	private handleImageSelected(e: Event): void {
		const input = e.target as HTMLInputElement
		const file = input.files?.[0]
		input.value = ""
		if (file == null || this.editor == null) return
		const reader = new FileReader()
		reader.onload = () => {
			if (typeof reader.result === "string" && reader.result.startsWith("data:image/")) {
				this.editor?.chain().focus().setImage({ src: reader.result, alt: file.name }).run()
			}
		}
		reader.readAsDataURL(file)
	}
}
