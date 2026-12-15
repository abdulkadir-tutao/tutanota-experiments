import m, { Children, Component, Vnode, VnodeDOM } from "mithril"
import { DriveFile } from "@tutao/entities/drive"
import { getElementId, isSameId } from "@tutao/meta"
import { assertNotNull, filterInt, utf8Uint8ArrayToString } from "@tutao/utils"
import { ListState } from "../../../../ui/base/List.js"
import { ListItemSelectionCallbacks } from "../../../../ui/base/ListUtils.js"
import { DropType, renderDragElement } from "../../../../ui/base/GuiUtils.js"
import { Icon, IconSize } from "../../../../ui/base/Icon.js"
import { Icons } from "../../../../ui/base/icons/Icons.js"
import { IconButton } from "../../../../ui/base/IconButton.js"
import { attachDropdown } from "../../../../ui/base/Dropdown.js"
import { Card } from "../../../../ui/base/Card.js"
import { formatStorageSize } from "../../../../ui/utils/Formatter.js"
import { theme } from "../../../../ui/theme.js"
import { TabIndex } from "../../../../platform-kit/app-env"
import { previewBlobCache } from "../../../common/gui/preview/PreviewBlobCache.js"
import { sanitizeSvgBytes } from "../../../common/gui/preview/PreviewSanitizer.js"
import { classifyPreviewKind, getEffectiveMimeType, HOVER_PREVIEW_MAX_BYTES } from "../../../common/gui/preview/PreviewTypes.js"
import { formatRelativeTimestamp, getDisplayType, getFileIcon, getItemIconFill } from "../model/DriveMimeUtils.js"
import { ClipboardAction, DriveClipboard } from "../model/DriveModel.js"
import { driveFolderName, getFileContextActions, isDraggingDriveItems } from "./DriveGuiUtils.js"
import { FileActions } from "./DriveFolderContentEntry.js"
import { FolderItem, folderItemEntity, FolderItemId } from "./DriveUtils.js"

export interface DriveFolderGridAttrs {
	items: readonly FolderItem[]
	listState: ListState<FolderItem>
	selectionEvents: ListItemSelectionCallbacks<FolderItem>
	fileActions: FileActions
	clipboard: DriveClipboard | null
	onDropInto: (f: FolderItem, event: DragEvent) => unknown
	onEntryContextMenu: (f: FolderItem, event: MouseEvent) => unknown
	loadFileBytes?: (file: DriveFile) => Promise<Uint8Array<ArrayBuffer>>
}

interface ThumbState {
	status: "loading" | "ready" | "none"
	imageUrl?: string
	transientUrl?: string
	snippet?: string
}

export class DriveFolderGrid implements Component<DriveFolderGridAttrs> {
	private dragImageEl: Element | null = null
	private draggedOverId: string | null = null
	private thumbStates = new Map<string, ThumbState>()
	private observer: IntersectionObserver | null = null
	private observedElements = new Map<Element, DriveFile>()
	private loadBytesFn: ((file: DriveFile) => Promise<Uint8Array<ArrayBuffer>>) | undefined

	oncreate() {
		if (typeof IntersectionObserver !== "undefined") {
			this.observer = new IntersectionObserver(
				(entries) => {
					for (const entry of entries) {
						if (entry.isIntersecting) {
							const file = this.observedElements.get(entry.target)
							if (file != null) {
								this.observer?.unobserve(entry.target)
								this.observedElements.delete(entry.target)
								void this.loadThumbnail(file)
							}
						}
					}
				},
				{ rootMargin: "120px" },
			)
		}
	}

	onremove() {
		this.observer?.disconnect()
		this.observer = null
		this.observedElements.clear()
		for (const state of this.thumbStates.values()) {
			if (state.transientUrl) {
				previewBlobCache.revokeTransientUrl(state.transientUrl)
			}
		}
		this.thumbStates.clear()
		if (this.dragImageEl) {
			this.dragImageEl.remove()
			this.dragImageEl = null
		}
	}

