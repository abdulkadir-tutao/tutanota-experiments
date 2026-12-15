import m, { Children, Component, Vnode } from "mithril"
import { Dialog } from "../../../../ui/base/Dialog.js"
import { createDropdown, DropdownButtonAttrs } from "../../../../ui/base/Dropdown.js"
import { Icon, IconSize } from "../../../../ui/base/Icon.js"
import { IconButton } from "../../../../ui/base/IconButton.js"
import { ButtonSize } from "../../../../ui/base/ButtonSize.js"
import { Icons } from "../../../../ui/base/icons/Icons.js"
import { theme } from "../../../../ui/theme.js"
import { lang } from "../../../../ui/utils/LanguageViewModel.js"
import { formatRelativeTimestamp } from "../NoteUtils.js"
import { isKeyPressed } from "../../../../ui/utils/KeyManager.js"
import { Keys } from "../../../../ui/utils/KeyboardKeys.js"
import { NotesSortOrder, NotesViewModel } from "../NotesViewModel.js"

export interface NotesListPaneAttrs {
	viewModel: NotesViewModel
	onNoteSelected?: () => void
}

export class NotesListPane implements Component<NotesListPaneAttrs> {
	view({ attrs: { viewModel, onNoteSelected } }: Vnode<NotesListPaneAttrs>): Children {
		const filtered = viewModel.getFilteredNotes()

		return m(".notes-pane-middle", [
			m(".notes-list-header", [
				m(".notes-list-toprow", [
					m(".b", `Notes (${filtered.length})`),
					m(".notes-list-actions", [
						m(IconButton, {
							icon: Icons.Refresh,
							label: "refresh_action",
							size: ButtonSize.Compact,
							click: () => {
								void viewModel.refreshNow()
							},
						}),
						m(
							".mr-8",
							m(IconButton, {
								icon: Icons.SortOutline,
								label: "sortBy_label",
								size: ButtonSize.Compact,
								click: (e: MouseEvent, dom: HTMLElement) => {
									const options: Array<{ value: NotesSortOrder; key: string; text: string }> = [
										{ value: "updatedDesc", key: "sortUpdatedDesc", text: "Last Modified" },
										{ value: "createdDesc", key: "sortCreatedDesc", text: "Created" },
										{ value: "titleAsc", key: "sortTitleAsc", text: "Title" },
									]
									createDropdown({
										width: 190,
										lazyButtons: () =>
											options.map(
												(opt): DropdownButtonAttrs => ({
													label: lang.makeTranslation(opt.key, opt.text),
													icon: viewModel.sortOrder === opt.value ? Icons.Checkmark : undefined,
													click: () => viewModel.setSortOrder(opt.value),
												}),
											),
									})(e, dom)
								},
							}),
						),
						m(
							"button.notes-primary-btn",
							{
								type: "button",
								disabled: viewModel.creatingNote,
								onclick: async () => {
									await viewModel.createNewNote()
									onNoteSelected?.()
								},
							},
							viewModel.creatingNote ? "Creating..." : "+ New",
						),
					]),
				]),
				m("input.notes-search-input", {
					type: "search",
					placeholder: "Search titles, tags, and content...",
					value: viewModel.searchQuery,
					oninput: (e: InputEvent) => {
						viewModel.setSearchQuery((e.target as HTMLInputElement).value)
					},
					onkeydown: (e: KeyboardEvent) => {
						if (!isKeyPressed(e.key, Keys.F1, Keys.ESC) && !(e.ctrlKey || e.metaKey)) {
							e.stopPropagation()
						}
					},
				}),
				viewModel.isOffline ? m(".notes-offline-banner", "Offline mode — showing cached notes. Edits will sync when reconnected.") : null,
			]),
			m(
				".notes-list-scroll",
				filtered.length === 0
					? m(".notes-list-empty.p-24.center", { style: { color: theme.on_surface_variant } }, [
							m(".b", viewModel.notes.length === 0 ? "No notes yet" : "No matching notes"),
							m(".small.mt-8", "Create your first encrypted Markdown note."),
						])
					: m(
							".notes-list-items",
							filtered.map((note) => {
								const active = viewModel.isNoteActive(note)
								return m(
									"button.notes-card",
									{
										key: note.key,
										type: "button",
										class: active ? "active" : undefined,
										onclick: async () => {
											await viewModel.selectNote(note.file._id)
											onNoteSelected?.()
										},
									},
									[
										m(".notes-card-title-row", [
											m(".notes-card-title", note.title || "Untitled Note"),
											m(".flex.items-center.gap-4", [
												note.pinned
													? m(Icon, {
															icon: Icons.PinFilled,
															size: IconSize.PX20,
															style: { fill: theme.primary },
														})
													: null,
												m(
													"span.notes-icon-btn",
													{
														title: "Move note to trash",
														onclick: async (e: MouseEvent) => {
															e.stopPropagation()
															const ok = await Dialog.confirm(
																lang.makeTranslation("deleteNote_confirm", `Move "${note.title}" to Drive Trash?`),
															)
															if (ok) {
																await viewModel.deleteNote(note.file._id)
															}
														},
													},
													m(Icon, {
														icon: Icons.TrashOutline,
														size: IconSize.PX20,
														style: { fill: theme.on_surface_variant },
													}),
												),
											]),
										]),
										m(".notes-card-snippet", note.snippet || (note.loaded ? "Empty note" : "Encrypted note")),
										m(".notes-card-footer", [
											m("span.notes-card-time", formatRelativeTimestamp(note.file.updatedDate)),
											viewModel.hasOfflineDraft(note.key) ? m("span.notes-card-tag", "Draft") : null,
											note.tags.length > 0
												? m(
														".notes-card-tags",
														note.tags.slice(0, 3).map((tag) => m("span.notes-card-tag", `#${tag}`)),
													)
												: null,
										]),
									],
								)
							}),
						),
			),
		])
	}
}
