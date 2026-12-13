import DOMPurify from "dompurify"
import { unzipSync, zipSync } from "fflate"
import { toArrayBufferBytes } from "../DriveEditorTypes"

export type DocFileFormat = "md" | "html" | "docx"

export interface DecodedDocument {
	readonly html: string
	readonly format: DocFileFormat
	readonly hasComplexFormatting: boolean
}

const utf8Decoder = new TextDecoder("utf-8", { fatal: false })
const utf8Encoder = new TextEncoder()

function createDomParser(): DOMParser {
	const ParserCtor = typeof DOMParser !== "undefined" ? DOMParser : window.DOMParser
	return new ParserCtor()
}

function getPurifier(): typeof DOMPurify {
	if (typeof DOMPurify.sanitize === "function") {
		return DOMPurify
	}
	return (DOMPurify as unknown as (win: Window) => typeof DOMPurify)(window)
}

export function sanitizeDocHtml(html: string): string {
	const purifier = getPurifier()
	return purifier.sanitize(html, {
		ALLOWED_TAGS: [
			"h1",
			"h2",
			"h3",
			"h4",
			"h5",
			"h6",
			"p",
			"br",
			"hr",
			"blockquote",
			"pre",
			"code",
			"strong",
			"b",
			"em",
			"i",
			"u",
			"s",
			"del",
			"mark",
			"span",
			"a",
			"ul",
			"ol",
			"li",
			"label",
			"input",
			"table",
			"thead",
			"tbody",
			"tr",
			"th",
			"td",
			"img",
		],
		ALLOWED_ATTR: [
			"href",
			"target",
			"rel",
			"src",
			"alt",
			"title",
			"style",
			"class",
			"data-type",
			"data-checked",
			"data-color",
			"type",
			"checked",
			"colspan",
			"rowspan",
		],
		FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "form", "meta", "link", "svg"],
		FORBID_ATTR: ["onerror", "onload", "onclick", "onmouseover", "onfocus", "onblur", "formaction"],
		ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel):|data:image\/(?:png|jpeg|jpg|gif|webp);base64,|#)/i,
	})
}

function escapeHtml(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
}

function escapeXml(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;")
}

function sanitizeHref(url: string): string | null {
	const trimmed = url.trim()
	if (/^(https?:|mailto:|tel:)/i.test(trimmed)) {
		return trimmed
	}
	return null
}

function sanitizeImageSrc(src: string): string | null {
	const trimmed = src.trim()
	if (/^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=]+$/i.test(trimmed)) {
		return trimmed
	}
	if (/^https?:\/\//i.test(trimmed)) {
		return trimmed
	}
	return null
}