	private getThumbKey(file: DriveFile): string {
		return `drive:${file._id.join("/")}:${file.size}:${file.updatedDate.getTime()}`
	}

	private async loadThumbnail(file: DriveFile): Promise<void> {
		if (this.loadBytesFn == null) return
		const size = filterInt(file.size)
		if (size > HOVER_PREVIEW_MAX_BYTES) return
		const kind = classifyPreviewKind(file.name, file.mimeType)
		if (kind !== "image" && kind !== "svg" && kind !== "markdown" && kind !== "text" && kind !== "code" && kind !== "json" && kind !== "csv") {
			return
		}

		const key = this.getThumbKey(file)
		if (this.thumbStates.has(key)) return
		this.thumbStates.set(key, { status: "loading" })

		try {
			let bytes = previewBlobCache.getBytes(key)
			const mime = getEffectiveMimeType(file.name, file.mimeType, kind)
			if (bytes == null) {
				bytes = await this.loadBytesFn(file)
				previewBlobCache.putBytes(key, bytes, mime)
			}

			if (kind === "image" || kind === "svg") {
				const safeBytes = kind === "svg" ? sanitizeSvgBytes(bytes) : bytes
				const { url, cached } = previewBlobCache.getOrCreateObjectUrl(key, safeBytes, mime)
				this.thumbStates.set(key, {
					status: "ready",
					imageUrl: url,
					transientUrl: cached ? undefined : url,
				})
			} else {
				const text = utf8Uint8ArrayToString(bytes)
				const snippet = text.split(/\r?\n/).slice(0, 7).join("\n").slice(0, 260)
				this.thumbStates.set(key, {
					status: "ready",
					snippet: snippet || "(empty)",
				})
			}
		} catch {
			this.thumbStates.set(key, { status: "none" })
		}
		m.redraw()
	}

