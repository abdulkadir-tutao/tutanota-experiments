import { Editor, Extension } from "@tiptap/core"
import { Plugin, PluginKey } from "@tiptap/pm/state"

export interface SlashCommandItem {
	id: string
	title: string
	subtitle: string
	badge: string
	keywords: string[]
	run: (editor: Editor, range: { from: number; to: number }) => void
}

export const SLASH_COMMANDS: SlashCommandItem[] = [
	{
		id: "h1",
		title: "Heading 1",
		subtitle: "Large section heading",
		badge: "H1",
		keywords: ["h1", "heading", "title"],
		run: (editor, range) => {
			editor.chain().focus().deleteRange(range).setHeading({ level: 1 }).run()
		},
	},
	{
		id: "h2",
		title: "Heading 2",
		subtitle: "Medium section heading",
		badge: "H2",
		keywords: ["h2", "heading", "subtitle"],
		run: (editor, range) => {
			editor.chain().focus().deleteRange(range).setHeading({ level: 2 }).run()
		},
	},
	{
		id: "h3",
		title: "Heading 3",
		subtitle: "Small section heading",
		badge: "H3",
		keywords: ["h3", "heading"],
		run: (editor, range) => {
			editor.chain().focus().deleteRange(range).setHeading({ level: 3 }).run()
		},
	},
	{
		id: "bullet",
		title: "Bulleted List",
		subtitle: "Create a simple bulleted list",
		badge: "•",
		keywords: ["ul", "bullet", "list"],
		run: (editor, range) => {
			editor.chain().focus().deleteRange(range).toggleBulletList().run()
		},
	},
	{
		id: "ordered",
		title: "Numbered List",
		subtitle: "Create an ordered list",
		badge: "1.",
		keywords: ["ol", "number", "ordered", "list"],
		run: (editor, range) => {
			editor.chain().focus().deleteRange(range).toggleOrderedList().run()
		},
	},
	{
		id: "task",
		title: "Checklist",
		subtitle: "Track tasks with interactive checkboxes",
		badge: "☑",
		keywords: ["todo", "task", "check", "checklist"],
		run: (editor, range) => {
			editor.chain().focus().deleteRange(range).toggleTaskList().run()
		},
	},
	{
		id: "code",
		title: "Code Block",
		subtitle: "Fenced code snippet with language selector",
		badge: "</>",
		keywords: ["code", "fence", "snippet"],
		run: (editor, range) => {
			editor.chain().focus().deleteRange(range).toggleCodeBlock().run()
		},
	},
	{
		id: "quote",
		title: "Quote",
		subtitle: "Capture a quotation or excerpt",
		badge: "❝",
		keywords: ["quote", "blockquote"],
		run: (editor, range) => {
			editor.chain().focus().deleteRange(range).toggleBlockquote().run()
		},
	},
	{
		id: "callout",
		title: "Callout",
		subtitle: "Highlighted Note / Tip / Warning box",
		badge: "!",
		keywords: ["callout", "note", "tip", "warning", "admonition"],
		run: (editor, range) => {
			editor.chain().focus().deleteRange(range).setCallout("note").run()
		},
	},
	{
		id: "table",
		title: "Table",
		subtitle: "Insert a 3×3 Markdown table",
		badge: "⊞",
		keywords: ["table", "grid"],
		run: (editor, range) => {
			editor.chain().focus().deleteRange(range).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
		},
	},
	{
		id: "divider",
		title: "Divider",
		subtitle: "Visually separate sections",
		badge: "—",
		keywords: ["divider", "hr", "line", "separator"],
		run: (editor, range) => {
			editor.chain().focus().deleteRange(range).setHorizontalRule().run()
		},
	},
]

interface SlashMenuState {
	active: boolean
	query: string
	from: number
	to: number
	selectedIndex: number
}

const SLASH_PLUGIN_KEY = new PluginKey("notesSlashCommand")

