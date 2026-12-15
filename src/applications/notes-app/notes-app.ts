import m from "mithril"
import Mithril, { Children, ClassComponent, Component, RouteDefs, RouteResolver, Vnode, VnodeDOM } from "mithril"
import { disableErrorHandlingDuringLogout, handleUncaughtError } from "../common/misc/ErrorHandler.js"
import { AppType, DomainConfig, EnvProvider, EnvProviderSingleton, PaymentSetup, ProgrammingError } from "@tutao/app-env"
import { assertNotNull } from "../../platform-kit/utils"
import { WindowFacadeSingleton } from "../common/misc/WindowFacade.js"
import { deviceConfig } from "../common/misc/DeviceConfig.js"
import { Logger, replaceNativeLogger } from "../common/api/common/Logger.js"
import type { LoginView, LoginViewAttrs } from "../common/login/LoginView.js"
import type { LoginViewModel } from "../common/login/LoginViewModel.js"
import { LoginController } from "../common/api/main/LoginController.js"
import { applicationPaths } from "./notes-applicationPaths.js"
import type { NotesView, NotesViewAttrs } from "../drive-app/notes/view/NotesView.js"
import type { NotesViewModel } from "../drive-app/notes/NotesViewModel.js"
import { DrawerMenuAttrs } from "../common/gui/nav/DrawerMenu.js"
import { MobileSettingsView } from "../common/settings/MobileSettingsView.js"
import { MobileSettingsViewAttrs, SettingsViewSection } from "../common/settings/Interfaces.js"
import { lang, languageCodeToTag, languages } from "../../ui/utils/LanguageViewModel.js"
import { root } from "../../ui/base/RootView.js"
import { Styles } from "../../ui/styles.js"
import { AppHeaderAttrs } from "../../ui/Header.js"
import { NOTES_PREFIX } from "../../ui/utils/RouteChange.js"
import { TopLevelAttrs, TopLevelView } from "../../ui/base/TopLevelView.js"
import { initUiSingletons, MakeViewResolverOptions } from "../common/app-common.js"
import { NamedClientModel } from "@tutao/instance-pipeline"
import { AppNameEnum } from "@tutao/meta"
import { baseModelInfo, baseTypeModels } from "@tutao/entities/base"
import { sysModelInfo, sysTypeModels } from "@tutao/entities/sys"
import { tutanotaModelInfo, tutanotaTypeModels } from "@tutao/entities/tutanota"
import { driveModelInfo, driveTypeModels } from "@tutao/entities/drive"
import { storageModelInfo, storageTypeModels } from "@tutao/entities/storage"
import { monitorModelInfo, monitorTypeModels } from "@tutao/entities/monitor"
import { usageModelInfo, usageTypeModels } from "@tutao/entities/usage"
import { accountingModelInfo, accountingTypeModels } from "@tutao/entities/accounting"
import { initClientModels } from "../common/api/common/ClientModelInfoInitializer.js"
import { CheckBrowser } from "../../ui/CheckBrowser.js"
import { KeyManager } from "../../ui/utils/KeyManager.js"
import { ClientDetectorSingleton } from "../../platform-kit/app-env/boot/ClientDetector.js"

EnvProvider.assertMainOrNodeBoot()
EnvProvider.bootFinished()

const urlQueryParams = m.parseQueryString(location.search)

assignEnvPaymentSetup(urlQueryParams)
replaceNativeLogger(window, new Logger())
await ClientDetectorSingleton.init(EnvProviderSingleton.envProvider, navigator.userAgent, navigator.platform, AppType.Notes)
CheckBrowser.ensureIsSupported(ClientDetectorSingleton.clientDetector)
WindowFacadeSingleton.createSingleton(ClientDetectorSingleton.clientDetector)

let currentView: Component<unknown> | null = null
window.tutao = {
	client: ClientDetectorSingleton.clientDetector,
	m,
	lang,
	root,
	currentView,
	locator: null,
}

setupExceptionHandling()

