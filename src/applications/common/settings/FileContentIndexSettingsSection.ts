import m, { Children, Component, Vnode } from "mithril"
import Stream from "mithril/stream"
import { SecondaryButton } from "../../../ui/base/buttons/VariantButtons.js"
import { Dialog } from "../../../ui/base/Dialog.js"
import { DropDownSelector, DropDownSelectorAttrs } from "../../../ui/base/DropDownSelector.js"
import { formatStorageSize } from "../../../ui/utils/Formatter.js"
import { lang } from "../../../ui/utils/LanguageViewModel.js"
import { FileContentIndexFacade } from "../api/worker/search/FileContentIndexFacade.js"
import { FileContentIndexStateInfo } from "../api/worker/search/SearchTypes.js"
import { DeviceConfig } from "../misc/DeviceConfig.js"

export interface FileContentIndexSettingsSectionAttrs {
	fileContentIndexFacade: FileContentIndexFacade
	indexStateStream: Stream<FileContentIndexStateInfo>
	deviceConfig: DeviceConfig
	isMobile: boolean
}

export class FileContentIndexSettingsSection implements Component<FileContentIndexSettingsSectionAttrs> {
	oncreate({ attrs }: Vnode<FileContentIndexSettingsSectionAttrs>): void {
		void attrs.fileContentIndexFacade.getIndexState().then((state) => {
			attrs.indexStateStream(state)
			m.redraw()
		})
	}

	view({ attrs }: Vnode<FileContentIndexSettingsSectionAttrs>): Children {
		const enabled = attrs.deviceConfig.isFileContentIndexingEnabled()
		const allowMetered = attrs.deviceConfig.getFileContentIndexingAllowMetered()
		const state = attrs.indexStateStream()

		const enableToggleAttrs: DropDownSelectorAttrs<boolean> = {
			label: "fileContentIndexing_label",
			items: [
				{ name: lang.get("activated_label"), value: true },
				{ name: lang.get("deactivated_label"), value: false },
			],
			selectedValue: enabled,
			helpLabel: () => lang.get("fileContentIndexingHelp_msg"),
			selectionChangedHandler: (newValue: boolean) => {
				attrs.deviceConfig.setFileContentIndexingEnabled(newValue)
				void attrs.fileContentIndexFacade
					.configure({
						enabled: newValue,
						allowOnMeteredConnection: attrs.deviceConfig.getFileContentIndexingAllowMetered(),
					})
					.then(() => attrs.fileContentIndexFacade.getIndexState())
					.then((updated) => {
						attrs.indexStateStream(updated)
						m.redraw()
					})
			},
			dropdownWidth: 250,
		}

		const networkPreferenceAttrs: DropDownSelectorAttrs<boolean> = {
			label: "fileContentIndexingNetwork_label",
			items: [
				{ name: lang.get("fileContentIndexingWifiOnly_label"), value: false },
				{ name: lang.get("fileContentIndexingAnyNetwork_label"), value: true },
			],
			selectedValue: allowMetered,
			disabled: !enabled,
			selectionChangedHandler: (allow: boolean) => {
				attrs.deviceConfig.setFileContentIndexingAllowMetered(allow)
				void attrs.fileContentIndexFacade
					.configure({
						enabled: attrs.deviceConfig.isFileContentIndexingEnabled(),
						allowOnMeteredConnection: allow,
					})
					.then(() => attrs.fileContentIndexFacade.getIndexState())
					.then((updated) => {
						attrs.indexStateStream(updated)
						m.redraw()
					})
			},
			dropdownWidth: 250,
		}

		const statusText = this.formatStatusText(enabled, state)

		return m("#file-content-indexing.mt-16", [
			m(DropDownSelector, enableToggleAttrs),
			attrs.isMobile || enabled ? m(DropDownSelector, networkPreferenceAttrs) : null,
			m(
				".small.mt-8.content-accent-fg",
				{ "data-testid": "file-content-index-status" },
				`${statusText} (${formatStorageSize(state.usedBytes)} / ${formatStorageSize(state.budgetBytes)})`,
			),
			m(
				".mt-12",
				m(SecondaryButton, {
					width: "flex",
					label: "clearFileIndex_action",
					onclick: () => this.confirmClearFileIndex(attrs),
				}),
			),
		])
	}

	private formatStatusText(enabled: boolean, state: FileContentIndexStateInfo): string {
		if (!enabled || state.status === "disabled") {
			return lang.getTranslationText("deactivated_label")
		}
		if (state.status === "paused") {
			return lang.get("fileContentIndexingPaused_msg", {
				"{indexed}": state.indexedCount,
				"{total}": state.totalCount,
			})
		}
		return lang.get("fileContentIndexingProgress_msg", {
			"{indexed}": state.indexedCount,
			"{total}": state.totalCount,
		})
	}

	private async confirmClearFileIndex(attrs: FileContentIndexSettingsSectionAttrs): Promise<void> {
		const confirmed = await Dialog.confirm("clearFileIndexConfirm_msg")
		if (confirmed) {
			await attrs.fileContentIndexFacade.clearFileContentIndex()
			const updated = await attrs.fileContentIndexFacade.getIndexState()
			attrs.indexStateStream(updated)
			m.redraw()
		}
	}
}
