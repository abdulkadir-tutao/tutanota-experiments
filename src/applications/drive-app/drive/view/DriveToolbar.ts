import m, { Children, Component, Vnode } from "mithril"
import { createDropdown, DropdownButtonAttrs } from "../../../../ui/base/Dropdown.js"
import { Icon, IconSize } from "../../../../ui/base/Icon.js"
import { Icons } from "../../../../ui/base/icons/Icons.js"
import { theme } from "../../../../ui/theme.js"
import { lang } from "../../../../ui/utils/LanguageViewModel.js"
import { isKeyPressed } from "../../../../ui/utils/KeyManager.js"
import { Keys } from "../../../../ui/utils/KeyboardKeys.js"
import { DriveViewMode } from "./DriveViewModel.js"
import { SortColumn, SortingPreference } from "./DriveUtils.js"
import { newItemActions } from "./DriveGuiUtils.js"

export interface DriveToolbarAttrs {
	breadcrumbs: Children
	viewMode: DriveViewMode
	onChangeViewMode: (mode: DriveViewMode) => unknown
	sortOrder: SortingPreference
	onSetSortOrder: (column: SortColumn, order: "asc" | "desc") => unknown
	filterQuery: string
	onFilterChange: (query: string) => unknown
	inspectorOpen: boolean
	onToggleInspector: () => unknown
	onUploadFiles: (event: MouseEvent, dom: HTMLElement) => unknown
	onUploadFolders: (event: MouseEvent, dom: HTMLElement) => unknown
	onCreateFolder: (event: MouseEvent, dom: HTMLElement) => unknown
	onCreateNote?: () => unknown
	onPaste?: () => unknown
}

export class DriveToolbar implements Component<DriveToolbarAttrs> {
	view({
		attrs: {
			breadcrumbs,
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
		},
	}: Vnode<DriveToolbarAttrs>): Children {
		const sortOptions: Array<{ label: string; column: SortColumn }> = [
			{ label: "Name", column: SortColumn.name },
			{ label: "Last Modified", column: SortColumn.date },
			{ label: "Size", column: SortColumn.size },
			{ label: "Type", column: SortColumn.mimeType },
		]

		return m(
			".drive-toolbar",
			{
				onclick: (e: MouseEvent) => e.stopPropagation(),
			},
			[
				m(".drive-toolbar-left", breadcrumbs),
				m(".drive-toolbar-right", [
					m(".drive-filter-wrap", [
						m("input.drive-filter-input", {
							type: "search",
							placeholder: "Filter folder...",
							value: filterQuery,
							"aria-label": "Filter current folder",
							oninput: (e: InputEvent) => onFilterChange((e.target as HTMLInputElement).value),
							onkeydown: (e: KeyboardEvent) => {
								if (!isKeyPressed(e.key, Keys.F1, Keys.ESC) && !(e.ctrlKey || e.metaKey)) {
									e.stopPropagation()
								}
							},
						}),
						filterQuery
							? m(
									"button.drive-filter-clear",
									{
										type: "button",
										title: "Clear filter",
										onclick: () => onFilterChange(""),
									},
									"×",
								)
							: null,
					]),
					m(
						"button.drive-toolbar-btn.primary",
						{
							type: "button",
							onclick: (ev: MouseEvent) => {
								const dom = ev.currentTarget as HTMLElement
								createDropdown({
									width: 240,
									lazyButtons: () =>
										newItemActions({
											onUploadFiles: (e, d) => onUploadFiles(e, d),
											onUploadFolders: (e, d) => onUploadFolders(e, d),
											onCreateFolder: (e, d) => onCreateFolder(e, d),
											onCreateNote,
											onPaste: onPaste ? () => onPaste() : undefined,
										}),
								})(ev, dom)
							},
						},
						[m(Icon, { icon: Icons.Plus, size: IconSize.PX20, style: { fill: theme.on_primary } }), m("span", "New")],
					),
					m(
						"button.drive-toolbar-btn",
						{
							type: "button",
							title: "Sort files",
							onclick: (ev: MouseEvent) => {
								const dom = ev.currentTarget as HTMLElement
								createDropdown({
									width: 210,
									lazyButtons: () =>
										sortOptions.map(
											(opt): DropdownButtonAttrs => ({
												label: lang.makeTranslation(
													`sort_${opt.column}`,
													`${opt.label}${sortOrder.column === opt.column ? (sortOrder.order === "asc" ? " (Asc)" : " (Desc)") : ""}`,
												),
												icon:
													sortOrder.column === opt.column
														? sortOrder.order === "asc"
															? Icons.ArrowUp
															: Icons.ArrowDown
														: Icons.SortOutline,
												click: () => {
													const nextOrder = sortOrder.column === opt.column ? (sortOrder.order === "asc" ? "desc" : "asc") : "asc"
													onSetSortOrder(opt.column, nextOrder)
												},
											}),
										),
								})(ev, dom)
							},
						},
						[
							m(Icon, { icon: Icons.SortOutline, size: IconSize.PX20, style: { fill: theme.on_surface } }),
							m("span", sortOptions.find((o) => o.column === sortOrder.column)?.label ?? "Sort"),
						],
					),
					m(".drive-segment", [
						m(
							"button.drive-segment-btn",
							{
								type: "button",
								class: viewMode === "list" ? "active" : undefined,
								title: "List view",
								onclick: () => onChangeViewMode("list"),
							},
							"List",
						),
						m(
							"button.drive-segment-btn",
							{
								type: "button",
								class: viewMode === "grid" ? "active" : undefined,
								title: "Grid view",
								onclick: () => onChangeViewMode("grid"),
							},
							"Grid",
						),
					]),
					m(
						"button.drive-toolbar-btn",
						{
							type: "button",
							class: inspectorOpen ? "active" : undefined,
							title: "Toggle details inspector",
							onclick: () => onToggleInspector(),
						},
						[
							m(Icon, {
								icon: Icons.InfoOutline,
								size: IconSize.PX20,
								style: { fill: inspectorOpen ? theme.on_primary_container : theme.on_surface },
							}),
							m("span", "Info"),
						],
					),
				]),
			],
		)
	}
}
