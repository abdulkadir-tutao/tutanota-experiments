import m, { _NoLifecycle, Children, CommonAttributes, Component, Vnode, VnodeDOM } from "mithril"
import { formatStorageSize } from "../../../../ui/utils/Formatter"
import { Icon, IconSize } from "../../../../ui/base/Icon"
import { Icons } from "../../../../ui/base/icons/Icons"
import { assertNotNull, filterInt } from "../../../../platform-kit/utils"
import { IconButton, IconButtonAttrs } from "../../../../ui/base/IconButton"
import { attachDropdown } from "../../../../ui/base/Dropdown"
import { theme } from "../../../../ui/theme"
import { FileFolderItem, FolderItem } from "./DriveUtils"
import { EnvProvider, EnvProviderSingleton, TabIndex } from "../../../../platform-kit/app-env"
import { driveFolderName, getFileContextActions, isDraggingDriveItems } from "./DriveGuiUtils"
import { formatRelativeTimestamp, getDisplayType, getFileIcon, getItemIconFill } from "../model/DriveMimeUtils"
import { SearchToken } from "../../../../ui/utils/QueryTokenUtils"
import { highlightTextInQueryAsChildren } from "../../../../ui/TextHighlightViewUtils"
import { isNull } from "../../../../platform-kit/utils/Utils"
import { lang } from "../../../../ui/utils/LanguageViewModel"

export interface FileActions {
	onCut: (f: FolderItem) => unknown
	onCopy: (f: FolderItem) => unknown
	onOpenItem: (f: FolderItem) => unknown
	onPreview?: (f: FileFolderItem) => unknown
	onOpenInNotes?: (f: FileFolderItem) => unknown
	onDownload: (f: FolderItem) => unknown
	onTrash: (f: FolderItem) => unknown
	onRename: (f: FolderItem) => unknown
	onRestore: (f: FolderItem) => unknown
	onDelete: (f: FolderItem) => unknown
	onStartMove: (f: FolderItem) => unknown
	onSendAsEmail: ((f: FileFolderItem) => unknown) | null
	onShare: ((f: FileFolderItem) => unknown) | null
}

export interface DriveFolderContentEntryAttrs {
	item: FolderItem
	selected: boolean
	onSingleSelection: (f: FolderItem) => unknown
	onRangeSelectionTowards: (f: FolderItem) => unknown
	onSingleInclusiveSelection: (f: FolderItem) => unknown
	onSingleExclusiveSelection: (f: FolderItem) => unknown
	checked: boolean
	fileActions: FileActions
	multiselect: boolean
	onDragStart: (f: FolderItem, event: DragEvent) => unknown
	onDropInto: (f: FolderItem, event: DragEvent) => unknown
	onDragEnd: () => unknown
	isCut: boolean
	onContextMenu: (f: FolderItem, event: MouseEvent) => unknown
	onDomUpdated?: (dom: HTMLElement, moreActionsDom: HTMLElement) => unknown
	displayLocation: boolean
	highlightedStrings?: readonly SearchToken[]
	onHoverStart?: (item: FileFolderItem, dom: HTMLElement) => unknown
	onHoverEnd?: () => unknown
}

export class DriveFolderContentEntry implements Component<DriveFolderContentEntryAttrs> {
	private isDraggedOver: boolean = false
	private moreButtonDom: HTMLElement | null = null

	onupdate(vnode: VnodeDOM<DriveFolderContentEntryAttrs, _NoLifecycle<this & {}>>) {
		vnode.attrs.onDomUpdated?.(vnode.dom as HTMLElement, assertNotNull(this.moreButtonDom))
	}

