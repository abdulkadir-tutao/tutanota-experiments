import o from "@tutao/otest"
import { DriveSearchModel } from "../../../src/applications/drive-app/search/model/DriveSearchModel"
import { EntityClient } from "../../../src/platform-kit/network/EntityClient"
import { clientInitializedTypeModelResolver, createTestEntity, EventControllerMock } from "../TestUtils"
import { EntityRestClientMock } from "../api/worker/rest/EntityRestClientMock"
import {
	DriveFile,
	DriveFileBagTypeRef,
	DriveFileTypeRef,
	DriveFolder,
	DriveFolderBagTypeRef,
	DriveFolderTypeRef,
	DriveGroupRootTypeRef,
} from "@tutao/entities/drive"

import { SearchCategoryType } from "../../../src/applications/common/api/worker/search/SearchTypes"
import { SearchQuery } from "../../../src/applications/common/search/SearchUtils"
import { elementIdToId, getElementId, idToElementId, OperationType } from "../../../src/platform-kit/meta"
import { noPatchesAndInstance } from "../api/worker/EventBusClientTest"
import { FileContentIndexFacade } from "../../../src/applications/common/api/worker/search/FileContentIndexFacade"
import { object, when } from "testdouble"

o.spec("DriveSearchModel", function () {
	o.spec("Entity updates", function () {
		let searchModel: DriveSearchModel
		let eventController: EventControllerMock
		let entityRestClientMock: EntityRestClientMock
		let entityClient: EntityClient
		o.beforeEach(function () {
			eventController = new EventControllerMock()
			entityRestClientMock = new EntityRestClientMock()
			entityClient = new EntityClient(entityRestClientMock, clientInitializedTypeModelResolver())
			searchModel = new DriveSearchModel(eventController, entityClient)
		})
		o("when file is deleted it is removed from the result", async function () {
			const fileListId = "listId"
			const file1: DriveFile = createTestEntity(DriveFileTypeRef, { name: "file1", _id: [fileListId, "file1"] })
			const file2: DriveFile = createTestEntity(DriveFileTypeRef, { name: "file2", _id: [fileListId, "file2"] })
			const file3: DriveFile = createTestEntity(DriveFileTypeRef, { name: "file3", _id: [fileListId, "file3"] })
			const file4: DriveFile = createTestEntity(DriveFileTypeRef, { name: "file4", _id: [fileListId, "file4"] })
			const folderListId = "folderlistId"
			const folder1: DriveFolder = createTestEntity(DriveFolderTypeRef, { name: "f1", _id: [folderListId, "f1"] })
			const folder2: DriveFolder = createTestEntity(DriveFolderTypeRef, { name: "f2", _id: [folderListId, "f2"] })
			const folder3: DriveFolder = createTestEntity(DriveFolderTypeRef, { name: "f3", _id: [folderListId, "f3"] })
			const folder4: DriveFolder = createTestEntity(DriveFolderTypeRef, { name: "f4", _id: [folderListId, "f4"] })
			const groupRoot = createTestEntity(DriveGroupRootTypeRef, {
				_id: idToElementId("123"),
				fileBags: [createTestEntity(DriveFileBagTypeRef, { files: fileListId })],
				folderBags: [createTestEntity(DriveFolderBagTypeRef, { folders: folderListId })],
			})
			entityRestClientMock.addElementInstances(groupRoot)
			entityRestClientMock.addListInstances(file1, file2, file3, file4, folder3, folder1, folder2, folder4)
			const searchQuery: SearchQuery = {
				query: "file1",
				maxResults: null,
				restriction: {
					type: SearchCategoryType.drive,
					start: null,
					end: null,
					field: null,
					attributeIds: null,
					eventSeries: null,
					folderIds: [],
				},
			}

			let searchResult = await searchModel.searchDrive(searchQuery, elementIdToId(groupRoot._id), () => 0)
			o.check(searchResult.items).deepEquals([{ file: file1, type: "file", parentFolder: null }])

			await eventController.onEntityUpdateReceived(
				[
					{
						typeRef: DriveFileTypeRef,
						operation: OperationType.DELETE,
						instanceListId: fileListId,
						instanceId: getElementId(file1),
						...noPatchesAndInstance,
					},
				],
				"fileGroupId",
				true,
			)
			o.check(searchResult.items).deepEquals([])
		})
		o("when file name is updated and its new name is not included in the query, it is removed from the search result", async function () {
			const fileListId = "listId"
			let file1: DriveFile = createTestEntity(DriveFileTypeRef, { name: "file1", _id: [fileListId, "file1"] })
			const file2: DriveFile = createTestEntity(DriveFileTypeRef, { name: "file2", _id: [fileListId, "file2"] })
			const file3: DriveFile = createTestEntity(DriveFileTypeRef, { name: "file3", _id: [fileListId, "file3"] })
			const file4: DriveFile = createTestEntity(DriveFileTypeRef, { name: "file4", _id: [fileListId, "file4"] })
			const folderListId = "folderlistId"
			const folder1: DriveFolder = createTestEntity(DriveFolderTypeRef, { name: "f1", _id: [folderListId, "f1"] })
			const folder2: DriveFolder = createTestEntity(DriveFolderTypeRef, { name: "f2", _id: [folderListId, "f2"] })
			const folder3: DriveFolder = createTestEntity(DriveFolderTypeRef, { name: "f3", _id: [folderListId, "f3"] })
			const folder4: DriveFolder = createTestEntity(DriveFolderTypeRef, { name: "f4", _id: [folderListId, "f4"] })
			const groupRoot = createTestEntity(DriveGroupRootTypeRef, {
				_id: idToElementId("123"),
				fileBags: [createTestEntity(DriveFileBagTypeRef, { files: fileListId })],
				folderBags: [createTestEntity(DriveFolderBagTypeRef, { folders: folderListId })],
			})
			entityRestClientMock.addElementInstances(groupRoot)
			entityRestClientMock.addListInstances(file1, file2, file3, file4, folder3, folder1, folder2, folder4)
			const searchQuery: SearchQuery = {
				query: "file1",
				maxResults: null,
				restriction: {
					type: SearchCategoryType.drive,
					start: null,
					end: null,
					field: null,
					attributeIds: null,
					eventSeries: null,
					folderIds: [],
				},
			}

			let searchResult = await searchModel.searchDrive(searchQuery, elementIdToId(groupRoot._id), () => 0)
			o.check(searchResult.items).deepEquals([{ type: "file", file: file1, parentFolder: null }])
			file1.name = "updated"
			await eventController.onEntityUpdateReceived(
				[
					{
						typeRef: DriveFileTypeRef,
						operation: OperationType.UPDATE,
						instanceListId: fileListId,
						instanceId: getElementId(file1),
						...noPatchesAndInstance,
					},
				],
				"fileGroupId",
				true,
			)
			o.check(searchResult.items).deepEquals([])
		})
	})

	o.spec("File content search", function () {
		o("matches DriveFile by indexed file content and respects fileContentScope", async function () {
			const eventController = new EventControllerMock()
			const entityRestClientMock = new EntityRestClientMock()
			const entityClient = new EntityClient(entityRestClientMock, clientInitializedTypeModelResolver())
			const fileContentIndexFacade: FileContentIndexFacade = object()
			const searchModel = new DriveSearchModel(eventController, entityClient, fileContentIndexFacade)

			const fileListId = "listId"
			const nameMatchFile: DriveFile = createTestEntity(DriveFileTypeRef, {
				name: "alpha-notes.txt",
				_id: [fileListId, "fileA"],
				createdDate: new Date(1000),
			})
			const contentMatchFile: DriveFile = createTestEntity(DriveFileTypeRef, {
				name: "document.md",
				_id: [fileListId, "fileB"],
				createdDate: new Date(2000),
			})
			const groupRoot = createTestEntity(DriveGroupRootTypeRef, {
				_id: idToElementId("123"),
				fileBags: [createTestEntity(DriveFileBagTypeRef, { files: fileListId })],
				folderBags: [],
			})
			entityRestClientMock.addElementInstances(groupRoot)
			entityRestClientMock.addListInstances(nameMatchFile, contentMatchFile)

			when(fileContentIndexFacade.searchDriveContent("alpha", { startTimestamp: null, endTimestamp: null })).thenResolve([
				{
					fileId: contentMatchFile._id,
					parentType: "drive",
					parentId: contentMatchFile._id,
					folderId: null,
					fileName: contentMatchFile.name,
					timestamp: 2000,
				},
			])

			// Include (default): returns both filename match and content match
			const includeResult = await searchModel.searchDrive(
				{
					query: "alpha",
					maxResults: null,
					restriction: {
						type: SearchCategoryType.drive,
						start: null,
						end: null,
						field: null,
						attributeIds: null,
						eventSeries: null,
						folderIds: [],
					},
				},
				elementIdToId(groupRoot._id),
				() => 0,
			)
			o.check(includeResult.items.map((i) => i.type === "file" && i.file._id)).deepEquals([nameMatchFile._id, contentMatchFile._id])
			o.check(includeResult.searchResult.matchedAttachmentNames).deepEquals({ fileB: ["document.md"] })

			// Only file content: skips filename match, returns only content match
			const onlyResult = await searchModel.searchDrive(
				{
					query: "alpha",
					maxResults: null,
					restriction: {
						type: SearchCategoryType.drive,
						start: null,
						end: null,
						field: null,
						attributeIds: null,
						eventSeries: null,
						folderIds: [],
						fileContentScope: "only",
					},
				},
				elementIdToId(groupRoot._id),
				() => 0,
			)
			o.check(onlyResult.items.map((i) => i.type === "file" && i.file._id)).deepEquals([contentMatchFile._id])

			// Exclude file content: returns only filename match
			const excludeResult = await searchModel.searchDrive(
				{
					query: "alpha",
					maxResults: null,
					restriction: {
						type: SearchCategoryType.drive,
						start: null,
						end: null,
						field: null,
						attributeIds: null,
						eventSeries: null,
						folderIds: [],
						fileContentScope: "exclude",
					},
				},
				elementIdToId(groupRoot._id),
				() => 0,
			)
			o.check(excludeResult.items.map((i) => i.type === "file" && i.file._id)).deepEquals([nameMatchFile._id])
		})
	})
})
