export interface NoteMetadata {
	tags: string[]
	pinned: boolean
}

export interface ParsedNoteDocument {
	meta: NoteMetadata
	body: string
	extraFrontmatter: string[]
}

export interface NoteHeading {
	level: 1 | 2 | 3
	text: string
	index: number
}

export interface NoteStats {
	words: number
	chars: number
	readingMinutes: number
}

export function normalizeTag(raw: string): string {
	return raw.trim().replace(/^#+/, "").replace(/\s+/g, "-").toLowerCase()
}

export function parseNoteFrontmatter(raw: string): ParsedNoteDocument {
	const normalized = raw.replace(/\r\n?/g, "\n")
	if (!normalized.startsWith("---\n")) {
		return {
			meta: { tags: [], pinned: false },
			body: normalized,
			extraFrontmatter: [],
		}
	}

	const endMatch = /\n---\n/.exec(normalized.slice(3))
	let fmEndIndex = -1
	let bodyStartIndex = -1
	if (endMatch != null) {
		fmEndIndex = 3 + endMatch.index
		bodyStartIndex = fmEndIndex + 5
	} else if (normalized.slice(4).endsWith("\n---")) {
		fmEndIndex = normalized.length - 4
		bodyStartIndex = normalized.length
	} else if (normalized.trim() === "---") {
		return {
			meta: { tags: [], pinned: false },
			body: normalized,
			extraFrontmatter: [],
		}
	} else {
		return {
			meta: { tags: [], pinned: false },
			body: normalized,
			extraFrontmatter: [],
		}
	}

	const fmBlock = normalized.slice(4, fmEndIndex)
	const body = normalized.slice(bodyStartIndex).replace(/^\n+/, "")
	const fmLines = fmBlock.split("\n")

	const tags: string[] = []
	let pinned = false
	const extraFrontmatter: string[] = []

	let i = 0
	while (i < fmLines.length) {
		const line = fmLines[i]
		const trimmed = line.trim()
		if (trimmed === "") {
			i++
			continue
		}

		const kvMatch = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(trimmed)
		if (kvMatch) {
			const key = kvMatch[1]
			const val = kvMatch[2].trim()

			if (key === "tags") {
				if (val.startsWith("[") && val.endsWith("]")) {
					const inner = val.slice(1, -1)
					for (const part of inner.split(",")) {
						const cleaned = normalizeTag(part.replace(/^['"]|['"]$/g, ""))
						if (cleaned && !tags.includes(cleaned)) {
							tags.push(cleaned)
						}
					}
					i++
					continue
				} else if (val === "") {
					i++
					while (i < fmLines.length && /^\s*-\s+/.test(fmLines[i])) {
						const item = fmLines[i]
							.replace(/^\s*-\s+/, "")
							.trim()
							.replace(/^['"]|['"]$/g, "")
						const cleaned = normalizeTag(item)
						if (cleaned && !tags.includes(cleaned)) {
							tags.push(cleaned)
						}
						i++
					}
					continue
				} else {
					for (const part of val.split(",")) {
						const cleaned = normalizeTag(part.replace(/^['"]|['"]$/g, ""))
						if (cleaned && !tags.includes(cleaned)) {
							tags.push(cleaned)
						}
					}
					i++
					continue
				}
			}

			if (key === "pinned") {
				pinned = val.toLowerCase() === "true"
				i++
				continue
			}
		}

		extraFrontmatter.push(line)
		i++
	}

	return {
		meta: { tags, pinned },
		body,
		extraFrontmatter,
	}
}

export function serializeNoteFrontmatter(meta: NoteMetadata, body: string, extraFrontmatter: readonly string[] = []): string {
	const cleanTags = Array.from(new Set(meta.tags.map(normalizeTag).filter(Boolean)))
	const hasMeta = cleanTags.length > 0 || meta.pinned || extraFrontmatter.length > 0
	const normalizedBody = body.replace(/\r\n?/g, "\n")

	if (!hasMeta) {
		return normalizedBody
	}

	const fmLines: string[] = []
	if (cleanTags.length > 0) {
		fmLines.push(`tags: [${cleanTags.join(", ")}]`)
	}
	if (meta.pinned) {
		fmLines.push("pinned: true")
	}
	for (const line of extraFrontmatter) {
		if (line.trim() !== "") {
			fmLines.push(line)
		}
	}

	if (fmLines.length === 0) {
		return normalizedBody
	}

	return `---\n${fmLines.join("\n")}\n---\n\n${normalizedBody}`
}

export function stripMdExtension(fileName: string): string {
	return fileName.replace(/\.(md|markdown)$/i, "")
}

export function sanitizeNoteFilename(title: string): string {
	const trimmed = stripMdExtension(title.trim())
		.replace(/[\\/:*?"<>|]/g, "-")
		.replace(/\s+/g, " ")
		.trim()
	const base = trimmed || "Untitled Note"
	return `${base}.md`
}

export function extractNoteSnippet(body: string, maxLen: number = 140): string {
	const lines = body
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.map((l) =>
			l
				.replace(/^#{1,6}\s+/, "")
				.replace(/^[-*+]\s+\[[ xX]\]\s+/, "")
				.replace(/^[-*+]\s+/, "")
				.replace(/^\d+\.\s+/, "")
				.replace(/^>\s?(\[![A-Z]+\]\s*)?/, "")
				.replace(/`([^`]+)`/g, "$1")
				.replace(/\*\*([^*]+)\*\*/g, "$1")
				.replace(/\*([^*]+)\*/g, "$1")
				.replace(/~~([^~]+)~~/g, "$1")
				.replace(/==([^=]+)==/g, "$1")
				.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
				.trim(),
		)
		.filter((l) => l !== "" && l !== "---" && !l.startsWith("```"))

	const joined = lines.join(" ").replace(/\s+/g, " ").trim()
	if (joined.length <= maxLen) {
		return joined
	}
	return `${joined.slice(0, maxLen - 1).trimEnd()}…`
}

export function extractNoteHeadings(body: string): NoteHeading[] {
	const lines = body.replace(/\r\n?/g, "\n").split("\n")
	const headings: NoteHeading[] = []
	let inFence = false

	for (const line of lines) {
		const trimmed = line.trim()
		if (/^```/.test(trimmed)) {
			inFence = !inFence
			continue
		}
		if (inFence) continue

		const match = /^(#{1,3})\s+(.+?)\s*#*$/.exec(trimmed)
		if (match) {
			const level = match[1].length as 1 | 2 | 3
			headings.push({
				level,
				text: match[2].trim(),
				index: headings.length,
			})
		}
	}

	return headings
}

export function computeNoteStats(body: string): NoteStats {
	const text = body.trim()
	const chars = body.length
	if (!text) {
		return { words: 0, chars: 0, readingMinutes: 0 }
	}
	const words = text.split(/\s+/).filter(Boolean).length
	const readingMinutes = Math.max(1, Math.ceil(words / 200))
	return { words, chars, readingMinutes }
}
