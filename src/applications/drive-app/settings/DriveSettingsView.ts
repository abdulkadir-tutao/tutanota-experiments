import m, { Children } from "mithril"
import Stream from "mithril/stream"
import { EnvProviderSingleton } from "@tutao/app-env"
import { SettingsViewSection, UpdatableSettingsViewer } from "../../common/settings/Interfaces"
import { CredentialsProvider } from "../../common/misc/credentials/CredentialsProvider"
import { LoginController } from "../../common/api/main/LoginController"
import { adminSettingsSection, appearanceSettings, loginSettings, subscriptionSettingsSection } from "../../common/settings/standardSettings"
import { CustomerFacade } from "../../common/api/worker/facades/lazy/CustomerFacade"
import { MobilePaymentsFacade, MobileSystemFacade } from "@tutao/native-bridge/generatedIpc/types"
import { EntityClient } from "../../../platform-kit/network/EntityClient"
import { ThemeController } from "../../../ui/ThemeController"
import { WhitelabelThemeGenerator } from "../../../ui/WhitelabelThemeGenerator"
import { lang } from "../../../ui/utils/LanguageViewModel"
import { EntityUpdateData } from "../../../platform-kit/instance-pipeline/utils/EntityUpdateUtils"
import { Icons } from "../../../ui/base/icons/Icons"
import { FileContentIndexFacade } from "../../common/api/worker/search/FileContentIndexFacade"
import { FileContentIndexStateInfo } from "../../common/api/worker/search/SearchTypes"
import { deviceConfig } from "../../common/misc/DeviceConfig"
import { FileContentIndexSettingsSection } from "../../common/settings/FileContentIndexSettingsSection"
import { SettingsFolder } from "../../common/settings/SettingsFolder"

class DriveSearchSettingsViewer implements UpdatableSettingsViewer {
	constructor(
		private readonly fileContentIndexFacade: FileContentIndexFacade,
		private readonly fileContentIndexState: Stream<FileContentIndexStateInfo>,
	) {}

	view(): Children {
		return m("#drive-search-settings.fill-absolute.scroll.plr-24.pb-48", [
			m(".h4.mt-32", lang.get("search_label")),
			m(FileContentIndexSettingsSection, {
				fileContentIndexFacade: this.fileContentIndexFacade,
				indexStateStream: this.fileContentIndexState,
				deviceConfig,
				isMobile: EnvProviderSingleton.envProvider.isApp(),
			}),
		])
	}

	async onEntityUpdatesReceived(_updates: ReadonlyArray<EntityUpdateData>, _eventOwnerGroupId: Id): Promise<void> {}
}

export function driveSearchSettings(
	fileContentIndexFacade: FileContentIndexFacade,
	fileContentIndexState: Stream<FileContentIndexStateInfo>,
): SettingsFolder<unknown> {
	return new SettingsFolder(
		() => "search_label",
		() => Icons.Search,
		"search",
		() => new DriveSearchSettingsViewer(fileContentIndexFacade, fileContentIndexState),
		undefined,
	)
}

export function makeDriveSettings(
	credentialsProvider: CredentialsProvider,
	systemFacade: MobileSystemFacade,
	entityClient: EntityClient,
	logins: LoginController,
	themeController: ThemeController,
	whitelabelThemeGenerator: WhitelabelThemeGenerator,
	mobilePaymentsFacade: MobilePaymentsFacade,
	customerFacade: CustomerFacade,
	fileContentIndexFacade: FileContentIndexFacade,
	fileContentIndexState: Stream<FileContentIndexStateInfo>,
): readonly SettingsViewSection[] {
	return [
		{
			name: lang.getTranslation("userSettings_label"),
			settings: [
				loginSettings(credentialsProvider, systemFacade),
				appearanceSettings(),
				driveSearchSettings(fileContentIndexFacade, fileContentIndexState),
			],
		},
		adminSettingsSection(logins, entityClient, themeController, whitelabelThemeGenerator, customerFacade),
		subscriptionSettingsSection(logins, mobilePaymentsFacade),
	]
}
