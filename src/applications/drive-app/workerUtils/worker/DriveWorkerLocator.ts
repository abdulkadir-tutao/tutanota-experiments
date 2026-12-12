import type { CustomerFacade } from "../../../common/api/worker/facades/lazy/CustomerFacade.js"
import { EnvProvider, Mode, ProgrammingError, EnvProviderSingleton, TutanotaConstants } from "../../../../platform-kit/app-env"
import type { GiftCardFacade } from "../../../common/api/worker/facades/lazy/GiftCardFacade.js"
import type { ConfigurationDatabase } from "../../../common/api/worker/facades/lazy/ConfigurationDatabase.js"
import { SleepDetector } from "../../../common/api/worker/utils/SleepDetector.js"
import { SchedulerImpl } from "../../../common/api/common/utils/Scheduler.js"
import { NoZoneDateProvider } from "../../../../platform-kit/utils/NoZoneDateProvider.js"
import type { BookingFacade } from "../../../common/api/worker/facades/lazy/BookingFacade.js"
import type { BlobFacade } from "../../../common/api/worker/facades/lazy/BlobFacade.js"
import { DateProvider, lazyAsync, lazyMemoized, noOp } from "../../../../platform-kit/utils"
import { EventBusEventCoordinator } from "../../../common/api/worker/EventBusEventCoordinator.js"
import { WorkerFacade } from "../../../common/api/worker/facades/WorkerFacade.js"
import { DomainConfigProvider } from "../../../common/api/common/DomainConfigProvider.js"
import { PdfWriter } from "../../../common/api/worker/pdf/PdfWriter.js"
import { CacheManagementFacade } from "../../../common/api/worker/facades/lazy/CacheManagementFacade.js"
import { DriveFacade } from "../../../common/api/worker/facades/lazy/DriveFacade"
import {
	NoOpLastProcessedEventBatchStorageFacade,
	OfflineStorageLastProcessedEventBatchStorageFacade,
} from "../../../common/api/worker/LastProcessedEventBatchStorageFacade"
import { DriveWorkerImpl } from "./DriveWorkerImpl"
import { KeyVerificationTableDefinitions, LocalIdentityKeyTrustDatabase } from "../../../../app-kit/local-store/LocalIdentityKeyTrustDatabase"
import { NativeInterface } from "../../../../app-kit/native-bridge/common/NativeInterface"
import { SqlCipherFacade } from "@tutao/native-bridge/generatedIpc/types"
import {
	ExportFacadeSendDispatcher,
	FileFacadeSendDispatcher,
	InterWindowEventFacadeSendDispatcher,
	NativeCryptoFacadeSendDispatcher,
	SqlCipherFacadeSendDispatcher,
} from "@tutao/native-bridge/generatedIpc/dispatchers"
import { NativeFileApp } from "../../../../app-kit/native-bridge/common/FileApp"
import { CustomCacheHandlerMap } from "../../../../app-kit/local-store/CustomCacheHandler"
import { UserTypeRef } from "@tutao/entities/sys"
import { CustomUserCacheHandler } from "../../../common/api/worker/rest/CustomUserCacheHandler"
import { EphemeralCacheStorage } from "../../../../app-kit/local-store/EphemeralCacheStorage"
import { LateInitializedCacheStorageImpl } from "../../../../app-kit/local-store/CacheStorageProxy"
import { DefaultEntityRestCache } from "../../../common/api/worker/rest/DefaultEntityRestCache"
import { OfflineStorage } from "../../../../app-kit/local-store/OfflineStorage"
import { createOfflineStorageMigrations, OfflineStorageMigrator } from "../../../../app-kit/local-store/OfflineStorageMigrator"
import { CacheStorage } from "../../../../app-kit/local-store/CacheStorage"
import { UserManagementFacade } from "../../../common/api/worker/facades/lazy/UserManagementFacade"
import { AesApp } from "../../../../app-kit/native-bridge/worker/AesApp"
import { ProgressMonitorDelegate } from "../../../common/api/worker/ProgressMonitorDelegate"
import { LastProcessedEventBatchProvider } from "../../../../platform-kit/network/LastProcessedEventBatchProvider"
import { BrowserData } from "../../../../platform-kit/app-env/boot/ClientConstants"
import { NamedClientModel } from "../../../../platform-kit/instance-pipeline"
import { EntityRestCache } from "../../../../platform-kit/network/EntityRestCacheInterface"
import { EventBusClient } from "../../../../app-kit/local-store/event/EventBusClient"
import { DefaultLoginListener } from "../../../common/api/worker/utils/DefaultLoginListener"
import { BaseLocator } from "../../../../platform-kit/base/BaseLocator.js"
import { createBaseLocator } from "../../../../platform-kit/base/BaseLocator"
import { createRsaImplementation } from "../../../../app-kit/native-bridge/worker/RsaImplementation.js"
import { TutanotaEntityMigrator } from "../../../common/api/worker/TutanotaEntityMigrator.js"
import { initClientModels } from "../../../common/api/common/ClientModelInfoInitializer"
import { MailAddressFacade } from "../../../common/api/worker/facades/lazy/MailAddressFacade"
import { OfflineMapper } from "../../../../platform-kit/instance-pipeline/OfflineMapper"
import { CachingOfflineStorage } from "../../../../app-kit/local-store/CachingOfflineStorage"
import { random } from "@tutao/crypto"
import { DriveFileSharingFacade } from "../../../common/api/worker/facades/lazy/DriveFileSharingFacade"
import type { FileContentIndexFacade } from "../../../common/api/worker/search/FileContentIndexFacade"
import type { FileContentIndexStore } from "../../../common/api/worker/search/FileContentIndexStore"
import type { FileContentIndexQueue } from "../../../common/api/worker/search/FileContentIndexQueue"
import { createReferencingInstance } from "../../../../entities/storage/BlobUtils"
import { assertNotNull } from "@tutao/utils"
import { elementIdToId } from "@tutao/meta"

