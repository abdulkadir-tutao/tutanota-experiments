import m, { Children, Component, Vnode, VnodeDOM } from "mithril"
import { Editor } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import { TaskList } from "@tiptap/extension-task-list"
import { TaskItem } from "@tiptap/extension-task-item"
import { Table } from "@tiptap/extension-table"
import { TableRow } from "@tiptap/extension-table-row"
import { TableCell } from "@tiptap/extension-table-cell"
import { TableHeader } from "@tiptap/extension-table-header"
import { Highlight } from "@tiptap/extension-highlight"
import { Placeholder } from "@tiptap/extension-placeholder"
import { Icon, IconSize } from "../../../../ui/base/Icon.js"
import { Icons } from "../../../../ui/base/icons/Icons.js"
import { Styles } from "../../../../ui/styles.js"
import { theme } from "../../../../ui/theme.js"
import { NoteEditorMode, NoteRecord, NotesViewModel } from "../NotesViewModel.js"
import { markdownToEditorHtml, prosemirrorJsonToMarkdown, ProseMirrorJsonNode } from "../NoteMarkdownCodec.js"
import { CalloutExtension } from "./CalloutExtension.js"
import { InteractiveCodeBlock } from "./CodeBlockNodeView.js"
import { createSlashCommandExtension } from "./SlashCommandExtension.js"
import { BubbleAiSparkleOptions, SelectionBubbleMenu } from "./SelectionBubbleMenu.js"
import { createSmartKeyboardExtension } from "./SmartKeyboardExtension.js"
import { NotesMobileToolbar } from "./NotesMobileToolbar.js"

function stopEditorKeyPropagation(e: KeyboardEvent): void {
	const key = e.key?.toLowerCase()
	if (key === "f1") return
	if ((e.ctrlKey || e.metaKey) && e.shiftKey && (key === "k" || key === "l")) return
	e.stopPropagation()
}

export interface NoteEditorCanvasAttrs {
	viewModel: NotesViewModel
	aiSparkle?: BubbleAiSparkleOptions
	onShowMobileSidebar?: () => void
}

interface TipTapMountHostAttrs {
	onMount: (dom: HTMLElement) => void
	onUnmount: () => void
}

/**
 * Isolated, permanently childless host component for ProseMirror / TipTap.
 * Returning false from onbeforeupdate prevents Mithril from diffing or mutating
 * DOM nodes owned by the third-party editor instance.
 */
class TipTapMountHost implements Component<TipTapMountHostAttrs> {
	oncreate(vnode: VnodeDOM<TipTapMountHostAttrs>): void {
		vnode.attrs.onMount(vnode.dom as HTMLElement)
	}

	onbeforeupdate(): boolean {
		return false
	}

	onremove(vnode: VnodeDOM<TipTapMountHostAttrs>): void {
		vnode.attrs.onUnmount()
	}

	view(): Children {
		return m(".notes-tiptap-host", {
			onkeydown: stopEditorKeyPropagation,
		})
	}
}

export class NoteEditorCanvas implements Component<NoteEditorCanvasAttrs> {
	private editor: Editor | null = null
	private bubbleMenu: SelectionBubbleMenu | null = null
	private editorHostDom: HTMLElement | null = null
	private scrollDom: HTMLElement | null = null
	private lastSyncedNoteKey: string | null = null
	private lastSyncVersion: number = -1
	private lastMode: NoteEditorMode = "live"
	private suppressEditorUpdate: boolean = false
	private editorInitError: string | null = null

	private addingTag: boolean = false
	private newTagDraft: string = ""
	private outlineOpen: boolean = false
	private inTable: boolean = false

	onupdate({ attrs: { viewModel } }: Vnode<NoteEditorCanvasAttrs>): void {
		const note = viewModel.activeNote
		if (
			note != null &&
			!note.loading &&
			note.loadError == null &&
			viewModel.editorMode === "live" &&
			this.editor != null &&
			(this.lastSyncedNoteKey !== note.key || this.lastSyncVersion !== viewModel.editorSyncVersion || this.lastMode !== viewModel.editorMode)
		) {
			this.syncEditorFromNote(note, viewModel)
		}
		this.lastMode = viewModel.editorMode
	}

	onremove() {
		this.destroyEditor()
	}

	private destroyEditor(): void {
		this.bubbleMenu?.destroy()
		this.bubbleMenu = null
		this.editor?.destroy()
		this.editor = null
		this.editorHostDom = null
	}

