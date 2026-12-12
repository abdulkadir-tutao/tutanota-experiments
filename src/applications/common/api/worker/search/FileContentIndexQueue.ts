import { CancelledError } from "@tutao/app-env"
import { CryptoError, SessionKeyNotFoundError } from "@tutao/crypto/error"
import { DriveFile, DriveFileTypeRef, DriveGroupRootTypeRef } from "@tutao/entities/drive"
import { User } from "@tutao/entities/sys"
import { File, FileTypeRef, Mail, MailboxGroupRootTypeRef, MailBoxTypeRef, MailTypeRef } from "@tutao/entities/tutanota"
import { elementIdPart, GENERATED_MAX_ID, getElementId, idToElementId, isSameId, listIdPart, OperationType } from "@tutao/meta"
import {
	BadGatewayError,
	ConnectionError,
	InternalServerError,
	InvalidDataError,
	NotAuthorizedError,
	NotFoundError,
	ResourceError,
	ServiceUnavailableError,
	TooManyRequestsError,
} from "@tutao/rest-client/error"
import { assertNotNull, filterInt, isEmpty, lastThrow } from "@tutao/utils"
import { DownloadableFileEntity } from "../../../../../entities/storage/BlobUtils"
import { TransferId } from "../../../../../entities/drive/Utils"
import { ArchiveDataType, GroupType } from "../../../../../entities/sys/Utils"
import { EntityUpdateData, isUpdateForTypeRef } from "../../../../../platform-kit/instance-pipeline/utils/EntityUpdateUtils"
import { EntityClient, loadMultipleFromLists } from "../../../../../platform-kit/network/EntityClient"
import { computeFileContentKey, computeFileVersion, FileContentIndexStore } from "./FileContentIndexStore"
import { FileContentIndexPauseReason, FileContentIndexStateInfo, FileContentIndexStatus, FileContentParentType } from "./SearchTypes"
import { defaultTextFileExtractor, isEligibleTextFile, isWithinFileSizeLimit, TextFileExtractor, UnparseableFileContentError } from "./TextFileExtractor"

const MAIL_DISCOVERY_CURSOR_KEY = "mail_discovery_v1"
const DRIVE_DISCOVERY_CURSOR_KEY = "drive_discovery_v1"

const DEFAULT_YIELD_DELAY_MS = 200
const DEFAULT_BASE_BACKOFF_MS = 2000
const DEFAULT_MAX_BACKOFF_MS = 5 * 60 * 1000
const DEFAULT_PAGE_SIZE = 50
const DEFAULT_USER_ACTIVITY_COOLDOWN_MS = 3000

export type DiscoveryCursor = {
	completedListIds: Id[]
	currentListId: Id | null
	lastElementId: Id | null
	done: boolean
}

export type FileContentQueueItem = {
	parentType: FileContentParentType
	fileId: IdTuple
	parentId: IdTuple
	folderId: IdTuple | null
	fileName: string
	mimeType: string | null
	sizeBytes: number
	ownerGroup: Id
	timestamp: number
	version: string
	file: DownloadableFileEntity
}

export type FileContentQueueConfig = {
	isMobile: boolean
	yieldDelayMs?: number
	baseBackoffMs?: number
	maxBackoffMs?: number
	enableMailDiscovery?: boolean
	enableDriveDiscovery?: boolean
	pageSize?: number
}

export type FileContentQueueDeps = {
	store: FileContentIndexStore
	entityClient: EntityClient
	downloadAndDecrypt: (archiveDataType: ArchiveDataType, file: DownloadableFileEntity, transferId: TransferId) => Promise<Uint8Array<ArrayBuffer>>
	abortDownload?: (transferId: TransferId) => Promise<void>
	generateTransferId: () => Promise<TransferId>
	onStateUpdate?: (state: FileContentIndexStateInfo) => unknown
	sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
	now?: () => number
	extractor?: TextFileExtractor
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
	if (ms <= 0) {
		return Promise.resolve()
	}
	if (signal?.aborted) {
		return Promise.resolve()
	}
	return new Promise<void>((resolve) => {
		const onAbort = () => {
			clearTimeout(timer)
			resolve()
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort)
			resolve()
		}, ms)
		signal?.addEventListener("abort", onAbort, { once: true })
	})
}

function isTransientNetworkError(error: unknown): boolean {
	return (
		error instanceof TooManyRequestsError ||
		error instanceof ConnectionError ||
		error instanceof ServiceUnavailableError ||
		error instanceof BadGatewayError ||
		error instanceof InternalServerError ||
		error instanceof ResourceError
	)
}

