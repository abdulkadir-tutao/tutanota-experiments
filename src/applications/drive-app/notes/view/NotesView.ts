import m, { Children, Vnode } from "mithril"
import { BaseTopLevelView } from "../../../../ui/BaseTopLevelView.js"
import { TopLevelAttrs, TopLevelView } from "../../../../ui/base/TopLevelView.js"
import { AppHeaderAttrs, Header } from "../../../../ui/Header.js"
import { DrawerMenuAttrs } from "../../../common/gui/nav/DrawerMenu.js"
import { FolderColumnView } from "../../../common/gui/FolderColumnView.js"
import { ViewSlider } from "../../../../ui/nav/ViewSlider.js"
import { ColumnType, ViewColumn } from "../../../../ui/base/ViewColumn.js"
import { layout_size } from "../../../../ui/size.js"
import { Icons } from "../../../../ui/base/icons/Icons.js"
import { WindowFacadeSingleton } from "../../../common/misc/WindowFacade.js"
import { renderHeaderButtons } from "../../../calendar-app/gui/HeaderButtons.js"
import { Styles } from "../../../../ui/styles.js"
import { theme } from "../../../../ui/theme.js"
import { progressIcon } from "../../../../ui/base/Icon.js"
import { PrimaryButton } from "../../../../ui/base/buttons/VariantButtons.js"
import { NotesViewModel } from "../NotesViewModel.js"
import { ensureNotesStyles } from "./NotesStyles.js"
import { NotesSidebarPane } from "./NotesSidebarPane.js"
import { NotesListPane } from "./NotesListPane.js"
import { NoteEditorCanvas } from "../editor/NoteEditorCanvas.js"

export interface NotesViewAttrs extends TopLevelAttrs {
	drawerAttrs: DrawerMenuAttrs
	header: AppHeaderAttrs
	notesViewModel: NotesViewModel
	bottomNav?: () => Children
}

export class NotesView extends BaseTopLevelView implements TopLevelView<NotesViewAttrs> {
	private readonly viewModel: NotesViewModel
	private readonly viewSlider: ViewSlider
	private readonly navColumn: ViewColumn
	private readonly mainColumn: ViewColumn
	private mobilePanel: "list" | "editor" = "list"

	constructor(vnode: Vnode<NotesViewAttrs>) {
		super()
		ensureNotesStyles()
		this.viewModel = vnode.attrs.notesViewModel

		this.navColumn = new ViewColumn(
			{
				view: () =>
					m(FolderColumnView, {
						drawer: vnode.attrs.drawerAttrs,
						button: {
							label: "newDriveItem_action",
							icon: Icons.Plus,
							click: () => {
								if (!this.viewModel.creatingNote) {
									void this.viewModel.createNewNote()
									this.viewSlider.focus(this.mainColumn)
								}
							},
						},
						ariaLabel: "folderTitle_label",
						content: [
							m(NotesSidebarPane, {
								viewModel: this.viewModel,
								onSelectFilter: () => {
									this.viewSlider.focus(this.mainColumn)
								},
							}),
						],
					}),
			},
			ColumnType.Foreground,
			{
				minWidth: layout_size.first_col_min_width,
				maxWidth: layout_size.first_col_max_width,
				headerCenter: "folderTitle_label",
			},
		)

		this.mainColumn = new ViewColumn(
			{
				view: () => {
					const isCompact = !Styles.get().isDesktopLayout()
					const hideSidePanes = this.viewModel.focusMode
					return m(".notes-main-column", { style: { background: theme.surface_container } }, this.renderMainBody(isCompact, hideSidePanes))
				},
			},
			ColumnType.Background,
			{
				minWidth: layout_size.second_col_min_width + layout_size.third_col_min_width,
				maxWidth: layout_size.second_col_max_width + layout_size.third_col_max_width,
			},
		)

		this.viewSlider = new ViewSlider([this.navColumn, this.mainColumn], WindowFacadeSingleton.windowFacade)
	}

	getViewSlider(): ViewSlider {
		return this.viewSlider
	}

	oncreate(): void {
		void this.viewModel.init()
	}

	onremove(): void {
		void this.viewModel.deinit()
	}

	protected onNewUrl(args: Record<string, any>): void {
		const { noteListId, noteElementId } = args as { noteListId?: string; noteElementId?: string }
		if (noteListId && noteElementId) {
			void this.viewModel.openDriveFileById([noteListId, noteElementId]).then(() => {
				this.mobilePanel = "editor"
				m.redraw()
			})
		} else {
			void this.viewModel.init()
		}
	}

	view({ attrs }: Vnode<NotesViewAttrs>): Children {
		return m(
			"#notes.main-view",
			m(this.viewSlider, {
				header: m(Header, {
					firstColWidth: this.navColumn.width,
					rightView: null,
					...attrs.header,
					buttons: renderHeaderButtons(),
				}),
				bottomNav: Styles.get().isUsingBottomNavigation() && attrs.bottomNav ? attrs.bottomNav() : null,
			}),
		)
	}

	private renderMainBody(isCompact: boolean, hideSidePanes: boolean): Children {
		switch (this.viewModel.loadState) {
			case "init":
			case "loading":
				return m(".flex.flex-grow.items-center.justify-center.gap-12", [
					progressIcon(),
					m("span", { style: { color: theme.on_surface_variant } }, "Decrypting Notes workspace..."),
				])
			case "noDrive":
				return m(".flex.flex-grow.col.items-center.justify-center.p-24.center.gap-16", [
					m(".h4", "Enable Encrypted Drive to store Notes"),
					m(
						".p",
						{ style: { color: theme.on_surface_variant, maxWidth: "460px" } },
						"Notes are stored as end-to-end encrypted Markdown (.md) files inside your Drive /Notes folder.",
					),
					this.viewModel.planIncludesDrive
						? m(PrimaryButton, {
								label: "startUsingDrive_action",
								onclick: () => void this.viewModel.enrollDrive(),
							})
						: null,
				])
			case "error":
				return m(".flex.flex-grow.col.items-center.justify-center.p-24.center.gap-12", [
					m(".h5", "Could not open Notes"),
					m("span", { style: { color: theme.on_surface_variant } }, this.viewModel.errorMessage ?? "Unknown error"),
					m("button.notes-primary-btn", { type: "button", onclick: () => void this.viewModel.init(true) }, "Retry"),
				])
			case "ready":
				return m(".notes-workspace", [
					!hideSidePanes && (!isCompact || this.mobilePanel === "list")
						? m(NotesListPane, {
								viewModel: this.viewModel,
								onNoteSelected: () => {
									if (isCompact) {
										this.mobilePanel = "editor"
									}
								},
							})
						: null,
					!isCompact || this.mobilePanel === "editor" || hideSidePanes
						? m(
								".notes-pane-right",
								m(NoteEditorCanvas, {
									viewModel: this.viewModel,
									onShowMobileSidebar: isCompact
										? () => {
												this.mobilePanel = "list"
											}
										: undefined,
								}),
							)
						: null,
				])
		}
	}
}
