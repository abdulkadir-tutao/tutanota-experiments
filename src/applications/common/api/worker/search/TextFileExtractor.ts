import { TutanotaError } from "@tutao/app-env"

export const MAX_FILE_SIZE_BYTES_MOBILE = 2 * 1024 * 1024 // 2 MB
export const MAX_FILE_SIZE_BYTES_DESKTOP = 5 * 1024 * 1024 // 5 MB

export const MAX_EXTRACTED_TEXT_LENGTH_MOBILE = 100 * 1024 // 100 KB
export const MAX_EXTRACTED_TEXT_LENGTH_DESKTOP = 250 * 1024 // 250 KB

export const SUPPORTED_TEXT_MIME_TYPES: ReadonlySet<string> = new Set([
	"text/plain",
	"text/markdown",
	"text/x-markdown",
	"text/csv",
	"text/html",
	"application/xhtml+xml",
	"application/json",
	"application/xml",
	"text/xml",
	"text/yaml",
	"text/x-yaml",
	"application/yaml",
	"application/x-yaml",
])

export const SUPPORTED_TEXT_EXTENSIONS: ReadonlySet<string> = new Set([".txt", ".md", ".csv", ".json", ".xml", ".html", ".htm", ".log", ".yaml", ".yml"])

const MARKUP_MIME_TYPES: ReadonlySet<string> = new Set(["text/html", "application/xhtml+xml", "application/xml", "text/xml"])
const MARKUP_EXTENSIONS: ReadonlySet<string> = new Set([".html", ".htm", ".xml"])

const BINARY_PROBE_BYTES = 8192

const NAMED_ENTITIES: Record<string, string> = {
	"&nbsp;": " ",
	"&amp;": "&",
	"&lt;": "<",
	"&gt;": ">",
	"&quot;": '"',
	"&apos;": "'",
	"&#39;": "'",
}

export class UnparseableFileContentError extends TutanotaError {
	constructor(message: string) {
		super("UnparseableFileContentError", message)
	}
}

export type TextExtractionResult = {
	text: string
	truncated: boolean
	byteLength: number
}

export function getMaxFileSizeBytes(isMobile: boolean): number {
	return isMobile ? MAX_FILE_SIZE_BYTES_MOBILE : MAX_FILE_SIZE_BYTES_DESKTOP
}

export function getMaxExtractedTextLength(isMobile: boolean): number {
	return isMobile ? MAX_EXTRACTED_TEXT_LENGTH_MOBILE : MAX_EXTRACTED_TEXT_LENGTH_DESKTOP
}

export function isWithinFileSizeLimit(sizeBytes: number, isMobile: boolean): boolean {
	return Number.isFinite(sizeBytes) && sizeBytes >= 0 && sizeBytes <= getMaxFileSizeBytes(isMobile)
}

export function normalizeMimeType(mimeType: string | null | undefined): string {
	if (!mimeType) return ""
	const semicolonIndex = mimeType.indexOf(";")
	const base = semicolonIndex === -1 ? mimeType : mimeType.slice(0, semicolonIndex)
	return base.trim().toLowerCase()
}

export function getFileExtension(fileName: string): string {
	const trimmed = fileName.trim().toLowerCase()
	const lastDot = trimmed.lastIndexOf(".")
	const lastSlash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"))
	if (lastDot <= 0 || lastDot <= lastSlash) {
		return ""
	}
	return trimmed.slice(lastDot)
}

export function isEligibleTextFile(fileName: string, mimeType?: string | null): boolean {
	const normalizedMime = normalizeMimeType(mimeType)
	if (SUPPORTED_TEXT_MIME_TYPES.has(normalizedMime)) {
		return true
	}
	if (
		normalizedMime !== "" &&
		normalizedMime !== "application/octet-stream" &&
		normalizedMime !== "binary/octet-stream" &&
		!normalizedMime.startsWith("text/")
	) {
		return false
	}
	return SUPPORTED_TEXT_EXTENSIONS.has(getFileExtension(fileName))
}

export function isMarkupFile(fileName: string, mimeType?: string | null): boolean {
	const normalizedMime = normalizeMimeType(mimeType)
	if (MARKUP_MIME_TYPES.has(normalizedMime)) {
		return true
	}
	return MARKUP_EXTENSIONS.has(getFileExtension(fileName))
}

function decodeHtmlEntities(input: string): string {
	return input.replace(/&(?:#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match) => {
		const lower = match.toLowerCase()
		if (lower in NAMED_ENTITIES) {
			return NAMED_ENTITIES[lower]
		}
		if (lower.startsWith("&#x")) {
			const codePoint = Number.parseInt(lower.slice(3, -1), 16)
			if (!Number.isNaN(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
				return String.fromCodePoint(codePoint)
			}
		} else if (lower.startsWith("&#")) {
			const codePoint = Number.parseInt(lower.slice(2, -1), 10)
			if (!Number.isNaN(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
				return String.fromCodePoint(codePoint)
			}
		}
		return match
	})
}

function stripMarkup(raw: string): string {
	let stripped = raw
		.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, " ")
		.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
		.replace(/<!--[\s\S]*?-->/g, " ")
		.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, " $1 ")
		.replace(/<[^>]+>/g, " ")
	return decodeHtmlEntities(stripped)
}

function capTextLength(text: string, maxLength: number): { text: string; truncated: boolean } {
	if (text.length <= maxLength) {
		return { text, truncated: false }
	}
	let end = maxLength
	if (end > 0) {
		const lastCodeUnit = text.charCodeAt(end - 1)
		// Avoid splitting a UTF-16 surrogate pair
		if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) {
			end--
		}
	}
	return { text: text.slice(0, end).trimEnd(), truncated: true }
}

/**
 * Extracts normalized searchable plain text from decrypted text-based files
 * while enforcing strict size and binary-content guardrails.
 */
export class TextFileExtractor {
	private readonly decoder = new TextDecoder("utf-8", { fatal: false })

	extract(bytes: Uint8Array, fileName: string, mimeType: string | null | undefined, isMobile: boolean): TextExtractionResult {
		const byteLength = bytes.byteLength
		if (byteLength === 0) {
			return { text: "", truncated: false, byteLength: 0 }
		}

		const probeLen = Math.min(byteLength, BINARY_PROBE_BYTES)
		for (let i = 0; i < probeLen; i++) {
			if (bytes[i] === 0) {
				throw new UnparseableFileContentError(`Binary content (NUL byte) detected in "${fileName}"`)
			}
		}

		let decoded = this.decoder.decode(bytes)
		if (decoded.startsWith("\uFEFF")) {
			decoded = decoded.slice(1)
		}

		if (isMarkupFile(fileName, mimeType)) {
			decoded = stripMarkup(decoded)
		}

		const normalized = decoded.replace(/\s+/g, " ").trim()
		const capped = capTextLength(normalized, getMaxExtractedTextLength(isMobile))
		return {
			text: capped.text,
			truncated: capped.truncated,
			byteLength,
		}
	}
}

export const defaultTextFileExtractor = new TextFileExtractor()

export function extractTextFromFile(bytes: Uint8Array, fileName: string, mimeType: string | null | undefined, isMobile: boolean): TextExtractionResult {
	return defaultTextFileExtractor.extract(bytes, fileName, mimeType, isMobile)
}