function isPermanentFileError(error: unknown): boolean {
	return (
		error instanceof UnparseableFileContentError ||
		error instanceof CryptoError ||
		error instanceof SessionKeyNotFoundError ||
		error instanceof NotFoundError ||
		error instanceof NotAuthorizedError ||
		error instanceof InvalidDataError
	)
}

/**
 * Sequential (concurrency = 1) background indexing queue for text-based Mail attachments and Drive files.
 * Enforces mobile/desktop file size cutoffs, explicit buffer release, idle yielding,
 * durable discovery checkpoints, error backoff, and automatic pause/resume on foreground/network activity.
 */
export class FileContentIndexQueue {
	private readonly yieldDelayMs: number
	private readonly baseBackoffMs: number
	private readonly maxBackoffMs: number
	private readonly enableMailDiscovery: boolean
	private readonly enableDriveDiscovery: boolean
	private readonly pageSize: number
	private readonly extractor: TextFileExtractor
	private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>
	private readonly nowFn: () => number

	private currentUser: User | null = null
	private stopped = false
	private discoverySuppressed = false
	private processingPromise: Promise<void> | null = null
	private waitAbortController: AbortController | null = null
	private activeTransferId: TransferId | null = null
	private activeItem: FileContentQueueItem | null = null

	private readonly pendingQueue: FileContentQueueItem[] = []
	private readonly queuedKeys = new Set<string>()
	private readonly pauseReasons = new Set<FileContentIndexPauseReason>()

	private activeWorkRefCount = 0
	private manualDownloadRefCount = 0
	private userActivityTimer: ReturnType<typeof setTimeout> | null = null
	private userActivityCoolingDown = false
	private isMeteredConnection = false
	private allowOnMeteredConnection = false
	private consecutiveErrors = 0

	private cachedIndexedCount = 0
	private cachedSkippedCount = 0
	private cachedUsedBytes = 0
	private uncommittedCursor: { key: string; cursor: DiscoveryCursor } | null = null

	constructor(
		private readonly config: FileContentQueueConfig,
		private readonly deps: FileContentQueueDeps,
	) {
		this.yieldDelayMs = config.yieldDelayMs ?? DEFAULT_YIELD_DELAY_MS
		this.baseBackoffMs = config.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS
		this.maxBackoffMs = config.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS
		this.enableMailDiscovery = config.enableMailDiscovery ?? true
		this.enableDriveDiscovery = config.enableDriveDiscovery ?? true
		this.pageSize = config.pageSize ?? DEFAULT_PAGE_SIZE
		this.extractor = deps.extractor ?? defaultTextFileExtractor
		this.sleepFn = deps.sleep ?? defaultSleep
		this.nowFn = deps.now ?? (() => Date.now())
	}

	async onUserLoggedIn(user: User): Promise<void> {
		this.currentUser = user
		this.stopped = false
		this.discoverySuppressed = false
		await this.refreshStats()
		this.emitState()
		this.scheduleProcessing()
	}

	setEnabled(enabled: boolean): void {
		if (enabled) {
			const wasDisabled = this.pauseReasons.delete("disabled")
			if (wasDisabled) {
				this.discoverySuppressed = false
			}
			this.emitState()
			this.scheduleProcessing()
		} else {
			this.pauseWithReason("disabled", true)
		}
	}

	setAllowOnMeteredConnection(allow: boolean): void {
		this.allowOnMeteredConnection = allow
		this.updateMeteredPauseState()
	}

	setMeteredConnection(isMetered: boolean): void {
		this.isMeteredConnection = isMetered
		this.updateMeteredPauseState()
	}

	setAppInBackground(inBackground: boolean): void {
		if (inBackground) {
			this.pauseWithReason("background", true)
		} else {
			this.resumeReason("background")
		}
	}

	setLowMemory(lowMemory: boolean): void {
		if (lowMemory) {
			this.pauseWithReason("low_memory", true)
		} else {
			this.resumeReason("low_memory")
		}
	}

	setOffline(offline: boolean): void {
		if (offline) {
			this.pauseWithReason("offline", true)
		} else {
			this.resumeReason("offline")
		}
	}

	beginActiveWork(): void {
		this.activeWorkRefCount++
		this.syncActiveWorkPause()
	}

