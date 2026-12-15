import { EnvProvider } from "@tutao/app-env"
import { MobilePaymentsFacade, MobileSystemFacade } from "@tutao/native-bridge/generatedIpc/types"
import { EntityClient } from "../../../platform-kit/network/EntityClient"
import { ThemeController } from "../../../ui/ThemeController"
import { WhitelabelThemeGenerator } from "../../../ui/WhitelabelThemeGenerator"
import { LoginController } from "../../common/api/main/LoginController"
import { CustomerFacade } from "../../common/api/worker/facades/lazy/CustomerFacade"
import { CredentialsProvider } from "../../common/misc/credentials/CredentialsProvider"
import { SettingsViewSection } from "../../common/settings/Interfaces"
import { SettingsFolder } from "../../common/settings/SettingsFolder"
import { adminSettingsSection, appearanceSettings, loginSettings, subscriptionSettingsSection } from "../../common/settings/standardSettings"
import { ContactsSettingsViewer } from "../../mail-app/settings/ContactsSettingsViewer.js"
import { NotificationSettingsViewer } from "../../mail-app/settings/NotificationSettingsViewer.js"
import { Icons } from "../../../ui/base/icons/Icons"
import { lang } from "../../../ui/utils/LanguageViewModel"

EnvProvider.assertMainOrNode()

export function makeContactsAppSettings(
	credentialsProvider: CredentialsProvider,
	systemFacade: MobileSystemFacade,
	entityClient: EntityClient,
	logins: LoginController,
	themeController: ThemeController,
	whitelabelThemeGenerator: WhitelabelThemeGenerator,
	mobilePaymentsFacade: MobilePaymentsFacade,
	customerFacade: CustomerFacade,
): readonly SettingsViewSection[] {
	return [
		{
			name: lang.getTranslation("userSettings_label"),
			settings: [
				loginSettings(credentialsProvider, systemFacade),
				new SettingsFolder(
					() => "contacts_label",
					() => Icons.PeopleFilled,
					"contacts",
					() => new ContactsSettingsViewer(),
					undefined,
				),
				appearanceSettings(),
				new SettingsFolder(
					() => "notificationSettings_label",
					() => Icons.BellFilled,
					"notifications",
					() => new NotificationSettingsViewer(),
					undefined,
				),
			],
		},
		adminSettingsSection(logins, entityClient, themeController, whitelabelThemeGenerator, customerFacade),
		subscriptionSettingsSection(logins, mobilePaymentsFacade),
	]
}
