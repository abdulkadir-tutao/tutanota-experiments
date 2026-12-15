import m, { Children, Component, Vnode } from "mithril"
import { DriveFile } from "@tutao/entities/drive"
import { DriveSelectedItemsActions } from "./DriveFolderNav"
import { DriveFolderContent, DriveFolderContentAttrs } from "./DriveFolderContent"
import { DriveFolderGrid } from "./DriveFolderGrid"
import { DriveToolbar } from "./DriveToolbar"
import { DriveBreadcrumbs } from "./DriveBreadcrumbs"
import { DriveBulkActionBar } from "./DriveBulkActionBar"
import { DriveDetailsInspector } from "./DriveDetailsInspector"
import { lang } from "../../../../ui/utils/LanguageViewModel"
import { ListLoadingState, ListState } from "../../../../ui/base/List"
import { px, size } from "../../../../ui/size"
import { assertNotNull, isEmpty } from "../../../../platform-kit/utils"
import { Icons } from "../../../../ui/base/icons/Icons"
import { theme } from "../../../../ui/theme"
import { hexToRGBAString } from "../../../../ui/base/Color"
import { IconMessageBox } from "../../../../ui/base/ColumnEmptyMessageBox"
import { LayerType } from "../../../../ui/base/RootView"
import { Icon, IconSize } from "../../../../ui/base/Icon"
import { DomRectReadOnlyPolyfilled, Dropdown } from "../../../../ui/base/Dropdown"
import { driveItemContextMenu, isMobileDriveLayout, newItemActions, parseDragItems } from "./DriveGuiUtils"
import { modal } from "../../../../ui/base/Modal"
import { DropType } from "../../../../ui/base/GuiUtils"
import { FileActions } from "./DriveFolderContentEntry"
import { FileFolderItem, FolderFolderItem, FolderItem, FolderItemId, SortColumn, SortingPreference } from "./DriveUtils"
import { DriveFolderType } from "../../../common/api/worker/facades/lazy/DriveFacade"
import { DriveClipboard } from "../model/DriveModel"
import { ListItemSelectionCallbacks } from "../../../../ui/base/ListUtils"
import { DriveViewMode } from "./DriveViewModel"
import { HoverPreviewController } from "../../../common/gui/preview/HoverPreviewPopover"
import { PreviewItem } from "../../../common/gui/preview/PreviewTypes"

export interface DriveFolderViewAttrs {
	selectedItemsActions: DriveSelectedItemsActions
	currentFolder: FolderFolderItem | null
	parents: readonly FolderFolderItem[]
	listState: ListState<FolderItem>
	filteredItems: readonly FolderItem[]
	selectionEvents: ListItemSelectionCallbacks<FolderItem>
	onDropFiles: (files: File[], folders: FileSystemDirectoryEntry[]) => unknown
	loadParents: () => Promise<FolderFolderItem[]>
	onUploadFiles: (event: MouseEvent, dom: HTMLElement) => unknown
	onCreateFolder: () => unknown
	onCreateNote?: () => unknown
	onUploadFolders: (event: MouseEvent, dom: HTMLElement) => unknown
	fileActions: FileActions
	onMove: (items: FolderItemId[], into: FolderFolderItem) => unknown
	sortOrder: SortingPreference
	onSortColumn: (column: SortColumn) => unknown
	onSetSortOrder: (column: SortColumn, order: "asc" | "desc") => unknown
	viewMode: DriveViewMode
	onChangeViewMode: (mode: DriveViewMode) => unknown
	filterQuery: string
	onFilterChange: (query: string) => unknown
	inspectorOpen: boolean
	onToggleInspector: () => unknown
	loadFileBytes?: (file: DriveFile) => Promise<Uint8Array<ArrayBuffer>>
	buildPreviewItem?: (file: DriveFile) => PreviewItem
	clipboard: DriveClipboard | null
	onPaste?: () => unknown
}

function canDropFilesToFolder(currentFolder: FolderFolderItem | null): boolean {
	return currentFolder != null && currentFolder.folder.type !== DriveFolderType.Trash
}

function isValidDataTransferItem(item: DataTransferItem): boolean {
	return item.kind === "file"
}

