import { Editor } from "@tiptap/core"
import { sanitizeLinkUrl } from "../../../common/gui/preview/MarkdownParser.js"

export interface BubbleAiSparkleOptions {
	onRewrite?: (selectedText: string) => Promise<string | null>
	onSummarize?: (selectedText: string) => Promise<string | null>
}

/**
 * Compact floating selection toolbar (Bold, Italic, Strike, Code, Highlight, Link, optional AI Sparkle).
 * Keeps the writing canvas clean while typing and cleans up DOM nodes/listeners on destroy().
 */
export class SelectionBubbleMenu {
	private el: HTMLElement | null = null
	private linkMode: boolean = false
	private linkInput: HTMLInputElement | null = null
	private destroyed: boolean = false

	constructor(
		private readonly editor: Editor,
		private readonly aiSparkle?: BubbleAiSparkleOptions,
	) {
		this.bindEvents()
	}

	private bindEvents(): void {
		this.editor.on("selectionUpdate", this.update)
		this.editor.on("transaction", this.update)
		this.editor.on("blur", this.onBlur)
	}

	private readonly onBlur = (): void => {
		setTimeout(() => {
			if (this.destroyed) return
			if (this.el != null && this.el.contains(document.activeElement)) return
			this.hide()
		}, 120)
	}

	private readonly update = (): void => {
		if (this.destroyed || typeof document === "undefined") return
		const { selection } = this.editor.state
		if (selection.empty || this.editor.isActive("codeBlock")) {
			this.linkMode = false
			this.hide()
			return
		}

		const selectedText = this.editor.state.doc.textBetween(selection.from, selection.to, " ")
		if (!selectedText.trim()) {
			this.hide()
			return
		}

		this.ensureElement()
		this.renderButtons()
		this.positionAboveSelection(selection.from, selection.to)
	}

	private ensureElement(): void {
		if (this.el != null) return
		this.el = document.createElement("div")
		this.el.className = "notes-bubble-menu"
		this.el.style.display = "none"
		this.el.addEventListener("mousedown", (e) => {
			if ((e.target as HTMLElement).tagName !== "INPUT") {
				e.preventDefault()
			}
		})
		document.body.appendChild(this.el)
	}

