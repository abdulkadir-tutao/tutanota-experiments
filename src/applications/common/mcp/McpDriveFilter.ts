export const MCP_DRIVE_MAX_FILE_BYTES = 512 * 1024

const ALLOWED_TEXT_MIME_TYPES = new Set([
	"text/plain",
	"text/markdown",
	"text/x-markdown",
	"text/csv",
	"text/tab-separated-values",
	"application/json",
	"text/json",
])

const ALLOWED_TEXT_EXTENSIONS = new Set([".txt", ".md", ".markdown", ".csv", ".tsv", ".json"])

const EXTENSION_TO_MIME: Record<string, string> = {
	".txt": "text/plain",
	".md": "text/markdown",
	".markdown": "text/markdown",
	".json": "application/json",
	".csv": "text/csv",
	".tsv": "text/tab-separated-values",
}

export type DriveFileValidationResult = { ok: true } | { ok: false; reason: string }

export type DriveDecodeResult = { ok: true; text: string } | { ok: false; reason: string }

export type DriveFilenameCreateValidationResult = { ok: true; mimeType: string } | { ok: false; reason: string }

export type DriveTextContentCreateValidationResult = { ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; reason: string }

function getLowercaseExtension(fileName: string): string {
	const lastDot = fileName.lastIndexOf(".")
	if (lastDot <= 0 || lastDot === fileName.length - 1) {
		return ""
	}
	return fileName.slice(lastDot).toLowerCase()
}

function normalizeMimeType(mimeType: string): string {
	const [base] = mimeType.split(";", 1)
	return (base ?? "").trim().toLowerCase()
}

/**
 * Validates Drive file metadata before downloading or decrypting blobs:
 * restricts reads to UTF-8 text/markdown/CSV/JSON files under 512 KB.
 */
export function validateDriveFileForMcpRead(file: { name: string; mimeType: string; size: number | string }): DriveFileValidationResult {
	const numericSize = typeof file.size === "number" ? file.size : Number(file.size)
	if (!Number.isFinite(numericSize) || numericSize < 0) {
		return { ok: false, reason: "Invalid Drive file size metadata." }
	}
	if (numericSize > MCP_DRIVE_MAX_FILE_BYTES) {
		return {
			ok: false,
			reason: `File "${file.name}" exceeds the ${MCP_DRIVE_MAX_FILE_BYTES} byte limit (${numericSize} bytes).`,
		}
	}

	const normalizedMime = normalizeMimeType(file.mimeType)
	if (ALLOWED_TEXT_MIME_TYPES.has(normalizedMime)) {
		return { ok: true }
	}

	const extension = getLowercaseExtension(file.name)
	if ((normalizedMime === "" || normalizedMime === "application/octet-stream") && ALLOWED_TEXT_EXTENSIONS.has(extension)) {
		return { ok: true }
	}

	return {
		ok: false,
		reason: `Unsupported file type for "${file.name}" (${normalizedMime || "unknown MIME"}). Only UTF-8 text, markdown, CSV, and JSON files are supported.`,
	}
}

/**
 * Validates byte size and UTF-8 integrity before returning decrypted Drive file text over MCP.
 */
export function decodeUtf8DriveContent(bytes: Uint8Array): DriveDecodeResult {
	if (bytes.byteLength > MCP_DRIVE_MAX_FILE_BYTES) {
		return {
			ok: false,
			reason: `Decrypted file exceeds the ${MCP_DRIVE_MAX_FILE_BYTES} byte limit (${bytes.byteLength} bytes).`,
		}
	}

	if (bytes.includes(0)) {
		return {
			ok: false,
			reason: "File appears to be binary (contains NUL bytes) and cannot be read as UTF-8 text.",
		}
	}

	try {
		const decoder = new TextDecoder("utf-8", { fatal: true })
		return { ok: true, text: decoder.decode(bytes) }
	} catch {
		return {
			ok: false,
			reason: "File content is not valid UTF-8 text.",
		}
	}
}

/**
 * Validates a filename for MCP Drive text file creation, blocking path traversal,
 * control characters, and non-text extensions.
 */
export function validateDriveFilenameForCreate(filename: string): DriveFilenameCreateValidationResult {
	if (!filename || filename.trim() !== filename || filename.length === 0 || filename.length > 255) {
		return { ok: false, reason: "Filename must be non-empty without leading or trailing whitespace and at most 255 characters." }
	}
	if (filename.includes("/") || filename.includes("\\") || filename.includes("..") || filename === "." || /[\x00-\x1f\x7f]/.test(filename)) {
		return { ok: false, reason: `Invalid filename "${filename}": path separators and control characters are not allowed.` }
	}

	const extension = getLowercaseExtension(filename)
	const mimeType = EXTENSION_TO_MIME[extension]
	if (!mimeType) {
		return {
			ok: false,
			reason: `Unsupported file extension for "${filename}". Allowed extensions: .txt, .md, .markdown, .json, .csv, .tsv.`,
		}
	}
	return { ok: true, mimeType }
}

/**
 * Encodes UTF-8 file contents for MCP Drive file creation and enforces the 512 KB size limit.
 */
export function validateDriveTextContentForCreate(content: string): DriveTextContentCreateValidationResult {
	const encoded = new TextEncoder().encode(content)
	const buffer = new ArrayBuffer(encoded.byteLength)
	const bytes = new Uint8Array(buffer)
	bytes.set(encoded)
	if (bytes.byteLength > MCP_DRIVE_MAX_FILE_BYTES) {
		return {
			ok: false,
			reason: `File content exceeds the ${MCP_DRIVE_MAX_FILE_BYTES} byte limit (${bytes.byteLength} bytes).`,
		}
	}
	return { ok: true, bytes }
}