const startRoute = getStartUrl(urlQueryParams)
history.replaceState(null, "", startRoute)

import("../../ui/translations/en.js")
	.then((en) => lang.init(en.default))
	.then(async () => {
		await import("../../ui/main-styles.js")

		const { initCommonLocator } = await import("../common/api/main/CommonLocator.js")
		const { driveLocator } = await import("../drive-app/driveLocator.js")
		const apps: Array<NamedClientModel> = [
			{ app: AppNameEnum.Base, clientModel: baseTypeModels, modelInfo: baseModelInfo },
			{ app: "sys", clientModel: sysTypeModels, modelInfo: sysModelInfo },
			{ app: "tutanota", clientModel: tutanotaTypeModels, modelInfo: tutanotaModelInfo },
			{ app: "drive", clientModel: driveTypeModels, modelInfo: driveModelInfo },
			{ app: "storage", clientModel: storageTypeModels, modelInfo: storageModelInfo },
			{ app: "monitor", clientModel: monitorTypeModels, modelInfo: monitorModelInfo },
			{ app: "usage", clientModel: usageTypeModels, modelInfo: usageModelInfo },
			{ app: "accounting", clientModel: accountingTypeModels, modelInfo: accountingModelInfo },
		]

		await driveLocator.init(initClientModels(apps))
		initCommonLocator(driveLocator)
		WindowFacadeSingleton.windowFacade.init(driveLocator.logins, driveLocator.connectivityModel)
		await initUiSingletons(WindowFacadeSingleton.windowFacade, driveLocator.themeController)

		if (EnvProviderSingleton.envProvider.isDesktop()) {
			import("../common/native/UpdatePrompt.js").then(({ registerForUpdates }) => registerForUpdates(driveLocator.desktopSettingsFacade))
		}

		const userLanguage = deviceConfig.getLanguage() && languages.find((l) => l.code === deviceConfig.getLanguage())

		if (userLanguage) {
			const language = {
				code: userLanguage.code,
				languageTag: languageCodeToTag(userLanguage.code),
			}
			lang.setLanguage(language).catch((e) => {
				console.error("Failed to fetch translation: " + userLanguage.code, e)
			})
		}

		driveLocator.logins.addPostLoginAction(() => driveLocator.postLoginActions())
		driveLocator.logins.addPostLoginAction(async () => {
			return {
				async onPartialLoginSuccess() {
					if (EnvProviderSingleton.envProvider.isApp()) {
						driveLocator.fileApp.clearFileData().catch((e) => console.log("Failed to clean file data", e))
					}
				},
				async onFullLoginSuccess() {},
			}
		})

		Styles.get().init(driveLocator.themeController, null)
		KeyManager.get().initializeKeydownEventListener(null)

		const { makeSignupViewResolver } = await import("../common/signup/SignupViewResolver.js")
		const paths = applicationPaths({
			login: makeViewResolver<LoginViewAttrs, LoginView, { makeViewModel: () => LoginViewModel }>(
				{
					prepareRoute: async () => {
						const migrator = await driveLocator.credentialFormatMigrator()
						await migrator.migrate()

						const { LoginView } = await import("../common/login/LoginView.js")
						const makeViewModel = await driveLocator.loginViewModelFactory()
						return {
							component: LoginView,
							cache: {
								makeViewModel,
							},
						}
					},
					prepareAttrs: ({ makeViewModel }) => ({ targetPath: NOTES_PREFIX, makeViewModel }),
					requireLogin: false,
				},
				driveLocator.logins,
			),
			signup: makeSignupViewResolver(
				makeViewResolver,
				driveLocator.credentialFormatMigrator,
				driveLocator.logins,
				driveLocator.usageTestModel,
				driveLocator.usageTestController,
			),
			giftcard: {
				async onmatch() {
					const { showGiftCardDialog } = await import("../common/misc/LoginUtils.js")
					showGiftCardDialog(location.hash)
					m.route.set("/login", {
						noAutoLogin: true,
						keepSession: true,
					})
					return null
				},
			},
			recover: {
				async onmatch(args: any) {
					const { showRecoverDialog } = await import("../common/misc/LoginUtils.js")
					const resetAction = args.resetAction === "password" || args.resetAction === "secondFactor" ? args.resetAction : "password"
					const mailAddress = typeof args.mailAddress === "string" ? args.mailAddress : ""
					showRecoverDialog(mailAddress, resetAction)
					m.route.set("/login", {
						noAutoLogin: true,
					})
					return null
				},
			},
			notes: makeViewResolver<
				NotesViewAttrs,
				NotesView,
				{
					drawerAttrsFactory: () => DrawerMenuAttrs
					header: AppHeaderAttrs
					notesViewModel: NotesViewModel
					bottomNav: () => Children
				}
			>(
				{
					prepareRoute: async (cache) => {
						const { NotesView } = await import("../drive-app/notes/view/NotesView.js")
						const drawerAttrsFactory = await driveLocator.drawerAttrsFactory()
						return {
							component: NotesView,
							cache: cache ?? {
								drawerAttrsFactory,
								header: await driveLocator.appHeaderAttrs(),
								notesViewModel: await driveLocator.notesViewModel(),
								bottomNav: () => null,
							},
						}
					},
					prepareAttrs: ({ header, notesViewModel, drawerAttrsFactory, bottomNav }) => ({
						drawerAttrs: drawerAttrsFactory(),
						header,
						notesViewModel,
						bottomNav,
					}),
				},
				driveLocator.logins,
			),
			settings: makeViewResolver<
				MobileSettingsViewAttrs,
				MobileSettingsView,
				{ header: AppHeaderAttrs; settingSections: readonly SettingsViewSection[] }
			>(
				{
					prepareRoute: async () => {
						const { MobileSettingsView } = await import("../common/settings/MobileSettingsView.js")
						const { makeDriveSettings } = await import("../drive-app/settings/DriveSettingsView.js")
						const settingSections = makeDriveSettings(
							driveLocator.credentialsProvider,
							driveLocator.systemFacade,
							driveLocator.entityClient,
							driveLocator.logins,
							driveLocator.themeController,
							driveLocator.whitelabelThemeGenerator,
							driveLocator.mobilePaymentsFacade,
							driveLocator.customerFacade,
						)
						return {
							component: MobileSettingsView,
							cache: { header: await driveLocator.appHeaderAttrs(), settingSections },
						}
					},
					prepareAttrs: (cache) => ({
						header: cache.header,
						logins: driveLocator.logins,
						domainConfigProvider: driveLocator.domainConfigProvider(),
						eventController: driveLocator.eventController,
						settingSections: cache.settingSections,
						backUrl: NOTES_PREFIX,
					}),
				},
				driveLocator.logins,
			),
		})

		m.route.prefix = ""

		const resolvers: RouteDefs = {
			"/": {
				onmatch: (args, requestedPath) => forceLogin(args, requestedPath),
			},
		}

		for (let path in paths) {
			resolvers[path] = paths[path]
		}

		resolvers["/:path..."] = {
			onmatch: async () => {
				const { NotFoundPage } = await import("../../ui/base/NotFoundPage.js")
				return {
					view: () => m(root, m(NotFoundPage)),
				}
			},
		}

		m.route(document.body, startRoute, resolvers)

		if (EnvProviderSingleton.envProvider.isApp() || EnvProviderSingleton.envProvider.isDesktop()) {
			await driveLocator.native.init()
		}

		const domainConfig = driveLocator.domainConfigProvider().getCurrentDomainConfig()
		const serviceworker = await import("../common/serviceworker/ServiceWorkerClient.js")
		serviceworker.init(domainConfig)

		printJobsMessage(domainConfig)
	})

