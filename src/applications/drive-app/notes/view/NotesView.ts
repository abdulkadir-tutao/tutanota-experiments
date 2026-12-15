import m, { Children, Vnode } from "mithril"
import { AppType } from "@tutao/app-env"
import { BaseTopLevelView } from "../../../../ui/BaseTopLevelView.js"
import { TopLevelAttrs, TopLevelView } from "../../../../ui/base/TopLevelView.js"
import { AppHeaderAttrs, Header } from "../../../../ui/Header.js"
import { MobileHeader } from "../../../../ui/MobileHeader.js"
import { DrawerMenuAttrs } from "../../../common/gui/nav/DrawerMenu.js"
import { FolderColumnView } from "../../../common/gui/FolderColumnView.js"
import { ViewSlider } from "../../../../ui/nav/ViewSlider.js"
import { ColumnType, ViewColumn } from "../../../../ui/base/ViewColumn.js"
import { layout_size } from "../../../../ui/size.js"
import { Icons } from "../../../../ui/base/icons/Icons.js"
import { IconButton } from "../../../../ui/base/IconButton.js"
import { WindowFacadeSingleton } from "../../../common/misc/WindowFacade.js"
import { renderHeaderButtons } from "../../../calendar-app/gui/HeaderButtons.js"
import { Styles } from "../../../../ui/styles.js"
import { theme } from "../../../../ui/theme.js"
import { lang } from "../../../../ui/utils/LanguageViewModel.js"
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
	private readonly folderColumn: ViewColumn
	private readonly listColumn: ViewColumn
	private readonly editorColumn: ViewColumn

	constructor(vnode: Vnode<NotesViewAttrs>) {
		super()
		ensureNotesStyles()
		this.viewModel = vnode.attrs.notesViewModel

		this.folderColumn = new ViewColumn(
			{
				view: () =>
					m(FolderColumnView, {
						drawer: vnode.attrs.drawerAttrs,
						button: {
							label: "newDriveItem_action",
							icon: Icons.Plus,
							click: () => {
								if (!this.viewModel.creatingNote) {
									void this.viewModel.createNewNote().then(() => {
										this.viewSlider.focus(this.editorColumn)
									})
								}
							},
						},
						ariaLabel: "folderTitle_label",
						content: [
							m(NotesSidebarPane, {
								viewModel: this.viewModel,
								onSelectFilter: () => {
									this.viewSlider.focus(this.listColumn)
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

		this.listColumn = new ViewColumn(
			{
				view: () => {
					const isCompact = !Styles.get().isDesktopLayout()
					if (!isCompact && this.viewModel.focusMode) {
						return m(".notes-list-col-hidden")
					}
					return m(".notes-main-column.fill-absolute", { style: { background: theme.surface } }, [
						isCompact
							? m(MobileHeader, {
									...vnode.attrs.header,
									columnType: "first",
									title: lang.makeTranslation("notes_label", "Notes"),
									backAction: () => this.viewSlider.focus(this.folderColumn),
									actions: null,
									primaryAction: () =>
										m(IconButton, {
											icon: Icons.Plus,
											label: "newDriveItem_action",
											click: () => {
												if (!this.viewModel.creatingNote) {
													void this.viewModel.createNewNote().then(() => {
														this.viewSlider.focus(this.editorColumn)
													})
												}
											},
										}),
								})
							: null,
						this.renderListColumnBody(),
					])
				},
			},
			ColumnType.Background,
			{
				minWidth: layout_size.second_col_min_width,
				maxWidth: layout_size.second_col_max_width,
			},
		)

		this.editorColumn = new ViewColumn(
			{
				view: () => {
					const isCompact = !Styles.get().isDesktopLayout()
					const activeNote = this.viewModel.activeNote
					return m(".notes-main-column.fill-absolute", { style: { background: theme.surface } }, [
						isCompact
							? m(MobileHeader, {
									...vnode.attrs.header,
									columnType: "other",
									useBackButton: true,
									title: lang.makeTranslation("noteEditor_title", activeNote?.title || "Notes"),
									backAction: () => this.viewSlider.focus(this.listColumn),
									actions: activeNote
										? [
												m(IconButton, {
													icon: activeNote.pinned ? Icons.PinFilled : Icons.PinOutline,
													label: lang.makeTranslation("pinNote_action", activeNote.pinned ? "Unpin" : "Pin"),
													click: () => this.viewModel.togglePinNote(activeNote.file._id),
												}),
												m(IconButton, {
													icon: Icons.Checkmark,
													label: "save_action",
													click: () => void this.viewModel.flushSaveNow(),
												}),
											]
										: null,
									primaryAction: () => null,
								})
							: null,
						this.renderEditorColumnBody(),
					])
				},
			},
			ColumnType.Background,
			{
				minWidth: layout_size.third_col_min_width,
				maxWidth: layout_size.third_col_max_width,
			},
		)

		this.viewSlider = new ViewSlider([this.folderColumn, this.listColumn, this.editorColumn], WindowFacadeSingleton.windowFacade)
	}

	getViewSlider(): ViewSlider {
		return this.viewSlider
	}

	oncreate(): void {
		void this.viewModel.init()
		if (Styles.get().isSingleColumnLayout()) {
			this.viewSlider.focus(this.listColumn)
		}
	}

	onremove(): void {
		void this.viewModel.deinit()
	}

	protected onNewUrl(args: Record<string, any>): void {
		const { noteListId, noteElementId } = args as { noteListId?: string; noteElementId?: string }
		if (noteListId && noteElementId) {
			void this.viewModel.openDriveFileById([noteListId, noteElementId]).then(() => {
				this.viewSlider.focus(this.editorColumn)
				m.redraw()
			})
		} else {
			void this.viewModel.init()
			if (Styles.get().isSingleColumnLayout() && this.viewModel.activeNoteFileId == null) {
				this.viewSlider.focus(this.listColumn)
			}
		}
	}

	view({ attrs }: Vnode<NotesViewAttrs>): Children {
		const showAppNavButtons = APP_TYPE !== AppType.Notes
		return m(
			"#notes.main-view",
			m(this.viewSlider, {
				header: m(Header, {
					firstColWidth: this.folderColumn.width,
					rightView: null,
					...attrs.header,
					buttons: showAppNavButtons ? renderHeaderButtons() : [],
				}),
				bottomNav: Styles.get().isUsingBottomNavigation() && attrs.bottomNav ? attrs.bottomNav() : null,
			}),
		)
	}

	private renderListColumnBody(): Children {
		switch (this.viewModel.loadState) {
			case "init":
			case "loading":
				return m(".flex.flex-grow.items-center.justify-center.gap-12.p-16", [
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
				return m(NotesListPane, {
					viewModel: this.viewModel,
					onNoteSelected: () => {
						this.viewSlider.focus(this.editorColumn)
					},
				})
		}
	}

	private renderEditorColumnBody(): Children {
		if (this.viewModel.loadState !== "ready") {
			return m(".notes-editor-empty", [m("span", { style: { color: theme.on_surface_variant } }, "Loading encrypted notes...")])
		}
		return m(
			".notes-pane-right",
			m(NoteEditorCanvas, {
				viewModel: this.viewModel,
				onShowMobileSidebar: !Styles.get().isDesktopLayout()
					? () => {
							this.viewSlider.focus(this.listColumn)
						}
					: undefined,
			}),
		)
	}
}