EnvProvider.assertWorkerOrNode()

export type DriveWorkerLocatorType = {
	base: BaseLocator

	// App-kit infrastructure
	cacheStorage: CacheStorage
	eventBusClient: EventBusClient
	identityKeyTrustDatabase: LocalIdentityKeyTrustDatabase
	native: NativeInterface
	workerFacade: WorkerFacade
	sqlCipherFacade: SqlCipherFacade

	// Domain facades
	blob: lazyAsync<BlobFacade>
	Const: Record<string, any>

	// Management facades
	userManagement: lazyAsync<UserManagementFacade>
	customer: lazyAsync<CustomerFacade>
	giftCards: lazyAsync<GiftCardFacade>
	mailAddress: lazyAsync<MailAddressFacade>
	booking: lazyAsync<BookingFacade>
	cacheManagement: lazyAsync<CacheManagementFacade>

	// Misc facades
	configFacade: lazyAsync<ConfigurationDatabase>
	pdfWriter: lazyAsync<PdfWriter>

	// Meta
	_worker: DriveWorkerImpl
	_browserData: BrowserData
	_apps: Array<NamedClientModel>

	// Drive
	driveFacade: lazyAsync<DriveFacade>
	driveFileSharingFacade: lazyAsync<DriveFileSharingFacade>
	fileContentIndexFacade: lazyAsync<FileContentIndexFacade>
}
export const locator: DriveWorkerLocatorType = {} as any

