import { escapeHtml, sanitizeLinkUrl } from "../../common/gui/preview/MarkdownParser.js"

export interface ProseMirrorJsonMark {
	type: string
	attrs?: Record<string, unknown>
}

export interface ProseMirrorJsonNode {
	type: string
	attrs?: Record<string, unknown>
	content?: ProseMirrorJsonNode[]
	text?: string
	marks?: ProseMirrorJsonMark[]
}

export type CalloutVariant = "note" | "tip" | "warning"

/**
 * Pure parser: converts canonical Markdown into ProseMirror-compatible JSON document
 * matching TipTap's StarterKit + TaskList + Table + Highlight + Link + Callout schema.
 */
export function markdownToProsemirrorJson(markdown: string): ProseMirrorJsonNode {
	const lines = markdown.replace(/\r\n?/g, "\n").split("\n")
	const content = parseBlocks(lines, 0, lines.length).nodes
	if (content.length === 0) {
		content.push({ type: "paragraph" })
	}
	return {
		type: "doc",
		content,
	}
}

function parseInlineMarkdown(text: string): ProseMirrorJsonNode[] {
	if (text === "") return []
	const nodes: ProseMirrorJsonNode[] = []
	// Tokenize inline code, links, bold+italic, bold, strike, highlight, italic
	const pattern =
		/(`[^`\n]+`)|(\[([^\]]+)\]\(([^)\s]+(?:\s+"[^"]*")?)\))|(\*\*\*([^*\n]+)\*\*\*)|(\*\*([^*\n]+)\*\*)|(__([^_\n]+)__)|(~~([^~\n]+)~~)|(==([^=\n]+)==)|(\*([^*\n]+)\*)|(_([^_\n]+)_)/g

	let lastIndex = 0
	let match: RegExpExecArray | null
	while ((match = pattern.exec(text)) !== null) {
		if (match.index > lastIndex) {
			nodes.push({ type: "text", text: text.slice(lastIndex, match.index) })
		}

		if (match[1]) {
			nodes.push({ type: "text", text: match[1].slice(1, -1), marks: [{ type: "code" }] })
		} else if (match[2]) {
			const label = match[3]
			const urlRaw = match[4].replace(/\s+"[^"]*"$/, "").trim()
			const safeUrl = sanitizeLinkUrl(urlRaw)
			if (safeUrl) {
				nodes.push({
					type: "text",
					text: label,
					marks: [{ type: "link", attrs: { href: safeUrl, target: "_blank" } }],
				})
			} else {
				nodes.push({ type: "text", text: label })
			}
		} else if (match[5]) {
			nodes.push({ type: "text", text: match[6], marks: [{ type: "bold" }, { type: "italic" }] })
		} else if (match[7]) {
			nodes.push({ type: "text", text: match[8], marks: [{ type: "bold" }] })
		} else if (match[9]) {
			nodes.push({ type: "text", text: match[10], marks: [{ type: "bold" }] })
		} else if (match[11]) {
			nodes.push({ type: "text", text: match[12], marks: [{ type: "strike" }] })
		} else if (match[13]) {
			nodes.push({ type: "text", text: match[14], marks: [{ type: "highlight" }] })
		} else if (match[15]) {
			nodes.push({ type: "text", text: match[16], marks: [{ type: "italic" }] })
		} else if (match[17]) {
			nodes.push({ type: "text", text: match[18], marks: [{ type: "italic" }] })
		}

		lastIndex = pattern.lastIndex
	}

	if (lastIndex < text.length) {
		nodes.push({ type: "text", text: text.slice(lastIndex) })
	}

	return nodes
}

function paragraphNode(text: string): ProseMirrorJsonNode {
	const inline = parseInlineMarkdown(text)
	return inline.length > 0 ? { type: "paragraph", content: inline } : { type: "paragraph" }
}

function splitTableRow(line: string): string[] {
	let trimmed = line.trim()
	if (trimmed.startsWith("|")) trimmed = trimmed.slice(1)
	if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1)
	return trimmed.split("|").map((c) => c.trim())
}

function isTableSeparatorLine(line: string): boolean {
	const trimmed = line.trim()
	if (!trimmed.includes("|")) return false
	const cells = splitTableRow(trimmed)
	return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c.trim()))
}

function getListKind(line: string): { kind: "taskList" | "bulletList" | "orderedList"; indent: number; checked?: boolean; text: string } | null {
	const indentMatch = /^(\s*)/.exec(line)
	const indent = indentMatch ? indentMatch[1].replace(/\t/g, "  ").length : 0
	const trimmed = line.slice(indentMatch ? indentMatch[1].length : 0)

	const taskMatch = /^[-*+]\s+\[([ xX])\]\s*(.*)$/.exec(trimmed)
	if (taskMatch) {
		return {
			kind: "taskList",
			indent,
			checked: taskMatch[1].toLowerCase() === "x",
			text: taskMatch[2],
		}
	}

	const bulletMatch = /^[-*+]\s+(.*)$/.exec(trimmed)
	if (bulletMatch) {
		return {
			kind: "bulletList",
			indent,
			text: bulletMatch[1],
		}
	}

	const orderedMatch = /^\d+\.\s+(.*)$/.exec(trimmed)
	if (orderedMatch) {
		return {
			kind: "orderedList",
			indent,
			text: orderedMatch[1],
		}
	}

	return null
}

function parseList(lines: string[], startIndex: number, minIndent: number): { node: ProseMirrorJsonNode; nextIndex: number } {
	const firstInfo = getListKind(lines[startIndex])!
	const listType = firstInfo.kind
	const items: ProseMirrorJsonNode[] = []
	let i = startIndex

	while (i < lines.length) {
		const info = getListKind(lines[i])
		if (info == null || info.indent < minIndent) break
		if (info.indent === minIndent && info.kind !== listType) break

		if (info.indent > minIndent) {
			const nested = parseList(lines, i, info.indent)
			if (items.length > 0) {
				const lastItem = items[items.length - 1]
				lastItem.content = [...(lastItem.content ?? []), nested.node]
			} else {
				items.push(
					listType === "taskList"
						? { type: "taskItem", attrs: { checked: false }, content: [nested.node] }
						: { type: "listItem", content: [nested.node] },
				)
			}
			i = nested.nextIndex
			continue
		}

		const itemContent: ProseMirrorJsonNode[] = [paragraphNode(info.text)]
		i++

		while (i < lines.length) {
			const nextInfo = getListKind(lines[i])
			if (nextInfo != null && nextInfo.indent > minIndent) {
				const nested = parseList(lines, i, nextInfo.indent)
				itemContent.push(nested.node)
				i = nested.nextIndex
			} else {
				break
			}
		}

		if (listType === "taskList") {
			items.push({
				type: "taskItem",
				attrs: { checked: Boolean(info.checked) },
				content: itemContent,
			})
		} else {
			items.push({
				type: "listItem",
				content: itemContent,
			})
		}
	}

	return {
		node: { type: listType, content: items },
		nextIndex: i,
	}
}

function parseBlocks(lines: string[], start: number, end: number): { nodes: ProseMirrorJsonNode[]; nextIndex: number } {
	const nodes: ProseMirrorJsonNode[] = []
	let i = start

	while (i < end) {
		const line = lines[i]
		const trimmed = line.trim()

		if (trimmed === "") {
			i++
			continue
		}

		// Fenced code block
		const fenceMatch = /^```([^\s`]*)\s*$/.exec(trimmed)
		if (fenceMatch) {
			const language = fenceMatch[1] || null
			const codeLines: string[] = []
			i++
			while (i < end && !/^```\s*$/.test(lines[i].trim())) {
				codeLines.push(lines[i])
				i++
			}
			if (i < end) i++
			const codeText = codeLines.join("\n")
			nodes.push({
				type: "codeBlock",
				attrs: { language },
				content: codeText ? [{ type: "text", text: codeText }] : undefined,
			})
			continue
		}

		// Horizontal rule
		if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
			nodes.push({ type: "horizontalRule" })
			i++
			continue
		}

		// Headings
		const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed)
		if (headingMatch) {
			const level = Math.min(6, headingMatch[1].length)
			const inline = parseInlineMarkdown(headingMatch[2])
			nodes.push({
				type: "heading",
				attrs: { level },
				content: inline.length > 0 ? inline : undefined,
			})
			i++
			continue
		}

		// Table
		if (line.includes("|") && i + 1 < end && isTableSeparatorLine(lines[i + 1])) {
			const headerCells = splitTableRow(line)
			i += 2
			const dataRows: string[][] = []
			while (i < end && lines[i].includes("|") && lines[i].trim() !== "") {
				dataRows.push(splitTableRow(lines[i]))
				i++
			}
			const colCount = Math.max(headerCells.length, ...dataRows.map((r) => r.length))
			const tableRows: ProseMirrorJsonNode[] = [
				{
					type: "tableRow",
					content: Array.from({ length: colCount }, (_, idx) => ({
						type: "tableHeader",
						content: [paragraphNode(headerCells[idx] ?? "")],
					})),
				},
				...dataRows.map((row) => ({
					type: "tableRow",
					content: Array.from({ length: colCount }, (_, idx) => ({
						type: "tableCell",
						content: [paragraphNode(row[idx] ?? "")],
					})),
				})),
			]
			nodes.push({ type: "table", content: tableRows })
			continue
		}

		// Blockquote or Callout
		if (/^>\s?/.test(trimmed)) {
			const quoteLines: string[] = []
			while (i < end && /^>\s?/.test(lines[i].trim())) {
				quoteLines.push(lines[i].trim().replace(/^>\s?/, ""))
				i++
			}
			const calloutMatch = /^\[!(NOTE|TIP|WARNING)\]\s*(.*)$/i.exec(quoteLines[0] ?? "")
			if (calloutMatch) {
				const variant = calloutMatch[1].toLowerCase() as CalloutVariant
				const restFirst = calloutMatch[2]?.trim()
				const innerLines = restFirst ? [restFirst, ...quoteLines.slice(1)] : quoteLines.slice(1)
				const innerBlocks = parseBlocks(innerLines, 0, innerLines.length).nodes
				nodes.push({
					type: "callout",
					attrs: { variant },
					content: innerBlocks.length > 0 ? innerBlocks : [{ type: "paragraph" }],
				})
			} else {
				const innerBlocks = parseBlocks(quoteLines, 0, quoteLines.length).nodes
				nodes.push({
					type: "blockquote",
					content: innerBlocks.length > 0 ? innerBlocks : [{ type: "paragraph" }],
				})
			}
			continue
		}

		// Lists
		const listInfo = getListKind(line)
		if (listInfo != null) {
			const parsedList = parseList(lines, i, listInfo.indent)
			nodes.push(parsedList.node)
			i = parsedList.nextIndex
			continue
		}

		// Paragraph
		const paraLines: string[] = []
		while (i < end && lines[i].trim() !== "") {
			const t = lines[i].trim()
			if (/^(?:#{1,6}\s+|```|>\s?|(?:-{3,}|\*{3,}|_{3,})$)/.test(t) || getListKind(lines[i]) != null) {
				break
			}
			if (lines[i].includes("|") && i + 1 < end && isTableSeparatorLine(lines[i + 1])) {
				break
			}
			paraLines.push(t)
			i++
		}
		nodes.push(paragraphNode(paraLines.join(" ")))
	}

	return { nodes, nextIndex: i }
}

