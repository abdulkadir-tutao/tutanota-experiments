export const MAX_DOCUMENT_EXTRACT_BYTES = 10 * 1024 * 1024 // 10 MB
export const MAX_EXTRACTED_TEXT_CHARS = 64 * 1024 // 64 KB
const TRUNCATED_MARKER = "\n\n[Truncated]"

export type DocumentTextFormat = "plain" | "pdf" | "docx" | "xlsx"

export type DocumentTextExtractionErrorCode = "too_large" | "encrypted" | "unsupported" | "corrupt"

export type DocumentTextExtractionResult =
	| {
			readonly ok: true
			readonly text: string
			readonly truncated: boolean
			readonly format: DocumentTextFormat
	  }
	| {
			readonly ok: false
			readonly code: DocumentTextExtractionErrorCode
			readonly error: string
	  }

const PLAIN_TEXT_EXTENSIONS = new Set(["txt", "md", "markdown", "csv", "tsv", "json", "log", "yaml", "yml", "xml", "ics"])
const BINARY_MIME_PREFIXES = ["image/", "audio/", "video/", "font/"]

function getFileExtension(filename: string): string {
	const base = filename.trim().toLowerCase()
	const dot = base.lastIndexOf(".")
	return dot >= 0 && dot < base.length - 1 ? base.slice(dot + 1) : ""
}

export function detectDocumentFormat(filename: string, mimeType?: string | null): DocumentTextFormat | null {
	const ext = getFileExtension(filename)
	const mime = (mimeType ?? "").split(";")[0].trim().toLowerCase()

	if (ext === "pdf" || mime === "application/pdf") {
		return "pdf"
	}
	if (ext === "docx" || mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
		return "docx"
	}
	if (ext === "xlsx" || mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
		return "xlsx"
	}
	if (BINARY_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix))) {
		return null
	}
	if (
		PLAIN_TEXT_EXTENSIONS.has(ext) ||
		mime.startsWith("text/") ||
		mime === "application/json" ||
		mime === "application/csv" ||
		mime === "application/xml" ||
		mime === "application/x-yaml"
	) {
		return "plain"
	}
	return null
}

export function isSupportedDocumentForTextExtraction(filename: string, mimeType?: string | null): boolean {
	return detectDocumentFormat(filename, mimeType) != null
}

/**
 * Client-side document text extraction for plain UTF-8, PDF, DOCX, and XLSX files.
 * Enforces a 10 MB raw file cap and 64 KB output text cap.
 */
export async function extractDocumentText(bytes: Uint8Array, filename: string, mimeType?: string | null): Promise<DocumentTextExtractionResult> {
	if (bytes.byteLength > MAX_DOCUMENT_EXTRACT_BYTES) {
		return {
			ok: false,
			code: "too_large",
			error: `File "${filename}" exceeds the 10 MB size limit for text extraction.`,
		}
	}

	const format = detectDocumentFormat(filename, mimeType)
	if (format == null) {
		return {
			ok: false,
			code: "unsupported",
			error: `Unsupported file format for "${filename}". Supported formats: .txt, .md, .csv, .json, .pdf, .docx, .xlsx.`,
		}
	}

	try {
		if (format === "plain") {
			return extractPlainText(bytes, filename)
		}
		if (format === "docx") {
			return await extractDocxText(bytes)
		}
		if (format === "xlsx") {
			return await extractXlsxText(bytes)
		}
		return await extractPdfText(bytes)
	} catch (e) {
		return {
			ok: false,
			code: "corrupt",
			error: e instanceof Error ? e.message : `Failed to extract text from "${filename}".`,
		}
	}
}