export class DriveFolderView implements Component<DriveFolderViewAttrs> {
	private draggedOver: boolean = false
	private hoverPreview = new HoverPreviewController()

	onremove() {
		this.hoverPreview.destroy()
	}

	view({
		attrs: {
			selectedItemsActions,
			onDropFiles,
			currentFolder,
			parents,
			selectionEvents,
			listState,
			filteredItems,
			loadParents,
			onUploadFiles,
			onCreateFolder,
			onCreateNote,
			onUploadFolders,
			fileActions,
			onMove,
			sortOrder,
			onSortColumn,
			onSetSortOrder,
			viewMode,
			onChangeViewMode,
			filterQuery,
			onFilterChange,
			inspectorOpen,
			onToggleInspector,
			loadFileBytes,
			buildPreviewItem,
			clipboard,
			onPaste,
		},
	}: Vnode<DriveFolderViewAttrs>): Children {
		const onDropInto = (item: FolderItem, event: DragEvent) => {
			const itemsData = event.dataTransfer?.getData(DropType.DriveItems)
			if (item.type === "folder" && itemsData) {
				const dragItems = parseDragItems(itemsData)
				if (dragItems) onMove(dragItems, item)
				// this is a drive item move, to not bubble it up to the file handling
				event.preventDefault()
				event.stopPropagation()
			}
		}

		const onHoverStart = buildPreviewItem
			? (item: FileFolderItem, dom: HTMLElement) => {
					this.hoverPreview.schedule(buildPreviewItem(item.file), dom)
				}
			: undefined
		const onHoverEnd = () => this.hoverPreview.cancel()

		const selectedArray = Array.from(listState.selectedItems)
		const singleSelectedItem = selectedArray.length === 1 ? selectedArray[0] : null
		const showFilteredEmpty =
			listState.loadingStatus === ListLoadingState.Done && !isEmpty(listState.items) && isEmpty(filteredItems) && filterQuery.trim() !== ""

		return m(
			"div.col.flex.plr-8.fill-absolute",
			{
				style: { gap: px(size.spacing_12) },
				ondragover: (event: DragEvent) => {
					event.preventDefault()
					if (
						canDropFilesToFolder(currentFolder) &&
						event.dataTransfer &&
						event.dataTransfer.items.length > 0 &&
						Array.from(event.dataTransfer.items).every(isValidDataTransferItem)
					) {
						this.draggedOver = true
					}
				},
				ondrop: (event: DragEvent) => {
					event.preventDefault()
					this.draggedOver = false

					if (canDropFilesToFolder(currentFolder) && event.dataTransfer) {
						const { files, folders } = parseDataTransferItems(event.dataTransfer)
						onDropFiles(files, folders)
					}
				},
				ondragleave: () => {
					this.draggedOver = false
				},
				ondragend: () => {
					this.draggedOver = false
				},
				oncontextmenu: (e: MouseEvent) => {
					if (!isMobileDriveLayout()) {
						e.preventDefault()
						const dropdown = new Dropdown(() => newItemActions({ onUploadFiles, onCreateFolder, onUploadFolders, onCreateNote, onPaste }), 300)
						dropdown.setOrigin(new DomRectReadOnlyPolyfilled(e.clientX, e.clientY, 0, 0))
						modal.displayUnique(dropdown, false)

						selectionEvents.selectNone()
					}
				},
				onclick: () => {
					if (!isMobileDriveLayout()) {
						selectionEvents.selectNone()
					}
				},
			},
			this.draggedOver ? this.renderDropView() : null,
			isMobileDriveLayout()
				? null
				: m(DriveToolbar, {
						breadcrumbs: m(DriveBreadcrumbs, { currentFolder, parents, loadParents, onDropInto }),
						viewMode,
						onChangeViewMode,
						sortOrder,
						onSetSortOrder,
						filterQuery,
						onFilterChange,
						inspectorOpen,
						onToggleInspector,
						onUploadFiles,
						onUploadFolders,
						onCreateFolder,
						onCreateNote,
						onPaste,
					}),
			m(".flex.row.flex-grow.overflow-hidden.gap-12", [
				m(".flex.col.flex-grow.overflow-hidden", [
					listState.loadingStatus === ListLoadingState.Done && isEmpty(listState.items)
						? this.renderEmptyView(currentFolder)
						: showFilteredEmpty
							? this.renderFilteredEmptyView(filterQuery, () => onFilterChange(""))
							: viewMode === "grid" && !isMobileDriveLayout()
								? m(DriveFolderGrid, {
										items: filteredItems,
										listState,
										selectionEvents,
										fileActions,
										clipboard,
										onDropInto,
										onEntryContextMenu: (item, event) =>
											driveItemContextMenu(selectionEvents, selectedItemsActions, fileActions, listState, item, event),
										loadFileBytes,
									})
								: m(DriveFolderContent, {
										sortOrder,
										fileActions,
										onSort: onSortColumn,
										onDropInto,
										listState,
										items: filteredItems,
										selectionEvents,
										clipboard,
										displayLocation: false,
										onEntryContextMenu: (item, event) =>
											driveItemContextMenu(selectionEvents, selectedItemsActions, fileActions, listState, item, event),
										onHoverStart,
										onHoverEnd,
									} satisfies DriveFolderContentAttrs),
				]),
				!isMobileDriveLayout() && inspectorOpen
					? m(DriveDetailsInspector, {
							item: singleSelectedItem,
							selectedCount: selectedArray.length,
							fileActions,
							loadFileBytes,
							onClose: () => onToggleInspector(),
						})
					: null,
			]),
			!isMobileDriveLayout() && selectedArray.length > 0
				? m(DriveBulkActionBar, {
						selectedCount: selectedArray.length,
						actions: selectedItemsActions,
						onClearSelection: () => selectionEvents.selectNone(),
					})
				: null,
		)
	}