/**
 * Converts Markdown to HTML compatible with TipTap's `editor.commands.setContent(html)`.
 */
export function markdownToEditorHtml(markdown: string): string {
	const json = markdownToProsemirrorJson(markdown)
	return prosemirrorJsonToHtml(json)
}

function serializeInlineToHtml(nodes?: ProseMirrorJsonNode[]): string {
	if (!nodes || nodes.length === 0) return ""
	return nodes
		.map((node) => {
			if (node.type === "hardBreak") return "<br>"
			if (node.type !== "text") return ""
			let html = escapeHtml(node.text ?? "")
			for (const mark of node.marks ?? []) {
				switch (mark.type) {
					case "code":
						html = `<code>${html}</code>`
						break
					case "bold":
						html = `<strong>${html}</strong>`
						break
					case "italic":
						html = `<em>${html}</em>`
						break
					case "strike":
						html = `<s>${html}</s>`
						break
					case "highlight":
						html = `<mark>${html}</mark>`
						break
					case "link": {
						const href = typeof mark.attrs?.href === "string" ? sanitizeLinkUrl(mark.attrs.href) : null
						if (href) {
							html = `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${html}</a>`
						}
						break
					}
				}
			}
			return html
		})
		.join("")
}

function prosemirrorJsonToHtml(node: ProseMirrorJsonNode): string {
	switch (node.type) {
		case "doc":
			return (node.content ?? []).map(prosemirrorJsonToHtml).join("")
		case "paragraph":
			return `<p>${serializeInlineToHtml(node.content)}</p>`
		case "heading": {
			const level = Number(node.attrs?.level ?? 1)
			return `<h${level}>${serializeInlineToHtml(node.content)}</h${level}>`
		}
		case "codeBlock": {
			const lang = typeof node.attrs?.language === "string" && node.attrs.language ? node.attrs.language : ""
			const text = (node.content ?? []).map((c) => c.text ?? "").join("")
			const classAttr = lang ? ` class="language-${escapeHtml(lang)}"` : ""
			return `<pre><code${classAttr}>${escapeHtml(text)}</code></pre>`
		}
		case "blockquote":
			return `<blockquote>${(node.content ?? []).map(prosemirrorJsonToHtml).join("")}</blockquote>`
		case "callout": {
			const variant = String(node.attrs?.variant ?? "note")
			return `<div data-callout-type="${escapeHtml(variant)}">${(node.content ?? []).map(prosemirrorJsonToHtml).join("")}</div>`
		}
		case "bulletList":
			return `<ul>${(node.content ?? []).map(prosemirrorJsonToHtml).join("")}</ul>`
		case "orderedList":
			return `<ol>${(node.content ?? []).map(prosemirrorJsonToHtml).join("")}</ol>`
		case "listItem":
			return `<li>${(node.content ?? []).map(prosemirrorJsonToHtml).join("")}</li>`
		case "taskList":
			return `<ul data-type="taskList">${(node.content ?? []).map(prosemirrorJsonToHtml).join("")}</ul>`
		case "taskItem": {
			const checked = node.attrs?.checked ? "true" : "false"
			return `<li data-type="taskItem" data-checked="${checked}">${(node.content ?? []).map(prosemirrorJsonToHtml).join("")}</li>`
		}
		case "table":
			return `<table><tbody>${(node.content ?? []).map(prosemirrorJsonToHtml).join("")}</tbody></table>`
		case "tableRow":
			return `<tr>${(node.content ?? []).map(prosemirrorJsonToHtml).join("")}</tr>`
		case "tableHeader":
			return `<th>${(node.content ?? []).map(prosemirrorJsonToHtml).join("")}</th>`
		case "tableCell":
			return `<td>${(node.content ?? []).map(prosemirrorJsonToHtml).join("")}</td>`
		case "horizontalRule":
			return "<hr>"
		default:
			return (node.content ?? []).map(prosemirrorJsonToHtml).join("")
	}
}