export function createSlashCommandExtension() {
	let menuEl: HTMLElement | null = null
	let state: SlashMenuState = { active: false, query: "", from: 0, to: 0, selectedIndex: 0 }
	let currentEditor: Editor | null = null

	const getFilteredItems = (query: string): SlashCommandItem[] => {
		const q = query.trim().toLowerCase()
		if (!q) return SLASH_COMMANDS
		return SLASH_COMMANDS.filter((item) => item.title.toLowerCase().includes(q) || item.keywords.some((k) => k.includes(q)))
	}

	const hideMenu = () => {
		state.active = false
		if (menuEl != null) {
			menuEl.style.display = "none"
		}
	}

	const executeItem = (item: SlashCommandItem) => {
		if (currentEditor == null) return
		const range = { from: state.from, to: state.to }
		hideMenu()
		item.run(currentEditor, range)
	}

	const renderMenu = (editor: Editor) => {
		if (typeof document === "undefined") return
		if (menuEl == null) {
			menuEl = document.createElement("div")
			menuEl.className = "notes-slash-menu"
			menuEl.style.display = "none"
			document.body.appendChild(menuEl)
		}

		const items = getFilteredItems(state.query)
		if (items.length === 0) {
			hideMenu()
			return
		}

		if (state.selectedIndex >= items.length) {
			state.selectedIndex = 0
		}

		menuEl.innerHTML = ""
		for (let idx = 0; idx < items.length; idx++) {
			const item = items[idx]
			const row = document.createElement("button")
			row.type = "button"
			row.className = `notes-slash-item${idx === state.selectedIndex ? " active" : ""}`
			row.addEventListener("mousedown", (e) => {
				e.preventDefault()
				executeItem(item)
			})

			const badge = document.createElement("span")
			badge.className = "notes-slash-badge"
			badge.textContent = item.badge

			const textWrap = document.createElement("span")
			textWrap.className = "notes-slash-text"

			const title = document.createElement("span")
			title.className = "notes-slash-title"
			title.textContent = item.title

			const sub = document.createElement("span")
			sub.className = "notes-slash-sub"
			sub.textContent = item.subtitle

			textWrap.appendChild(title)
			textWrap.appendChild(sub)
			row.appendChild(badge)
			row.appendChild(textWrap)
			menuEl!.appendChild(row)
		}

		try {
			const coords = editor.view.coordsAtPos(state.to)
			menuEl.style.display = "block"
			const popRect = menuEl.getBoundingClientRect()
			const vw = window.innerWidth
			const vh = window.innerHeight
			let left = coords.left
			if (left + popRect.width > vw - 12) {
				left = Math.max(12, vw - popRect.width - 12)
			}
			let top = coords.bottom + 6
			if (top + popRect.height > vh - 12) {
				top = Math.max(12, coords.top - popRect.height - 6)
			}
			menuEl.style.left = `${Math.round(left)}px`
			menuEl.style.top = `${Math.round(top)}px`
		} catch {
			hideMenu()
		}
	}

	const evaluateSlashTrigger = (editor: Editor) => {
		const { selection } = editor.state
		if (!selection.empty) {
			hideMenu()
			return
		}
		const { $from } = selection
		if ($from.parent.type.name === "codeBlock") {
			hideMenu()
			return
		}

		const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc")
		const match = /(?:^|\s)\/([a-zA-Z0-9-]*)$/.exec(textBefore)
		if (!match) {
			hideMenu()
			return
		}

		const slashOffsetInParent = match.index + (match[0].startsWith("/") ? 0 : 1)
		const blockStart = $from.start()
		state = {
			active: true,
			query: match[1] ?? "",
			from: blockStart + slashOffsetInParent,
			to: $from.pos,
			selectedIndex: state.active ? state.selectedIndex : 0,
		}
		renderMenu(editor)
	}

	return Extension.create({
		name: "slashCommands",

		onCreate() {
			currentEditor = this.editor
		},

		onSelectionUpdate() {
			evaluateSlashTrigger(this.editor)
		},

		onUpdate() {
			evaluateSlashTrigger(this.editor)
		},

		onBlur() {
			setTimeout(() => hideMenu(), 120)
		},

		onDestroy() {
			hideMenu()
			if (menuEl != null) {
				menuEl.remove()
				menuEl = null
			}
			currentEditor = null
		},

		addProseMirrorPlugins() {
			return [
				new Plugin({
					key: SLASH_PLUGIN_KEY,
					props: {
						handleKeyDown: (_view, event) => {
							if (!state.active) return false
							const items = getFilteredItems(state.query)
							if (items.length === 0) return false

							if (event.key === "ArrowDown") {
								event.preventDefault()
								state.selectedIndex = (state.selectedIndex + 1) % items.length
								if (currentEditor) renderMenu(currentEditor)
								return true
							}
							if (event.key === "ArrowUp") {
								event.preventDefault()
								state.selectedIndex = (state.selectedIndex - 1 + items.length) % items.length
								if (currentEditor) renderMenu(currentEditor)
								return true
							}
							if (event.key === "Enter") {
								event.preventDefault()
								const chosen = items[state.selectedIndex] ?? items[0]
								if (chosen) executeItem(chosen)
								return true
							}
							if (event.key === "Escape") {
								event.preventDefault()
								hideMenu()
								return true
							}
							return false
						},
					},
				}),
			]
		},
	})
}
