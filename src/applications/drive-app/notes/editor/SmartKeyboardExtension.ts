import { Extension, InputRule } from "@tiptap/core"
import { Plugin, PluginKey } from "@tiptap/pm/state"

const AUTO_PAIR_MAP: Record<string, string> = {
	"(": ")",
	"[": "]",
	"{": "}",
	'"': '"',
	"`": "`",
}

const SMART_KEYBOARD_KEY = new PluginKey("notesSmartKeyboard")

export function createSmartKeyboardExtension(onImmediateSave: () => unknown) {
	return Extension.create({
		name: "notesSmartKeyboard",

		addKeyboardShortcuts() {
			return {
				"Mod-s": () => {
					onImmediateSave()
					return true
				},
				Tab: () => {
					if (this.editor.isActive("taskItem")) {
						return this.editor.commands.sinkListItem("taskItem")
					}
					if (this.editor.isActive("listItem")) {
						return this.editor.commands.sinkListItem("listItem")
					}
					if (this.editor.isActive("codeBlock")) {
						return this.editor.commands.insertContent("  ")
					}
					return false
				},
				"Shift-Tab": () => {
					if (this.editor.isActive("taskItem")) {
						return this.editor.commands.liftListItem("taskItem")
					}
					if (this.editor.isActive("listItem")) {
						return this.editor.commands.liftListItem("listItem")
					}
					return false
				},
			}
		},

		addInputRules() {
			return [
				new InputRule({
					find: /==([^=\n]+)==$/,
					handler: ({ state, range, match }) => {
						const inner = match[1]
						if (!inner) return null
						const highlightType = state.schema.marks.highlight
						if (highlightType == null) return null
						state.tr
							.delete(range.from, range.to)
							.insertText(inner, range.from)
							.addMark(range.from, range.from + inner.length, highlightType.create())
					},
				}),
			]
		},

		addProseMirrorPlugins() {
			return [
				new Plugin({
					key: SMART_KEYBOARD_KEY,
					props: {
						handleTextInput(view, from, to, text) {
							const closing = AUTO_PAIR_MAP[text]
							if (closing == null) return false

							// Do not auto-pair inside a code block triple-backtick sequence
							if (text === "`") {
								const before = view.state.doc.textBetween(Math.max(0, from - 2), from, "")
								if (before.endsWith("`")) {
									return false
								}
							}

							const selected = from !== to ? view.state.doc.textBetween(from, to) : ""
							const tr = view.state.tr.insertText(`${text}${selected}${closing}`, from, to)
							const cursorPos = from + 1 + selected.length
							tr.setSelection((view.state.selection.constructor as any).create(tr.doc, cursorPos))
							view.dispatch(tr)
							return true
						},
					},
				}),
			]
		},
	})
}