	private renderButtons(): void {
		if (this.el == null) return
		this.el.innerHTML = ""

		if (this.linkMode) {
			const input = document.createElement("input")
			input.type = "url"
			input.className = "notes-bubble-link-input"
			input.placeholder = "https://..."
			input.value = String(this.editor.getAttributes("link").href ?? "")
			input.addEventListener("keydown", (e) => {
				if (e.key?.toLowerCase() !== "f1") {
					e.stopPropagation()
				}
				if (e.key === "Enter") {
					e.preventDefault()
					const safe = sanitizeLinkUrl(input.value)
					if (safe) {
						this.editor.chain().focus().extendMarkRange("link").setLink({ href: safe }).run()
					} else if (input.value.trim() === "") {
						this.editor.chain().focus().extendMarkRange("link").unsetLink().run()
					}
					this.linkMode = false
					this.update()
				} else if (e.key === "Escape") {
					e.preventDefault()
					this.linkMode = false
					this.editor.commands.focus()
				}
			})
			this.linkInput = input

			const applyBtn = document.createElement("button")
			applyBtn.type = "button"
			applyBtn.className = "notes-bubble-btn active"
			applyBtn.textContent = "Apply"
			applyBtn.addEventListener("click", () => {
				const safe = sanitizeLinkUrl(input.value)
				if (safe) {
					this.editor.chain().focus().extendMarkRange("link").setLink({ href: safe }).run()
				} else if (input.value.trim() === "") {
					this.editor.chain().focus().extendMarkRange("link").unsetLink().run()
				}
				this.linkMode = false
				this.update()
			})

			const cancelBtn = document.createElement("button")
			cancelBtn.type = "button"
			cancelBtn.className = "notes-bubble-btn"
			cancelBtn.textContent = "×"
			cancelBtn.addEventListener("click", () => {
				this.linkMode = false
				this.update()
			})

			this.el.appendChild(input)
			this.el.appendChild(applyBtn)
			this.el.appendChild(cancelBtn)
			setTimeout(() => this.linkInput?.focus(), 0)
			return
		}

		const actions: Array<{ label: string; title: string; active: boolean; click: () => void }> = [
			{
				label: "B",
				title: "Bold (Ctrl+B)",
				active: this.editor.isActive("bold"),
				click: () => this.editor.chain().focus().toggleBold().run(),
			},
			{
				label: "I",
				title: "Italic (Ctrl+I)",
				active: this.editor.isActive("italic"),
				click: () => this.editor.chain().focus().toggleItalic().run(),
			},
			{
				label: "S",
				title: "Strikethrough",
				active: this.editor.isActive("strike"),
				click: () => this.editor.chain().focus().toggleStrike().run(),
			},
			{
				label: "<>",
				title: "Inline Code",
				active: this.editor.isActive("code"),
				click: () => this.editor.chain().focus().toggleCode().run(),
			},
			{
				label: "HL",
				title: "Highlight",
				active: this.editor.isActive("highlight"),
				click: () => this.editor.chain().focus().toggleHighlight().run(),
			},
			{
				label: "Link",
				title: "Link",
				active: this.editor.isActive("link"),
				click: () => {
					if (this.editor.isActive("link")) {
						this.editor.chain().focus().unsetLink().run()
					} else {
						this.linkMode = true
						this.renderButtons()
					}
				},
			},
		]

		for (const action of actions) {
			const btn = document.createElement("button")
			btn.type = "button"
			btn.className = `notes-bubble-btn${action.active ? " active" : ""}`
			btn.title = action.title
			btn.textContent = action.label
			btn.addEventListener("click", action.click)
			this.el.appendChild(btn)
		}

		if (this.aiSparkle?.onRewrite || this.aiSparkle?.onSummarize) {
			const sparkleBtn = document.createElement("button")
			sparkleBtn.type = "button"
			sparkleBtn.className = "notes-bubble-btn notes-bubble-sparkle"
			sparkleBtn.title = "AI Sparkle"
			sparkleBtn.textContent = "✦ AI"
			sparkleBtn.addEventListener("click", async () => {
				const { from, to } = this.editor.state.selection
				const text = this.editor.state.doc.textBetween(from, to, "\n")
				const handler = this.aiSparkle?.onRewrite ?? this.aiSparkle?.onSummarize
				if (!handler || !text.trim()) return
				const replacement = await handler(text)
				if (replacement != null && !this.destroyed) {
					this.editor.chain().focus().insertContentAt({ from, to }, replacement).run()
				}
			})
			this.el.appendChild(sparkleBtn)
		}
	}

	private positionAboveSelection(from: number, to: number): void {
		if (this.el == null) return
		try {
			const start = this.editor.view.coordsAtPos(from)
			const end = this.editor.view.coordsAtPos(to)
			this.el.style.display = "flex"
			const rect = this.el.getBoundingClientRect()
			const centerX = (start.left + end.right) / 2
			let left = centerX - rect.width / 2
			left = Math.max(12, Math.min(window.innerWidth - rect.width - 12, left))
			let top = Math.min(start.top, end.top) - rect.height - 10
			if (top < 12) {
				top = Math.max(start.bottom, end.bottom) + 10
			}
			this.el.style.left = `${Math.round(left)}px`
			this.el.style.top = `${Math.round(top)}px`
		} catch {
			this.hide()
		}
	}

	hide(): void {
		if (this.el != null) {
			this.el.style.display = "none"
		}
	}

	destroy(): void {
		this.destroyed = true
		this.editor.off("selectionUpdate", this.update)
		this.editor.off("transaction", this.update)
		this.editor.off("blur", this.onBlur)
		if (this.el != null) {
			this.el.remove()
			this.el = null
		}
	}
}
