import { getFileExtension } from "../../../../ui/utils/FileUtils.js"

export const PREVIEW_MAX_BYTES = 25 * 1024 * 1024
export const HOVER_PREVIEW_MAX_BYTES = 5 * 1024 * 1024

export type PreviewKind = "image" | "svg" | "pdf" | "markdown" | "code" | "json" | "csv" | "text" | "audio" | "video" | "unsupported"

export interface PreviewItem {
	id: string
	name: string
	mimeType: string
	size: number
	updatedDate?: Date
	createdDate?: Date
	source: "drive" | "mail"
	loadData: () => Promise<Uint8Array<ArrayBuffer>>
	onDownload: () => unknown
	onOpenInNotes?: () => unknown
}

export interface PreviewAiActions {
	summarize?: (item: PreviewItem, extractedText: string) => Promise<void>
}

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".avif", ".ico"])
const CODE_EXTENSIONS = new Set([
	".ts",
	".tsx",
	".js",
	".jsx",
	".mjs",
	".cjs",
	".py",
	".rs",
	".go",
	".java",
	".kt",
	".swift",
	".c",
	".cc",
	".cpp",
	".h",
	".hpp",
	".cs",
	".rb",
	".php",
	".css",
	".scss",
	".less",
	".html",
	".htm",
	".xml",
	".yaml",
	".yml",
	".toml",
	".ini",
	".conf",
	".sh",
	".bash",
	".zsh",
	".sql",
	".graphql",
	".vue",
	".svelte",
])
const AUDIO_EXTENSIONS = new Set([".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".opus"])
const VIDEO_EXTENSIONS = new Set([".mp4", ".webm", ".ogv", ".mov", ".m4v"])

export function classifyPreviewKind(name: string, mimeType: string): PreviewKind {
	const ext = getFileExtension(name).toLowerCase()
	const cleanMime = mimeType.split(";")[0].trim().toLowerCase()

	if (ext === ".svg" || cleanMime === "image/svg+xml") {
		return "svg"
	}
	if (IMAGE_EXTENSIONS.has(ext) || (cleanMime.startsWith("image/") && cleanMime !== "image/svg+xml")) {
		return "image"
	}
	if (ext === ".pdf" || cleanMime === "application/pdf") {
		return "pdf"
	}
	if (ext === ".md" || ext === ".markdown" || cleanMime === "text/markdown" || cleanMime === "text/x-markdown") {
		return "markdown"
	}
	if (ext === ".json" || cleanMime === "application/json" || cleanMime === "text/json") {
		return "json"
	}
	if (ext === ".csv" || cleanMime === "text/csv" || cleanMime === "application/csv") {
		return "csv"
	}
	if (CODE_EXTENSIONS.has(ext)) {
		return "code"
	}
	if (ext === ".txt" || ext === ".log" || ext === ".env" || ext === ".gitignore" || cleanMime === "text/plain") {
		return "text"
	}
	if (cleanMime.startsWith("text/")) {
		return "code"
	}
	if (AUDIO_EXTENSIONS.has(ext) || cleanMime.startsWith("audio/")) {
		return "audio"
	}
	if (VIDEO_EXTENSIONS.has(ext) || cleanMime.startsWith("video/")) {
		return "video"
	}
	return "unsupported"
}

export function isHoverPreviewable(kind: PreviewKind): boolean {
	return kind === "image" || kind === "svg" || kind === "markdown" || kind === "text" || kind === "code" || kind === "json" || kind === "csv"
}

export function isTextBasedPreview(kind: PreviewKind): boolean {
	return kind === "markdown" || kind === "text" || kind === "code" || kind === "json" || kind === "csv"
}

export function getEffectiveMimeType(name: string, mimeType: string, kind: PreviewKind): string {
	const cleanMime = mimeType.split(";")[0].trim()
	if (cleanMime && cleanMime !== "application/octet-stream") {
		return cleanMime
	}
	const ext = getFileExtension(name).toLowerCase()
	switch (kind) {
		case "svg":
			return "image/svg+xml"
		case "pdf":
			return "application/pdf"
		case "markdown":
			return "text/markdown"
		case "json":
			return "application/json"
		case "csv":
			return "text/csv"
		case "image":
			if (ext === ".png") return "image/png"
			if (ext === ".webp") return "image/webp"
			if (ext === ".gif") return "image/gif"
			return "image/jpeg"
		case "audio":
			if (ext === ".wav") return "audio/wav"
			if (ext === ".ogg") return "audio/ogg"
			return "audio/mpeg"
		case "video":
			if (ext === ".webm") return "video/webm"
			return "video/mp4"
		default:
			return cleanMime || "text/plain"
	}
}