function renderInlineMarkdown(raw: string): string {
	const codeTokens: string[] = []
	let text = raw.replace(/`([^`]+)`/g, (_match, code: string) => {
		const idx = codeTokens.length
		codeTokens.push(`<code>${escapeHtml(code)}</code>`)
		return `\u0000CODE${idx}\u0000`
	})

	text = escapeHtml(text)

	// Images ![alt](src)
	text = text.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt: string, src: string) => {
		const safeSrc = sanitizeImageSrc(src)
		if (safeSrc == null) return escapeHtml(alt)
		return `<img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(alt)}">`
	})

	// Links [label](href)
	text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, href: string) => {
		const safeHref = sanitizeHref(href)
		if (safeHref == null) return label
		return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${label}</a>`
	})

	// Bold, italic, strike
	text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
	text = text.replace(/__([^_]+)__/g, "<strong>$1</strong>")
	text = text.replace(/~~([^~]+)~~/g, "<s>$1</s>")
	text = text.replace(/\*([^*]+)\*/g, "<em>$1</em>")
	text = text.replace(/_([^_]+)_/g, "<em>$1</em>")

	// Restore inline code
	text = text.replace(/\u0000CODE(\d+)\u0000/g, (_m, idxStr: string) => codeTokens[Number(idxStr)] ?? "")
	return text
}

function isTableSeparatorLine(line: string): boolean {
	return /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line)
}

function splitTableRow(line: string): string[] {
	let trimmed = line.trim()
	if (trimmed.startsWith("|")) trimmed = trimmed.slice(1)
	if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1)
	return trimmed.split("|").map((cell) => cell.trim())
}

export function markdownToSafeHtml(markdown: string): string {
	const lines = markdown.replace(/\r\n/g, "\n").split("\n")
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
		if (trimmed.startsWith("```")) {
			const codeLines: string[] = []
			i++
			while (i < lines.length && !lines[i].trim().startsWith("```")) {
				codeLines.push(lines[i])
				i++
			}
			i++
			out.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`)
			continue
		}

		// Heading
		const headingMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed)
		if (headingMatch) {
			const level = headingMatch[1].length
			out.push(`<h${level}>${renderInlineMarkdown(headingMatch[2])}</h${level}>`)
			i++
			continue
		}

		// Horizontal rule
		if (/^(?:---|\*\*\*|___)\s*$/.test(trimmed)) {
			out.push("<hr>")
			i++
			continue
		}

		// Table
		if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
			const headers = splitTableRow(line)
			i += 2
			const rows: string[][] = []
			while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
				rows.push(splitTableRow(lines[i]))
				i++
			}
			const thead = `<thead><tr>${headers.map((h) => `<th><p>${renderInlineMarkdown(h)}</p></th>`).join("")}</tr></thead>`
			const tbody =
				rows.length > 0
					? `<tbody>${rows
							.map((r) => `<tr>${headers.map((_, idx) => `<td><p>${renderInlineMarkdown(r[idx] ?? "")}</p></td>`).join("")}</tr>`)
							.join("")}</tbody>`
					: ""
			out.push(`<table>${thead}${tbody}</table>`)
			continue
		}

		// Blockquote
		if (trimmed.startsWith(">")) {
			const quoteLines: string[] = []
			while (i < lines.length && lines[i].trim().startsWith(">")) {
				quoteLines.push(lines[i].trim().replace(/^>\s?/, ""))
				i++
			}
			out.push(`<blockquote><p>${renderInlineMarkdown(quoteLines.join(" "))}</p></blockquote>`)
			continue
		}

		// Task list
		if (/^[-*+]\s+\[[ xX]\]\s+/.test(trimmed)) {
			const items: string[] = []
			while (i < lines.length && /^\s*[-*+]\s+\[[ xX]\]\s+/.test(lines[i])) {
				const m = /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(lines[i])!
				const checked = m[1].toLowerCase() === "x"
				items.push(`<li data-type="taskItem" data-checked="${checked ? "true" : "false"}"><p>${renderInlineMarkdown(m[2])}</p></li>`)
				i++
			}
			out.push(`<ul data-type="taskList">${items.join("")}</ul>`)
			continue
		}

		// Bullet list
		if (/^[-*+]\s+/.test(trimmed)) {
			const items: string[] = []
			while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i]) && !/^\s*[-*+]\s+\[[ xX]\]\s+/.test(lines[i])) {
				const content = lines[i].replace(/^\s*[-*+]\s+/, "")
				items.push(`<li><p>${renderInlineMarkdown(content)}</p></li>`)
				i++
			}
			out.push(`<ul>${items.join("")}</ul>`)
			continue
		}

		// Ordered list
		if (/^\d+\.\s+/.test(trimmed)) {
			const items: string[] = []
			while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
				const content = lines[i].replace(/^\s*\d+\.\s+/, "")
				items.push(`<li><p>${renderInlineMarkdown(content)}</p></li>`)
				i++
			}
			out.push(`<ol>${items.join("")}</ol>`)
			continue
		}

		// Paragraph
		const paraLines: string[] = [trimmed]
		i++
		while (i < lines.length && lines[i].trim() !== "" && !/^(#{1,6}\s+|```|>|[-*+]\s+|\d+\.\s+|(?:---|\*\*\*|___)\s*$)/.test(lines[i].trim())) {
			paraLines.push(lines[i].trim())
			i++
		}
		out.push(`<p>${renderInlineMarkdown(paraLines.join(" "))}</p>`)
	}

	return sanitizeDocHtml(out.join("\n"))
}

function serializeInlineNode(node: Node): string {
	if (node.nodeType === 3) {
		return node.textContent ?? ""
	}
	if (node.nodeType !== 1) return ""
	const el = node as HTMLElement
	const tag = el.tagName.toLowerCase()
	if (tag === "br") return "\n"
	if (tag === "img") {
		const src = el.getAttribute("src") ?? ""
		const alt = el.getAttribute("alt") ?? ""
		return src ? `![${alt}](${src})` : ""
	}
	const inner = Array.from(el.childNodes).map(serializeInlineNode).join("")
	switch (tag) {
		case "strong":
		case "b":
			return inner ? `**${inner}**` : ""
		case "em":
		case "i":
			return inner ? `*${inner}*` : ""
		case "s":
		case "del":
			return inner ? `~~${inner}~~` : ""
		case "code":
			return inner ? `\`${inner}\`` : ""
		case "a": {
			const href = el.getAttribute("href") ?? ""
			return href ? `[${inner || href}](${href})` : inner
		}
		default:
			return inner
	}
}

