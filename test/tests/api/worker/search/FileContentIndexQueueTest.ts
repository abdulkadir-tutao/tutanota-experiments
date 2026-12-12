import o from "@tutao/otest"
import { CancelledError } from "../../../../../src/platform-kit/app-env"
import { AeadFacade } from "@tutao/crypto/aead-facade"
import { SymmetricCipherUtils } from "@tutao/crypto/symmetric-cipher-utils"
import { SymmetricKeyDeriver } from "@tutao/crypto/symmetric-key-deriver"
import { DriveFileBagTypeRef, DriveFileTypeRef, DriveGroupRootTypeRef } from "@tutao/entities/drive"
import { BlobTypeRef, GroupMembershipTypeRef, UserTypeRef } from "@tutao/entities/sys"
import { FileTypeRef, MailBagTypeRef, MailBoxTypeRef, MailboxGroupRootTypeRef, MailTypeRef } from "@tutao/entities/tutanota"
import { CryptoError } from "../../../../../src/platform-kit/crypto/error"
import { ConnectionError, TooManyRequestsError } from "../../../../../src/platform-kit/rest-client/error"
import { defer, stringToUtf8Uint8Array } from "../../../../../src/platform-kit/utils"
import { GroupType } from "../../../../../src/entities/sys/Utils"
import { idToElementId, OperationType } from "../../../../../src/platform-kit/meta"
import { EntityClient } from "../../../../../src/platform-kit/network/EntityClient"
import { Aes, AesCbcFacade, random, SymmetricCipherFacade } from "../../../../../src/platform-kit/crypto"
import { DbFacade } from "../../../../../src/applications/common/api/worker/search/DbFacade"
import { EncryptedDbWrapper } from "../../../../../src/applications/common/api/worker/search/EncryptedDbWrapper"
import { FileContentIndexQueue, FileContentQueueItem } from "../../../../../src/applications/common/api/worker/search/FileContentIndexQueue"
import { IndexEncryptionUtils } from "../../../../../src/applications/common/api/worker/search/IndexEncryptionUtils"
import { IndexedDbFileContentIndexStore } from "../../../../../src/applications/common/api/worker/search/IndexedDbFileContentIndexStore"
import { FileContentIndexStateInfo } from "../../../../../src/applications/common/api/worker/search/SearchTypes"
import { MAX_FILE_SIZE_BYTES_DESKTOP, MAX_FILE_SIZE_BYTES_MOBILE } from "../../../../../src/applications/common/api/worker/search/TextFileExtractor"
import { clientInitializedTypeModelResolver, createTestEntity } from "../../../TestUtils"
import { noPatchesAndInstance } from "../EventBusClientTest"
import { EntityRestClientMock } from "../rest/EntityRestClientMock"
import { createSearchIndexDbStub } from "./DbStub"

function makeStore(): IndexedDbFileContentIndexStore {
	const symmetricCipherUtils = new SymmetricCipherUtils(random)
	const aes = new Aes(new SymmetricCipherFacade(new AesCbcFacade(), new AeadFacade(symmetricCipherUtils), new SymmetricKeyDeriver(), symmetricCipherUtils))
	const dbStub = createSearchIndexDbStub()
	const dbWrapper = new EncryptedDbWrapper(dbStub as Partial<DbFacade> as DbFacade)
	dbWrapper.init({
		key: symmetricCipherUtils.aes256RandomKey(),
		initializationVector: symmetricCipherUtils.generateInitializationVector(),
	})
	return new IndexedDbFileContentIndexStore(dbWrapper, aes, new IndexEncryptionUtils(aes), 25 * 1024 * 1024)
}

function makeQueueItem(id: string, sizeBytes: number, contentFileName: string = `${id}.txt`): FileContentQueueItem {
	const file = createTestEntity(FileTypeRef, {
		_id: ["fl", id],
		_ownerGroup: "mailGroup",
		name: contentFileName,
		mimeType: "text/plain",
		size: String(sizeBytes),
		blobs: [createTestEntity(BlobTypeRef, { archiveId: "arch1", blobId: `blob-${id}` })],
	})
	return {
		parentType: "mail",
		fileId: file._id,
		parentId: ["ml", `mail-${id}`],
		folderId: ["folders", "inbox"],
		fileName: file.name,
		mimeType: file.mimeType,
		sizeBytes,
		ownerGroup: "mailGroup",
		timestamp: 1000,
		version: `v-${id}`,
		file,
	}
}