function finalizeExtractedText(rawText: string, format: DocumentTextFormat): DocumentTextExtractionResult {
	const normalized = rawText
		.replace(/\r\n/g, "\n")
		.replace(/\r/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim()
	if (normalized.length > MAX_EXTRACTED_TEXT_CHARS) {
		const budget = Math.max(0, MAX_EXTRACTED_TEXT_CHARS - TRUNCATED_MARKER.length)
		return {
			ok: true,
			text: normalized.slice(0, budget).trimEnd() + TRUNCATED_MARKER,
			truncated: true,
			format,
		}
	}
	return {
		ok: true,
		text: normalized,
		truncated: false,
		format,
	}
}

function extractPlainText(bytes: Uint8Array, filename: string): DocumentTextExtractionResult {
	const checkLength = Math.min(bytes.length, 4096)
	for (let i = 0; i < checkLength; i++) {
		if (bytes[i] === 0) {
			return {
				ok: false,
				code: "unsupported",
				error: `Binary content detected in "${filename}".`,
			}
		}
	}
	try {
		const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
		return finalizeExtractedText(decoded, "plain")
	} catch {
		return {
			ok: false,
			code: "unsupported",
			error: `File "${filename}" is not valid UTF-8 text.`,
		}
	}
}

function isOle2EncryptedContainer(bytes: Uint8Array): boolean {
	return (
		bytes.length >= 8 &&
		bytes[0] === 0xd0 &&
		bytes[1] === 0xcf &&
		bytes[2] === 0x11 &&
		bytes[3] === 0xe0 &&
		bytes[4] === 0xa1 &&
		bytes[5] === 0xb1 &&
		bytes[6] === 0x1a &&
		bytes[7] === 0xe1
	)
}

function decodeXmlEntities(text: string): string {
	return text
		.replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
			const cp = Number.parseInt(hex, 16)
			return Number.isFinite(cp) ? String.fromCodePoint(cp) : ""
		})
		.replace(/&#(\d+);/g, (_m, dec) => {
			const cp = Number.parseInt(dec, 10)
			return Number.isFinite(cp) ? String.fromCodePoint(cp) : ""
		})
		.replace(/&amp;/g, "&")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
}

async function loadOfficeZip(bytes: Uint8Array) {
	if (isOle2EncryptedContainer(bytes)) {
		throw new EncryptedDocumentError("This Office document is password-protected / encrypted and cannot be extracted locally.")
	}
	const jsZip = await import("jszip")
	return jsZip.default.loadAsync(bytes as Uint8Array)
}

class EncryptedDocumentError extends Error {}

async function extractDocxText(bytes: Uint8Array): Promise<DocumentTextExtractionResult> {
	let zip: Awaited<ReturnType<typeof loadOfficeZip>>
	try {
		zip = await loadOfficeZip(bytes)
	} catch (e) {
		if (e instanceof EncryptedDocumentError) {
			return { ok: false, code: "encrypted", error: e.message }
		}
		return { ok: false, code: "corrupt", error: "Invalid or corrupted DOCX archive." }
	}

	if (zip.file("EncryptedPackage") != null) {
		return {
			ok: false,
			code: "encrypted",
			error: "This DOCX file is password-protected / encrypted and cannot be extracted.",
		}
	}

	const parts: string[] = []
	const xmlPaths = ["word/document.xml"]
	for (const name of Object.keys(zip.files).sort()) {
		if (/^word\/(header|footer)\d+\.xml$/i.test(name)) {
			xmlPaths.push(name)
		}
	}

	for (const path of xmlPaths) {
		const entry = zip.file(path)
		if (!entry) continue
		const xml = await entry.async("string")
		const withBreaks = xml
			.replace(/<\/w:p>/g, "\n")
			.replace(/<w:br\b[^>]*\/>/g, "\n")
			.replace(/<w:cr\b[^>]*\/>/g, "\n")
			.replace(/<w:tab\b[^>]*\/>/g, "\t")
			.replace(/<[^>]+>/g, "")
		const decoded = decodeXmlEntities(withBreaks).trim()
		if (decoded.length > 0) {
			parts.push(decoded)
		}
	}

	if (parts.length === 0 && zip.file("word/document.xml") == null) {
		return { ok: false, code: "corrupt", error: "Missing word/document.xml in DOCX archive." }
	}

	return finalizeExtractedText(parts.join("\n\n"), "docx")
}