function serializeBlockNode(node: Node): string {
	if (node.nodeType === 3) {
		return (node.textContent ?? "").trim()
	}
	if (node.nodeType !== 1) return ""
	const el = node as HTMLElement
	const tag = el.tagName.toLowerCase()

	if (/^h[1-6]$/.test(tag)) {
		const level = Number(tag.slice(1))
		const text = Array.from(el.childNodes).map(serializeInlineNode).join("").trim()
		return `${"#".repeat(level)} ${text}`
	}
	if (tag === "p") {
		return Array.from(el.childNodes).map(serializeInlineNode).join("").trim()
	}
	if (tag === "hr") {
		return "---"
	}
	if (tag === "pre") {
		return `\`\`\`\n${el.textContent ?? ""}\n\`\`\``
	}
	if (tag === "blockquote") {
		const inner = Array.from(el.childNodes)
			.map(serializeBlockNode)
			.filter(Boolean)
			.join("\n")
			.split("\n")
			.map((l) => `> ${l}`)
			.join("\n")
		return inner
	}
	if (tag === "ul") {
		const isTaskList = el.getAttribute("data-type") === "taskList"
		return Array.from(el.children)
			.map((li) => {
				const liEl = li as HTMLElement
				const text = Array.from(liEl.childNodes)
					.map((child) =>
						child.nodeType === 1 && (child as HTMLElement).tagName.toLowerCase() === "p"
							? serializeInlineNodeList(child)
							: serializeInlineNode(child),
					)
					.join(" ")
					.trim()
				if (isTaskList || liEl.getAttribute("data-type") === "taskItem") {
					const checked = liEl.getAttribute("data-checked") === "true" || liEl.querySelector('input[type="checkbox"]:checked') != null
					return `- [${checked ? "x" : " "}] ${text}`
				}
				return `- ${text}`
			})
			.join("\n")
	}
	if (tag === "ol") {
		return Array.from(el.children)
			.map((li, idx) => {
				const text = Array.from(li.childNodes)
					.map((child) =>
						child.nodeType === 1 && (child as HTMLElement).tagName.toLowerCase() === "p"
							? serializeInlineNodeList(child)
							: serializeInlineNode(child),
					)
					.join(" ")
					.trim()
				return `${idx + 1}. ${text}`
			})
			.join("\n")
	}
	if (tag === "table") {
		const rows = Array.from(el.querySelectorAll("tr")).map((tr) =>
			Array.from(tr.children).map((cell) =>
				Array.from(cell.childNodes)
					.map((c) => serializeBlockNode(c))
					.filter(Boolean)
					.join(" ")
					.replace(/\|/g, "\\|")
					.trim(),
			),
		)
		if (rows.length === 0) return ""
		const header = rows[0]
		const sep = header.map(() => "---")
		const lines = [`| ${header.join(" | ")} |`, `| ${sep.join(" | ")} |`]
		for (const row of rows.slice(1)) {
			lines.push(`| ${header.map((_, idx) => row[idx] ?? "").join(" | ")} |`)
		}
		return lines.join("\n")
	}

	return Array.from(el.childNodes).map(serializeBlockNode).filter(Boolean).join("\n\n")
}

function serializeInlineNodeList(node: Node): string {
	return Array.from(node.childNodes).map(serializeInlineNode).join("")
}

export function htmlToMarkdown(html: string): string {
	const safe = sanitizeDocHtml(html)
	const doc = createDomParser().parseFromString(safe, "text/html")
	const blocks = Array.from(doc.body.childNodes)
		.map(serializeBlockNode)
		.map((s) => s.trim())
		.filter((s) => s.length > 0)
	return blocks.join("\n\n") + (blocks.length > 0 ? "\n" : "")
}

