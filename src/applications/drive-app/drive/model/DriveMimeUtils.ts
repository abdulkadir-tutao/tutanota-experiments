import { getFileExtension } from "../../../../ui/utils/FileUtils"
import { Icons } from "../../../../ui/base/icons/Icons"
import { theme } from "../../../../ui/theme"

export enum FileType {
	Generic,
	Document,
	Image,
	Audio,
	Video,
	Markdown,
	Code,
	Spreadsheet,
	Archive,
}

// If we mapped to the color values directly, they would not
// reflect theme changes, as this record only gets evaluated once.
const fileTypeFill: Record<FileType, () => string> = {
	[FileType.Generic]: () => theme.on_surface,
	[FileType.Document]: () => theme.drive_document,
	[FileType.Image]: () => theme.drive_image,
	[FileType.Audio]: () => theme.drive_audio,
	[FileType.Video]: () => theme.drive_video,
	[FileType.Markdown]: () => theme.primary,
	[FileType.Code]: () => theme.secondary,
	[FileType.Spreadsheet]: () => theme.success,
	[FileType.Archive]: () => theme.warning,
}

export type FileFormat =
	// Generic
	| "File"
	| "Text"
	| "Image"
	| "Audio"
	| "Video"
	| "Markdown"
	| "Code"
	| "JSON"
	| "CSV"
	| "Archive"

	// Document
	| "PDF"
	| "Rich text"
	| "Word document"
	| "ODF text document"
	| "Excel sheet"
	| "ODS sheet"

	// Image
	| "JPEG"
	| "PNG"
	| "GIF"
	| "WebP"
	| "SVG"

	// Audio
	| "MPEG"
	| "AAC"
	| "Wave"
	| "MP3"
	| "OGG"

	// Video
	| "MP4"
	| "WebM"

// Heads up: when adding new mime types, test with different browsers, as they
// sometimes have their own opinions on which mime type a file should get.
const mimeTypes: Record<string, DisplayFileType> = {
	// Document
	"application/pdf": { fileType: FileType.Document, fileFormat: "PDF" },
	"text/plain": { fileType: FileType.Document, fileFormat: "Text" },
	"text/markdown": { fileType: FileType.Markdown, fileFormat: "Markdown" },
	"text/x-markdown": { fileType: FileType.Markdown, fileFormat: "Markdown" },
	"text/csv": { fileType: FileType.Spreadsheet, fileFormat: "CSV" },
	"application/csv": { fileType: FileType.Spreadsheet, fileFormat: "CSV" },
	"application/json": { fileType: FileType.Code, fileFormat: "JSON" },
	"application/rtf": { fileType: FileType.Document, fileFormat: "Rich text" },
	"application/msword": { fileType: FileType.Document, fileFormat: "Word document" },
	// The mime type that only a trillion-dollar corporation can get you:
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document": { fileType: FileType.Document, fileFormat: "Word document" },
	"application/vnd.oasis.opendocument.text": { fileType: FileType.Document, fileFormat: "ODF text document" },
	"application/vnd.ms-excel": { fileType: FileType.Spreadsheet, fileFormat: "Excel sheet" },
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { fileType: FileType.Spreadsheet, fileFormat: "Excel sheet" },
	"application/vnd.oasis.opendocument.spreadsheet": { fileType: FileType.Spreadsheet, fileFormat: "ODS sheet" },

	// Archive
	"application/zip": { fileType: FileType.Archive, fileFormat: "Archive" },
	"application/x-zip-compressed": { fileType: FileType.Archive, fileFormat: "Archive" },
	"application/gzip": { fileType: FileType.Archive, fileFormat: "Archive" },
	"application/x-tar": { fileType: FileType.Archive, fileFormat: "Archive" },
	"application/x-7z-compressed": { fileType: FileType.Archive, fileFormat: "Archive" },

	// Image
	"image/jpeg": { fileType: FileType.Image, fileFormat: "JPEG" },
	"image/png": { fileType: FileType.Image, fileFormat: "PNG" },
	"image/gif": { fileType: FileType.Image, fileFormat: "GIF" },
	"image/webp": { fileType: FileType.Image, fileFormat: "WebP" },
	"image/svg+xml": { fileType: FileType.Image, fileFormat: "SVG" },

	// Audio
	"audio/mpeg": { fileType: FileType.Audio, fileFormat: "MPEG", overrides: [{ extension: ".mp3", fileFormat: "MP3" }] },
	"audio/mp4": { fileType: FileType.Audio, fileFormat: "AAC" },
	"audio/wav": { fileType: FileType.Audio, fileFormat: "Wave" },
	"audio/ogg": { fileType: FileType.Audio, fileFormat: "OGG" },

	// Video
	// browsers cannot distinguish e.g. H.264 or AV1 from "classic" MPEG-4 video, so we always show "MP4". Sigh.
	"video/mp4": { fileType: FileType.Video, fileFormat: "MP4" },
	"video/webm": { fileType: FileType.Video, fileFormat: "WebM" },
}