	endActiveWork(): void {
		this.activeWorkRefCount = Math.max(0, this.activeWorkRefCount - 1)
		this.syncActiveWorkPause()
	}

	notifyUserActivity(cooldownMs: number = DEFAULT_USER_ACTIVITY_COOLDOWN_MS): void {
		if (this.userActivityTimer != null) {
			clearTimeout(this.userActivityTimer)
			this.userActivityTimer = null
		}
		this.userActivityCoolingDown = true
		this.syncActiveWorkPause()
		this.userActivityTimer = setTimeout(() => {
			this.userActivityTimer = null
			this.userActivityCoolingDown = false
			this.syncActiveWorkPause()
		}, cooldownMs)
	}

	beginManualDownload(): void {
		this.manualDownloadRefCount++
		if (this.manualDownloadRefCount === 1) {
			this.pauseWithReason("manual_download", true)
		}
	}

	endManualDownload(): void {
		this.manualDownloadRefCount = Math.max(0, this.manualDownloadRefCount - 1)
		if (this.manualDownloadRefCount === 0) {
			this.resumeReason("manual_download")
		}
	}

	stop(): void {
		this.stopped = true
		if (this.userActivityTimer != null) {
			clearTimeout(this.userActivityTimer)
			this.userActivityTimer = null
		}
		this.userActivityCoolingDown = false
		this.abortWaitAndDownload()
		this.pendingQueue.length = 0
		this.queuedKeys.clear()
		this.emitState()
	}

	async waitForIdle(): Promise<void> {
		if (this.processingPromise != null) {
			await this.processingPromise
		}
	}

	getState(): FileContentIndexStateInfo {
		const isDisabled = this.pauseReasons.has("disabled")
		const isPaused = !isDisabled && this.pauseReasons.size > 0
		const isWorking = !this.stopped && this.pauseReasons.size === 0 && this.processingPromise != null
		const status: FileContentIndexStatus = isDisabled ? "disabled" : isPaused ? "paused" : isWorking ? "indexing" : "idle"
		const completedCount = this.cachedIndexedCount + this.cachedSkippedCount
		return {
			status,
			pauseReasons: Array.from(this.pauseReasons),
			indexedCount: this.cachedIndexedCount,
			totalCount: completedCount + this.pendingQueue.length + (this.activeItem != null ? 1 : 0),
			skippedCount: this.cachedSkippedCount,
			usedBytes: this.cachedUsedBytes,
			budgetBytes: this.deps.store.budgetBytes,
		}
	}

	async getLatestState(): Promise<FileContentIndexStateInfo> {
		await this.refreshStats()
		return this.getState()
	}

	async clearIndex(): Promise<void> {
		this.discoverySuppressed = true
		this.abortWaitAndDownload()
		this.pendingQueue.length = 0
		this.queuedKeys.clear()
		this.activeItem = null
		this.uncommittedCursor = null
		this.consecutiveErrors = 0
		await this.waitForIdle()
		await this.deps.store.clear()
		await this.refreshStats()
		this.emitState()
	}

	async enqueueItem(item: FileContentQueueItem, front: boolean = false): Promise<boolean> {
		if (!isEligibleTextFile(item.fileName, item.mimeType)) {
			return false
		}
		if (!isWithinFileSizeLimit(item.sizeBytes, this.config.isMobile)) {
			return false
		}
		const key = computeFileContentKey(item.parentType, item.fileId)
		if (this.queuedKeys.has(key)) {
			return false
		}
		if (this.activeItem && computeFileContentKey(this.activeItem.parentType, this.activeItem.fileId) === key) {
			return false
		}
		const existingStatus = await this.deps.store.hasVersion(item.parentType, item.fileId, item.version)
		if (existingStatus != null) {
			return false
		}

		this.queuedKeys.add(key)
		if (front) {
			this.pendingQueue.unshift(item)
		} else {
			this.pendingQueue.push(item)
		}
		this.emitState()
		this.scheduleProcessing()
		return true
	}