function uint8ToBase64(bytes: Uint8Array): string {
	let binary = ""
	const chunkSize = 0x8000
	for (let i = 0; i < bytes.length; i += chunkSize) {
		const chunk = bytes.subarray(i, i + chunkSize)
		binary += String.fromCharCode(...chunk)
	}
	return btoa(binary)
}

function base64ToUint8(b64: string): Uint8Array {
	const binary = atob(b64)
	const out = new Uint8Array(binary.length)
	for (let i = 0; i < binary.length; i++) {
		out[i] = binary.charCodeAt(i)
	}
	return out
}

function imageMimeFromPath(targetPath: string): string | null {
	const lower = targetPath.toLowerCase()
	if (lower.endsWith(".png")) return "image/png"
	if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg"
	if (lower.endsWith(".gif")) return "image/gif"
	if (lower.endsWith(".webp")) return "image/webp"
	return null
}

function localName(el: Element): string {
	return el.localName || el.tagName.split(":").pop() || el.tagName
}

function directChildrenByName(parent: Element, name: string): Element[] {
	return Array.from(parent.children).filter((child) => localName(child) === name)
}

function firstDirectChild(parent: Element, name: string): Element | null {
	for (const child of Array.from(parent.children)) {
		if (localName(child) === name) return child
	}
	return null
}

function getAttr(el: Element | null, attrLocalName: string): string | null {
	if (el == null) return null
	for (const attr of Array.from(el.attributes)) {
		const name = attr.localName || attr.name.split(":").pop() || attr.name
		if (name === attrLocalName) return attr.value
	}
	return null
}

