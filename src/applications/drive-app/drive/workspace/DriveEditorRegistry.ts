import { Icons } from "../../../../ui/base/icons/Icons"

export type DriveWorkspaceKind = "image" | "pdf" | "audio" | "video" | "text" | "office"
export type DriveOfficeCategory = "writer" | "calc" | "impress"

export interface DriveEditorDescriptor {
	readonly kind: DriveWorkspaceKind
	readonly editable: boolean
	readonly badgeLabel: string
	readonly icon: Icons
	readonly mimeType: string
	readonly extension: string
	readonly officeCategory?: DriveOfficeCategory
}

export type DriveNewFileTemplateId = "txt" | "docx" | "odt" | "xlsx" | "ods" | "pptx" | "odp"

export interface DriveNewFileTemplate {
	readonly id: DriveNewFileTemplateId
	readonly label: string
	readonly defaultFileName: string
	readonly mimeType: string
	readonly extension: string
	readonly icon: Icons
}

export const MAX_EDITABLE_TEXT_BYTES = 2 * 1024 * 1024

const DESCRIPTOR_BY_EXTENSION: Readonly<Record<string, DriveEditorDescriptor>> = {
	// Images (read-only)
	".png": {
		kind: "image",
		editable: false,
		badgeLabel: "PNG",
		icon: Icons.PictureFilled,
		mimeType: "image/png",
		extension: ".png",
	},
	".jpg": {
		kind: "image",
		editable: false,
		badgeLabel: "JPEG",
		icon: Icons.PictureFilled,
		mimeType: "image/jpeg",
		extension: ".jpg",
	},
	".jpeg": {
		kind: "image",
		editable: false,
		badgeLabel: "JPEG",
		icon: Icons.PictureFilled,
		mimeType: "image/jpeg",
		extension: ".jpeg",
	},
	".webp": {
		kind: "image",
		editable: false,
		badgeLabel: "WebP",
		icon: Icons.PictureFilled,
		mimeType: "image/webp",
		extension: ".webp",
	},
	".gif": {
		kind: "image",
		editable: false,
		badgeLabel: "GIF",
		icon: Icons.PictureFilled,
		mimeType: "image/gif",
		extension: ".gif",
	},
	".svg": {
		kind: "image",
		editable: false,
		badgeLabel: "SVG",
		icon: Icons.PictureFilled,
		mimeType: "image/svg+xml",
		extension: ".svg",
	},

	// PDF (read-only)
	".pdf": {
		kind: "pdf",
		editable: false,
		badgeLabel: "PDF",
		icon: Icons.PDFFilled,
		mimeType: "application/pdf",
		extension: ".pdf",
	},

	// Audio (read-only)
	".mp3": {
		kind: "audio",
		editable: false,
		badgeLabel: "MP3",
		icon: Icons.AudioFilled,
		mimeType: "audio/mpeg",
		extension: ".mp3",
	},
	".wav": {
		kind: "audio",
		editable: false,
		badgeLabel: "WAV",
		icon: Icons.AudioFilled,
		mimeType: "audio/wav",
		extension: ".wav",
	},
	".ogg": {
		kind: "audio",
		editable: false,
		badgeLabel: "OGG",
		icon: Icons.AudioFilled,
		mimeType: "audio/ogg",
		extension: ".ogg",
	},

	// Video (read-only)
	".mp4": {
		kind: "video",
		editable: false,
		badgeLabel: "MP4",
		icon: Icons.VideoFilled,
		mimeType: "video/mp4",
		extension: ".mp4",
	},
	".webm": {
		kind: "video",
		editable: false,
		badgeLabel: "WebM",
		icon: Icons.VideoFilled,
		mimeType: "video/webm",
		extension: ".webm",
	},

	// Plain text / code (preview + editable <= 2 MB)
	".txt": {
		kind: "text",
		editable: true,
		badgeLabel: "TXT",
		icon: Icons.TextFilled,
		mimeType: "text/plain",
		extension: ".txt",
	},
	".md": {
		kind: "text",
		editable: true,
		badgeLabel: "MD",
		icon: Icons.Code,
		mimeType: "text/markdown",
		extension: ".md",
	},
	".json": {
		kind: "text",
		editable: true,
		badgeLabel: "JSON",
		icon: Icons.Code,
		mimeType: "application/json",
		extension: ".json",
	},
	".log": {
		kind: "text",
		editable: true,
		badgeLabel: "LOG",
		icon: Icons.TextFilled,
		mimeType: "text/plain",
		extension: ".log",
	},
	".yaml": {
		kind: "text",
		editable: true,
		badgeLabel: "YAML",
		icon: Icons.Code,
		mimeType: "text/yaml",
		extension: ".yaml",
	},
	".yml": {
		kind: "text",
		editable: true,
		badgeLabel: "YAML",
		icon: Icons.Code,
		mimeType: "text/yaml",
		extension: ".yml",
	},

	// Office (ZetaOffice WASM)
	".docx": {
		kind: "office",
		editable: true,
		badgeLabel: "DOCX",
		icon: Icons.EmptyDocumentFilled,
		mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		extension: ".docx",
		officeCategory: "writer",
	},
	".odt": {
		kind: "office",
		editable: true,
		badgeLabel: "ODT",
		icon: Icons.EmptyDocumentFilled,
		mimeType: "application/vnd.oasis.opendocument.text",
		extension: ".odt",
		officeCategory: "writer",
	},
	".rtf": {
		kind: "office",
		editable: true,
		badgeLabel: "RTF",
		icon: Icons.EmptyDocumentFilled,
		mimeType: "application/rtf",
		extension: ".rtf",
		officeCategory: "writer",
	},
	".xlsx": {
		kind: "office",
		editable: true,
		badgeLabel: "XLSX",
		icon: Icons.EmptyDocumentFilled,
		mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		extension: ".xlsx",
		officeCategory: "calc",
	},
	".ods": {
		kind: "office",
		editable: true,
		badgeLabel: "ODS",
		icon: Icons.EmptyDocumentFilled,
		mimeType: "application/vnd.oasis.opendocument.spreadsheet",
		extension: ".ods",
		officeCategory: "calc",
	},
	".csv": {
		kind: "office",
		editable: true,
		badgeLabel: "CSV",
		icon: Icons.EmptyDocumentFilled,
		mimeType: "text/csv",
		extension: ".csv",
		officeCategory: "calc",
	},
	".pptx": {
		kind: "office",
		editable: true,
		badgeLabel: "PPTX",
		icon: Icons.EmptyDocumentFilled,
		mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
		extension: ".pptx",
		officeCategory: "impress",
	},
	".odp": {
		kind: "office",
		editable: true,
		badgeLabel: "ODP",
		icon: Icons.EmptyDocumentFilled,
		mimeType: "application/vnd.oasis.opendocument.presentation",
		extension: ".odp",
		officeCategory: "impress",
	},
}

