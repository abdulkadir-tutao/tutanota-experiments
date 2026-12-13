import { Icons } from "../../../../ui/base/icons/Icons"
import { theme } from "../../../../ui/theme"
import { DriveEditorKind, DriveEditorRoute } from "./DriveEditorTypes"

interface RouteDefinition {
	readonly kind: DriveEditorKind
	readonly editable: boolean
	readonly defaultMimeType: string
	readonly badgeLabel: string
}

const EXTENSION_ROUTES: Record<string, RouteDefinition> = {
	// Images (read-only)
	".png": { kind: "image", editable: false, defaultMimeType: "image/png", badgeLabel: "PNG" },
	".jpg": { kind: "image", editable: false, defaultMimeType: "image/jpeg", badgeLabel: "JPEG" },
	".jpeg": { kind: "image", editable: false, defaultMimeType: "image/jpeg", badgeLabel: "JPEG" },
	".webp": { kind: "image", editable: false, defaultMimeType: "image/webp", badgeLabel: "WEBP" },
	".gif": { kind: "image", editable: false, defaultMimeType: "image/gif", badgeLabel: "GIF" },
	".svg": { kind: "image", editable: false, defaultMimeType: "image/svg+xml", badgeLabel: "SVG" },

	// PDF (read-only)
	".pdf": { kind: "pdf", editable: false, defaultMimeType: "application/pdf", badgeLabel: "PDF" },

	// Audio (read-only)
	".mp3": { kind: "audio", editable: false, defaultMimeType: "audio/mpeg", badgeLabel: "MP3" },
	".wav": { kind: "audio", editable: false, defaultMimeType: "audio/wav", badgeLabel: "WAV" },
	".ogg": { kind: "audio", editable: false, defaultMimeType: "audio/ogg", badgeLabel: "OGG" },

	// Video (read-only)
	".mp4": { kind: "video", editable: false, defaultMimeType: "video/mp4", badgeLabel: "MP4" },
	".webm": { kind: "video", editable: false, defaultMimeType: "video/webm", badgeLabel: "WEBM" },

	// Plain text / code (preview + 2 MB edit cap)
	".txt": { kind: "plaintext", editable: true, defaultMimeType: "text/plain", badgeLabel: "TXT" },
	".json": { kind: "plaintext", editable: true, defaultMimeType: "application/json", badgeLabel: "JSON" },
	".log": { kind: "plaintext", editable: true, defaultMimeType: "text/plain", badgeLabel: "LOG" },
	".yaml": { kind: "plaintext", editable: true, defaultMimeType: "text/yaml", badgeLabel: "YAML" },
	".yml": { kind: "plaintext", editable: true, defaultMimeType: "text/yaml", badgeLabel: "YAML" },

	// Docs (TipTap)
	".md": { kind: "docs", editable: true, defaultMimeType: "text/markdown", badgeLabel: "MD" },
	".markdown": { kind: "docs", editable: true, defaultMimeType: "text/markdown", badgeLabel: "MD" },
	".html": { kind: "docs", editable: true, defaultMimeType: "text/html", badgeLabel: "HTML" },
	".htm": { kind: "docs", editable: true, defaultMimeType: "text/html", badgeLabel: "HTML" },
	".docx": {
		kind: "docs",
		editable: true,
		defaultMimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
		badgeLabel: "DOCX",
	},

	// Sheets (Univer OSS)
	".csv": { kind: "sheets", editable: true, defaultMimeType: "text/csv", badgeLabel: "CSV" },
	".xlsx": {
		kind: "sheets",
		editable: true,
		defaultMimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		badgeLabel: "XLSX",
	},

	// Slides (@pptx-editor.dev/core)
	".pptx": {
		kind: "slides",
		editable: true,
		defaultMimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
		badgeLabel: "PPTX",
	},
}