	view({
		attrs: { items, listState, selectionEvents, fileActions, clipboard, onDropInto, onEntryContextMenu, loadFileBytes },
	}: Vnode<DriveFolderGridAttrs>): Children {
		this.loadBytesFn = loadFileBytes

		return m(
			".drive-grid-scroll",
			m(
				".drive-grid",
				items.map((item) => {
					const entity = folderItemEntity(item)
					const id = getElementId(entity)
					const selected = listState.selectedItems.has(item)
					const checked = listState.inMultiselect && selected
					const isCut =
						clipboard != null &&
						clipboard.action === ClipboardAction.Cut &&
						clipboard.items.some((clipboardItem) => isSameId(clipboardItem.id, entity._id))
					const displayType = item.type === "file" ? getDisplayType(item.file.mimeType, item.file.name) : null
					const titleText = item.type === "folder" ? driveFolderName(item.folder).text : item.file.name
					const subText =
						item.type === "folder"
							? formatRelativeTimestamp(item.folder.updatedDate)
							: `${formatStorageSize(filterInt(item.file.size))} · ${formatRelativeTimestamp(item.file.updatedDate)}`

					const thumbState = item.type === "file" ? this.thumbStates.get(this.getThumbKey(item.file)) : undefined

					return m(
						Card,
						{
							key: id,
							classes: [
								"drive-grid-card",
								selected ? "selected" : "",
								item.type === "folder" && this.draggedOverId === id ? "dragover" : "",
							].filter(Boolean),
							style: {
								opacity: isCut ? "0.55" : undefined,
							},
						},
						m(
							"div",
							{
								draggable: true,
								ondragstart: (event: DragEvent) => {
									const itemsToDrag = listState.selectedItems.has(item) ? Array.from(listState.selectedItems) : [item]
									const name = item.type === "folder" ? item.folder.name : item.file.name
									const icon = item.type === "folder" ? Icons.FolderFilled : getFileIcon(assertNotNull(displayType))
									const el = renderDragElement(name, icon, itemsToDrag.length)
									event.dataTransfer?.setDragImage(el, 10, 10)
									this.dragImageEl = el
									const dragItems: FolderItemId[] = itemsToDrag.map((i) => ({
										type: i.type,
										id: folderItemEntity(i)._id,
									}))
									event.dataTransfer?.setData(DropType.DriveItems, JSON.stringify(dragItems))
								},
								ondragend: () => {
									if (this.dragImageEl) {
										this.dragImageEl.remove()
										this.dragImageEl = null
									}
								},
								ondragover: (event: DragEvent) => {
									if (item.type === "folder" && isDraggingDriveItems(event.dataTransfer)) {
										event.preventDefault()
										this.draggedOverId = id
									}
								},
								ondragleave: () => {
									if (this.draggedOverId === id) this.draggedOverId = null
								},
								ondrop: (event: DragEvent) => {
									this.draggedOverId = null
									onDropInto(item, event)
								},
								onclick: (event: MouseEvent) => {
									event.stopPropagation()
									if (event.detail === 1) {
										if (event.shiftKey) {
											selectionEvents.onRangeSelectionTowards(item)
										} else if (event.ctrlKey || event.metaKey) {
											selectionEvents.onSingleInclusiveSelection(item)
										} else {
											selectionEvents.onSingleSelection(item)
										}
									} else if (event.detail === 2) {
										if (item.type === "file" && fileActions.onPreview) {
											fileActions.onPreview(item)
										} else {
											fileActions.onOpenItem(item)
										}
									}
								},
								oncontextmenu: (e: MouseEvent) => {
									e.preventDefault()
									e.stopPropagation()
									onEntryContextMenu(item, e)
								},
								oncreate: (vnode: VnodeDOM) => {
									if (item.type === "file" && this.observer != null && loadFileBytes != null) {
										this.observedElements.set(vnode.dom, item.file)
										this.observer.observe(vnode.dom)
									}
								},
								onremove: (vnode: VnodeDOM) => {
									this.observer?.unobserve(vnode.dom)
									this.observedElements.delete(vnode.dom)
								},
							},
							[
								m(".drive-grid-thumb", [
									m(
										".drive-grid-card-check-wrap",
										{ onclick: (e: MouseEvent) => e.stopPropagation() },
										m("input.checkbox", {
											type: "checkbox",
											tabindex: TabIndex.Programmatic,
											checked: checked || selected,
											onchange: () => selectionEvents.onSingleExclusiveSelection(item),
										}),
									),
									m(".drive-grid-card-actions", [
										item.type === "file" && fileActions.onPreview
											? m(IconButton, {
													icon: Icons.EyeOutline,
													label: { testId: "btn:gridPreview", text: "Preview" },
													click: (e) => {
														e.stopPropagation()
														fileActions.onPreview?.(item)
													},
												})
											: null,
										m(
											IconButton,
											attachDropdown({
												mainButtonAttrs: {
													icon: Icons.More,
													label: "more_label",
													tabindex: TabIndex.Programmatic,
												},
												childAttrs: async () => getFileContextActions(item, fileActions),
											}),
										),
									]),
									thumbState?.status === "ready" && thumbState.imageUrl
										? m("img.drive-grid-thumb-img", {
												src: thumbState.imageUrl,
												alt: titleText,
												draggable: false,
											})
										: thumbState?.status === "ready" && thumbState.snippet != null
											? m(".drive-grid-thumb-snippet", thumbState.snippet)
											: m(Icon, {
													icon: item.type === "folder" ? Icons.FolderFilled : getFileIcon(assertNotNull(displayType)),
													size: IconSize.PX40,
													style: {
														fill: getItemIconFill(displayType),
													},
												}),
								]),
								m(".drive-grid-meta", [m(".drive-grid-name", { title: titleText }, titleText), m(".drive-grid-sub", subText)]),
							],
						),
					)
				}),
			),
		)
	}
}