async function extractXlsxText(bytes: Uint8Array): Promise<DocumentTextExtractionResult> {
	let zip: Awaited<ReturnType<typeof loadOfficeZip>>
	try {
		zip = await loadOfficeZip(bytes)
	} catch (e) {
		if (e instanceof EncryptedDocumentError) {
			return { ok: false, code: "encrypted", error: e.message }
		}
		return { ok: false, code: "corrupt", error: "Invalid or corrupted XLSX archive." }
	}

	if (zip.file("EncryptedPackage") != null) {
		return {
			ok: false,
			code: "encrypted",
			error: "This XLSX file is password-protected / encrypted and cannot be extracted.",
		}
	}

	const sharedStrings: string[] = []
	const sharedStringsEntry = zip.file("xl/sharedStrings.xml")
	if (sharedStringsEntry) {
		const ssXml = await sharedStringsEntry.async("string")
		const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g
		let match: RegExpExecArray | null
		while ((match = siRegex.exec(ssXml)) !== null) {
			const cellXml = match[1]
			const textRuns: string[] = []
			const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g
			let tMatch: RegExpExecArray | null
			while ((tMatch = tRegex.exec(cellXml)) !== null) {
				textRuns.push(decodeXmlEntities(tMatch[1]))
			}
			sharedStrings.push(textRuns.join(""))
		}
	}

	const sheetPaths = Object.keys(zip.files)
		.filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
		.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))

	if (sheetPaths.length === 0) {
		return { ok: false, code: "corrupt", error: "No worksheets found in XLSX archive." }
	}

	const sheetOutputs: string[] = []
	for (let sIdx = 0; sIdx < sheetPaths.length; sIdx++) {
		const sheetEntry = zip.file(sheetPaths[sIdx])
		if (!sheetEntry) continue
		const sheetXml = await sheetEntry.async("string")
		const rows: string[] = []
		const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g
		let rowMatch: RegExpExecArray | null
		while ((rowMatch = rowRegex.exec(sheetXml)) !== null) {
			const rowXml = rowMatch[1]
			const cells: string[] = []
			const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g
			let cellMatch: RegExpExecArray | null
			while ((cellMatch = cellRegex.exec(rowXml)) !== null) {
				const attrs = cellMatch[1]
				const inner = cellMatch[2]
				const typeMatch = /\bt=["']([^"']+)["']/.exec(attrs)
				const cellType = typeMatch ? typeMatch[1] : ""

				if (cellType === "inlineStr") {
					const inlineTexts: string[] = []
					const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g
					let tMatch: RegExpExecArray | null
					while ((tMatch = tRegex.exec(inner)) !== null) {
						inlineTexts.push(decodeXmlEntities(tMatch[1]))
					}
					cells.push(inlineTexts.join(""))
				} else {
					const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)
					const rawVal = vMatch ? decodeXmlEntities(vMatch[1]) : ""
					if (cellType === "s") {
						const idx = Number.parseInt(rawVal, 10)
						cells.push(Number.isFinite(idx) && sharedStrings[idx] != null ? sharedStrings[idx] : "")
					} else if (cellType === "b") {
						cells.push(rawVal === "1" ? "TRUE" : "FALSE")
					} else {
						cells.push(rawVal)
					}
				}
			}
			const rowLine = cells.join("\t").trimEnd()
			if (rowLine.length > 0) {
				rows.push(rowLine)
			}
		}
		if (rows.length > 0) {
			sheetOutputs.push(`Sheet ${sIdx + 1}:\n${rows.join("\n")}`)
		}
	}

	return finalizeExtractedText(sheetOutputs.join("\n\n"), "xlsx")
}

function bytesToLatin1(bytes: Uint8Array): string {
	const chunks: string[] = []
	const chunkSize = 0x8000
	for (let i = 0; i < bytes.length; i += chunkSize) {
		const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length))
		chunks.push(String.fromCharCode(...slice))
	}
	return chunks.join("")
}