	async onEntityUpdatesReceived(updates: readonly EntityUpdateData[]): Promise<void> {
		let statsChanged = false

		for (const update of updates) {
			if (isUpdateForTypeRef(MailTypeRef, update)) {
				const mailId: IdTuple = [assertNotNull(update.instanceListId), update.instanceId]
				if (update.operation === OperationType.DELETE) {
					this.removePendingByParent("mail", mailId)
					await this.deps.store.deleteByParentId("mail", mailId)
					statsChanged = true
				} else if (update.operation === OperationType.CREATE || update.operation === OperationType.UPDATE) {
					if (await this.handleMailCreateOrUpdate(mailId, update.operation === OperationType.UPDATE)) {
						statsChanged = true
					}
				}
			} else if (isUpdateForTypeRef(FileTypeRef, update)) {
				const fileId: IdTuple = [assertNotNull(update.instanceListId), update.instanceId]
				if (update.operation === OperationType.DELETE) {
					this.removePendingByFile("mail", fileId)
					await this.deps.store.deleteByFileId("mail", fileId)
					statsChanged = true
				} else if (update.operation === OperationType.UPDATE) {
					if (await this.handleMailFileUpdate(fileId)) {
						statsChanged = true
					}
				}
			} else if (isUpdateForTypeRef(DriveFileTypeRef, update)) {
				const fileId: IdTuple = [assertNotNull(update.instanceListId), update.instanceId]
				if (update.operation === OperationType.DELETE) {
					this.removePendingByFile("drive", fileId)
					await this.deps.store.deleteByFileId("drive", fileId)
					statsChanged = true
				} else if (update.operation === OperationType.CREATE || update.operation === OperationType.UPDATE) {
					if (await this.handleDriveFileCreateOrUpdate(fileId)) {
						statsChanged = true
					}
				}
			}
		}

		if (statsChanged) {
			await this.refreshStats()
			this.emitState()
		}
	}

	private updateMeteredPauseState(): void {
		if (this.isMeteredConnection && !this.allowOnMeteredConnection) {
			this.pauseWithReason("metered", true)
		} else {
			this.resumeReason("metered")
		}
	}

	private syncActiveWorkPause(): void {
		if (this.activeWorkRefCount > 0 || this.userActivityCoolingDown) {
			this.pauseWithReason("active_work", false)
		} else {
			this.resumeReason("active_work")
		}
	}

	private pauseWithReason(reason: FileContentIndexPauseReason, abortActiveTransfer: boolean): void {
		this.pauseReasons.add(reason)
		if (abortActiveTransfer) {
			this.abortWaitAndDownload()
		} else {
			this.waitAbortController?.abort()
		}
		this.emitState()
	}

	private resumeReason(reason: FileContentIndexPauseReason): void {
		if (this.pauseReasons.delete(reason)) {
			this.emitState()
			this.scheduleProcessing()
		}
	}

	private abortWaitAndDownload(): void {
		this.waitAbortController?.abort()
		if (this.activeTransferId != null && this.deps.abortDownload != null) {
			const transferId = this.activeTransferId
			void this.deps.abortDownload(transferId).catch(() => {})
		}
	}

	private scheduleProcessing(): void {
		if (this.stopped || this.pauseReasons.size > 0 || this.processingPromise != null) {
			return
		}
		if (this.currentUser == null && this.pendingQueue.length === 0) {
			return
		}

		this.processingPromise = this.runLoop().finally(() => {
			this.processingPromise = null
			this.emitState()
			if (!this.stopped && this.pauseReasons.size === 0 && this.pendingQueue.length > 0) {
				this.scheduleProcessing()
			}
		})
		this.emitState()
	}

	private async runLoop(): Promise<void> {
		while (!this.stopped && this.pauseReasons.size === 0) {
			if (this.pendingQueue.length > 0) {
				const nextItem = this.pendingQueue.shift()!
				const key = computeFileContentKey(nextItem.parentType, nextItem.fileId)
				this.queuedKeys.delete(key)

				await this.processItem(nextItem)

				if (!this.stopped && this.pauseReasons.size === 0 && this.pendingQueue.length === 0 && this.uncommittedCursor != null) {
					const toCommit = this.uncommittedCursor
					this.uncommittedCursor = null
					await this.deps.store.setCursor(toCommit.key, toCommit.cursor)
				}

				if (!this.stopped && this.pauseReasons.size === 0 && (this.pendingQueue.length > 0 || !this.discoverySuppressed)) {
					await this.interruptibleSleep(this.yieldDelayMs)
				}
				continue
			}

			if (this.uncommittedCursor != null) {
				const toCommit = this.uncommittedCursor
				this.uncommittedCursor = null
				await this.deps.store.setCursor(toCommit.key, toCommit.cursor)
			}

			if (this.currentUser != null && !this.discoverySuppressed) {
				try {
					const discovered = await this.discoverNextBatch(this.currentUser)
					if (discovered) {
						if (!this.stopped && this.pauseReasons.size === 0) {
							await this.interruptibleSleep(this.yieldDelayMs)
						}
						continue
					}
				} catch (e) {
					if (isTransientNetworkError(e)) {
						this.consecutiveErrors++
						const backoffMs = Math.min(this.baseBackoffMs * Math.pow(2, this.consecutiveErrors - 1), this.maxBackoffMs)
						await this.interruptibleSleep(backoffMs)
						continue
					}
					throw e
				}
			}

			break
		}
	}