	private mountTipTap(hostDom: HTMLElement, viewModel: NotesViewModel, aiSparkle?: BubbleAiSparkleOptions): void {
		this.destroyEditor()
		this.editorHostDom = hostDom
		this.editorInitError = null
		const note = viewModel.activeNote
		const initialHtml = note ? markdownToEditorHtml(note.body) : "<p></p>"

		try {
			const editor = new Editor({
				element: hostDom,
				content: initialHtml,
				extensions: [
					StarterKit.configure({
						codeBlock: false,
						link: {
							openOnClick: false,
							autolink: true,
							linkOnPaste: true,
							HTMLAttributes: {
								rel: "noopener noreferrer",
								target: "_blank",
							},
						},
					}),
					InteractiveCodeBlock.configure({
						enableTabIndentation: true,
						tabSize: 2,
					}),
					TaskList,
					TaskItem.configure({
						nested: true,
					}),
					Table.configure({
						resizable: false,
					}),
					TableRow,
					TableHeader,
					TableCell,
					Highlight,
					CalloutExtension,
					Placeholder.configure({
						placeholder: "Start writing, or type '/' for commands...",
					}),
					createSlashCommandExtension(),
					createSmartKeyboardExtension(() => {
						void viewModel.flushSaveNow()
					}),
				],
				onUpdate: ({ editor: ed }) => {
					if (this.suppressEditorUpdate) return
					const json = ed.getJSON() as ProseMirrorJsonNode
					const md = prosemirrorJsonToMarkdown(json)
					viewModel.updateActiveNoteBody(md)
					this.inTable = ed.isActive("table")
					m.redraw()
				},
				onSelectionUpdate: ({ editor: ed }) => {
					const nextInTable = ed.isActive("table")
					if (nextInTable !== this.inTable) {
						this.inTable = nextInTable
						m.redraw()
					}
				},
			})

			this.editor = editor
			const isTouchPrimary = typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)").matches)
			if (Styles.get().isDesktopLayout() && !isTouchPrimary) {
				this.bubbleMenu = new SelectionBubbleMenu(editor, aiSparkle)
			}
			this.lastSyncedNoteKey = note?.key ?? null
			this.lastSyncVersion = viewModel.editorSyncVersion
			this.lastMode = viewModel.editorMode
		} catch (e) {
			this.editorInitError = e instanceof Error ? e.message : "Rich editor failed to initialize. Falling back to Source mode."
			this.destroyEditor()
			m.redraw()
		}
	}

	private syncEditorFromNote(note: NoteRecord, viewModel: NotesViewModel): void {
		if (this.editor == null) return
		this.suppressEditorUpdate = true
		try {
			const html = markdownToEditorHtml(note.body)
			this.editor.commands.setContent(html, { emitUpdate: false })
		} finally {
			this.suppressEditorUpdate = false
		}
		this.lastSyncedNoteKey = note.key
		this.lastSyncVersion = viewModel.editorSyncVersion
	}

	private scrollToHeading(headingIndex: number): void {
		this.outlineOpen = false
		if (this.editorHostDom == null) return
		const headings = this.editorHostDom.querySelectorAll("h1, h2, h3")
		const target = headings.item(headingIndex) as HTMLElement | null
		if (target != null) {
			target.scrollIntoView({ behavior: "smooth", block: "start" })
		}
	}

	view({ attrs: { viewModel, aiSparkle, onShowMobileSidebar } }: Vnode<NoteEditorCanvasAttrs>): Children {
		const note = viewModel.activeNote
		if (note == null) {
			return m(".notes-editor-empty", [
				m(Icon, { icon: Icons.Write, size: IconSize.PX40, style: { fill: theme.on_surface_variant } }),
				m(".h5.mt-12", "Select a note or press + New"),
				m(
					"button.notes-primary-btn.mt-16",
					{
						type: "button",
						disabled: viewModel.creatingNote,
						onclick: () => void viewModel.createNewNote(),
					},
					viewModel.creatingNote ? "Creating..." : "+ New Note",
				),
			])
		}

		const stats = viewModel.activeNoteStats
		const headings = viewModel.activeNoteHeadings
		const notebookLabel = note.folderPath.length > 0 ? ["Notes", ...note.folderPath].join(" / ") : "Notes"

		return m(".notes-editor-pane", [
			viewModel.conflictMessage
				? m(".notes-conflict-banner", [
						m("span", viewModel.conflictMessage),
						m(
							"button.notes-icon-chip",
							{
								type: "button",
								onclick: () => {
									viewModel.conflictMessage = null
								},
							},
							"Dismiss",
						),
					])
				: null,
			m(".notes-editor-topbar", [
				m(".notes-topbar-left", [
					onShowMobileSidebar
						? m(
								"button.notes-icon-btn",
								{
									type: "button",
									title: "Back to notes",
									onclick: onShowMobileSidebar,
								},
								m(Icon, { icon: Icons.ChevronLeft, size: IconSize.PX20, style: { fill: theme.on_surface } }),
							)
						: null,
					m("span.notes-breadcrumb-pill", notebookLabel),
					m("span.notes-save-status", this.renderSaveStatus(viewModel)),
				]),
				m(".notes-topbar-right", [
					m(
						"button.notes-icon-chip",
						{
							type: "button",
							class: note.pinned ? "active" : undefined,
							title: note.pinned ? "Unpin note" : "Pin note",
							onclick: () => viewModel.togglePinNote(note.file._id),
						},
						[
							m(Icon, {
								icon: note.pinned ? Icons.PinFilled : Icons.PinOutline,
								size: IconSize.PX20,
								style: { fill: note.pinned ? theme.primary : theme.on_surface_variant },
							}),
							m("span", note.pinned ? "Pinned" : "Pin"),
						],
					),
					m(".notes-outline-anchor", [
						m(
							"button.notes-icon-chip",
							{
								type: "button",
								class: this.outlineOpen ? "active" : undefined,
								title: "Table of Contents / Outline",
								onclick: () => {
									this.outlineOpen = !this.outlineOpen
								},
							},
							"Outline",
						),
						this.outlineOpen
							? m(".notes-outline-popover", [
									m(".notes-outline-header", "Table of Contents"),
									headings.length === 0
										? m(".notes-outline-empty", "Add H1–H3 headings to build an outline.")
										: headings.map((h) =>
												m(
													"button.notes-outline-item",
													{
														type: "button",
														style: { paddingLeft: `${8 + (h.level - 1) * 14}px` },
														onclick: () => this.scrollToHeading(h.index),
													},
													h.text,
												),
											),
								])
							: null,
					]),
					m(
						"button.notes-icon-chip",
						{
							type: "button",
							class: viewModel.focusMode ? "active" : undefined,
							title: viewModel.focusMode ? "Exit Focus Mode" : "Focus Mode",
							onclick: () => viewModel.toggleFocusMode(),
						},
						viewModel.focusMode ? "Exit Focus" : "Focus",
					),
					m(
						"button.notes-icon-chip",
						{
							type: "button",
							class: viewModel.autoSaveStatus === "dirty" || viewModel.autoSaveStatus === "saved_offline" ? "active" : undefined,
							title: "Save to Drive now (Ctrl+S)",
							onclick: () => void viewModel.flushSaveNow(),
						},
						"Save",
					),
				]),
			]),
			m(
				".notes-editor-scroll",
				{
					oncreate: (vnode: VnodeDOM) => {
						this.scrollDom = vnode.dom as HTMLElement
					},
				},
				m(".notes-canvas", [
					m("input.notes-title-input", {
						type: "text",
						value: note.title,
						placeholder: "Untitled Note",
						oninput: (e: InputEvent) => {
							viewModel.updateActiveNoteTitle((e.target as HTMLInputElement).value)
						},
						onkeydown: (e: KeyboardEvent) => {
							stopEditorKeyPropagation(e)
							if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
								e.preventDefault()
								void viewModel.flushSaveNow()
							}
						},
					}),
					m(".notes-meta-bar", [
						m(
							".notes-meta-tags",
							note.tags.map((tag) =>
								m("span.notes-tag-pill", [
									m("span", `#${tag}`),
									m(
										"button.notes-tag-remove",
										{
											type: "button",
											title: `Remove #${tag}`,
											onclick: () => viewModel.removeTagFromActiveNote(tag),
										},
										"×",
									),
								]),
							),
						),
						this.addingTag
							? m("input.notes-tag-input", {
									type: "text",
									placeholder: "tag name...",
									value: this.newTagDraft,
									oncreate: (vnode: VnodeDOM) => (vnode.dom as HTMLInputElement).focus(),
									oninput: (e: InputEvent) => {
										this.newTagDraft = (e.target as HTMLInputElement).value
									},
									onkeydown: (e: KeyboardEvent) => {
										stopEditorKeyPropagation(e)
										if (e.key === "Enter" || e.key === ",") {
											e.preventDefault()
											viewModel.addTagToActiveNote(this.newTagDraft)
											this.newTagDraft = ""
											this.addingTag = false
										} else if (e.key === "Escape") {
											this.newTagDraft = ""
											this.addingTag = false
										}
									},
									onblur: () => {
										if (this.newTagDraft.trim()) {
											viewModel.addTagToActiveNote(this.newTagDraft)
										}
										this.newTagDraft = ""
										this.addingTag = false
									},
								})
							: m(
									"button.notes-add-tag-btn",
									{
										type: "button",
										onclick: () => {
											this.addingTag = true
											this.newTagDraft = ""
										},
									},
									"+ Add tag",
								),
					]),
					viewModel.editorMode === "live" && this.inTable && this.editor != null
						? m(".notes-table-bar", [
								m("button.notes-icon-chip", { type: "button", onclick: () => this.editor?.chain().focus().addRowAfter().run() }, "+ Row"),
								m("button.notes-icon-chip", { type: "button", onclick: () => this.editor?.chain().focus().deleteRow().run() }, "- Row"),
								m("button.notes-icon-chip", { type: "button", onclick: () => this.editor?.chain().focus().addColumnAfter().run() }, "+ Col"),
								m("button.notes-icon-chip", { type: "button", onclick: () => this.editor?.chain().focus().deleteColumn().run() }, "- Col"),
								m(
									"button.notes-icon-chip",
									{ type: "button", onclick: () => this.editor?.chain().focus().deleteTable().run() },
									"Delete Table",
								),
							])
						: null,
					m(
						".notes-editor-body-slot",
						note.loading
							? m(".notes-loading-note", "Decrypting note...")
							: note.loadError != null
								? m(".notes-error-banner", [
										m("span", `Failed to decrypt note: ${note.loadError}`),
										m(
											"button.notes-icon-chip",
											{
												type: "button",
												onclick: () => void viewModel.retryLoadActiveNote(),
											},
											"Retry",
										),
									])
								: viewModel.editorMode === "source" || this.editorInitError != null
									? m(".notes-source-wrap", [
											this.editorInitError != null ? m(".notes-error-banner.mb-8", m("span", this.editorInitError)) : null,
											m("textarea.notes-source-editor", {
												value: note.body,
												placeholder: "Write Markdown source...",
												oninput: (e: InputEvent) => {
													viewModel.updateActiveNoteBody((e.target as HTMLTextAreaElement).value)
												},
												onkeydown: (e: KeyboardEvent) => {
													stopEditorKeyPropagation(e)
													if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
														e.preventDefault()
														void viewModel.flushSaveNow()
													}
												},
											}),
										])
									: m(TipTapMountHost, {
											onMount: (dom: HTMLElement) => this.mountTipTap(dom, viewModel, aiSparkle),
											onUnmount: () => this.destroyEditor(),
										}),
					),
				]),
			),
			m(".notes-editor-footer", [
				m(".notes-footer-stats", [
					m("span", `${stats.words} words`),
					m("span", "·"),
					m("span", `${stats.chars} chars`),
					m("span", "·"),
					m("span", stats.readingMinutes > 0 ? `${stats.readingMinutes} min read` : "0 min read"),
				]),
				Styles.get().isDesktopLayout()
					? m(
							"button.notes-mode-toggle",
							{
								type: "button",
								title: "Toggle Live Preview / Source Markdown",
								onclick: () => {
									const nextMode: NoteEditorMode = viewModel.editorMode === "live" ? "source" : "live"
									viewModel.setEditorMode(nextMode)
								},
							},
							viewModel.editorMode === "live" ? "</> Source" : "✦ Live",
						)
					: null,
			]),
			!Styles.get().isDesktopLayout() ? m(NotesMobileToolbar, { editor: this.editor, viewModel }) : null,
		])
	}

	private renderSaveStatus(viewModel: NotesViewModel): string {
		switch (viewModel.autoSaveStatus) {
			case "dirty":
				return "Unsaved draft"
			case "saved_offline":
				return "Saved offline"
			case "saving":
				return "Saving to Drive..."
			case "saved":
				return "Saved"
			case "conflict":
				return "Conflict copy saved"
			case "error":
				return "Save failed"
			default:
				return "Encrypted"
		}
	}
}