function forceLogin(args: Record<string, Dict>, requestedPath: string) {
	if (requestedPath.startsWith("/#")) {
		m.route.set("/login")
	} else {
		let pathWithoutParameter = requestedPath.indexOf("?") > 0 ? requestedPath.substring(0, requestedPath.indexOf("?")) : requestedPath

		if (pathWithoutParameter.trim() === "/") {
			let newQueryString = m.buildQueryString(args)
			m.route.set(`/login` + (newQueryString.length > 0 ? "?" + newQueryString : ""))
		} else {
			m.route.set(`/login?requestedPath=${encodeURIComponent(requestedPath)}`)
		}
	}
}

function setupExceptionHandling() {
	window.addEventListener("error", function (evt) {
		if (evt.error && !evt.defaultPrevented) {
			handleUncaughtError(evt.error)
			evt.preventDefault()
		}
	})
	window.addEventListener("unhandledrejection", function (evt) {
		handleUncaughtError(evt.reason)
		evt.preventDefault()
	})
}

function makeViewResolver<FullAttrs extends TopLevelAttrs = never, ComponentType extends TopLevelView<FullAttrs> = never, RouteCache = undefined>(
	{ prepareRoute, prepareAttrs, requireLogin }: MakeViewResolverOptions<FullAttrs, ComponentType, RouteCache>,
	logins: LoginController,
): RouteResolver {
	requireLogin = requireLogin ?? true
	let cache: RouteCache | null

	return {
		async onmatch(args: Record<string, Dict>, requestedPath: string): Promise<Class<ComponentType> | null> {
			if (requireLogin && !logins.isUserLoggedIn()) {
				forceLogin(args, requestedPath)
				return null
			} else if (!requireLogin && logins.isUserLoggedIn() && !args.keepSession) {
				await disableErrorHandlingDuringLogout()
				await logins.logout(false)
				WindowFacadeSingleton.windowFacade.reload(args)
				return null
			} else {
				const prepared = await prepareRoute(cache)
				cache = prepared.cache
				return prepared.component
			}
		},
		render(vnode: Vnode<ComponentType>): Children {
			const args = m.route.param()
			const requestedPath = m.route.get()
			const c = vnode.tag as unknown as Class<ClassComponent<FullAttrs>>
			const attrs = { requestedPath, args, ...prepareAttrs(assertNotNull(cache)) } as FullAttrs
			return m(
				root,
				m(c, {
					...attrs,
					oncreate({ state }: VnodeDOM<FullAttrs, ComponentType>) {
						window.tutao.currentView = state
					},
				}),
			)
		},
	}
}