	private async processItem(item: FileContentQueueItem): Promise<void> {
		if (!isEligibleTextFile(item.fileName, item.mimeType) || !isWithinFileSizeLimit(item.sizeBytes, this.config.isMobile)) {
			return
		}

		const existingStatus = await this.deps.store.hasVersion(item.parentType, item.fileId, item.version)
		if (existingStatus != null) {
			return
		}

		this.activeItem = item
		let decryptedBytes: Uint8Array<ArrayBuffer> | null = null
		let extractedText: string | null = null

		try {
			const transferId = await this.deps.generateTransferId()
			if (this.stopped || this.pauseReasons.size > 0) {
				this.requeueFront(item)
				return
			}
			this.activeTransferId = transferId

			const archiveType = item.parentType === "mail" ? ArchiveDataType.Attachments : ArchiveDataType.DriveFile
			decryptedBytes = await this.deps.downloadAndDecrypt(archiveType, item.file, transferId)

			if (this.stopped || this.pauseReasons.size > 0) {
				this.requeueFront(item)
				return
			}

			const extraction = this.extractor.extract(decryptedBytes, item.fileName, item.mimeType, this.config.isMobile)
			// Release raw decrypted buffer immediately before touching the index DB
			decryptedBytes = null
			extractedText = extraction.text

			await this.deps.store.putIndexedFile({
				fileId: item.fileId,
				version: item.version,
				parentType: item.parentType,
				parentId: item.parentId,
				folderId: item.folderId,
				fileName: item.fileName,
				ownerGroup: item.ownerGroup,
				timestamp: item.timestamp,
				extractedText,
			})
			extractedText = null
			this.consecutiveErrors = 0
			await this.refreshStats()
		} catch (e) {
			decryptedBytes = null
			extractedText = null

			if (e instanceof CancelledError || this.stopped || this.pauseReasons.size > 0) {
				this.requeueFront(item)
				return
			}

			if (isPermanentFileError(e)) {
				await this.deps.store.markSkipped({
					fileId: item.fileId,
					version: item.version,
					parentType: item.parentType,
					parentId: item.parentId,
					folderId: item.folderId,
					fileName: item.fileName,
					ownerGroup: item.ownerGroup,
					timestamp: item.timestamp,
				})
				this.consecutiveErrors = 0
				await this.refreshStats()
				return
			}

			if (isTransientNetworkError(e)) {
				this.consecutiveErrors++
				this.requeueFront(item)
				const backoffMs = Math.min(this.baseBackoffMs * Math.pow(2, this.consecutiveErrors - 1), this.maxBackoffMs)
				await this.interruptibleSleep(backoffMs)
				return
			}

			// Unexpected extraction/storage error: mark skipped so a poison item never loops forever
			await this.deps.store.markSkipped({
				fileId: item.fileId,
				version: item.version,
				parentType: item.parentType,
				parentId: item.parentId,
				folderId: item.folderId,
				fileName: item.fileName,
				ownerGroup: item.ownerGroup,
				timestamp: item.timestamp,
			})
			await this.refreshStats()
		} finally {
			decryptedBytes = null
			extractedText = null
			this.activeTransferId = null
			this.activeItem = null
			this.emitState()
		}
	}

	private requeueFront(item: FileContentQueueItem): void {
		const key = computeFileContentKey(item.parentType, item.fileId)
		if (!this.queuedKeys.has(key)) {
			this.queuedKeys.add(key)
			this.pendingQueue.unshift(item)
		}
	}

	private async discoverNextBatch(user: User): Promise<boolean> {
		if (this.enableMailDiscovery) {
			const mailDiscovered = await this.discoverNextMailPage(user)
			if (mailDiscovered) {
				return true
			}
		}
		if (this.enableDriveDiscovery) {
			const driveDiscovered = await this.discoverNextDrivePage(user)
			if (driveDiscovered) {
				return true
			}
		}
		return false
	}

