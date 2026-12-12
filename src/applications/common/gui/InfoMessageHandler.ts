import { noOp } from "@tutao/utils"
import m from "mithril"
import { show as showNotificationOverlay } from "../../../ui/base/NotificationOverlay"
import { lang, TranslationKey } from "../../../ui/utils/LanguageViewModel"
import { EnvProvider } from "@tutao/app-env"
import { FileContentIndexStateInfo, SearchIndexStateInfo } from "../api/worker/search/SearchTypes.js"

EnvProvider.assertMainOrNode()

export interface InfoMessage {
	translationKey: TranslationKey
	args: Record<string, any>
}

export class InfoMessageHandler {
	constructor(
		private readonly handleIndexStateUpdate: (state: SearchIndexStateInfo) => void,
		private readonly handleFileContentIndexStateUpdate: (state: FileContentIndexStateInfo) => void = noOp,
	) {}

	async onInfoMessage(message: InfoMessage): Promise<void> {
		showNotificationOverlay(
			{
				view: () => m("", lang.get(message.translationKey, message.args)),
			},
			{
				label: "close_alt",
			},
			[],
		)
	}

	async onSearchIndexStateUpdate(state: SearchIndexStateInfo): Promise<void> {
		this.handleIndexStateUpdate(state)
	}

	async onFileContentIndexStateUpdate(state: FileContentIndexStateInfo): Promise<void> {
		this.handleFileContentIndexStateUpdate(state)
	}
}
