import { pureComponent } from "./base/PureComponent.js"
import { Styles } from "./styles.js"
import m from "mithril"
import { DesktopBaseHeader } from "./base/DesktopBaseHeader.js"
import { AriaLandmarks, landmarkAttrs } from "./AriaUtils.js"
import { theme } from "./theme.js"
import { AppType } from "@tutao/app-env"
import { ClientDetectorSingleton } from "../platform-kit/app-env/boot/ClientDetector.js"

function getLoginLogoLabel(): string {
	switch (ClientDetectorSingleton.clientDetector.getAppType()) {
		case AppType.Notes:
			return "Tuta Notes logo"
		case AppType.Contacts:
			return "Tuta Contacts logo"
		case AppType.Drive:
			return "Tuta Drive logo"
		case AppType.Calendar:
			return "Tuta Calendar logo"
		default:
			return "Tuta Mail logo"
	}
}

/** Small header-like view for the login screens. */
export const LoginScreenHeader = pureComponent(() =>
	Styles.get().isDesktopLayout()
		? m(DesktopBaseHeader)
		: m(
				".mt-32.flex.justify-center.mb-16",
				m(
					".logo.logo-height.mt-safe-inset",
					{
						...landmarkAttrs(AriaLandmarks.Banner, getLoginLogoLabel()),
					},
					m.trust(theme.logo),
				),
			),
)