export async function initLocator(worker: DriveWorkerImpl, browserData: BrowserData, apps: Array<NamedClientModel>) {
	locator._worker = worker
	locator._browserData = browserData
	locator._apps = apps
	locator.native = worker

	const mainInterface = worker.getMainInterface()
	const dateProvider = new NoZoneDateProvider()
	const fileFacadeSendDispatcher = new FileFacadeSendDispatcher(worker)
	const fileApp = new NativeFileApp(fileFacadeSendDispatcher, new ExportFacadeSendDispatcher(worker))

	locator.pdfWriter = async () => {
		const { PdfWriter } = await import("../../../common/api/worker/pdf/PdfWriter.js")
		return new PdfWriter(new TextEncoder(), undefined)
	}

	if (!EnvProviderSingleton.envProvider.isBrowser() && !(EnvProviderSingleton.envProvider.getMode() === Mode.Admin)) {
		locator.sqlCipherFacade = new SqlCipherFacadeSendDispatcher(locator.native)
	}

	// offlineStorageProvider and ephemeralStorageProvider reference locator.base.* lazily — only called during login init
	let offlineStorageProvider: () => Promise<CachingOfflineStorage | null>
	if (!EnvProviderSingleton.envProvider.isBrowser() && !(EnvProviderSingleton.envProvider.getMode() === Mode.Admin)) {
		offlineStorageProvider = async () => {
			const customCacheHandler = new CustomCacheHandlerMap({
				ref: UserTypeRef,
				handler: new CustomUserCacheHandler(locator.cacheStorage),
			})
			const fastCache = new EphemeralCacheStorage(locator.base.instancePipeline.modelMapper, locator.base.typeModelResolver, new CustomCacheHandlerMap())
			const { FileContentTableDefinitions } = await import("../../../common/api/worker/search/OfflineStorageFileContentIndexStore.js")
			const offlineStorage = new OfflineStorage(
				locator.sqlCipherFacade,
				new InterWindowEventFacadeSendDispatcher(worker),
				new OfflineStorageMigrator(createOfflineStorageMigrations(locator.sqlCipherFacade, locator.base.applicationTypesFacade)),
				locator.base.instancePipeline.modelMapper,
				locator.base.typeModelResolver,
				new OfflineMapper(locator.base.typeModelResolver),
				customCacheHandler,
				Object.assign({}, KeyVerificationTableDefinitions, FileContentTableDefinitions),
				EnvProviderSingleton.envProvider,
			)
			return new CachingOfflineStorage(offlineStorage, fastCache, locator.base.instancePipeline.modelMapper)
		}
	} else {
		offlineStorageProvider = async () => null
	}

	const ephemeralStorageProvider = async () => {
		const customCacheHandler = new CustomCacheHandlerMap({
			ref: UserTypeRef,
			handler: new CustomUserCacheHandler(locator.cacheStorage),
		})
		return new EphemeralCacheStorage(locator.base.instancePipeline.modelMapper, locator.base.typeModelResolver, customCacheHandler)
	}

	const maybeUninitializedStorage = new LateInitializedCacheStorageImpl(
		async (error: Error) => {
			await worker.sendError(error)
		},
		ephemeralStorageProvider,
		offlineStorageProvider,
	)
	locator.cacheStorage = maybeUninitializedStorage

	const lastProcessedEventBatchStorageFacade: lazyAsync<LastProcessedEventBatchProvider> = lazyMemoized(async () => {
		if (EnvProviderSingleton.envProvider.isOfflineStorageAvailable()) {
			return new OfflineStorageLastProcessedEventBatchStorageFacade(locator.sqlCipherFacade)
		} else {
			return new NoOpLastProcessedEventBatchStorageFacade()
		}
	})

	locator.identityKeyTrustDatabase = new LocalIdentityKeyTrustDatabase(locator.sqlCipherFacade, () => locator.base.login, EnvProviderSingleton.envProvider)

	locator.cacheManagement = lazyMemoized(async () => {
		const { CacheManagementFacade } = await import("../../../common/api/worker/facades/lazy/CacheManagementFacade.js")
		return new CacheManagementFacade(locator.base.user, locator.base.cachingEntityClient, locator.base.cache as DefaultEntityRestCache)
	})

	const clientModelInfo = initClientModels(apps)
	locator.base = await createBaseLocator({
		envProvider: EnvProviderSingleton.envProvider,
		worker,
		clientModelInfo,
		browserData,
		loginListenerProvider: (user) => {
			const defaultListener = new DefaultLoginListener(() => locator.eventBusClient, mainInterface.loginListener, user)
			const origOnFullLoginSuccess = defaultListener.onFullLoginSuccess.bind(defaultListener)
			defaultListener.onFullLoginSuccess = async (sessionType, cacheInfo, credentials) => {
				await origOnFullLoginSuccess(sessionType, cacheInfo, credentials)
				const loggedInUser = user.getLoggedInUser()
				if (loggedInUser != null) {
					void fileContentIndexQueue().then((q) => q.onUserLoggedIn(loggedInUser))
				}
			}
			return defaultListener
		},
		maybeUninitializedStorage,
		lastProcessedEventBatchStorageFacade,
		cacheManagement: locator.cacheManagement,
		identityKeyTrustDatabase: locator.identityKeyTrustDatabase,
		domainConfig: new DomainConfigProvider().getCurrentDomainConfig(),
		rsa: await createRsaImplementation(worker, random, EnvProviderSingleton.envProvider),
		fileFacade: EnvProviderSingleton.envProvider.isDesktopOrApp() ? new FileFacadeSendDispatcher(worker) : null,
		nativeCryptoFacade: new NativeCryptoFacadeSendDispatcher(worker),
		argon2idFacade: null,
		entityMigratorFactory: ({
			cryptoWrapper,
			user,
			keyLoader,
			cachingEntityClient,
			serviceExecutor,
			typeModelResolver,
			instancePipeline,
			restClient,
			crypto,
			symmetricCipherUtils,
			keyEncryption,
		}) =>
			new TutanotaEntityMigrator(
				cryptoWrapper,
				user,
				keyLoader,
				cachingEntityClient,
				serviceExecutor,
				typeModelResolver,
				instancePipeline,
				restClient,
				crypto,
				symmetricCipherUtils,
				keyEncryption,
			),
		entityRestCache: (entityRestClient, patchMerger, typeModelResolver, lastProcessed) =>
			new DefaultEntityRestCache(entityRestClient, maybeUninitializedStorage, typeModelResolver, patchMerger, lastProcessed),
	})
	locator.workerFacade = new WorkerFacade(locator.base.symmetricCipherUtils)

	// App-specific setup — all platform-kit deps accessed via locator.base.*

	locator.booking = lazyMemoized(async () => {
		const { BookingFacade } = await import("../../../common/api/worker/facades/lazy/BookingFacade.js")
		return new BookingFacade(locator.base.serviceExecutor)
	})

	locator.userManagement = lazyMemoized(async () => {
		const { UserManagementFacade } = await import("../../../common/api/worker/facades/lazy/UserManagementFacade.js")
		return new UserManagementFacade(
			locator.base.user,
			await locator.base.groupManagement(),
			await locator.base.counters(),
			locator.base.serviceExecutor,
			mainInterface.operationProgressTracker,
			locator.base.login,
			locator.base.pqFacade,
			locator.base.keyLoader,
			await locator.base.recoverCode(),
			locator.base.adminKeyLoader,
			await locator.base.identityKeyCreator(),
			locator.base.random,
			locator.base.symmetricCipherUtils,
			locator.base.keyEncryption,
			locator.base.cryptoWrapper,
			locator.base.bcrypt,
			locator.base.cachingEntityClient,
		)
	})

	locator.customer = lazyMemoized(async () => {
		const { CustomerFacade } = await import("../../../common/api/worker/facades/lazy/CustomerFacade.js")
		return new CustomerFacade(
			locator.base.user,
			await locator.base.groupManagement(),
			await locator.userManagement(),
			await locator.base.counters(),
			locator.base.rsa,
			locator.base.cachingEntityClient,
			locator.base.serviceExecutor,
			await locator.booking(),
			locator.base.crypto,
			mainInterface.operationProgressTracker,
			locator.pdfWriter,
			locator.base.pqFacade,
			locator.base.keyLoader,
			await locator.base.recoverCode(),
			locator.base.asymmetricCrypto,
			locator.base.publicEncryptionKeyProvider,
			locator.base.cryptoWrapper,
		)
	})

	const fileContentIndexStore = lazyMemoized(async (): Promise<FileContentIndexStore> => {
		const isMobile = EnvProviderSingleton.envProvider.isApp()
		const { getFileContentStorageBudgetBytes } = await import("../../../common/api/worker/search/FileContentIndexStore.js")
		const budgetBytes = getFileContentStorageBudgetBytes(isMobile)
		if (EnvProviderSingleton.envProvider.isOfflineStorageAvailable()) {
			const { OfflineStorageFileContentIndexStore } = await import("../../../common/api/worker/search/OfflineStorageFileContentIndexStore.js")
			return new OfflineStorageFileContentIndexStore(locator.sqlCipherFacade, budgetBytes)
		} else {
			const { b64UserIdHash, DbFacade } = await import("../../../common/api/worker/search/DbFacade.js")
			const { EncryptedDbWrapper } = await import("../../../common/api/worker/search/EncryptedDbWrapper.js")
			const { IndexedDbFileContentIndexStore, initFileContentObjectStores } = await import(
				"../../../common/api/worker/search/IndexedDbFileContentIndexStore.js"
			)
			const { IndexEncryptionUtils } = await import("../../../common/api/worker/search/IndexEncryptionUtils.js")
			const { MetaDataOS, Metadata } = await import("../../../common/api/worker/search/IndexTables.js")
			const { getIndexerMetaData } = await import("../../../common/api/worker/facades/lazy/IndexedDbConfigurationDatabase.js")
			const { validateInitializationVectorLength } = await import("@tutao/crypto")

			const dbFacade = new DbFacade(1, (_event, db) => {
				db.createObjectStore(MetaDataOS)
				initFileContentObjectStores(db)
			})
			const encryptedDb = new EncryptedDbWrapper(dbFacade)
			const user = assertNotNull(locator.base.user.getLoggedInUser())
			await dbFacade.open(`drive-file-content-${b64UserIdHash(elementIdToId(user._id))}`)
			const metaData = await getIndexerMetaData(dbFacade, MetaDataOS)
			if (metaData == null) {
				const userGroupKey = locator.base.keyLoader.getCurrentSymUserGroupKey()
				const key = locator.base.symmetricCipherUtils.aes256RandomKey()
				const initializationVector = locator.base.symmetricCipherUtils.generateInitializationVector()
				const userEncDbKey = locator.base.cryptoWrapper.encryptKeyWithVersionedKey(userGroupKey, key)
				const tx = await dbFacade.createTransaction(false, [MetaDataOS])
				await tx.put(MetaDataOS, Metadata.userEncDbKey, userEncDbKey.key)
				await tx.put(MetaDataOS, Metadata.encDbIv, locator.base.aes.aes256EncryptSearchIndexEntry(key, initializationVector.bytes))
				await tx.put(MetaDataOS, Metadata.userGroupKeyVersion, userEncDbKey.encryptingKeyVersion)
				await tx.wait()
				encryptedDb.init({ key, initializationVector })
			} else {
				const userGroupKey = await locator.base.keyLoader.loadSymUserGroupKey(metaData.userGroupKeyVersion)
				const key = locator.base.keyEncryption.decrypt256Key(userGroupKey, metaData.userEncDbKey)
				const initializationVector = validateInitializationVectorLength(locator.base.aes.aesDecryptUnauthenticated(key, metaData.encDbIv))
				encryptedDb.init({ key, initializationVector })
			}

			return new IndexedDbFileContentIndexStore(encryptedDb, locator.base.aes, new IndexEncryptionUtils(locator.base.aes), budgetBytes)
		}
	})

	const fileContentIndexQueue = lazyMemoized(async (): Promise<FileContentIndexQueue> => {
		const isMobile = EnvProviderSingleton.envProvider.isApp()
		const { FileContentIndexQueue } = await import("../../../common/api/worker/search/FileContentIndexQueue.js")
		const store = await fileContentIndexStore()
		return new FileContentIndexQueue(
			{
				isMobile,
				enableMailDiscovery: false,
				enableDriveDiscovery: true,
			},
			{
				store,
				entityClient: locator.base.cachingEntityClient,
				downloadAndDecrypt: async (archiveDataType, file, transferId) => {
					const blobFacade = await locator.blob()
					return blobFacade.downloadAndDecrypt(archiveDataType, createReferencingInstance(file), transferId, null, true)
				},
				abortDownload: async (transferId) => {
					const blobFacade = await locator.blob()
					await blobFacade.abortDownload(transferId)
				},
				generateTransferId: async () => {
					const blobFacade = await locator.blob()
					return blobFacade.generateTransferId()
				},
				onStateUpdate: (state) => {
					void mainInterface.infoMessageHandler.onFileContentIndexStateUpdate(state)
				},
			},
		)
	})

	locator.fileContentIndexFacade = lazyMemoized(async () => {
		const { FileContentIndexFacadeImpl } = await import("../../../common/api/worker/search/FileContentIndexFacade.js")
		return new FileContentIndexFacadeImpl(await fileContentIndexQueue(), await fileContentIndexStore())
	})

	const aesApp = new AesApp(new NativeCryptoFacadeSendDispatcher(worker), locator.base.symmetricCipherUtils)
	locator.blob = lazyMemoized(async () => {
		const { BlobFacade } = await import("../../../common/api/worker/facades/lazy/BlobFacade.js")
		const blobFacade = new BlobFacade(
			locator.base.restClient,
			locator.base.suspensionHandler,
			fileApp,
			aesApp,
			locator.base.instancePipeline,
			locator.base.crypto,
			locator.base.blobAccessToken,
			mainInterface.uploadProgressListener,
			locator.base.typeModelResolver,
			locator.base.serviceExecutor,
			locator.base.aes,
		)
		blobFacade.setActivityObserver({
			onForegroundDownloadStart: () => {
				void fileContentIndexQueue().then((q) => q.beginManualDownload())
			},
			onForegroundDownloadEnd: () => {
				void fileContentIndexQueue().then((q) => q.endManualDownload())
			},
		})
		return blobFacade
	})

	locator.mailAddress = lazyMemoized(async () => {
		const { MailAddressFacade } = await import("../../../common/api/worker/facades/lazy/MailAddressFacade.js")
		return new MailAddressFacade(
			locator.base.user,
			locator.base.adminKeyLoader,
			locator.base.serviceExecutor,
			locator.base.nonCachingEntityClient, // without cache
			dateProvider,
		)
	})
	const scheduler = new SchedulerImpl(dateProvider, self, self)

	locator.configFacade = lazyMemoized(async () => {
		const { IndexedDbConfigurationDatabase } = await import("../../../common/api/worker/facades/lazy/IndexedDbConfigurationDatabase.js")
		return new IndexedDbConfigurationDatabase(
			locator.base.symmetricCipherUtils,
			locator.base.aes,
			locator.base.keyEncryption,
			locator.base.cryptoWrapper,
			locator.base.keyLoader,
			locator.base.user,
		)
	})

	const eventBusCoordinator = new EventBusEventCoordinator(
		null,
		null,
		locator.base.user,
		locator.base.cachingEntityClient,
		mainInterface.eventController,
		locator.configFacade,
		locator.base.keyRotation,
		locator.cacheManagement,
		async (error: Error) => {
			await worker.sendError(error)
		},
		async (events) => {
			const queue = await fileContentIndexQueue()
			await queue.onEntityUpdatesReceived(events)
		},
		locator.base.rolloutFacade,
		locator.base.groupManagement,
		locator.base.identityKeyCreator,
		mainInterface.syncTracker,
	)

	const domainConfig = new DomainConfigProvider().getCurrentDomainConfig()
	const serverDateProvider: DateProvider = {
		now(): number {
			return locator.base.restClient.getServerTimestampMs()
		},
		timeZone(): string {
			throw new ProgrammingError("Not supported")
		},
	}

	locator.eventBusClient = new EventBusClient(
		mainInterface.wsConnectivityListener,
		eventBusCoordinator,
		locator.base.cache as EntityRestCache,
		locator.base.user,
		locator.base.instancePipeline,
		(path) => new WebSocket(EnvProviderSingleton.envProvider.getWebsocketBaseUrl(domainConfig) + path),
		new SleepDetector(scheduler, dateProvider),
		locator.base.typeModelResolver,
		locator.base.crypto,
		locator.base.entityMigrator,
		locator.base.lastProcessedEventBatchStorageFacade,
		serverDateProvider,
		(totalWork) => new ProgressMonitorDelegate(mainInterface.progressTracker, totalWork),
		EnvProviderSingleton.envProvider,
	)

	locator.Const = TutanotaConstants.Const

	locator.giftCards = lazyMemoized(async () => {
		const { GiftCardFacade } = await import("../../../common/api/worker/facades/lazy/GiftCardFacade.js")
		return new GiftCardFacade(
			locator.base.user,
			await locator.customer(),
			locator.base.serviceExecutor,
			locator.base.crypto,
			locator.base.keyLoader,
			locator.base.cryptoWrapper,
			locator.base.symmetricCipherUtils,
		)
	})

	locator.driveFacade = lazyMemoized(async () => {
		const { DriveFacade } = await import("../../../common/api/worker/facades/lazy/DriveFacade.js")
		return new DriveFacade(
			locator.base.keyLoader,
			await locator.blob(),
			locator.base.user,
			locator.base.cachingEntityClient,
			locator.base.serviceExecutor,
			locator.base.crypto,
			locator.base.cryptoWrapper,
			locator.cacheStorage,
			locator.base.symmetricCipherUtils,
		)
	})

	locator.driveFileSharingFacade = lazyMemoized(async () => {
		const { DriveFileSharingFacade } = await import("../../../common/api/worker/facades/lazy/DriveFileSharingFacade.js")
		return new DriveFileSharingFacade(
			locator.base.cryptoWrapper,
			locator.base.serviceExecutor,
			locator.base.crypto,
			locator.base.keyLoader,
			domainConfig,
			locator.base.argon2idFacade,
			locator.base.cachingEntityClient,
			await locator.blob(),
			locator.base.symmetricCipherUtils,
		)
	})
}

export async function resetLocator(): Promise<void> {
	await locator.base.login.resetSession()
	await initLocator(locator._worker, locator._browserData, locator._apps)
}

if (typeof self !== "undefined") {
	;(self as unknown as WorkerGlobalScope).locator = locator // export in worker scope
}