	private async discoverNextMailPage(user: User): Promise<boolean> {
		const mailGroupIds = user.memberships.filter((m) => m.groupType === GroupType.Mail).map((m) => m.group)
		if (isEmpty(mailGroupIds)) {
			return false
		}

		const cursor: DiscoveryCursor = (await this.deps.store.getCursor<DiscoveryCursor>(MAIL_DISCOVERY_CURSOR_KEY)) ?? {
			completedListIds: [],
			currentListId: null,
			lastElementId: null,
			done: false,
		}
		if (cursor.done) {
			return false
		}

		const mailBagListIds: Id[] = []
		for (const groupId of mailGroupIds) {
			try {
				const root = await this.deps.entityClient.load(MailboxGroupRootTypeRef, idToElementId(groupId))
				const mailbox = await this.deps.entityClient.load(MailBoxTypeRef, idToElementId(root.mailbox))
				if (mailbox.currentMailBag) {
					mailBagListIds.push(mailbox.currentMailBag.mails)
				}
				for (const bag of mailbox.archivedMailBags) {
					mailBagListIds.push(bag.mails)
				}
			} catch (e) {
				if (e instanceof NotFoundError || e instanceof NotAuthorizedError) {
					continue
				}
				throw e
			}
		}

		const targetListId =
			cursor.currentListId && !cursor.completedListIds.includes(cursor.currentListId)
				? cursor.currentListId
				: (mailBagListIds.find((id) => !cursor.completedListIds.includes(id)) ?? null)

		if (targetListId == null) {
			cursor.done = true
			cursor.currentListId = null
			cursor.lastElementId = null
			await this.deps.store.setCursor(MAIL_DISCOVERY_CURSOR_KEY, cursor)
			return false
		}

		const startId = cursor.currentListId === targetListId && cursor.lastElementId != null ? cursor.lastElementId : GENERATED_MAX_ID
		try {
			const mails = await this.deps.entityClient.loadRange(MailTypeRef, targetListId, startId, this.pageSize, true)
			if (isEmpty(mails)) {
				cursor.completedListIds.push(targetListId)
				cursor.currentListId = null
				cursor.lastElementId = null
			} else {
				const attachmentIds: IdTuple[] = []
				const attachmentParentMap = new Map<string, Mail>()

				for (const mail of mails) {
					if (mail.mailDetailsDraft != null || isEmpty(mail.attachments)) {
						continue
					}
					for (const attId of mail.attachments) {
						attachmentIds.push(attId)
						attachmentParentMap.set(`${listIdPart(attId)}/${elementIdPart(attId)}`, mail)
					}
				}

				if (attachmentIds.length > 0) {
					const files = await loadMultipleFromLists(FileTypeRef, this.deps.entityClient, attachmentIds)
					for (const file of files) {
						const parentMail = attachmentParentMap.get(`${listIdPart(file._id)}/${elementIdPart(file._id)}`)
						if (parentMail) {
							await this.enqueueMailAttachment(parentMail, file)
						}
					}
				}

				cursor.currentListId = targetListId
				cursor.lastElementId = getElementId(lastThrow(mails))
				if (mails.length < this.pageSize) {
					cursor.completedListIds.push(targetListId)
					cursor.currentListId = null
					cursor.lastElementId = null
				}
			}
			await this.commitOrDeferCursor(MAIL_DISCOVERY_CURSOR_KEY, cursor)
			return true
		} catch (e) {
			if (isTransientNetworkError(e)) {
				this.consecutiveErrors++
				const backoffMs = Math.min(this.baseBackoffMs * Math.pow(2, this.consecutiveErrors - 1), this.maxBackoffMs)
				await this.interruptibleSleep(backoffMs)
				return true
			}
			if (e instanceof NotFoundError || e instanceof NotAuthorizedError) {
				cursor.completedListIds.push(targetListId)
				cursor.currentListId = null
				cursor.lastElementId = null
				await this.deps.store.setCursor(MAIL_DISCOVERY_CURSOR_KEY, cursor)
				return true
			}
			throw e
		}
	}