	view({
		attrs: {
			multiselect,
			item,
			selected,
			checked,
			onSingleSelection,
			onSingleInclusiveSelection,
			onSingleExclusiveSelection,
			onRangeSelectionTowards,
			onDragStart,
			onDragEnd,
			onDropInto,
			onContextMenu,
			isCut,
			fileActions,
			displayLocation,
			highlightedStrings,
			onHoverStart,
			onHoverEnd,
		},
	}: Vnode<DriveFolderContentEntryAttrs>): Children {
		const updatedDate = item.type === "file" ? item.file.updatedDate : item.folder.updatedDate
		const itemInTrash = (item.type === "file" && item.file.originalParent != null) || (item.type === "folder" && item.folder.originalParent != null)

		const displayType = item.type === "file" ? getDisplayType(item.file.mimeType, item.file.name) : null
		const fileFormat = displayType?.fileFormat ?? "Folder"
		const matcher = /\bmeow\b/
		const folderSize = item.type === "folder" && matcher.test(item.folder.name) ? "🐱" : "-"

		return m(
			"div.flex.row.folder-row.cursor-pointer",
			{
				role: "row",
				// we manually keep track of the focus in the table contents
				tabindex: TabIndex.Programmatic,
				draggable: true,
				style: {
					"border-radius": "10px",
					"align-items": "center",
					"margin-bottom": "4px",
					padding: "6px 12px 6px 24px",
					"grid-column-start": "1",
					"grid-column-end": displayLocation ? "9" : "8",
					display: "grid",
					"grid-template-columns": "subgrid",
					background: selected ? theme.state_bg_hover : theme.surface,
					border: item.type === "folder" && this.isDraggedOver ? `1px solid ${theme.primary}` : `1px solid transparent`,
				},
				ondragover: (event: DragEvent) => {
					if (item.type === "folder" && isDraggingDriveItems(event.dataTransfer)) {
						event.preventDefault()
						this.isDraggedOver = true
					} else {
						this.isDraggedOver = false
					}
				},
				ondragleave: () => {
					this.isDraggedOver = false
				},
				ondragstart: (event: DragEvent) => {
					onHoverEnd?.()
					onDragStart(item, event)
				},
				ondragend: () => {
					onDragEnd()
				},
				ondrop: (event: DragEvent) => {
					this.isDraggedOver = false
					onDropInto(item, event)
				},
				onmouseenter: (e: MouseEvent) => {
					if (item.type === "file" && onHoverStart) {
						onHoverStart(item, e.currentTarget as HTMLElement)
					}
				},
				onmouseleave: () => {
					onHoverEnd?.()
				},
				onclick: (event: MouseEvent) => {
					event.stopPropagation()
					onHoverEnd?.()

					if (event.detail === 1) {
						if (event.shiftKey) {
							onRangeSelectionTowards(item)
						} else if (event.ctrlKey || event.metaKey) {
							onSingleInclusiveSelection(item)
						} else {
							// if we are not in multiselect, delay the selection so that
							// it's not very noticeable
							onSingleSelection(item)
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
					onContextMenu(item, e)
					e.preventDefault()
					e.stopPropagation()
				},
			},
			[
				m(
					"div",
					{ role: "gridcell" },
					m("input.checkbox", {
						type: "checkbox",
						tabindex: TabIndex.Programmatic,
						checked,
						onchange: () => onSingleExclusiveSelection(item),
						onclick: (e: MouseEvent) => {
							e.stopPropagation()
						},
					}),
				),
				m(
					"div",
					{ role: "gridcell" },
					m(Icon, {
						icon: item.type === "folder" ? Icons.FolderFilled : getFileIcon(assertNotNull(displayType)),
						size: IconSize.PX24,
						style: {
							fill: getItemIconFill(displayType),
							display: "block",
							margin: "0 auto",
							opacity: isCut ? "0.5" : undefined,
						},
					}),
				),
				m(
					"div.text-ellipsis",
					{ "data-testid": "drivecontententry:name", role: "gridcell" },
					this.renderItemName(item.type === "file" ? item.file.name : item.folder.name, highlightedStrings),
				),
				displayLocation ? m("div.text-ellipsis", { role: "gridcell" }, item.parentFolder ? driveFolderName(item.parentFolder).text : null) : null,
				m("div", { role: "gridcell" }, fileFormat),
				m("div.flex", { role: "gridcell" }, item.type === "folder" ? folderSize : formatStorageSize(filterInt(item.file.size))),
				m("div", { role: "gridcell", title: updatedDate.toLocaleString() }, formatRelativeTimestamp(updatedDate)),
				m("div.flex.items-center.justify-end.gap-4", { role: "gridcell" }, [
					m(".drive-row-quick-actions", [
						item.type === "file" && !itemInTrash && fileActions.onPreview
							? m(IconButton, {
									icon: Icons.EyeOutline,
									label: lang.makeTranslation("quickPreview_action", "Preview"),
									click: (e) => {
										e.stopPropagation()
										fileActions.onPreview?.(item)
									},
								})
							: null,
						item.type === "file" && !itemInTrash
							? m(IconButton, {
									icon: Icons.DownloadFilled,
									label: "download_action",
									click: (e) => {
										e.stopPropagation()
										fileActions.onDownload(item)
									},
								})
							: null,
						!itemInTrash
							? m(IconButton, {
									icon: Icons.PenFilled,
									label: "rename_action",
									click: (e) => {
										e.stopPropagation()
										fileActions.onRename(item)
									},
								})
							: null,
						!itemInTrash
							? m(IconButton, {
									icon: Icons.Move,
									label: "move_action",
									click: (e) => {
										e.stopPropagation()
										fileActions.onStartMove(item)
									},
								})
							: null,
						m(IconButton, {
							icon: itemInTrash ? Icons.TrashCrossFilled : Icons.TrashFilled,
							label: itemInTrash ? "delete_action" : "trash_action",
							click: (e) => {
								e.stopPropagation()
								if (itemInTrash) {
									fileActions.onDelete(item)
								} else {
									fileActions.onTrash(item)
								}
							},
						}),
					]),
					m(IconButton, {
						...attachDropdown({
							mainButtonAttrs: {
								icon: Icons.More,
								label: "more_label",
								// is focused programmatically
								tabindex: TabIndex.Programmatic,
							},
							childAttrs: async () => getFileContextActions(item, fileActions),
						}),
						oncreate: (vnode: VnodeDOM<IconButtonAttrs, _NoLifecycle<IconButton>>) => {
							this.moreButtonDom = vnode.dom as HTMLElement
						},
					} satisfies IconButtonAttrs & CommonAttributes<IconButtonAttrs, _NoLifecycle<IconButton & {}>>),
				]),
			],
		)
	}

	private renderItemName(name: string, highlightedStrings?: readonly SearchToken[]): Children {
		if (highlightedStrings) {
			return m("span", highlightTextInQueryAsChildren(name, highlightedStrings))
		} else {
			return m("span", [name])
		}
	}
}