/**
 * Serializes TipTap / ProseMirror JSON back to clean, canonical Markdown.
 */
export function prosemirrorJsonToMarkdown(doc: ProseMirrorJsonNode): string {
	const blocks = doc.content ?? []
	const serialized = blocks.map((node) => serializeBlock(node, 0)).filter((s) => s !== null) as string[]
	return serialized.join("\n\n").replace(/\n{3,}/g, "\n\n")
}

function serializeInlineToMarkdown(nodes?: ProseMirrorJsonNode[]): string {
	if (!nodes || nodes.length === 0) return ""
	return nodes
		.map((node) => {
			if (node.type === "hardBreak") return "\n"
			if (node.type !== "text") return ""
			let text = node.text ?? ""
			const marks = node.marks ?? []
			const hasCode = marks.some((m) => m.type === "code")
			if (hasCode) {
				text = `\`${text}\``
			}
			for (const mark of marks) {
				switch (mark.type) {
					case "bold":
						text = `**${text}**`
						break
					case "italic":
						text = `*${text}*`
						break
					case "strike":
						text = `~~${text}~~`
						break
					case "highlight":
						text = `==${text}==`
						break
					case "link": {
						const href = typeof mark.attrs?.href === "string" ? mark.attrs.href : ""
						if (href) {
							text = `[${text}](${href})`
						}
						break
					}
				}
			}
			return text
		})
		.join("")
}

