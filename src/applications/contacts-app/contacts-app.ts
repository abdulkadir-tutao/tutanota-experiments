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
import { applicationPaths } from "./contacts-applicationPaths.js"
import type { ContactView, ContactViewAttrs } from "../mail-app/contacts/view/ContactView.js"
import type { ContactViewModel } from "../mail-app/contacts/view/ContactViewModel.js"
import type { ContactListViewModel } from "../mail-app/contacts/view/ContactListViewModel.js"
import type { ContactSearchView, ContactSearchViewAttrs } from "../mail-app/search/view/ContactSearchView.js"
import type { ContactSearchViewModel } from "../mail-app/search/view/ContactSearchViewModel.js"
import type { MobileSettingsView } from "../common/settings/MobileSettingsView.js"
import type { MobileSettingsViewAttrs, SettingsViewSection } from "../common/settings/Interfaces.js"
import { DrawerMenuAttrs } from "../common/gui/nav/DrawerMenu.js"
import { lang, languageCodeToTag, languages } from "../../ui/utils/LanguageViewModel.js"
import { root } from "../../ui/base/RootView.js"
import { Styles } from "../../ui/styles.js"
import { AppHeaderAttrs } from "../../ui/Header.js"
import { CONTACTS_PREFIX } from "../../ui/utils/RouteChange.js"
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
await ClientDetectorSingleton.init(EnvProviderSingleton.envProvider, navigator.userAgent, navigator.platform, AppType.Contacts)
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
		const { mailLocator } = await import("../mail-app/mailLocator.js")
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

		await mailLocator.init(initClientModels(apps))
		initCommonLocator(mailLocator)
		WindowFacadeSingleton.windowFacade.init(mailLocator.logins, mailLocator.connectivityModel)
		await initUiSingletons(WindowFacadeSingleton.windowFacade, mailLocator.themeController)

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

		mailLocator.logins.addPostLoginAction(() => mailLocator.postLoginActions())
		mailLocator.logins.addPostLoginAction(async () => {
			return {
				async onPartialLoginSuccess() {
					if (EnvProviderSingleton.envProvider.isApp()) {
						mailLocator.fileApp.clearFileData().catch((e) => console.log("Failed to clean file data", e))
					}
				},
				async onFullLoginSuccess() {},
			}
		})

		Styles.get().init(mailLocator.themeController, null)
		KeyManager.get().initializeKeydownEventListener(null)

		const { makeSignupViewResolver } = await import("../common/signup/SignupViewResolver.js")
		const paths = applicationPaths({
			login: makeViewResolver<LoginViewAttrs, LoginView, { makeViewModel: () => LoginViewModel }>(
				{
					prepareRoute: async () => {
						const migrator = await mailLocator.credentialFormatMigrator()
						await migrator.migrate()

						const { LoginView } = await import("../common/login/LoginView.js")
						const makeViewModel = await mailLocator.loginViewModelFactory()
						return {
							component: LoginView,
							cache: {
								makeViewModel,
							},
						}
					},
					prepareAttrs: ({ makeViewModel }) => ({ targetPath: CONTACTS_PREFIX, makeViewModel }),
					requireLogin: false,
				},
				mailLocator.logins,
			),
			signup: makeSignupViewResolver(
				makeViewResolver,
				mailLocator.credentialFormatMigrator,
				mailLocator.logins,
				mailLocator.usageTestModel,
				mailLocator.usageTestController,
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
			contact: makeViewResolver<
				ContactViewAttrs,
				ContactView,
				{
					drawerAttrsFactory: () => DrawerMenuAttrs
					header: AppHeaderAttrs
					contactViewModel: ContactViewModel
					contactListViewModel: ContactListViewModel
				}
			>(
				{
					prepareRoute: async () => {
						const { ContactView } = await import("../mail-app/contacts/view/ContactView.js")
						const drawerAttrsFactory = await mailLocator.drawerAttrsFactory()
						return {
							component: ContactView,
							cache: {
								drawerAttrsFactory,
								header: await mailLocator.appHeaderAttrs(),
								contactViewModel: await mailLocator.contactViewModel(),
								contactListViewModel: await mailLocator.contactListViewModel(),
							},
						}
					},
					prepareAttrs: (cache) => ({
						drawerAttrs: cache.drawerAttrsFactory(),
						header: cache.header,
						contactViewModel: cache.contactViewModel,
						contactListViewModel: cache.contactListViewModel,
					}),
				},
				mailLocator.logins,
			),
			contactSearch: makeViewResolver<
				ContactSearchViewAttrs,
				ContactSearchView,
				{ drawerAttrsFactory: () => DrawerMenuAttrs; header: AppHeaderAttrs; makeViewModel: () => ContactSearchViewModel }
			>(
				{
					prepareRoute: async () => {
						const { ContactSearchView } = await import("../mail-app/search/view/ContactSearchView.js")
						const drawerAttrsFactory = await mailLocator.drawerAttrsFactory()
						const makeViewModel = await mailLocator.contactSearchViewModelFactory()
						return {
							component: ContactSearchView,
							cache: {
								drawerAttrsFactory,
								header: await mailLocator.appHeaderAttrs(),
								makeViewModel,
							},
						}
					},
					prepareAttrs: (cache) => ({
						makeViewModel: cache.makeViewModel,
						header: cache.header,
						drawerAttrs: cache.drawerAttrsFactory(),
					}),
				},
				mailLocator.logins,
			),
			settings: makeViewResolver<
				MobileSettingsViewAttrs,
				MobileSettingsView,
				{
					header: AppHeaderAttrs
					settingSections: readonly SettingsViewSection[]
				}
			>(
				{
					prepareRoute: async () => {
						const { MobileSettingsView } = await import("../common/settings/MobileSettingsView.js")
						const { makeContactsAppSettings } = await import("./settings/ContactsAppSettings.js")
						const settingSections = makeContactsAppSettings(
							mailLocator.credentialsProvider,
							mailLocator.systemFacade,
							mailLocator.entityClient,
							mailLocator.logins,
							mailLocator.themeController,
							mailLocator.whitelabelThemeGenerator,
							mailLocator.mobilePaymentsFacade,
							mailLocator.customerFacade,
						)
						return {
							component: MobileSettingsView,
							cache: {
								header: await mailLocator.appHeaderAttrs(),
								settingSections,
							},
						}
					},
					prepareAttrs: (cache) => ({
						header: cache.header,
						logins: mailLocator.logins,
						domainConfigProvider: mailLocator.domainConfigProvider(),
						eventController: mailLocator.eventController,
						settingSections: cache.settingSections,
						backUrl: CONTACTS_PREFIX,
					}),
				},
				mailLocator.logins,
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
			await mailLocator.native.init()
		}

		const domainConfig = mailLocator.domainConfigProvider().getCurrentDomainConfig()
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