export function docxBytesToSafeHtml(bytes: Uint8Array): { html: string; hasComplexFormatting: boolean } {
	const files = unzipSync(bytes)
	const docEntry = files["word/document.xml"]
	if (!docEntry) {
		throw new Error("Invalid DOCX archive: missing word/document.xml")
	}

	const fileNames = Object.keys(files)
	let hasComplexFormatting = fileNames.some(
		(name) =>
			/^word\/header\d*\.xml$/i.test(name) ||
			/^word\/footer\d*\.xml$/i.test(name) ||
			/^word\/(?:footnotes|endnotes|comments)\.xml$/i.test(name) ||
			name.startsWith("word/charts/") ||
			name.startsWith("word/diagrams/"),
	)

	const parser = createDomParser()
	const docXmlText = utf8Decoder.decode(docEntry)
	if (/<(?:w:txbxContent|v:shape|mc:AlternateContent)\b/i.test(docXmlText)) {
		hasComplexFormatting = true
	}

	// Parse relationships (links and embedded media)
	const relTargets = new Map<string, { target: string; mode: string }>()
	const relsEntry = files["word/_rels/document.xml.rels"]
	if (relsEntry) {
		const relsDoc = parser.parseFromString(utf8Decoder.decode(relsEntry), "application/xml")
		for (const rel of Array.from(relsDoc.getElementsByTagName("*"))) {
			if (localName(rel) !== "Relationship") continue
			const id = rel.getAttribute("Id")
			const target = rel.getAttribute("Target")
			const targetMode = rel.getAttribute("TargetMode") ?? ""
			if (id && target) {
				relTargets.set(id, { target, mode: targetMode })
			}
		}
	}

	// Parse numbering formats (bullet vs decimal)
	const abstractFormats = new Map<string, "ul" | "ol">()
	const numIdFormats = new Map<string, "ul" | "ol">()
	const numberingEntry = files["word/numbering.xml"]
	if (numberingEntry) {
		const numDoc = parser.parseFromString(utf8Decoder.decode(numberingEntry), "application/xml")
		for (const el of Array.from(numDoc.getElementsByTagName("*"))) {
			const name = localName(el)
			if (name === "abstractNum") {
				const abstractId = getAttr(el, "abstractNumId")
				if (abstractId) {
					const lvl = firstDirectChild(el, "lvl")
					const numFmt = lvl ? firstDirectChild(lvl, "numFmt") : null
					const fmtVal = getAttr(numFmt, "val")
					abstractFormats.set(abstractId, fmtVal === "bullet" ? "ul" : "ol")
				}
			} else if (name === "num") {
				const numId = getAttr(el, "numId")
				const abstractRef = firstDirectChild(el, "abstractNumId")
				const abstractId = getAttr(abstractRef, "val")
				if (numId && abstractId) {
					numIdFormats.set(numId, abstractFormats.get(abstractId) ?? "ul")
				}
			}
		}
	}

	const xmlDoc = parser.parseFromString(docXmlText, "application/xml")
	const body = Array.from(xmlDoc.getElementsByTagName("*")).find((el) => localName(el) === "body")
	if (!body) {
		return { html: "<p></p>", hasComplexFormatting }
	}

	const renderRun = (runEl: Element): string => {
		const rPr = firstDirectChild(runEl, "rPr")
		const parts: string[] = []

		for (const child of Array.from(runEl.children)) {
			const childName = localName(child)
			if (childName === "t") {
				parts.push(escapeHtml(child.textContent ?? ""))
			} else if (childName === "br") {
				parts.push("<br>")
			} else if (childName === "tab") {
				parts.push(" ")
			} else if (childName === "drawing" || childName === "pict") {
				const blip = Array.from(child.getElementsByTagName("*")).find((el) => localName(el) === "blip")
				const embedId = getAttr(blip ?? null, "embed")
				if (embedId) {
					const rel = relTargets.get(embedId)
					if (rel) {
						const zipKey = rel.target.startsWith("word/") ? rel.target : `word/${rel.target.replace(/^\.\//, "")}`
						const imgBytes = files[zipKey]
						const mime = imageMimeFromPath(zipKey)
						if (imgBytes && mime) {
							parts.push(`<img src="data:${mime};base64,${uint8ToBase64(imgBytes)}">`)
						}
					}
				}
			}
		}

		let content = parts.join("")
		if (!content) return ""
		if (rPr) {
			const isBold = firstDirectChild(rPr, "b") != null && getAttr(firstDirectChild(rPr, "b"), "val") !== "0"
			const isItalic = firstDirectChild(rPr, "i") != null && getAttr(firstDirectChild(rPr, "i"), "val") !== "0"
			const uEl = firstDirectChild(rPr, "u")
			const isUnderline = uEl != null && getAttr(uEl, "val") !== "none"
			const isStrike = firstDirectChild(rPr, "strike") != null && getAttr(firstDirectChild(rPr, "strike"), "val") !== "0"
			const colorEl = firstDirectChild(rPr, "color")
			const colorVal = getAttr(colorEl, "val")
			const highlightEl = firstDirectChild(rPr, "highlight")
			const highlightVal = getAttr(highlightEl, "val")

			if (isBold) content = `<strong>${content}</strong>`
			if (isItalic) content = `<em>${content}</em>`
			if (isUnderline) content = `<u>${content}</u>`
			if (isStrike) content = `<s>${content}</s>`

			const styles: string[] = []
			if (colorVal && /^[0-9a-fA-F]{6}$/.test(colorVal) && colorVal.toLowerCase() !== "auto") {
				styles.push(`color: #${colorVal}`)
			}
			if (highlightVal && /^[a-zA-Z]+$/.test(highlightVal) && highlightVal !== "none") {
				content = `<mark data-color="${highlightVal}">${content}</mark>`
			}
			if (styles.length > 0) {
				content = `<span style="${styles.join("; ")}">${content}</span>`
			}
		}
		return content
	}

	const renderParagraphInner = (pEl: Element): string => {
		const chunks: string[] = []
		for (const child of Array.from(pEl.children)) {
			const name = localName(child)
			if (name === "r") {
				chunks.push(renderRun(child))
			} else if (name === "hyperlink") {
				const rId = getAttr(child, "id")
				const rel = rId ? relTargets.get(rId) : undefined
				const inner = directChildrenByName(child, "r").map(renderRun).join("")
				const safeHref = rel ? sanitizeHref(rel.target) : null
				if (safeHref != null) {
					chunks.push(`<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${inner}</a>`)
				} else {
					chunks.push(inner)
				}
			}
		}
		return chunks.join("")
	}

	const htmlBlocks: string[] = []
	let activeListTag: "ul" | "ol" | null = null
	let activeListItems: string[] = []

	const flushList = () => {
		if (activeListTag != null && activeListItems.length > 0) {
			htmlBlocks.push(`<${activeListTag}>${activeListItems.join("")}</${activeListTag}>`)
		}
		activeListTag = null
		activeListItems = []
	}

	for (const child of Array.from(body.children)) {
		const name = localName(child)
		if (name === "p") {
			const pPr = firstDirectChild(child, "pPr")
			const numPr = pPr ? firstDirectChild(pPr, "numPr") : null
			const inner = renderParagraphInner(child)

			if (numPr) {
				const numIdEl = firstDirectChild(numPr, "numId")
				const numId = getAttr(numIdEl, "val") ?? "1"
				const listTag = numIdFormats.get(numId) ?? "ul"
				if (activeListTag !== listTag) {
					flushList()
					activeListTag = listTag
				}
				activeListItems.push(`<li><p>${inner}</p></li>`)
				continue
			}

			flushList()
			const pStyle = pPr ? getAttr(firstDirectChild(pPr, "pStyle"), "val") : null
			const jc = pPr ? getAttr(firstDirectChild(pPr, "jc"), "val") : null
			const alignStyle =
				jc === "center" || jc === "right" || jc === "both" || jc === "left" ? ` style="text-align: ${jc === "both" ? "justify" : jc}"` : ""

			const headingMatch = /^Heading([1-6])$/i.exec(pStyle ?? "")
			if (headingMatch) {
				const level = headingMatch[1]
				htmlBlocks.push(`<h${level}${alignStyle}>${inner}</h${level}>`)
			} else {
				htmlBlocks.push(`<p${alignStyle}>${inner}</p>`)
			}
		} else if (name === "tbl") {
			flushList()
			const rowsHtml: string[] = []
			for (const tr of directChildrenByName(child, "tr")) {
				const cellsHtml: string[] = []
				for (const tc of directChildrenByName(tr, "tc")) {
					const ps = directChildrenByName(tc, "p")
					const cellBody = ps.map((p) => `<p>${renderParagraphInner(p)}</p>`).join("") || "<p></p>"
					cellsHtml.push(`<td>${cellBody}</td>`)
				}
				rowsHtml.push(`<tr>${cellsHtml.join("")}</tr>`)
			}
			if (rowsHtml.length > 0) {
				htmlBlocks.push(`<table><tbody>${rowsHtml.join("")}</tbody></table>`)
			}
		}
	}
	flushList()

	const rawHtml = htmlBlocks.length > 0 ? htmlBlocks.join("\n") : "<p></p>"
	return { html: sanitizeDocHtml(rawHtml), hasComplexFormatting }
}