function serializeBlock(node: ProseMirrorJsonNode, indentLevel: number): string | null {
	switch (node.type) {
		case "paragraph":
			return serializeInlineToMarkdown(node.content)
		case "heading": {
			const level = Math.max(1, Math.min(6, Number(node.attrs?.level ?? 1)))
			return `${"#".repeat(level)} ${serializeInlineToMarkdown(node.content)}`
		}
		case "horizontalRule":
			return "---"
		case "codeBlock": {
			const lang = typeof node.attrs?.language === "string" && node.attrs.language ? node.attrs.language : ""
			const body = (node.content ?? []).map((c) => c.text ?? "").join("")
			return `\`\`\`${lang}\n${body}\n\`\`\``
		}
		case "blockquote": {
			const inner = (node.content ?? [])
				.map((child) => serializeBlock(child, 0))
				.filter((s): s is string => s != null)
				.join("\n\n")
			return inner
				.split("\n")
				.map((line) => (line === "" ? ">" : `> ${line}`))
				.join("\n")
		}
		case "callout": {
			const variant = String(node.attrs?.variant ?? "note").toUpperCase()
			const inner = (node.content ?? [])
				.map((child) => serializeBlock(child, 0))
				.filter((s): s is string => s != null)
				.join("\n\n")
			const lines = inner ? inner.split("\n") : [""]
			return [`> [!${variant}]`, ...lines.map((line) => (line === "" ? ">" : `> ${line}`))].join("\n")
		}
		case "bulletList":
			return serializeList(node.content ?? [], "bullet", indentLevel)
		case "orderedList":
			return serializeList(node.content ?? [], "ordered", indentLevel)
		case "taskList":
			return serializeList(node.content ?? [], "task", indentLevel)
		case "table":
			return serializeTable(node)
		default:
			if (node.content) {
				return node.content
					.map((c) => serializeBlock(c, indentLevel))
					.filter((s): s is string => s != null)
					.join("\n\n")
			}
			return null
	}
}