function assignEnvPaymentSetup(urlQueryParams: Mithril.Params) {
	const paymentSetup = urlQueryParams["paymentSetup"]

	switch (paymentSetup) {
		case PaymentSetup.Appstore:
			env.paymentSetup = PaymentSetup.Appstore
			break
		case PaymentSetup.Playstore:
			env.paymentSetup = PaymentSetup.Playstore
			break
		case PaymentSetup.None:
			env.paymentSetup = PaymentSetup.None
			break
		case undefined:
			break
		default:
			throw new ProgrammingError(`Invalid payment setup: ${String(paymentSetup)}`)
	}
}

function getStartUrl(urlQueryParams: Mithril.Params): string {
	let redirectTo = urlQueryParams["r"]
	if (redirectTo) {
		delete urlQueryParams["r"]

		if (typeof redirectTo !== "string") {
			redirectTo = ""
		}
	} else {
		redirectTo = ""
	}

	let newQueryString = m.buildQueryString(urlQueryParams)

	if (newQueryString.length > 0) {
		newQueryString = "?" + newQueryString
	}

	let target = redirectTo + newQueryString

	if (target === "" || target[0] !== "/") target = "/" + target

	if (!new URL(target, window.location.href).hash) {
		target += location.hash
	}
	return target
}

function printJobsMessage(domainConfig: DomainConfig) {
	if (env.dist && domainConfig.firstPartyDomain) {
		console.log("Work at Tuta! https://tuta.com/jobs")
	}
}