const MIME_ROUTES: Record<string, RouteDefinition & { readonly defaultExtension: string }> = {
	"image/png": { ...EXTENSION_ROUTES[".png"], defaultExtension: ".png" },
	"image/jpeg": { ...EXTENSION_ROUTES[".jpg"], defaultExtension: ".jpg" },
	"image/jpg": { ...EXTENSION_ROUTES[".jpg"], defaultExtension: ".jpg" },
	"image/webp": { ...EXTENSION_ROUTES[".webp"], defaultExtension: ".webp" },
	"image/gif": { ...EXTENSION_ROUTES[".gif"], defaultExtension: ".gif" },
	"image/svg+xml": { ...EXTENSION_ROUTES[".svg"], defaultExtension: ".svg" },
	"application/pdf": { ...EXTENSION_ROUTES[".pdf"], defaultExtension: ".pdf" },
	"audio/mpeg": { ...EXTENSION_ROUTES[".mp3"], defaultExtension: ".mp3" },
	"audio/mp3": { ...EXTENSION_ROUTES[".mp3"], defaultExtension: ".mp3" },
	"audio/wav": { ...EXTENSION_ROUTES[".wav"], defaultExtension: ".wav" },
	"audio/x-wav": { ...EXTENSION_ROUTES[".wav"], defaultExtension: ".wav" },
	"audio/wave": { ...EXTENSION_ROUTES[".wav"], defaultExtension: ".wav" },
	"audio/ogg": { ...EXTENSION_ROUTES[".ogg"], defaultExtension: ".ogg" },
	"video/mp4": { ...EXTENSION_ROUTES[".mp4"], defaultExtension: ".mp4" },
	"video/webm": { ...EXTENSION_ROUTES[".webm"], defaultExtension: ".webm" },
	"text/plain": { ...EXTENSION_ROUTES[".txt"], defaultExtension: ".txt" },
	"application/json": { ...EXTENSION_ROUTES[".json"], defaultExtension: ".json" },
	"text/json": { ...EXTENSION_ROUTES[".json"], defaultExtension: ".json" },
	"text/yaml": { ...EXTENSION_ROUTES[".yaml"], defaultExtension: ".yaml" },
	"text/x-yaml": { ...EXTENSION_ROUTES[".yaml"], defaultExtension: ".yaml" },
	"application/yaml": { ...EXTENSION_ROUTES[".yaml"], defaultExtension: ".yaml" },
	"application/x-yaml": { ...EXTENSION_ROUTES[".yaml"], defaultExtension: ".yaml" },
	"text/markdown": { ...EXTENSION_ROUTES[".md"], defaultExtension: ".md" },
	"text/x-markdown": { ...EXTENSION_ROUTES[".md"], defaultExtension: ".md" },
	"text/html": { ...EXTENSION_ROUTES[".html"], defaultExtension: ".html" },
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
		...EXTENSION_ROUTES[".docx"],
		defaultExtension: ".docx",
	},
	"text/csv": { ...EXTENSION_ROUTES[".csv"], defaultExtension: ".csv" },
	"application/csv": { ...EXTENSION_ROUTES[".csv"], defaultExtension: ".csv" },
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
		...EXTENSION_ROUTES[".xlsx"],
		defaultExtension: ".xlsx",
	},
	"application/vnd.openxmlformats-officedocument.presentationml.presentation": {
		...EXTENSION_ROUTES[".pptx"],
		defaultExtension: ".pptx",
	},
}

export function normalizeMimeType(mimeType: string | null | undefined): string {
	if (!mimeType) return ""
	const [base] = mimeType.split(";", 1)
	return (base ?? "").trim().toLowerCase()
}

export function extractLowerExtension(fileName: string): string {
	const trimmed = fileName.trim()
	const lastDot = trimmed.lastIndexOf(".")
	if (lastDot <= 0 || lastDot === trimmed.length - 1) {
		return ""
	}
	return trimmed.slice(lastDot).toLowerCase()
}

/**
 * Resolves the appropriate in-app preview or office editor route using BOTH MIME type
 * and case-insensitive file extension. Falls back to extension when MIME is empty,
 * generic `application/octet-stream`, or generic `text/plain` for richer formats like `.csv` / `.md` / `.json`.
 */
export function resolveDriveEditor(mimeType: string | null | undefined, fileName: string): DriveEditorRoute | null {
	const cleanMime = normalizeMimeType(mimeType)
	const ext = extractLowerExtension(fileName)

	const extRoute = ext ? EXTENSION_ROUTES[ext] : undefined
	if (extRoute) {
		const resolvedMime =
			cleanMime !== "" && cleanMime !== "application/octet-stream" && !(cleanMime === "text/plain" && extRoute.kind !== "plaintext")
				? cleanMime
				: extRoute.defaultMimeType
		return {
			kind: extRoute.kind,
			editable: extRoute.editable,
			mimeType: resolvedMime,
			extension: ext,
			badgeLabel: extRoute.badgeLabel,
		}
	}

	if (cleanMime !== "" && cleanMime !== "application/octet-stream") {
		const mimeRoute = MIME_ROUTES[cleanMime]
		if (mimeRoute) {
			return {
				kind: mimeRoute.kind,
				editable: mimeRoute.editable,
				mimeType: cleanMime,
				extension: ext || mimeRoute.defaultExtension,
				badgeLabel: mimeRoute.badgeLabel,
			}
		}
	}

	return null
}

export interface EditorBadgeMeta {
	readonly icon: Icons
	readonly color: () => string
}

export function getEditorBadgeMeta(kind: DriveEditorKind): EditorBadgeMeta {
	switch (kind) {
		case "image":
			return { icon: Icons.PictureFilled, color: () => theme.drive_image }
		case "pdf":
			return { icon: Icons.PDFFilled, color: () => theme.drive_document }
		case "audio":
			return { icon: Icons.AudioFilled, color: () => theme.drive_audio }
		case "video":
			return { icon: Icons.VideoFilled, color: () => theme.drive_video }
		case "plaintext":
			return { icon: Icons.TextFilled, color: () => theme.drive_document }
		case "docs":
			return { icon: Icons.DocumentOutline, color: () => theme.drive_document }
		case "sheets":
			return { icon: Icons.GridOutline, color: () => theme.primary }
		case "slides":
			return { icon: Icons.PlayOutline, color: () => theme.tertiary }
	}
}