function serializeList(items: ProseMirrorJsonNode[], kind: "bullet" | "ordered" | "task", indentLevel: number): string {
	const indent = "  ".repeat(indentLevel)
	const lines: string[] = []
	for (let index = 0; index < items.length; index++) {
		const item = items[index]
		const children = item.content ?? []
		const prefix = kind === "task" ? `- [${item.attrs?.checked ? "x" : " "}] ` : kind === "ordered" ? `${index + 1}. ` : "- "

		let firstLinePrinted = false
		for (const child of children) {
			if (child.type === "bulletList" || child.type === "orderedList" || child.type === "taskList") {
				const subKind = child.type === "taskList" ? "task" : child.type === "orderedList" ? "ordered" : "bullet"
				if (!firstLinePrinted) {
					lines.push(`${indent}${prefix}`)
					firstLinePrinted = true
				}
				lines.push(serializeList(child.content ?? [], subKind, indentLevel + 1))
			} else {
				const text = serializeBlock(child, indentLevel) ?? ""
				if (!firstLinePrinted) {
					lines.push(`${indent}${prefix}${text}`)
					firstLinePrinted = true
				} else {
					lines.push(`${indent}  ${text}`)
				}
			}
		}
		if (!firstLinePrinted) {
			lines.push(`${indent}${prefix}`)
		}
	}
	return lines.join("\n")
}

function serializeTable(table: ProseMirrorJsonNode): string {
	const rows = table.content ?? []
	if (rows.length === 0) return ""

	const rowStrings = rows.map((row) => {
		const cells = (row.content ?? []).map((cell) => {
			const inner = (cell.content ?? [])
				.map((p) => serializeInlineToMarkdown(p.content))
				.join(" ")
				.replace(/\|/g, "\\|")
			return inner
		})
		return `| ${cells.join(" | ")} |`
	})

	const colCount = (rows[0].content ?? []).length
	const separator = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`
	if (rowStrings.length === 1) {
		return [rowStrings[0], separator].join("\n")
	}
	return [rowStrings[0], separator, ...rowStrings.slice(1)].join("\n")
}
