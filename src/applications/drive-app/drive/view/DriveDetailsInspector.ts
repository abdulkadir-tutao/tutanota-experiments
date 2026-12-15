import m, { Children, Component, Vnode } from "mithril"
import { DriveFile } from "@tutao/entities/drive"
import { assertNotNull, filterInt, utf8Uint8ArrayToString } from "@tutao/utils"
import { Icon, IconSize } from "../../../../ui/base/Icon.js"
import { Icons } from "../../../../ui/base/icons/Icons.js"
import { formatStorageSize } from "../../../../ui/utils/Formatter.js"
import { theme } from "../../../../ui/theme.js"
import { previewBlobCache } from "../../../common/gui/preview/PreviewBlobCache.js"
import { sanitizeSvgBytes } from "../../../common/gui/preview/PreviewSanitizer.js"
import { classifyPreviewKind, getEffectiveMimeType, HOVER_PREVIEW_MAX_BYTES } from "../../../common/gui/preview/PreviewTypes.js"
import { getDisplayType, getFileIcon, getItemIconFill } from "../model/DriveMimeUtils.js"
import { driveFolderName } from "./DriveGuiUtils.js"
import { FileActions } from "./DriveFolderContentEntry.js"
import { FolderItem, folderItemEntity } from "./DriveUtils.js"

export interface DriveDetailsInspectorAttrs {
	item: FolderItem | null
	selectedCount: number
	fileActions: FileActions
	loadFileBytes?: (file: DriveFile) => Promise<Uint8Array<ArrayBuffer>>
	onClose: () => unknown
}

export class DriveDetailsInspector implements Component<DriveDetailsInspectorAttrs> {
	private loadedKey: string | null = null
	private previewUrl: string | null = null
	private transientUrl: string | null = null
	private snippet: string | null = null

	onremove() {
		this.cleanupUrl()
	}

	private cleanupUrl(): void {
		if (this.transientUrl != null) {
			previewBlobCache.revokeTransientUrl(this.transientUrl)
			this.transientUrl = null
		}
		this.previewUrl = null
		this.snippet = null
	}

	private async ensurePreview(file: DriveFile, loadBytes?: (f: DriveFile) => Promise<Uint8Array<ArrayBuffer>>): Promise<void> {
		const key = `drive:${file._id.join("/")}:${file.size}:${file.updatedDate.getTime()}`
		if (key === this.loadedKey) return
		this.loadedKey = key
		this.cleanupUrl()

		if (loadBytes == null || filterInt(file.size) > HOVER_PREVIEW_MAX_BYTES) return
		const kind = classifyPreviewKind(file.name, file.mimeType)
		if (kind !== "image" && kind !== "svg" && kind !== "markdown" && kind !== "text" && kind !== "code" && kind !== "json" && kind !== "csv") {
			return
		}

		try {
			let bytes = previewBlobCache.getBytes(key)
			const mime = getEffectiveMimeType(file.name, file.mimeType, kind)
			if (bytes == null) {
				bytes = await loadBytes(file)
				previewBlobCache.putBytes(key, bytes, mime)
			}
			if (this.loadedKey !== key) return

			if (kind === "image" || kind === "svg") {
				const safe = kind === "svg" ? sanitizeSvgBytes(bytes) : bytes
				const { url, cached } = previewBlobCache.getOrCreateObjectUrl(key, safe, mime)
				this.previewUrl = url
				this.transientUrl = cached ? null : url
			} else {
				const text = utf8Uint8ArrayToString(bytes)
				this.snippet = text.split(/\r?\n/).slice(0, 8).join("\n").slice(0, 320) || "(empty)"
			}
		} catch {
			// ignore preview failure in inspector
		}
		m.redraw()
	}

	view({ attrs: { item, selectedCount, fileActions, loadFileBytes, onClose } }: Vnode<DriveDetailsInspectorAttrs>): Children {
		if (item == null) {
			this.loadedKey = null
			this.cleanupUrl()
			return m(".drive-inspector", [
				m(".flex.items-center.justify-between", [m(".b", "Details"), m("button.drive-toolbar-btn", { type: "button", onclick: onClose }, "×")]),
				m(
					".small",
					{ style: { color: theme.on_surface_variant } },
					selectedCount > 1 ? `${selectedCount} items selected.` : "Select a file or folder to inspect its encrypted metadata.",
				),
			])
		}

		if (item.type === "file") {
			void this.ensurePreview(item.file, loadFileBytes)
		} else {
			this.loadedKey = null
			this.cleanupUrl()
		}

		const entity = folderItemEntity(item)
		const displayType = item.type === "file" ? getDisplayType(item.file.mimeType, item.file.name) : null
		const title = item.type === "folder" ? driveFolderName(item.folder).text : item.file.name

		return m(
			".drive-inspector",
			{
				onclick: (e: MouseEvent) => e.stopPropagation(),
			},
			[
				m(".flex.items-center.justify-between.gap-8", [
					m(".b.text-ellipsis", { title }, title),
					m("button.drive-toolbar-btn", { type: "button", onclick: onClose }, "×"),
				]),
				m(".drive-inspector-thumb", [
					this.previewUrl
						? m("img.drive-grid-thumb-img", { src: this.previewUrl, alt: title })
						: this.snippet != null
							? m(".drive-grid-thumb-snippet", this.snippet)
							: m(Icon, {
									icon: item.type === "folder" ? Icons.FolderFilled : getFileIcon(assertNotNull(displayType)),
									size: IconSize.PX40,
									style: { fill: getItemIconFill(displayType) },
								}),
				]),
				m(".flex.col", [
					m(".drive-inspector-row", [
						m("span", { style: { color: theme.on_surface_variant } }, "Type"),
						m("span", item.type === "folder" ? "Folder" : (displayType?.fileFormat ?? "File")),
					]),
					item.type === "file"
						? m(".drive-inspector-row", [
								m("span", { style: { color: theme.on_surface_variant } }, "MIME"),
								m("span.text-ellipsis", { title: item.file.mimeType }, item.file.mimeType || "application/octet-stream"),
							])
						: null,
					item.type === "file"
						? m(".drive-inspector-row", [
								m("span", { style: { color: theme.on_surface_variant } }, "Size"),
								m("span", formatStorageSize(filterInt(item.file.size))),
							])
						: null,
					m(".drive-inspector-row", [
						m("span", { style: { color: theme.on_surface_variant } }, "Modified"),
						m("span", entity.updatedDate.toLocaleString()),
					]),
					m(".drive-inspector-row", [
						m("span", { style: { color: theme.on_surface_variant } }, "Created"),
						m("span", entity.createdDate.toLocaleString()),
					]),
				]),
				m(".flex.wrap.gap-8", [
					item.type === "file" && fileActions.onPreview
						? m("button.drive-toolbar-btn.primary", { type: "button", onclick: () => fileActions.onPreview?.(item) }, "Preview")
						: null,
					item.type === "file" && fileActions.onOpenInNotes
						? m("button.drive-toolbar-btn", { type: "button", onclick: () => fileActions.onOpenInNotes?.(item) }, "Open in Notes")
						: null,
					item.type === "file" ? m("button.drive-toolbar-btn", { type: "button", onclick: () => fileActions.onDownload(item) }, "Download") : null,
					m("button.drive-toolbar-btn", { type: "button", onclick: () => fileActions.onRename(item) }, "Rename"),
					m("button.drive-toolbar-btn", { type: "button", onclick: () => fileActions.onStartMove(item) }, "Move"),
				]),
			],
		)
	}
}
