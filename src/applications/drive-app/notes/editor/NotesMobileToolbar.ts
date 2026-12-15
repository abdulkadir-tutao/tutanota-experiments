import m, { Children, Component, Vnode } from "mithril"
import { Editor } from "@tiptap/core"
import { WindowFacadeSingleton } from "../../../common/misc/WindowFacade.js"
import { KeyboardSizeListener } from "../../../../ui/utils/WindowUtils.js"
import { NoteEditorMode, NotesViewModel } from "../NotesViewModel.js"

export interface NotesMobileToolbarAttrs {
	editor: Editor | null
	viewModel: NotesViewModel
}

export class NotesMobileToolbar implements Component<NotesMobileToolbarAttrs> {
	private nativeKeyboardSize: number = 0
	private viewportKeyboardInset: number = 0

	private readonly keyboardListener: KeyboardSizeListener = (size: number) => {
		this.nativeKeyboardSize = size
		m.redraw()
	}

	private readonly onViewportChange = () => {
		if (typeof window === "undefined" || window.visualViewport == null) return
		const vv = window.visualViewport
		const inset = Math.max(0, Math.round(window.innerHeight - (vv.height + vv.offsetTop)))
		if (inset !== this.viewportKeyboardInset) {
			this.viewportKeyboardInset = inset
			m.redraw()
		}
	}

	oncreate(): void {
		WindowFacadeSingleton.windowFacade.addKeyboardSizeListener(this.keyboardListener)
		if (typeof window !== "undefined" && window.visualViewport != null) {
			window.visualViewport.addEventListener("resize", this.onViewportChange)
			window.visualViewport.addEventListener("scroll", this.onViewportChange)
			this.onViewportChange()
		}
	}

	onremove(): void {
		WindowFacadeSingleton.windowFacade.removeKeyboardSizeListener(this.keyboardListener)
		if (typeof window !== "undefined" && window.visualViewport != null) {
			window.visualViewport.removeEventListener("resize", this.onViewportChange)
			window.visualViewport.removeEventListener("scroll", this.onViewportChange)
		}
	}

	private cycleHeading(editor: Editor): void {
		if (editor.isActive("heading", { level: 1 })) {
			editor.chain().focus().toggleHeading({ level: 2 }).run()
		} else if (editor.isActive("heading", { level: 2 })) {
			editor.chain().focus().toggleHeading({ level: 3 }).run()
		} else if (editor.isActive("heading", { level: 3 })) {
			editor.chain().focus().setParagraph().run()
		} else {
			editor.chain().focus().toggleHeading({ level: 1 }).run()
		}
	}

	private renderToolButton(label: string, title: string, active: boolean, disabled: boolean, onClick: () => void): Children {
		return m(
			"button.notes-mobile-tool-btn",
			{
				type: "button",
				title,
				"aria-label": title,
				class: active ? "active" : undefined,
				disabled,
				onmousedown: (e: MouseEvent) => {
					// Keep focus inside editor / keep soft keyboard open on touch devices
					e.preventDefault()
				},
				onclick: (e: MouseEvent) => {
					e.preventDefault()
					onClick()
				},
			},
			label,
		)
	}

	view({ attrs: { editor, viewModel } }: Vnode<NotesMobileToolbarAttrs>): Children {
		const isSource = viewModel.editorMode === "source"
		const keyboardBottom = Math.max(this.nativeKeyboardSize, this.viewportKeyboardInset)
		const ed = editor

		return m(
			".notes-mobile-toolbar",
			{
				style: {
					bottom: keyboardBottom > 0 ? `${keyboardBottom}px` : "0px",
				},
			},
			[
				m(".notes-mobile-toolbar-scroll", [
					!isSource && ed != null
						? [
								this.renderToolButton(
									ed.isActive("heading", { level: 1 })
										? "H1"
										: ed.isActive("heading", { level: 2 })
											? "H2"
											: ed.isActive("heading", { level: 3 })
												? "H3"
												: "H",
									"Heading",
									ed.isActive("heading"),
									false,
									() => this.cycleHeading(ed),
								),
								this.renderToolButton("B", "Bold", ed.isActive("bold"), false, () => ed.chain().focus().toggleBold().run()),
								this.renderToolButton("I", "Italic", ed.isActive("italic"), false, () => ed.chain().focus().toggleItalic().run()),
								this.renderToolButton("☑", "Checklist", ed.isActive("taskList"), false, () => ed.chain().focus().toggleTaskList().run()),
								this.renderToolButton("•", "Bullet List", ed.isActive("bulletList"), false, () => ed.chain().focus().toggleBulletList().run()),
								this.renderToolButton("` `", "Inline Code", ed.isActive("code"), false, () => ed.chain().focus().toggleCode().run()),
								this.renderToolButton("↶", "Undo", false, !ed.can().undo(), () => ed.chain().focus().undo().run()),
								this.renderToolButton("↷", "Redo", false, !ed.can().redo(), () => ed.chain().focus().redo().run()),
							]
						: null,
					m(
						"button.notes-mobile-tool-btn.notes-mobile-mode-btn",
						{
							type: "button",
							title: "Toggle Live / Source Markdown",
							onmousedown: (e: MouseEvent) => e.preventDefault(),
							onclick: () => {
								const nextMode: NoteEditorMode = isSource ? "live" : "source"
								viewModel.setEditorMode(nextMode)
							},
						},
						isSource ? "✦ Live" : "</>",
					),
				]),
			],
		)
	}
}
