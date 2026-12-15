import m, { Children, Component, Vnode } from "mithril"
import { isSameId } from "@tutao/meta"
import { Dialog } from "../../../../ui/base/Dialog.js"
import { lang } from "../../../../ui/utils/LanguageViewModel.js"
import { NoteFolderNode } from "../NotesStorageService.js"
import { NotesFilter, NotesViewModel } from "../NotesViewModel.js"

export interface NotesSidebarPaneAttrs {
	viewModel: NotesViewModel
	onSelectFilter?: () => void
}

export class NotesSidebarPane implements Component<NotesSidebarPaneAttrs> {
	private collapsedFolders = new Set<string>()

	private isFilterActive(current: NotesFilter, candidate: NotesFilter): boolean {
		if (current.type !== candidate.type) return false
		if (current.type === "folder" && candidate.type === "folder") {
			return isSameId(current.folderId, candidate.folderId)
		}
		if (current.type === "tag" && candidate.type === "tag") {
			return current.tag === candidate.tag
		}
		return true
	}

	private renderFolderNode(node: NoteFolderNode, viewModel: NotesViewModel, depth: number, onSelect?: () => void): Children {
		const idKey = node.folder._id.join("/")
		const hasChildren = node.children.length > 0
		const isCollapsed = this.collapsedFolders.has(idKey)
		const count = viewModel.notes.filter((n) => isSameId(n.folderId, node.folder._id)).length
		const filter: NotesFilter = { type: "folder", folderId: node.folder._id }
		const active = this.isFilterActive(viewModel.filter, filter)

		return m(".notes-folder-node", { key: idKey }, [
			m(
				"button.notes-nav-item",
				{
					type: "button",
					class: active ? "active" : undefined,
					style: { paddingLeft: `${10 + depth * 14}px` },
					onclick: () => {
						viewModel.setFilter(filter)
						onSelect?.()
					},
				},
				[
					m(".flex.items-center.gap-6.overflow-hidden", [
						hasChildren
							? m(
									"span",
									{
										style: { width: "14px", display: "inline-block" },
										onclick: (e: MouseEvent) => {
											e.stopPropagation()
											if (isCollapsed) {
												this.collapsedFolders.delete(idKey)
											} else {
												this.collapsedFolders.add(idKey)
											}
										},
									},
									isCollapsed ? "▸" : "▾",
								)
							: m("span", { style: { width: "14px", display: "inline-block" } }, "•"),
						m("span.text-ellipsis", node.folder.name),
					]),
					m("span.notes-nav-count", String(count)),
				],
			),
			hasChildren && !isCollapsed
				? m(
						".notes-folder-children",
						node.children.map((child) => this.renderFolderNode(child, viewModel, depth + 1, onSelect)),
					)
				: null,
		])
	}

	view({ attrs: { viewModel, onSelectFilter } }: Vnode<NotesSidebarPaneAttrs>): Children {
		const recentCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000
		const allCount = viewModel.notes.length
		const pinnedCount = viewModel.notes.filter((n) => n.pinned).length
		const recentCount = viewModel.notes.filter((n) => n.file.updatedDate.getTime() >= recentCutoff).length
		const untaggedCount = viewModel.notes.filter((n) => n.tags.length === 0).length
		const tags = viewModel.allTags

		const smartFilters: Array<{ label: string; filter: NotesFilter; count: number }> = [
			{ label: "All Notes", filter: { type: "all" }, count: allCount },
			{ label: "Pinned", filter: { type: "pinned" }, count: pinnedCount },
			{ label: "Recent", filter: { type: "recent" }, count: recentCount },
			{ label: "Untagged", filter: { type: "untagged" }, count: untaggedCount },
		]

		return m(".notes-pane-left", [
			m(".notes-sidebar-section-title", m("span", "Library")),
			m(
				".notes-smart-filters",
				smartFilters.map((item) =>
					m(
						"button.notes-nav-item",
						{
							type: "button",
							class: this.isFilterActive(viewModel.filter, item.filter) ? "active" : undefined,
							onclick: () => {
								viewModel.setFilter(item.filter)
								onSelectFilter?.()
							},
						},
						[m("span", item.label), m("span.notes-nav-count", String(item.count))],
					),
				),
			),
			m(".notes-sidebar-section-title", [
				m("span", "Notebooks"),
				m(
					"button.notes-icon-chip",
					{
						type: "button",
						title: "New Notebook",
						onclick: () => {
							Dialog.showProcessTextInputDialog(
								{
									title: lang.makeTranslation("newNotebook_title", "New Notebook"),
									label: lang.makeTranslation("notebookName_label", "Notebook name"),
									defaultValue: "Notebook",
								},
								async (name) => {
									if (name.trim()) {
										await viewModel.createNotebook(name.trim())
									}
								},
							)
						},
					},
					"+",
				),
			]),
			viewModel.rootFolder != null
				? m(
						"button.notes-nav-item",
						{
							type: "button",
							class: this.isFilterActive(viewModel.filter, { type: "folder", folderId: viewModel.rootFolder._id }) ? "active" : undefined,
							onclick: () => {
								if (viewModel.rootFolder) {
									viewModel.setFilter({ type: "folder", folderId: viewModel.rootFolder._id })
									onSelectFilter?.()
								}
							},
						},
						[
							m("span", "Notes (Root)"),
							m(
								"span.notes-nav-count",
								String(viewModel.notes.filter((n) => viewModel.rootFolder && isSameId(n.folderId, viewModel.rootFolder._id)).length),
							),
						],
					)
				: null,
			viewModel.folderTree.length > 0
				? m(
						".notes-folder-tree",
						viewModel.folderTree.map((node) => this.renderFolderNode(node, viewModel, 0, onSelectFilter)),
					)
				: m(".small.plr-8.pt-4", { style: { opacity: "0.7" } }, "No notebooks yet"),
			m(".notes-sidebar-section-title", m("span", "Tags")),
			tags.length === 0
				? m(".small.plr-8", { style: { opacity: "0.7" } }, "Add #tags inside any note")
				: m(
						".notes-tag-cloud",
						tags.map(({ tag, count }) => {
							const filter: NotesFilter = { type: "tag", tag }
							const active = this.isFilterActive(viewModel.filter, filter)
							return m(
								"button.notes-tag-filter-pill",
								{
									type: "button",
									class: active ? "active" : undefined,
									onclick: () => {
										viewModel.setFilter(active ? { type: "all" } : filter)
										onSelectFilter?.()
									},
								},
								`#${tag} (${count})`,
							)
						}),
					),
		])
	}
}
