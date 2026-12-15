export function escapeHtml(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
}

const SAFE_URL_PROTOCOLS = /^(https?:|mailto:|tel:)/i

export function sanitizeLinkUrl(rawUrl: string): string | null {
	const trimmed = rawUrl.trim()
	if (!trimmed) return null
	if (SAFE_URL_PROTOCOLS.test(trimmed)) {
		return trimmed
	}
	return null
}

/**
 * Converts inline Markdown syntax (code spans, bold, italic, strikethrough, highlight, links)
 * to escaped HTML. Raw inline HTML tags are escaped rather than passed through unescaped.
 */
export function renderInlineMarkdownToHtml(text: string): string {
	const codeTokens: string[] = []
	// Protect inline code spans first
	let working = text.replace(/`([^`\n]+)`/g, (_match, code) => {
		const idx = codeTokens.length
		codeTokens.push(`<code>${escapeHtml(code)}</code>`)
		return `\u0000CODE${idx}\u0000`
	})

	// Protect markdown links [label](url)
	const linkTokens: string[] = []
	working = working.replace(/\[([^\]]+)\]\(([^)\s]+(?:\s+"[^"]*")?)\)/g, (_match, label: string, urlPart: string) => {
		const url = urlPart.replace(/\s+"[^"]*"$/, "").trim()
		const safeUrl = sanitizeLinkUrl(url)
		const idx = linkTokens.length
		if (safeUrl) {
			linkTokens.push(`<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`)
		} else {
			linkTokens.push(escapeHtml(label))
		}
		return `\u0000LINK${idx}\u0000`
	})

	working = escapeHtml(working)

	// Bold + italic
	working = working.replace(/\*\*\*([^*\n]+)\*\*\*/g, "<strong><em>$1</em></strong>")
	// Bold
	working = working.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
	working = working.replace(/__([^_\n]+)__/g, "<strong>$1</strong>")
	// Strikethrough
	working = working.replace(/~~([^~\n]+)~~/g, "<del>$1</del>")
	// Highlight
	working = working.replace(/==([^=\n]+)==/g, "<mark>$1</mark>")
	// Italic
	working = working.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>")
	working = working.replace(/(^|[^_\w])_([^_\n]+)_(?!_)/g, "$1<em>$2</em>")

	working = working.replace(/\u0000LINK(\d+)\u0000/g, (_m, idx) => linkTokens[Number(idx)] ?? "")
	working = working.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx) => codeTokens[Number(idx)] ?? "")

	return working
}

function isTableSeparatorLine(line: string): boolean {
	const trimmed = line.trim()
	if (!trimmed.includes("|")) return false
	const cells = splitTableRow(trimmed)
	return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()))
}

function splitTableRow(line: string): string[] {
	let trimmed = line.trim()
	if (trimmed.startsWith("|")) trimmed = trimmed.slice(1)
	if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1)
	return trimmed.split("|").map((cell) => cell.trim())
}

/**
 * Converts Markdown (including GFM tables, checklists, fenced code blocks, callouts, and headings)
 * into safe HTML (escaping any raw HTML tags before formatting).
 */
export function markdownToHtml(markdown: string): string {
	const lines = markdown.replace(/\r\n?/g, "\n").split("\n")
	const out: string[] = []
	let i = 0

	while (i < lines.length) {
		const line = lines[i]
		const trimmed = line.trim()

		if (trimmed === "") {
			i++
			continue
		}

		// Fenced code block
		const fenceMatch = /^```([^\s`]*)\s*$/.exec(trimmed)
		if (fenceMatch) {
			const lang = fenceMatch[1] ?? ""
			const codeLines: string[] = []
			i++
			while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
				codeLines.push(lines[i])
				i++
			}
			if (i < lines.length) i++
			const langAttr = lang ? ` class="language-${escapeHtml(lang)}" data-language="${escapeHtml(lang)}"` : ""
			out.push(`<pre class="preview-code-block"><code${langAttr}>${escapeHtml(codeLines.join("\n"))}</code></pre>`)
			continue
		}

		// Horizontal rule
		if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
			out.push("<hr>")
			i++
			continue
		}

		// Headings
		const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed)
		if (headingMatch) {
			const level = headingMatch[1].length
			out.push(`<h${level}>${renderInlineMarkdownToHtml(headingMatch[2])}</h${level}>`)
			i++
			continue
		}

		// GFM Table
		if (line.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
			const headers = splitTableRow(line)
			i += 2
			const bodyRows: string[][] = []
			while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
				bodyRows.push(splitTableRow(lines[i]))
				i++
			}
			const thead = `<thead><tr>${headers.map((h) => `<th>${renderInlineMarkdownToHtml(h)}</th>`).join("")}</tr></thead>`
			const tbody =
				bodyRows.length > 0
					? `<tbody>${bodyRows
							.map((row) => `<tr>${headers.map((_, idx) => `<td>${renderInlineMarkdownToHtml(row[idx] ?? "")}</td>`).join("")}</tr>`)
							.join("")}</tbody>`
					: ""
			out.push(`<table>${thead}${tbody}</table>`)
			continue
		}

		// Blockquote / Callout
		if (/^>\s?/.test(trimmed)) {
			const quoteLines: string[] = []
			while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
				quoteLines.push(lines[i].trim().replace(/^>\s?/, ""))
				i++
			}
			const calloutMatch = /^\[!(NOTE|TIP|WARNING)\]\s*(.*)$/i.exec(quoteLines[0] ?? "")
			if (calloutMatch) {
				const variant = calloutMatch[1].toLowerCase()
				const firstLineRest = calloutMatch[2]?.trim()
				const bodyLines = firstLineRest ? [firstLineRest, ...quoteLines.slice(1)] : quoteLines.slice(1)
				const bodyHtml = bodyLines.map((l) => `<p>${renderInlineMarkdownToHtml(l)}</p>`).join("")
				out.push(
					`<div class="md-callout md-callout-${variant}" data-callout="${variant}"><div class="md-callout-title">${variant.toUpperCase()}</div>${bodyHtml}</div>`,
				)
			} else {
				const inner = quoteLines.map((l) => `<p>${renderInlineMarkdownToHtml(l)}</p>`).join("")
				out.push(`<blockquote>${inner}</blockquote>`)
			}
			continue
		}

		// Task / Bullet / Ordered List
		if (/^(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+\.\s+)/.test(trimmed)) {
			const isTask = /^[-*+]\s+\[[ xX]\]\s+/.test(trimmed)
			const isOrdered = /^\d+\.\s+/.test(trimmed)
			const tag = isOrdered ? "ol" : "ul"
			const items: string[] = []
			while (i < lines.length && /^(?:\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+\.\s+)/.test(lines[i])) {
				const cur = lines[i].trim()
				const taskMatch = /^[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(cur)
				if (taskMatch) {
					const checked = taskMatch[1].toLowerCase() === "x"
					items.push(
						`<li data-checked="${checked ? "true" : "false"}"><input type="checkbox" disabled${checked ? " checked" : ""}> <span>${renderInlineMarkdownToHtml(taskMatch[2])}</span></li>`,
					)
				} else {
					const content = cur.replace(/^(?:[-*+]|\d+\.)\s+/, "")
					items.push(`<li>${renderInlineMarkdownToHtml(content)}</li>`)
				}
				i++
			}
			out.push(`<${tag}${isTask ? ' class="md-task-list"' : ""}>${items.join("")}</${tag}>`)
			continue
		}

		// Paragraph
		const paraLines: string[] = []
		while (i < lines.length && lines[i].trim() !== "" && !/^(?:#{1,6}\s+|```|>\s?|[-*+]\s+|\d+\.\s+|(?:-{3,}|\*{3,}|_{3,})$)/.test(lines[i].trim())) {
			if (lines[i].includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
				break
			}
			paraLines.push(lines[i].trim())
			i++
		}
		out.push(`<p>${renderInlineMarkdownToHtml(paraLines.join(" "))}</p>`)
	}

	return out.join("\n")
}
