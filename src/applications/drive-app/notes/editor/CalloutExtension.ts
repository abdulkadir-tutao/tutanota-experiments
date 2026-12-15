import { mergeAttributes, Node, wrappingInputRule } from "@tiptap/core"
import { CalloutVariant } from "../NoteMarkdownCodec.js"

const CALLOUT_LABELS: Record<CalloutVariant, string> = {
	note: "NOTE",
	tip: "TIP",
	warning: "WARNING",
}

const CALLOUT_ORDER: CalloutVariant[] = ["note", "tip", "warning"]

declare module "@tiptap/core" {
	interface Commands<ReturnType> {
		callout: {
			setCallout: (variant?: CalloutVariant) => ReturnType
			toggleCallout: (variant?: CalloutVariant) => ReturnType
		}
	}
}

export const CalloutExtension = Node.create({
	name: "callout",
	group: "block",
	content: "block+",
	defining: true,

	addAttributes() {
		return {
			variant: {
				default: "note" satisfies CalloutVariant,
				parseHTML: (element: HTMLElement) => {
					const attr = element.getAttribute("data-callout-type")
					return attr === "tip" || attr === "warning" ? attr : "note"
				},
				renderHTML: (attributes: { variant?: string }) => ({
					"data-callout-type": attributes.variant ?? "note",
				}),
			},
		}
	},

	parseHTML() {
		return [{ tag: "div[data-callout-type]" }]
	},

	renderHTML({ HTMLAttributes }) {
		const variant = (HTMLAttributes["data-callout-type"] ?? "note") as CalloutVariant
		return [
			"div",
			mergeAttributes(HTMLAttributes, {
				class: `notes-callout notes-callout-${variant}`,
			}),
			0,
		]
	},

	addNodeView() {
		return ({ node, getPos, editor }) => {
			let currentVariant = (node.attrs.variant as CalloutVariant) || "note"

			const dom = document.createElement("div")
			dom.className = `notes-callout notes-callout-${currentVariant}`
			dom.setAttribute("data-callout-type", currentVariant)

			const header = document.createElement("div")
			header.className = "notes-callout-header"
			header.contentEditable = "false"

			const badge = document.createElement("button")
			badge.type = "button"
			badge.className = "notes-callout-badge"
			badge.textContent = CALLOUT_LABELS[currentVariant] ?? "NOTE"
			badge.title = "Click to cycle callout type"
			badge.addEventListener("click", (e) => {
				e.preventDefault()
				e.stopPropagation()
				if (typeof getPos !== "function") return
				const pos = getPos()
				if (pos == null) return
				const nextVariant = CALLOUT_ORDER[(CALLOUT_ORDER.indexOf(currentVariant) + 1) % CALLOUT_ORDER.length]
				editor
					.chain()
					.focus()
					.command(({ tr }) => {
						tr.setNodeMarkup(pos, undefined, { ...node.attrs, variant: nextVariant })
						return true
					})
					.run()
			})

			header.appendChild(badge)

			const contentDOM = document.createElement("div")
			contentDOM.className = "notes-callout-body"

			dom.appendChild(header)
			dom.appendChild(contentDOM)

			return {
				dom,
				contentDOM,
				update(updatedNode) {
					if (updatedNode.type.name !== "callout") return false
					currentVariant = (updatedNode.attrs.variant as CalloutVariant) || "note"
					dom.className = `notes-callout notes-callout-${currentVariant}`
					dom.setAttribute("data-callout-type", currentVariant)
					badge.textContent = CALLOUT_LABELS[currentVariant] ?? "NOTE"
					return true
				},
			}
		}
	},

	addCommands() {
		return {
			setCallout:
				(variant: CalloutVariant = "note") =>
				({ commands }) => {
					return commands.wrapIn(this.name, { variant })
				},
			toggleCallout:
				(variant: CalloutVariant = "note") =>
				({ commands }) => {
					return commands.toggleWrap(this.name, { variant })
				},
		}
	},

	addInputRules() {
		return [
			wrappingInputRule({
				find: /^>\s*\[!(NOTE|TIP|WARNING)\]\s$/i,
				type: this.type,
				getAttributes: (match) => ({
					variant: (match[1] ?? "note").toLowerCase() as CalloutVariant,
				}),
			}),
		]
	},
})