	private async discoverNextDrivePage(user: User): Promise<boolean> {
		const fileGroupIds = user.memberships.filter((m) => m.groupType === GroupType.File).map((m) => m.group)
		if (isEmpty(fileGroupIds)) {
			return false
		}

		const cursor: DiscoveryCursor = (await this.deps.store.getCursor<DiscoveryCursor>(DRIVE_DISCOVERY_CURSOR_KEY)) ?? {
			completedListIds: [],
			currentListId: null,
			lastElementId: null,
			done: false,
		}
		if (cursor.done) {
			return false
		}

		const driveFileListIds: Id[] = []
		for (const fileGroupId of fileGroupIds) {
			try {
				const groupRoot = await this.deps.entityClient.load(DriveGroupRootTypeRef, idToElementId(fileGroupId))
				for (const bag of groupRoot.fileBags) {
					driveFileListIds.push(bag.files)
				}
			} catch (e) {
				if (e instanceof NotFoundError || e instanceof NotAuthorizedError) {
					continue
				}
				throw e
			}
		}

		const targetListId =
			cursor.currentListId && !cursor.completedListIds.includes(cursor.currentListId)
				? cursor.currentListId
				: (driveFileListIds.find((id) => !cursor.completedListIds.includes(id)) ?? null)

		if (targetListId == null) {
			cursor.done = true
			cursor.currentListId = null
			cursor.lastElementId = null
			await this.deps.store.setCursor(DRIVE_DISCOVERY_CURSOR_KEY, cursor)
			return false
		}

		const startId = cursor.currentListId === targetListId && cursor.lastElementId != null ? cursor.lastElementId : GENERATED_MAX_ID
		try {
			const files = await this.deps.entityClient.loadRange(DriveFileTypeRef, targetListId, startId, this.pageSize, true)
			if (isEmpty(files)) {
				cursor.completedListIds.push(targetListId)
				cursor.currentListId = null
				cursor.lastElementId = null
			} else {
				for (const file of files) {
					await this.enqueueDriveFile(file)
				}
				cursor.currentListId = targetListId
				cursor.lastElementId = getElementId(lastThrow(files))
				if (files.length < this.pageSize) {
					cursor.completedListIds.push(targetListId)
					cursor.currentListId = null
					cursor.lastElementId = null
				}
			}
			await this.commitOrDeferCursor(DRIVE_DISCOVERY_CURSOR_KEY, cursor)
			return true
		} catch (e) {
			if (isTransientNetworkError(e)) {
				this.consecutiveErrors++
				const backoffMs = Math.min(this.baseBackoffMs * Math.pow(2, this.consecutiveErrors - 1), this.maxBackoffMs)
				await this.interruptibleSleep(backoffMs)
				return true
			}
			if (e instanceof NotFoundError || e instanceof NotAuthorizedError) {
				cursor.completedListIds.push(targetListId)
				cursor.currentListId = null
				cursor.lastElementId = null
				await this.deps.store.setCursor(DRIVE_DISCOVERY_CURSOR_KEY, cursor)
				return true
			}
			throw e
		}
	}

	private async commitOrDeferCursor(key: string, cursor: DiscoveryCursor): Promise<void> {
		if (this.pendingQueue.length === 0) {
			this.uncommittedCursor = null
			await this.deps.store.setCursor(key, cursor)
		} else {
			this.uncommittedCursor = { key, cursor }
		}
	}

	private async enqueueMailAttachment(mail: Mail, file: File): Promise<boolean> {
		const sizeBytes = filterInt(file.size)
		const ownerGroup = file._ownerGroup ?? mail._ownerGroup
		if (ownerGroup == null) {
			return false
		}
		return this.enqueueItem({
			parentType: "mail",
			fileId: file._id,
			parentId: mail._id,
			folderId: mail.sets[0] ?? null,
			fileName: file.name,
			mimeType: file.mimeType,
			sizeBytes,
			ownerGroup,
			timestamp: mail.receivedDate.getTime(),
			version: computeFileVersion(file),
			file,
		})
	}

	private async enqueueDriveFile(file: DriveFile): Promise<boolean> {
		const sizeBytes = filterInt(file.size)
		const ownerGroup = file._ownerGroup
		if (ownerGroup == null) {
			return false
		}
		return this.enqueueItem({
			parentType: "drive",
			fileId: file._id,
			parentId: file._id,
			folderId: file.folder,
			fileName: file.name,
			mimeType: file.mimeType,
			sizeBytes,
			ownerGroup,
			timestamp: file.updatedDate.getTime(),
			version: computeFileVersion(file),
			file,
		})
	}

