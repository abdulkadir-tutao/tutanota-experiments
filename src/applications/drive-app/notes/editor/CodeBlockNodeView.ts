import { CodeBlock } from "@tiptap/extension-code-block"
import { copyToClipboard } from "../../../../ui/utils/ClipboardUtils.js"

const LANGUAGES = [
	{ value: "", label: "Plain text" },
	{ value: "typescript", label: "TypeScript" },
	{ value: "javascript", label: "JavaScript" },
	{ value: "python", label: "Python" },
	{ value: "rust", label: "Rust" },
	{ value: "go", label: "Go" },
	{ value: "json", label: "JSON" },
	{ value: "bash", label: "Bash / Shell" },
	{ value: "sql", label: "SQL" },
	{ value: "html", label: "HTML" },
	{ value: "css", label: "CSS" },
	{ value: "yaml", label: "YAML" },
	{ value: "markdown", label: "Markdown" },
]

export const InteractiveCodeBlock = CodeBlock.extend({
	addNodeView() {
		return ({ node, getPos, editor }) => {
			let currentNode = node

			const wrapper = document.createElement("div")
			wrapper.className = "notes-codeblock"

			const header = document.createElement("div")
			header.className = "notes-codeblock-header"
			header.contentEditable = "false"

			const select = document.createElement("select")
			select.className = "notes-codeblock-lang"
			select.setAttribute("aria-label", "Code language")
			for (const langOpt of LANGUAGES) {
				const opt = document.createElement("option")
				opt.value = langOpt.value
				opt.textContent = langOpt.label
				select.appendChild(opt)
			}
			const initialLang = typeof node.attrs.language === "string" ? node.attrs.language : ""
			if (initialLang && !LANGUAGES.some((l) => l.value === initialLang)) {
				const customOpt = document.createElement("option")
				customOpt.value = initialLang
				customOpt.textContent = initialLang
				select.appendChild(customOpt)
			}
			select.value = initialLang

			select.addEventListener("change", () => {
				if (typeof getPos !== "function") return
				const pos = getPos()
				if (pos == null) return
				const lang = select.value || null
				editor
					.chain()
					.command(({ tr }) => {
						tr.setNodeMarkup(pos, undefined, { ...currentNode.attrs, language: lang })
						return true
					})
					.run()
			})

			const copyBtn = document.createElement("button")
			copyBtn.type = "button"
			copyBtn.className = "notes-codeblock-copy"
			copyBtn.textContent = "Copy"
			let copyTimer: ReturnType<typeof setTimeout> | null = null
			copyBtn.addEventListener("click", (e) => {
				e.preventDefault()
				e.stopPropagation()
				void copyToClipboard(currentNode.textContent)
				copyBtn.textContent = "Copied!"
				if (copyTimer != null) clearTimeout(copyTimer)
				copyTimer = setTimeout(() => {
					copyBtn.textContent = "Copy"
				}, 1500)
			})

			header.appendChild(select)
			header.appendChild(copyBtn)

			const pre = document.createElement("pre")
			const code = document.createElement("code")
			pre.appendChild(code)

			wrapper.appendChild(header)
			wrapper.appendChild(pre)

			return {
				dom: wrapper,
				contentDOM: code,
				update(updatedNode) {
					if (updatedNode.type.name !== "codeBlock") return false
					currentNode = updatedNode
					const nextLang = typeof updatedNode.attrs.language === "string" ? updatedNode.attrs.language : ""
					if (select.value !== nextLang) {
						if (nextLang && !Array.from(select.options).some((o) => o.value === nextLang)) {
							const opt = document.createElement("option")
							opt.value = nextLang
							opt.textContent = nextLang
							select.appendChild(opt)
						}
						select.value = nextLang
					}
					return true
				},
				destroy() {
					if (copyTimer != null) clearTimeout(copyTimer)
				},
			}
		}
	},
})
