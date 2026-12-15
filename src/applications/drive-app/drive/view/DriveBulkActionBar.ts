import m, { Children, Component, Vnode } from "mithril"
import { Icon, IconSize } from "../../../../ui/base/Icon.js"
import { Icons } from "../../../../ui/base/icons/Icons.js"
import { theme } from "../../../../ui/theme.js"
import { DriveSelectedItemsActions } from "./DriveFolderNav.js"

export interface DriveBulkActionBarAttrs {
	selectedCount: number
	actions: DriveSelectedItemsActions
	onClearSelection: () => unknown
}

export class DriveBulkActionBar implements Component<DriveBulkActionBarAttrs> {
	view({ attrs: { selectedCount, actions, onClearSelection } }: Vnode<DriveBulkActionBarAttrs>): Children {
		if (selectedCount === 0) return null

		return m(
			".drive-bulk-bar",
			{
				onclick: (e: MouseEvent) => e.stopPropagation(),
			},
			[
				m("span.b.small.plr-8", `${selectedCount} selected`),
				actions.onDownload
					? m("button.drive-toolbar-btn", { type: "button", onclick: () => actions.onDownload?.() }, [
							m(Icon, { icon: Icons.DownloadFilled, size: IconSize.PX20, style: { fill: theme.on_surface } }),
							m("span", "Download"),
						])
					: null,
				actions.onMove
					? m("button.drive-toolbar-btn", { type: "button", onclick: () => actions.onMove?.() }, [
							m(Icon, { icon: Icons.Move, size: IconSize.PX20, style: { fill: theme.on_surface } }),
							m("span", "Move"),
						])
					: null,
				actions.onRestore
					? m("button.drive-toolbar-btn", { type: "button", onclick: () => actions.onRestore?.() }, [
							m(Icon, { icon: Icons.ArrowBackFilled, size: IconSize.PX20, style: { fill: theme.on_surface } }),
							m("span", "Restore"),
						])
					: null,
				actions.onTrash
					? m("button.drive-toolbar-btn", { type: "button", onclick: () => actions.onTrash?.() }, [
							m(Icon, { icon: Icons.TrashFilled, size: IconSize.PX20, style: { fill: theme.on_surface } }),
							m("span", "Trash"),
						])
					: null,
				actions.onDelete
					? m("button.drive-toolbar-btn", { type: "button", onclick: () => actions.onDelete?.() }, [
							m(Icon, { icon: Icons.TrashCrossFilled, size: IconSize.PX20, style: { fill: theme.error } }),
							m("span", "Delete"),
						])
					: null,
				m(
					"button.drive-toolbar-btn",
					{ type: "button", title: "Clear selection", onclick: () => onClearSelection() },
					m(Icon, { icon: Icons.X, size: IconSize.PX20, style: { fill: theme.on_surface_variant } }),
				),
			],
		)
	}
}