o.spec("FileContentIndexQueue", () => {
	let store: IndexedDbFileContentIndexStore
	let entityRestClient: EntityRestClientMock
	let entityClient: EntityClient

	o.beforeEach(() => {
		store = makeStore()
		entityRestClient = new EntityRestClientMock()
		entityClient = new EntityClient(entityRestClient, clientInitializedTypeModelResolver())
	})

	o.test("processes strictly one file at a time (concurrency = 1) and yields between files", async () => {
		let inFlight = 0
		let maxInFlight = 0
		const downloadGates = new Map<string, ReturnType<typeof defer<Uint8Array<ArrayBuffer>>>>()
		let sleepCalls = 0
		let transferSeq = 0

		const queue = new FileContentIndexQueue(
			{ isMobile: false, yieldDelayMs: 150, enableMailDiscovery: false, enableDriveDiscovery: false },
			{
				store,
				entityClient,
				generateTransferId: async () => `t-${++transferSeq}` as any,
				downloadAndDecrypt: async (_archiveType, file) => {
					inFlight++
					maxInFlight = Math.max(maxInFlight, inFlight)
					const d = defer<Uint8Array<ArrayBuffer>>()
					downloadGates.set(file._id[1], d)
					try {
						return await d.promise
					} finally {
						inFlight--
					}
				},
				sleep: async () => {
					sleepCalls++
				},
			},
		)

		await queue.enqueueItem(makeQueueItem("f1", 100))
		await queue.enqueueItem(makeQueueItem("f2", 100))
		await queue.enqueueItem(makeQueueItem("f3", 100))

		// Let first download start
		await Promise.resolve()
		o.check(inFlight).equals(1)
		o.check(downloadGates.has("f1")).equals(true)
		o.check(downloadGates.has("f2")).equals(false)

		downloadGates.get("f1")!.resolve(stringToUtf8Uint8Array("alpha content"))
		await new Promise((r) => setTimeout(r, 10))
		o.check(inFlight).equals(1)
		o.check(downloadGates.has("f2")).equals(true)
		o.check(downloadGates.has("f3")).equals(false)

		downloadGates.get("f2")!.resolve(stringToUtf8Uint8Array("beta content"))
		await new Promise((r) => setTimeout(r, 10))
		o.check(inFlight).equals(1)
		o.check(downloadGates.has("f3")).equals(true)

		downloadGates.get("f3")!.resolve(stringToUtf8Uint8Array("gamma content"))
		await queue.waitForIdle()

		o.check(maxInFlight).equals(1)
		o.check(sleepCalls >= 3).equals(true)
		o.check((await store.search(["alpha"], { parentType: "mail" })).length).equals(1)
		o.check((await store.search(["beta"], { parentType: "mail" })).length).equals(1)
		o.check((await store.search(["gamma"], { parentType: "mail" })).length).equals(1)
	})

	o.test("enforces hard file size cutoffs before downloading (2 MB mobile, 5 MB desktop)", async () => {
		const downloadedIds: string[] = []

		const mobileQueue = new FileContentIndexQueue(
			{ isMobile: true, yieldDelayMs: 0, enableMailDiscovery: false, enableDriveDiscovery: false },
			{
				store,
				entityClient,
				generateTransferId: async () => "t1" as any,
				downloadAndDecrypt: async (_archiveType, file) => {
					downloadedIds.push(file._id[1])
					return stringToUtf8Uint8Array("ok")
				},
				sleep: async () => {},
			},
		)

		o.check(await mobileQueue.enqueueItem(makeQueueItem("tooBigMobile", MAX_FILE_SIZE_BYTES_MOBILE + 1))).equals(false)
		o.check(await mobileQueue.enqueueItem(makeQueueItem("okMobile", MAX_FILE_SIZE_BYTES_MOBILE))).equals(true)
		await mobileQueue.waitForIdle()
		o.check(downloadedIds).deepEquals(["okMobile"])

		const desktopQueue = new FileContentIndexQueue(
			{ isMobile: false, yieldDelayMs: 0, enableMailDiscovery: false, enableDriveDiscovery: false },
			{
				store,
				entityClient,
				generateTransferId: async () => "t2" as any,
				downloadAndDecrypt: async (_archiveType, file) => {
					downloadedIds.push(file._id[1])
					return stringToUtf8Uint8Array("ok")
				},
				sleep: async () => {},
			},
		)

		o.check(await desktopQueue.enqueueItem(makeQueueItem("tooBigDesktop", MAX_FILE_SIZE_BYTES_DESKTOP + 1))).equals(false)
		o.check(await desktopQueue.enqueueItem(makeQueueItem("okDesktop", MAX_FILE_SIZE_BYTES_DESKTOP))).equals(true)
		await desktopQueue.waitForIdle()
		o.check(downloadedIds).deepEquals(["okMobile", "okDesktop"])
	})

	o.test("discovers eligible files and resumes cleanly from durable cursor checkpoint", async () => {
		const user = createTestEntity(UserTypeRef, {
			_id: idToElementId("user1"),
			memberships: [
				createTestEntity(GroupMembershipTypeRef, { group: "mailGroup", groupType: GroupType.Mail }),
				createTestEntity(GroupMembershipTypeRef, { group: "fileGroup", groupType: GroupType.File }),
			],
		})
		const mboxRoot = createTestEntity(MailboxGroupRootTypeRef, {
			_id: idToElementId("mailGroup"),
			mailbox: "mbox1",
		})
		const mbox = createTestEntity(MailBoxTypeRef, {
			_id: idToElementId("mbox1"),
			currentMailBag: createTestEntity(MailBagTypeRef, { mails: "mailBagList" }),
			archivedMailBags: [createTestEntity(MailBagTypeRef, { mails: "mailBagArch" })],
		})
		const att1 = createTestEntity(FileTypeRef, {
			_id: ["attList", "att1"],
			_ownerGroup: "mailGroup",
			name: "notes1.txt",
			mimeType: "text/plain",
			size: "12",
			blobs: [createTestEntity(BlobTypeRef, { archiveId: "a1", blobId: "b1" })],
		})
		const att2 = createTestEntity(FileTypeRef, {
			_id: ["attList", "att2"],
			_ownerGroup: "mailGroup",
			name: "notes2.md",
			mimeType: "text/markdown",
			size: "12",
			blobs: [createTestEntity(BlobTypeRef, { archiveId: "a1", blobId: "b2" })],
		})
		const mail1 = createTestEntity(MailTypeRef, {
			_id: ["mailBagArch", "m1"],
			_ownerGroup: "mailGroup",
			receivedDate: new Date(1000),
			attachments: [att1._id],
			mailDetailsDraft: null,
		})
		const mail2 = createTestEntity(MailTypeRef, {
			_id: ["mailBagList", "m2"],
			_ownerGroup: "mailGroup",
			receivedDate: new Date(2000),
			attachments: [att2._id],
			mailDetailsDraft: null,
		})
		const driveRoot = createTestEntity(DriveGroupRootTypeRef, {
			_id: idToElementId("fileGroup"),
			fileBags: [createTestEntity(DriveFileBagTypeRef, { files: "driveBagList" })],
		})
		const driveFile = createTestEntity(DriveFileTypeRef, {
			_id: ["driveBagList", "df1"],
			_ownerGroup: "fileGroup",
			folder: ["driveFolder", "root"],
			name: "roadmap.txt",
			mimeType: "text/plain",
			size: "15",
			updatedDate: new Date(3000),
			createdDate: new Date(3000),
			blobs: [createTestEntity(BlobTypeRef, { archiveId: "a2", blobId: "b3" })],
		})

		entityRestClient.addElementInstances(mboxRoot, mbox, driveRoot)
		entityRestClient.addListInstances(mail1, mail2, att1, att2, driveFile)

		// Run first queue that gets paused right after first discovery page (pageSize = 1)
		let downloadsFirstRun: string[] = []
		let pausedAfterFirst = false
		let q1!: FileContentIndexQueue
		q1 = new FileContentIndexQueue(
			{ isMobile: false, yieldDelayMs: 0, pageSize: 1, enableMailDiscovery: true, enableDriveDiscovery: true },
			{
				store,
				entityClient,
				generateTransferId: async () => "t1" as any,
				downloadAndDecrypt: async (_archiveType, file) => {
					downloadsFirstRun.push(file._id[1])
					return stringToUtf8Uint8Array(`content for ${file.name}`)
				},
				onStateUpdate: (state) => {
					// Pause right after the first file completes indexing so remaining work defers to restart
					if (!pausedAfterFirst && state.indexedCount === 1) {
						pausedAfterFirst = true
						q1.setAppInBackground(true)
					}
				},
				sleep: async () => {},
			},
		)

		await q1.onUserLoggedIn(user)
		await q1.waitForIdle()
		o.check(downloadsFirstRun.length).equals(1)

		// Simulate app restart with a fresh queue backed by the same store
		const downloadsSecondRun: string[] = []
		const q2 = new FileContentIndexQueue(
			{ isMobile: false, yieldDelayMs: 0, pageSize: 1, enableMailDiscovery: true, enableDriveDiscovery: true },
			{
				store,
				entityClient,
				generateTransferId: async () => "t2" as any,
				downloadAndDecrypt: async (_archiveType, file) => {
					downloadsSecondRun.push(file._id[1])
					return stringToUtf8Uint8Array(`content for ${file.name}`)
				},
				sleep: async () => {},
			},
		)

		await q2.onUserLoggedIn(user)
		await q2.waitForIdle()

		// First file (att2 from newest mail m2) was NOT re-downloaded; remaining att1 and df1 were indexed
		o.check(downloadsFirstRun.concat(downloadsSecondRun).sort()).deepEquals(["att1", "att2", "df1"])
		o.check((await store.search(["roadmap"], { parentType: "drive" })).length).equals(1)
	})

	o.test("pauses on background/metered/activeWork/manualDownload and resumes cleanly", async () => {
		const downloaded: string[] = []
		const states: FileContentIndexStateInfo[] = []
		const abortCalls: string[] = []
		const inFlightGate = defer<Uint8Array<ArrayBuffer>>()
		const downloadStarted = defer<void>()
		let firstAttempt = true

		const queue = new FileContentIndexQueue(
			{ isMobile: true, yieldDelayMs: 0, enableMailDiscovery: false, enableDriveDiscovery: false },
			{
				store,
				entityClient,
				generateTransferId: async () => "tx-1" as any,
				downloadAndDecrypt: async (_archiveType, file) => {
					if (firstAttempt) {
						firstAttempt = false
						downloadStarted.resolve()
						return await inFlightGate.promise
					}
					downloaded.push(file._id[1])
					return stringToUtf8Uint8Array("resumed content")
				},
				abortDownload: async (transferId) => {
					abortCalls.push(transferId)
					inFlightGate.reject(new CancelledError("aborted"))
				},
				onStateUpdate: (state) => states.push(state),
				sleep: async () => {},
			},
		)

		// Metered pauses when allowOnMeteredConnection is false
		queue.setMeteredConnection(true)
		o.check(queue.getState().status).equals("paused")
		o.check(queue.getState().pauseReasons).deepEquals(["metered"])

		// Allowing metered resumes
		queue.setAllowOnMeteredConnection(true)
		o.check(queue.getState().pauseReasons).deepEquals([])

		await queue.enqueueItem(makeQueueItem("f1", 100))
		await downloadStarted.promise

		// Moving to background aborts active transfer and re-queues without marking skipped
		queue.setAppInBackground(true)
		await queue.waitForIdle()
		o.check(abortCalls).deepEquals(["tx-1"])
		o.check(queue.getState().status).equals("paused")
		o.check(await store.hasVersion("mail", ["fl", "f1"], "v-f1")).equals(null)

		// Foreground + manual download still paused until manual download finishes
		queue.beginManualDownload()
		queue.setAppInBackground(false)
		o.check(queue.getState().pauseReasons).deepEquals(["manual_download"])
		queue.endManualDownload()

		await queue.waitForIdle()
		o.check(downloaded).deepEquals(["f1"])
		o.check((await store.search(["resumed"], { parentType: "mail" })).length).equals(1)
	})

	o.test("applies exponential backoff on 429/ConnectionError and permanently skips corrupt files", async () => {
		const backoffDelays: number[] = []
		let attempt = 0

		const queue = new FileContentIndexQueue(
			{ isMobile: false, yieldDelayMs: 0, baseBackoffMs: 1000, maxBackoffMs: 16000, enableMailDiscovery: false, enableDriveDiscovery: false },
			{
				store,
				entityClient,
				generateTransferId: async () => `tx-${attempt}` as any,
				downloadAndDecrypt: async (_archiveType, file) => {
					if (file._id[1] === "corrupt") {
						throw new CryptoError("bad key")
					}
					attempt++
					if (attempt === 1) {
						throw new TooManyRequestsError("429")
					}
					if (attempt === 2) {
						throw new ConnectionError("offline")
					}
					return stringToUtf8Uint8Array("recovered text")
				},
				sleep: async (ms) => {
					if (ms > 0) backoffDelays.push(ms)
				},
			},
		)

		await queue.enqueueItem(makeQueueItem("corrupt", 100, "corrupt.txt"))
		await queue.enqueueItem(makeQueueItem("flaky", 100, "flaky.txt"))
		await queue.waitForIdle()

		o.check(backoffDelays).deepEquals([1000, 2000])
		o.check(await store.hasVersion("mail", ["fl", "corrupt"], "v-corrupt")).equals("skipped")
		// Enqueueing corrupt file again with same version is ignored
		o.check(await queue.enqueueItem(makeQueueItem("corrupt", 100, "corrupt.txt"))).equals(false)
		o.check((await store.search(["recovered"], { parentType: "mail" })).length).equals(1)
	})

	o.test("evicts deleted/updated entries on EventController updates", async () => {
		const queue = new FileContentIndexQueue(
			{ isMobile: false, yieldDelayMs: 0, enableMailDiscovery: false, enableDriveDiscovery: false },
			{
				store,
				entityClient,
				generateTransferId: async () => "tx" as any,
				downloadAndDecrypt: async (_archiveType, file) => {
					return stringToUtf8Uint8Array(`body for ${file.name}`)
				},
				sleep: async () => {},
			},
		)

		await store.putIndexedFile({
			fileId: ["fl", "att1"],
			version: "v1",
			parentType: "mail",
			parentId: ["ml", "mail1"],
			folderId: null,
			fileName: "att1.txt",
			ownerGroup: "g1",
			timestamp: 1000,
			extractedText: "confidential attachment phrase",
		})
		await store.putIndexedFile({
			fileId: ["dl", "df1"],
			version: "v1",
			parentType: "drive",
			parentId: ["dl", "df1"],
			folderId: ["folders", "root"],
			fileName: "oldname.txt",
			ownerGroup: "g2",
			timestamp: 2000,
			extractedText: "legacy drive content",
		})

		// Delete mail -> removes its indexed attachment
		await queue.onEntityUpdatesReceived([
			{
				typeRef: MailTypeRef,
				operation: OperationType.DELETE,
				instanceListId: "ml",
				instanceId: "mail1",
				...noPatchesAndInstance,
			},
		])
		o.check((await store.search(["confidential"], { parentType: "mail" })).length).equals(0)

		// Update DriveFile with new blob version -> re-indexes new content
		const updatedDriveFile = createTestEntity(DriveFileTypeRef, {
			_id: ["dl", "df1"],
			_ownerGroup: "g2",
			folder: ["folders", "root"],
			name: "updated.txt",
			mimeType: "text/plain",
			size: "25",
			updatedDate: new Date(5000),
			createdDate: new Date(2000),
			blobs: [createTestEntity(BlobTypeRef, { archiveId: "a1", blobId: "b-new" })],
		})
		entityRestClient.addListInstances(updatedDriveFile)

		await queue.onEntityUpdatesReceived([
			{
				typeRef: DriveFileTypeRef,
				operation: OperationType.UPDATE,
				instanceListId: "dl",
				instanceId: "df1",
				...noPatchesAndInstance,
			},
		])
		await queue.waitForIdle()

		o.check((await store.search(["legacy"], { parentType: "drive" })).length).equals(0)
		o.check((await store.search(["updated.txt"], { parentType: "drive" })).length).equals(1)

		// Delete DriveFile -> removes entry
		await queue.onEntityUpdatesReceived([
			{
				typeRef: DriveFileTypeRef,
				operation: OperationType.DELETE,
				instanceListId: "dl",
				instanceId: "df1",
				...noPatchesAndInstance,
			},
		])
		o.check((await store.search(["updated.txt"], { parentType: "drive" })).length).equals(0)
	})
})