const MIME_TO_EXTENSION: Readonly<Record<string, string>> = {
	"image/png": ".png",
	"image/jpeg": ".jpg",
	"image/jpg": ".jpg",
	"image/webp": ".webp",
	"image/gif": ".gif",
	"image/svg+xml": ".svg",
	"application/pdf": ".pdf",
	"audio/mpeg": ".mp3",
	"audio/mp3": ".mp3",
	"audio/wav": ".wav",
	"audio/x-wav": ".wav",
	"audio/wave": ".wav",
	"audio/ogg": ".ogg",
	"video/mp4": ".mp4",
	"video/webm": ".webm",
	"text/plain": ".txt",
	"text/markdown": ".md",
	"text/x-markdown": ".md",
	"application/json": ".json",
	"text/json": ".json",
	"text/yaml": ".yaml",
	"application/yaml": ".yaml",
	"application/x-yaml": ".yaml",
	"text/x-yaml": ".yaml",
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
	"application/vnd.oasis.opendocument.text": ".odt",
	"application/rtf": ".rtf",
	"text/rtf": ".rtf",
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
	"application/vnd.oasis.opendocument.spreadsheet": ".ods",
	"text/csv": ".csv",
	"application/csv": ".csv",
	"application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
	"application/vnd.oasis.opendocument.presentation": ".odp",
}