const extensionOverrides: Record<string, DisplayFileType> = {
	".md": { fileType: FileType.Markdown, fileFormat: "Markdown" },
	".markdown": { fileType: FileType.Markdown, fileFormat: "Markdown" },
	".csv": { fileType: FileType.Spreadsheet, fileFormat: "CSV" },
	".json": { fileType: FileType.Code, fileFormat: "JSON" },
	".ts": { fileType: FileType.Code, fileFormat: "Code" },
	".tsx": { fileType: FileType.Code, fileFormat: "Code" },
	".js": { fileType: FileType.Code, fileFormat: "Code" },
	".jsx": { fileType: FileType.Code, fileFormat: "Code" },
	".py": { fileType: FileType.Code, fileFormat: "Code" },
	".rs": { fileType: FileType.Code, fileFormat: "Code" },
	".yaml": { fileType: FileType.Code, fileFormat: "Code" },
	".yml": { fileType: FileType.Code, fileFormat: "Code" },
	".xml": { fileType: FileType.Code, fileFormat: "Code" },
	".html": { fileType: FileType.Code, fileFormat: "Code" },
	".css": { fileType: FileType.Code, fileFormat: "Code" },
	".zip": { fileType: FileType.Archive, fileFormat: "Archive" },
	".tar": { fileType: FileType.Archive, fileFormat: "Archive" },
	".gz": { fileType: FileType.Archive, fileFormat: "Archive" },
	".7z": { fileType: FileType.Archive, fileFormat: "Archive" },
}

// Sometimes the browser only provides a generic mime type but more information
// can be inferred by looking at the file extension, e.g. for MP3.
export interface FileFormatOverride {
	readonly extension: string
	readonly fileFormat: FileFormat
}

export interface DisplayFileType {
	readonly fileType: FileType
	readonly fileFormat: FileFormat

	readonly overrides?: readonly FileFormatOverride[]
}

export function getFileIcon(displayFileType: DisplayFileType): Icons {
	if (displayFileType.fileType === FileType.Document && displayFileType.fileFormat === "PDF") {
		return Icons.PDFFilled
	} else if (displayFileType.fileType === FileType.Markdown) {
		return Icons.Write
	} else if (displayFileType.fileType === FileType.Code) {
		return Icons.Code
	} else if (displayFileType.fileType === FileType.Spreadsheet) {
		return Icons.TextFilled
	} else if (displayFileType.fileType === FileType.Archive) {
		return Icons.ArchiveFilled
	} else if (displayFileType.fileType === FileType.Document && displayFileType.fileFormat === "Text") {
		return Icons.TextFilled
	} else if (displayFileType.fileType === FileType.Image) {
		return Icons.PictureFilled
	} else if (displayFileType.fileType === FileType.Audio) {
		return Icons.AudioFilled
	} else if (displayFileType.fileType === FileType.Video) {
		return Icons.VideoFilled
	} else {
		return Icons.EmptyDocumentFilled
	}
}

export function getItemIconFill(maybeDisplayFileType: DisplayFileType | null): string {
	if (maybeDisplayFileType) {
		return fileTypeFill[maybeDisplayFileType.fileType]()
	} else {
		return theme.drive_folder
	}
}

export function getDisplayType(mimeType: string, fileName?: string): DisplayFileType {
	const [cleanMimeType] = mimeType.split(/\s*;\s*/, 1)
	if (cleanMimeType == null) {
		return { fileType: FileType.Generic, fileFormat: "File" }
	}

	if (fileName) {
		const ext = getFileExtension(fileName).toLowerCase()
		if (extensionOverrides[ext] && (cleanMimeType === "" || cleanMimeType === "application/octet-stream" || cleanMimeType === "text/plain")) {
			return extensionOverrides[ext]
		}
	}

	const displayType = mimeTypes[cleanMimeType]

	if (fileName && displayType?.overrides) {
		const fileExtension = getFileExtension(fileName)
		const override = displayType.overrides.filter((override) => override.extension === fileExtension).at(0)
		if (override) {
			return { fileType: displayType.fileType, fileFormat: override.fileFormat }
		}
	}

	if (displayType != null) {
		return displayType
	} else {
		if (fileName) {
			const ext = getFileExtension(fileName).toLowerCase()
			if (extensionOverrides[ext]) {
				return extensionOverrides[ext]
			}
		}

		const [genericType] = cleanMimeType.split("/", 1)

		const genericTypeToDisplayFileType: Record<string, DisplayFileType> = {
			audio: { fileType: FileType.Audio, fileFormat: "Audio" },
			video: { fileType: FileType.Video, fileFormat: "Video" },
			text: { fileType: FileType.Document, fileFormat: "Text" },
			image: { fileType: FileType.Image, fileFormat: "Image" },
		}

		return genericTypeToDisplayFileType[genericType] ?? { fileType: FileType.Generic, fileFormat: "File" }
	}
}

export function formatRelativeTimestamp(date: Date, now: Date = new Date()): string {
	const diffMs = now.getTime() - date.getTime()
	if (diffMs < 0) return date.toLocaleDateString()
	const diffSec = Math.floor(diffMs / 1000)
	if (diffSec < 45) return "Just now"
	const diffMin = Math.floor(diffSec / 60)
	if (diffMin < 60) return `${diffMin}m ago`
	const diffHrs = Math.floor(diffMin / 60)
	if (diffHrs < 24) return `${diffHrs}h ago`
	const diffDays = Math.floor(diffHrs / 24)
	if (diffDays === 1) return "Yesterday"
	if (diffDays < 7) return `${diffDays}d ago`
	return date.toLocaleDateString()
}