async function extractPdfText(bytes: Uint8Array): Promise<DocumentTextExtractionResult> {
	const latin1 = bytesToLatin1(bytes)
	if (!latin1.startsWith("%PDF-")) {
		return { ok: false, code: "corrupt", error: "File does not appear to be a valid PDF." }
	}

	// Detect /Encrypt entry in trailer / document dictionary (outside binary streams where possible).
	if (/\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(latin1)) {
		return {
			ok: false,
			code: "encrypted",
			error: "This PDF is password-protected / encrypted and cannot be extracted.",
		}
	}

	const pako = (await import("pako")).default
	const extractedSegments: string[] = []
	let totalExtractedChars = 0

	const streamRegex = /stream\r?\n/g
	let streamMatch: RegExpExecArray | null
	while ((streamMatch = streamRegex.exec(latin1)) !== null) {
		const dataStart = streamMatch.index + streamMatch[0].length
		const endIdx = latin1.indexOf("endstream", dataStart)
		if (endIdx < 0) {
			break
		}

		// Trim optional EOL right before endstream
		let dataEnd = endIdx
		if (dataEnd > dataStart && latin1[dataEnd - 1] === "\n") dataEnd--
		if (dataEnd > dataStart && latin1[dataEnd - 1] === "\r") dataEnd--

		const dictWindowStart = Math.max(0, streamMatch.index - 1024)
		const dictHeader = latin1.slice(dictWindowStart, streamMatch.index)
		// Skip image / other non-content binary filters
		if (/\/(DCTDecode|JPXDecode|CCITTFaxDecode|JBIG2Decode)\b/.test(dictHeader)) {
			streamRegex.lastIndex = endIdx + 9
			continue
		}

		let streamBytes = bytes.subarray(dataStart, dataEnd)
		if (/\/FlateDecode\b|\/Fl\b/.test(dictHeader)) {
			try {
				streamBytes = pako.inflate(streamBytes)
			} catch {
				streamRegex.lastIndex = endIdx + 9
				continue
			}
		}

		const content = bytesToLatin1(streamBytes)
		if (content.includes("BT")) {
			const pageText = extractTextFromPdfContentStream(content)
			if (pageText.length > 0) {
				extractedSegments.push(pageText)
				totalExtractedChars += pageText.length
				if (totalExtractedChars >= MAX_EXTRACTED_TEXT_CHARS * 2) {
					break
				}
			}
		}

		streamRegex.lastIndex = endIdx + 9
	}

	return finalizeExtractedText(extractedSegments.join("\n\n"), "pdf")
}

function decodePdfLiteralString(raw: string): string {
	let out = ""
	for (let i = 0; i < raw.length; i++) {
		const ch = raw[i]
		if (ch !== "\\") {
			out += ch
			continue
		}
		if (i + 1 >= raw.length) break
		const next = raw[++i]
		switch (next) {
			case "n":
				out += "\n"
				break
			case "r":
				out += "\r"
				break
			case "t":
				out += "\t"
				break
			case "b":
				out += "\b"
				break
			case "f":
				out += "\f"
				break
			case "(":
			case ")":
			case "\\":
				out += next
				break
			case "\r":
				if (raw[i + 1] === "\n") i++
				break
			case "\n":
				break
			default:
				if (next >= "0" && next <= "7") {
					let oct = next
					for (let k = 0; k < 2 && i + 1 < raw.length; k++) {
						const c = raw[i + 1]
						if (c >= "0" && c <= "7") {
							oct += c
							i++
						} else {
							break
						}
					}
					out += String.fromCharCode(Number.parseInt(oct, 8))
				} else {
					out += next
				}
				break
		}
	}
	return out
}

function decodePdfHexString(hexRaw: string): string {
	const cleaned = hexRaw.replace(/[^0-9a-fA-F]/g, "")
	const padded = cleaned.length % 2 === 1 ? `${cleaned}0` : cleaned
	const bytes = new Uint8Array(padded.length / 2)
	for (let i = 0; i < padded.length; i += 2) {
		bytes[i / 2] = Number.parseInt(padded.slice(i, i + 2), 16)
	}
	// UTF-16BE BOM
	if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
		let out = ""
		for (let i = 2; i + 1 < bytes.length; i += 2) {
			const code = (bytes[i] << 8) | bytes[i + 1]
			if (code !== 0) out += String.fromCharCode(code)
		}
		return out
	}
	return bytesToLatin1(bytes)
}