interface DocxMediaItem {
	readonly rId: string
	readonly fileName: string
	readonly mime: string
	readonly bytes: Uint8Array
}

interface DocxLinkItem {
	readonly rId: string
	readonly target: string
}

interface RunFormatting {
	bold?: boolean
	italic?: boolean
	underline?: boolean
	strike?: boolean
	colorHex?: string
	highlightName?: string
	href?: string
}

function parseColorHex(rawColor: string | null): string | undefined {
	if (!rawColor) return undefined
	const hexMatch = /^#([0-9a-fA-F]{6})$/.exec(rawColor.trim())
	if (hexMatch) return hexMatch[1].toUpperCase()
	const rgbMatch = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(rawColor.trim())
	if (rgbMatch) {
		return [rgbMatch[1], rgbMatch[2], rgbMatch[3]]
			.map((n) =>
				Math.max(0, Math.min(255, Number(n)))
					.toString(16)
					.padStart(2, "0")
					.toUpperCase(),
			)
			.join("")
	}
	return undefined
}

export function htmlToDocxBytes(html: string): Uint8Array<ArrayBuffer> {
	const safe = sanitizeDocHtml(html)
	const doc = createDomParser().parseFromString(safe, "text/html")

	const mediaItems: DocxMediaItem[] = []
	const linkItems: DocxLinkItem[] = []
	let nextRelNum = 2 // rId1 reserved for styles.xml, rId2 for numbering.xml -> start at 3 below
	nextRelNum = 3

	const buildRunXml = (text: string, fmt: RunFormatting): string => {
		const rPrParts: string[] = []
		if (fmt.bold) rPrParts.push("<w:b/>")
		if (fmt.italic) rPrParts.push("<w:i/>")
		if (fmt.underline) rPrParts.push(`<w:u w:val="single"/>`)
		if (fmt.strike) rPrParts.push("<w:strike/>")
		if (fmt.colorHex) rPrParts.push(`<w:color w:val="${fmt.colorHex}"/>`)
		if (fmt.highlightName) rPrParts.push(`<w:highlight w:val="${escapeXml(fmt.highlightName)}"/>`)
		const rPr = rPrParts.length > 0 ? `<w:rPr>${rPrParts.join("")}</w:rPr>` : ""
		const runXml = `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`
		if (fmt.href) {
			const safeHref = sanitizeHref(fmt.href)
			if (safeHref) {
				const rId = `rId${nextRelNum++}`
				linkItems.push({ rId, target: safeHref })
				return `<w:hyperlink r:id="${rId}">${runXml}</w:hyperlink>`
			}
		}
		return runXml
	}

	const buildInlineXml = (node: Node, fmt: RunFormatting): string => {
		if (node.nodeType === 3) {
			const text = node.textContent ?? ""
			return text ? buildRunXml(text, fmt) : ""
		}
		if (node.nodeType !== 1) return ""
		const el = node as HTMLElement
		const tag = el.tagName.toLowerCase()
		if (tag === "br") {
			return "<w:r><w:br/></w:r>"
		}
		if (tag === "img") {
			const src = el.getAttribute("src") ?? ""
			const dataMatch = /^data:(image\/(?:png|jpeg|jpg|gif|webp));base64,([a-z0-9+/=]+)$/i.exec(src)
			if (!dataMatch) return ""
			const mime = dataMatch[1].toLowerCase()
			const ext = mime.includes("png") ? "png" : mime.includes("gif") ? "gif" : mime.includes("webp") ? "webp" : "jpeg"
			const rId = `rId${nextRelNum++}`
			const fileName = `image${mediaItems.length + 1}.${ext}`
			mediaItems.push({ rId, fileName, mime, bytes: base64ToUint8(dataMatch[2]) })
			const docPrId = mediaItems.length
			return `<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="3810000" cy="2540000"/><wp:docPr id="${docPrId}" name="${fileName}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${fileName}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3810000" cy="2540000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
		}

		const nextFmt: RunFormatting = { ...fmt }
		if (tag === "strong" || tag === "b") nextFmt.bold = true
		if (tag === "em" || tag === "i") nextFmt.italic = true
		if (tag === "u") nextFmt.underline = true
		if (tag === "s" || tag === "del") nextFmt.strike = true
		if (tag === "mark") nextFmt.highlightName = "yellow"
		if (tag === "a") nextFmt.href = el.getAttribute("href") ?? undefined
		const colorHex = parseColorHex(el.style.color || null)
		if (colorHex) nextFmt.colorHex = colorHex

		return Array.from(el.childNodes)
			.map((child) => buildInlineXml(child, nextFmt))
			.join("")
	}

	const buildParagraphXml = (el: HTMLElement | null, opts: { pStyle?: string; numId?: string } = {}): string => {
		const pPrParts: string[] = []
		if (opts.pStyle) {
			pPrParts.push(`<w:pStyle w:val="${escapeXml(opts.pStyle)}"/>`)
		}
		if (opts.numId) {
			pPrParts.push(`<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${opts.numId}"/></w:numPr>`)
		}
		const align = el?.style?.textAlign
		if (align === "center" || align === "right" || align === "left" || align === "justify") {
			pPrParts.push(`<w:jc w:val="${align === "justify" ? "both" : align}"/>`)
		}
		const pPr = pPrParts.length > 0 ? `<w:pPr>${pPrParts.join("")}</w:pPr>` : ""
		const inner = el
			? Array.from(el.childNodes)
					.map((child) => buildInlineXml(child, {}))
					.join("")
			: ""
		return `<w:p>${pPr}${inner}</w:p>`
	}

	const bodyXmlParts: string[] = []

	for (const node of Array.from(doc.body.childNodes)) {
		if (node.nodeType === 3) {
			const text = (node.textContent ?? "").trim()
			if (text) {
				bodyXmlParts.push(`<w:p>${buildRunXml(text, {})}</w:p>`)
			}
			continue
		}
		if (node.nodeType !== 1) continue
		const el = node as HTMLElement
		const tag = el.tagName.toLowerCase()

		if (/^h[1-6]$/.test(tag)) {
			bodyXmlParts.push(buildParagraphXml(el, { pStyle: `Heading${tag.slice(1)}` }))
		} else if (tag === "p" || tag === "blockquote" || tag === "pre") {
			bodyXmlParts.push(buildParagraphXml(el))
		} else if (tag === "ul" || tag === "ol") {
			const numId = tag === "ul" ? "1" : "2"
			for (const li of Array.from(el.children)) {
				const liEl = li as HTMLElement
				const pChild = liEl.querySelector("p")
				const isTask = liEl.getAttribute("data-type") === "taskItem"
				if (isTask) {
					const checked = liEl.getAttribute("data-checked") === "true"
					const prefix = checked ? "[x] " : "[ ] "
					bodyXmlParts.push(
						`<w:p>${buildRunXml(prefix, {})}${
							pChild
								? Array.from(pChild.childNodes)
										.map((c) => buildInlineXml(c, {}))
										.join("")
								: ""
						}</w:p>`,
					)
				} else {
					bodyXmlParts.push(buildParagraphXml(pChild ?? liEl, { numId }))
				}
			}
		} else if (tag === "table") {
			const trs = Array.from(el.querySelectorAll("tr")).map((tr) => {
				const tcs = Array.from(tr.children).map((cell) => {
					const cellPs = Array.from(cell.querySelectorAll("p"))
					const pXml = cellPs.length > 0 ? cellPs.map((p) => buildParagraphXml(p as HTMLElement)).join("") : buildParagraphXml(cell as HTMLElement)
					return `<w:tc><w:tcPr><w:tcW w:w="2400" w:type="dxa"/></w:tcPr>${pXml}</w:tc>`
				})
				return `<w:tr>${tcs.join("")}</w:tr>`
			})
			if (trs.length > 0) {
				bodyXmlParts.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr>${trs.join("")}</w:tbl>`)
			}
		}
	}

	if (bodyXmlParts.length === 0) {
		bodyXmlParts.push("<w:p/>")
	}

	const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="jpeg" ContentType="image/jpeg"/>
  <Default Extension="gif" ContentType="image/gif"/>
  <Default Extension="webp" ContentType="image/webp"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
</Types>`

	const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`

	const extraRels: string[] = [
		`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
		`<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>`,
		...linkItems.map(
			(l) =>
				`<Relationship Id="${l.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(l.target)}" TargetMode="External"/>`,
		),
		...mediaItems.map(
			(m) =>
				`<Relationship Id="${m.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.fileName}"/>`,
		),
	]

	const documentRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${extraRels.join("\n  ")}
</Relationships>`

	const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>
</w:styles>`

	const numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum>
  <w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>
</w:numbering>`

	const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${bodyXmlParts.join("\n    ")}
    <w:sectPr>
      <w:pgSz w:w="12240" w:h="15840"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`

	const zipEntries: Record<string, Uint8Array> = {
		"[Content_Types].xml": utf8Encoder.encode(contentTypes),
		"_rels/.rels": utf8Encoder.encode(rootRels),
		"word/_rels/document.xml.rels": utf8Encoder.encode(documentRels),
		"word/styles.xml": utf8Encoder.encode(stylesXml),
		"word/numbering.xml": utf8Encoder.encode(numberingXml),
		"word/document.xml": utf8Encoder.encode(documentXml),
	}
	for (const media of mediaItems) {
		zipEntries[`word/media/${media.fileName}`] = media.bytes
	}

	return toArrayBufferBytes(zipSync(zipEntries))
}

export function detectDocFileFormat(extension: string, mimeType: string): DocFileFormat {
	const ext = extension.toLowerCase()
	if (ext === ".docx" || mimeType.includes("wordprocessingml")) return "docx"
	if (ext === ".html" || ext === ".htm" || mimeType.includes("text/html")) return "html"
	return "md"
}

export function decodeDocument(bytes: Uint8Array, extension: string, mimeType: string): DecodedDocument {
	const format = detectDocFileFormat(extension, mimeType)
	if (format === "docx") {
		const { html, hasComplexFormatting } = docxBytesToSafeHtml(bytes)
		return { html, format, hasComplexFormatting }
	}
	const text = utf8Decoder.decode(bytes)
	if (format === "html") {
		return { html: sanitizeDocHtml(text), format, hasComplexFormatting: false }
	}
	return { html: markdownToSafeHtml(text), format, hasComplexFormatting: false }
}

export function encodeDocument(html: string, format: DocFileFormat): Uint8Array<ArrayBuffer> {
	const safeHtml = sanitizeDocHtml(html)
	if (format === "docx") {
		return htmlToDocxBytes(safeHtml)
	}
	if (format === "html") {
		return toArrayBufferBytes(utf8Encoder.encode(safeHtml))
	}
	return toArrayBufferBytes(utf8Encoder.encode(htmlToMarkdown(safeHtml)))
}