	private async handleMailCreateOrUpdate(mailId: IdTuple, isUpdate: boolean): Promise<boolean> {
		try {
			const mail = await this.deps.entityClient.load(MailTypeRef, mailId)
			if (isUpdate) {
				// Evict attachments if mail changed to draft or lost attachments
				if (mail.mailDetailsDraft != null || isEmpty(mail.attachments)) {
					this.removePendingByParent("mail", mailId)
					await this.deps.store.deleteByParentId("mail", mailId)
					return true
				}
			}
			if (mail.mailDetailsDraft != null || isEmpty(mail.attachments)) {
				return false
			}
			const files = await loadMultipleFromLists(FileTypeRef, this.deps.entityClient, mail.attachments)
			let enqueued = false
			for (const file of files) {
				if (await this.enqueueMailAttachment(mail, file)) {
					enqueued = true
				}
			}
			return enqueued
		} catch (e) {
			if (e instanceof NotFoundError || e instanceof NotAuthorizedError) {
				this.removePendingByParent("mail", mailId)
				await this.deps.store.deleteByParentId("mail", mailId)
				return true
			}
			throw e
		}
	}

	private async handleMailFileUpdate(fileId: IdTuple): Promise<boolean> {
		try {
			const file = await this.deps.entityClient.load(FileTypeRef, fileId)
			if (!isEligibleTextFile(file.name, file.mimeType) || !isWithinFileSizeLimit(filterInt(file.size), this.config.isMobile)) {
				this.removePendingByFile("mail", fileId)
				await this.deps.store.deleteByFileId("mail", fileId)
				return true
			}
			if (file.parent == null) {
				return false
			}
			const mail = await this.deps.entityClient.load(MailTypeRef, file.parent)
			if (mail.mailDetailsDraft != null) {
				return false
			}
			return await this.enqueueMailAttachment(mail, file)
		} catch (e) {
			if (e instanceof NotFoundError || e instanceof NotAuthorizedError) {
				this.removePendingByFile("mail", fileId)
				await this.deps.store.deleteByFileId("mail", fileId)
				return true
			}
			throw e
		}
	}

	private async handleDriveFileCreateOrUpdate(fileId: IdTuple): Promise<boolean> {
		try {
			const file = await this.deps.entityClient.load(DriveFileTypeRef, fileId)
			if (!isEligibleTextFile(file.name, file.mimeType) || !isWithinFileSizeLimit(filterInt(file.size), this.config.isMobile)) {
				this.removePendingByFile("drive", fileId)
				await this.deps.store.deleteByFileId("drive", fileId)
				return true
			}
			const version = computeFileVersion(file)
			const existing = await this.deps.store.hasVersion("drive", fileId, version)
			if (existing == null) {
				this.removePendingByFile("drive", fileId)
			}
			return await this.enqueueDriveFile(file)
		} catch (e) {
			if (e instanceof NotFoundError || e instanceof NotAuthorizedError) {
				this.removePendingByFile("drive", fileId)
				await this.deps.store.deleteByFileId("drive", fileId)
				return true
			}
			throw e
		}
	}

	private removePendingByFile(parentType: FileContentParentType, fileId: IdTuple): void {
		const targetKey = computeFileContentKey(parentType, fileId)
		this.queuedKeys.delete(targetKey)
		for (let i = this.pendingQueue.length - 1; i >= 0; i--) {
			const item = this.pendingQueue[i]
			if (computeFileContentKey(item.parentType, item.fileId) === targetKey) {
				this.pendingQueue.splice(i, 1)
			}
		}
	}

	private removePendingByParent(parentType: FileContentParentType, parentId: IdTuple): void {
		for (let i = this.pendingQueue.length - 1; i >= 0; i--) {
			const item = this.pendingQueue[i]
			if (item.parentType === parentType && isSameId(item.parentId, parentId)) {
				this.queuedKeys.delete(computeFileContentKey(item.parentType, item.fileId))
				this.pendingQueue.splice(i, 1)
			}
		}
	}

	private async refreshStats(): Promise<void> {
		const stats = await this.deps.store.getStats()
		this.cachedIndexedCount = stats.indexedCount
		this.cachedSkippedCount = stats.skippedCount
		this.cachedUsedBytes = stats.usedBytes
	}

	private emitState(): void {
		this.deps.onStateUpdate?.(this.getState())
	}

	private async interruptibleSleep(ms: number): Promise<void> {
		const controller = new AbortController()
		this.waitAbortController = controller
		try {
			await this.sleepFn(ms, controller.signal)
		} finally {
			if (this.waitAbortController === controller) {
				this.waitAbortController = null
			}
		}
	}
}