function extractTextFromPdfContentStream(content: string): string {
	const blocks = content.match(/\bBT\b[\s\S]*?\bET\b/g)
	if (!blocks) return ""

	const lines: string[] = []
	for (const block of blocks) {
		let currentLine = ""
		let lastOperand: string | null = null
		let lastArray: Array<string | number> | null = null

		let i = 0
		const len = block.length
		while (i < len) {
			const ch = block[i]
			if (/\s/.test(ch)) {
				i++
				continue
			}
			// Literal string (...) with nested parens
			if (ch === "(") {
				let depth = 1
				let raw = ""
				i++
				while (i < len && depth > 0) {
					const c = block[i]
					if (c === "\\" && i + 1 < len) {
						raw += c + block[i + 1]
						i += 2
						continue
					}
					if (c === "(") depth++
					else if (c === ")") {
						depth--
						if (depth === 0) {
							i++
							break
						}
					}
					raw += c
					i++
				}
				lastOperand = decodePdfLiteralString(raw)
				continue
			}
			// Hex string <...> (skip << >> dict delimiters)
			if (ch === "<") {
				if (block[i + 1] === "<") {
					i += 2
					continue
				}
				const end = block.indexOf(">", i + 1)
				if (end < 0) break
				lastOperand = decodePdfHexString(block.slice(i + 1, end))
				i = end + 1
				continue
			}
			// TJ array [...]
			if (ch === "[") {
				const arr: Array<string | number> = []
				i++
				while (i < len && block[i] !== "]") {
					const c = block[i]
					if (/\s/.test(c)) {
						i++
						continue
					}
					if (c === "(") {
						let depth = 1
						let raw = ""
						i++
						while (i < len && depth > 0) {
							const sc = block[i]
							if (sc === "\\" && i + 1 < len) {
								raw += sc + block[i + 1]
								i += 2
								continue
							}
							if (sc === "(") depth++
							else if (sc === ")") {
								depth--
								if (depth === 0) {
									i++
									break
								}
							}
							raw += sc
							i++
						}
						arr.push(decodePdfLiteralString(raw))
						continue
					}
					if (c === "<") {
						const end = block.indexOf(">", i + 1)
						if (end < 0) break
						arr.push(decodePdfHexString(block.slice(i + 1, end)))
						i = end + 1
						continue
					}
					let tok = ""
					while (i < len && !/[\s\]\[()<>]/.test(block[i])) {
						tok += block[i]
						i++
					}
					const num = Number(tok)
					if (!Number.isNaN(num)) arr.push(num)
				}
				if (block[i] === "]") i++
				lastArray = arr
				continue
			}

			if (ch === "'" || ch === '"') {
				if (currentLine.trim().length > 0) {
					lines.push(currentLine.trim())
					currentLine = ""
				}
				if (lastOperand != null) {
					currentLine += lastOperand
					lastOperand = null
				}
				i++
				continue
			}

			// Read keyword/operator/number token
			let token = ""
			while (i < len && !/[\s()<>[\]{}/%]/.test(block[i])) {
				token += block[i]
				i++
			}
			if (token.length === 0) {
				i++
				continue
			}
			if (token === "Tj") {
				if (lastOperand != null) {
					currentLine += lastOperand
					lastOperand = null
				}
			} else if (token === "TJ") {
				if (lastArray != null) {
					for (const item of lastArray) {
						if (typeof item === "string") {
							currentLine += item
						} else if (item < -120 && !currentLine.endsWith(" ")) {
							currentLine += " "
						}
					}
					lastArray = null
				}
			} else if (token === "T*" || token === "Td" || token === "TD" || token === "Tm") {
				if (currentLine.trim().length > 0) {
					lines.push(currentLine.trim())
					currentLine = ""
				}
			}
		}
		if (currentLine.trim().length > 0) {
			lines.push(currentLine.trim())
		}
	}

	return lines.join("\n")
}
