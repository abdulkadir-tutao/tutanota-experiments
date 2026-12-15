import m, { Child, Children, Component, Vnode } from "mithril"
import { AriaLandmarks, landmarkAttrs } from "../AriaUtils"
import { EnvProvider } from "../../platform-kit/app-env"

EnvProvider.assertMainOrNode()
export type Attrs = void

export class NavBar implements Component<Attrs> {
	view({ children }: Vnode<Attrs>): Children {
		const items = (children as Array<Child>).filter((child) => child != null && child !== false)
		return m(
			"nav.nav-bar.flex-end",
			{
				...landmarkAttrs(AriaLandmarks.Navigation, "top"),
				style: {
					flexWrap: "nowrap",
					alignItems: "center",
					whiteSpace: "nowrap",
				},
			},
			items.map((child) => m(".plr-8", { style: { flexShrink: "0" } }, child)),
		)
	}
}