	private renderEmptyView(folder: FolderFolderItem | null): Children {
		return m(
			"",
			{
				style: {
					marginTop: "6.4rem",
				},
			},
			folder && folder.folder.type === DriveFolderType.Trash
				? m(IconMessageBox, {
						message: lang.getTranslation("trashIsEmpty_msg"),
						icon: Icons.TrashEmptyFilled,
						color: theme.on_surface_variant,
					})
				: m(IconMessageBox, {
						message: lang.getTranslation("dropFilesHere_msg"),
						icon: Icons.DriveFilled,
						color: theme.on_surface_variant,
						bottomContent: "Or use '+ New' button",
					}),
		)
	}

	private renderFilteredEmptyView(query: string, onClear: () => void): Children {
		return m(".flex.col.items-center.justify-center.p-24", { style: { marginTop: "4.8rem" } }, [
			m(IconMessageBox, {
				message: lang.makeTranslation("noFilterResults_msg", `No items match "${query}"`),
				icon: Icons.Search,
				color: theme.on_surface_variant,
			}),
			m(
				"button.drive-toolbar-btn.mt-12",
				{
					type: "button",
					onclick: (e: MouseEvent) => {
						e.stopPropagation()
						onClear()
					},
				},
				"Clear filter",
			),
		])
	}

	private renderDropView(): Children {
		return m(
			".fill-absolute.flex.items-center.justify-center",
			{
				style: { backgroundColor: hexToRGBAString(theme.scrim, 0.5), zIndex: LayerType.Overlay },
			},
			m(
				".center.flex.col.items-center.justify-center.border-radius-12",
				{
					style: {
						backgroundColor: theme.surface,
						color: theme.on_surface,
						padding: `${size.spacing_32}px ${size.spacing_16}px`,
						fontSize: "1.4em",
						gap: px(size.core_16),
					},
				},
				[
					m(Icon, {
						icon: Icons.Upload,
						size: IconSize.PX64,
						style: {
							fill: theme.outline,
						},
					}),
					lang.getTranslationText("dropFilesHere_msg"),
				],
			),
		)
	}
}

function parseDataTransferItems(dataTransfer: DataTransfer): { files: File[]; folders: FileSystemDirectoryEntry[] } {
	const files: File[] = []
	const folders: FileSystemDirectoryEntry[] = []
	for (const item of Array.from(dataTransfer.items)) {
		const itemEntry = item.webkitGetAsEntry()
		if (itemEntry?.isFile) {
			files.push(assertNotNull(item.getAsFile()))
		} else if (itemEntry?.isDirectory) {
			folders.push(itemEntry as FileSystemDirectoryEntry)
		}
	}
	return { files, folders }
}