const GENERIC_BINARY_MIMES = new Set(["", "application/octet-stream", "binary/octet-stream"])

export const DRIVE_NEW_FILE_TEMPLATES: readonly DriveNewFileTemplate[] = [
	{
		id: "txt",
		label: "New Text File (.txt)",
		defaultFileName: "Untitled.txt",
		mimeType: "text/plain",
		extension: ".txt",
		icon: Icons.TextFilled,
	},
	{
		id: "docx",
		label: "New Document (.docx)",
		defaultFileName: "Untitled.docx",
		mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		extension: ".docx",
		icon: Icons.EmptyDocumentFilled,
	},
	{
		id: "odt",
		label: "New Document (.odt)",
		defaultFileName: "Untitled.odt",
		mimeType: "application/vnd.oasis.opendocument.text",
		extension: ".odt",
		icon: Icons.EmptyDocumentFilled,
	},
	{
		id: "xlsx",
		label: "New Spreadsheet (.xlsx)",
		defaultFileName: "Untitled.xlsx",
		mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		extension: ".xlsx",
		icon: Icons.EmptyDocumentFilled,
	},
	{
		id: "ods",
		label: "New Spreadsheet (.ods)",
		defaultFileName: "Untitled.ods",
		mimeType: "application/vnd.oasis.opendocument.spreadsheet",
		extension: ".ods",
		icon: Icons.EmptyDocumentFilled,
	},
	{
		id: "pptx",
		label: "New Presentation (.pptx)",
		defaultFileName: "Untitled.pptx",
		mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
		extension: ".pptx",
		icon: Icons.EmptyDocumentFilled,
	},
	{
		id: "odp",
		label: "New Presentation (.odp)",
		defaultFileName: "Untitled.odp",
		mimeType: "application/vnd.oasis.opendocument.presentation",
		extension: ".odp",
		icon: Icons.EmptyDocumentFilled,
	},
]

export function getTemplateById(templateId: DriveNewFileTemplateId): DriveNewFileTemplate {
	const found = DRIVE_NEW_FILE_TEMPLATES.find((t) => t.id === templateId)
	if (!found) {
		throw new Error(`Unknown template id: ${templateId}`)
	}
	return found
}

export function normalizeMimeType(mimeType: string | null | undefined): string {
	if (!mimeType) return ""
	const [base] = mimeType.split(";", 1)
	return (base ?? "").trim().toLowerCase()
}

export function getLowercaseExtension(fileName: string): string {
	const trimmed = fileName.trim()
	const lastDot = trimmed.lastIndexOf(".")
	if (lastDot <= 0 || lastDot === trimmed.length - 1) {
		return ""
	}
	return trimmed.slice(lastDot).toLowerCase()
}

/**
 * Resolves the in-app preview/editor descriptor by MIME type and case-insensitive file extension.
 * Always falls back to the extension when MIME is empty, generic (`application/octet-stream`), or unrecognized.
 * Returns `null` for unsupported types so the caller can fall back to the existing download flow.
 */
export function resolveDriveEditor(mimeType: string | null | undefined, fileName: string): DriveEditorDescriptor | null {
	const cleanMime = normalizeMimeType(mimeType)
	const ext = getLowercaseExtension(fileName)
	const extDescriptor = ext ? (DESCRIPTOR_BY_EXTENSION[ext] ?? null) : null

	// Browsers/systems frequently tag .csv, .rtf, .md, .json, .yaml, .log as text/plain.
	// Prefer the specific extension descriptor when present.
	if (cleanMime === "text/plain" && extDescriptor != null) {
		return extDescriptor
	}

	if (!GENERIC_BINARY_MIMES.has(cleanMime)) {
		const mappedExt = MIME_TO_EXTENSION[cleanMime]
		if (mappedExt) {
			const mimeDescriptor = DESCRIPTOR_BY_EXTENSION[mappedExt]
			if (mimeDescriptor) {
				return extDescriptor && extDescriptor.kind === mimeDescriptor.kind ? extDescriptor : mimeDescriptor
			}
		}
	}

	return extDescriptor
}
