import o from "@tutao/otest"
import { AeadFacade } from "@tutao/crypto/aead-facade"
import { SymmetricCipherUtils } from "@tutao/crypto/symmetric-cipher-utils"
import { SymmetricKeyDeriver } from "@tutao/crypto/symmetric-key-deriver"
import { Aes, AesCbcFacade, random, SymmetricCipherFacade } from "../../../../../src/platform-kit/crypto"
import { DesktopSqlCipher } from "../../../../../src/applications/common/desktop/db/DesktopSqlCipher"
import { DbFacade } from "../../../../../src/applications/common/api/worker/search/DbFacade"
import { EncryptedDbWrapper } from "../../../../../src/applications/common/api/worker/search/EncryptedDbWrapper"
import { IndexEncryptionUtils } from "../../../../../src/applications/common/api/worker/search/IndexEncryptionUtils"
import { IndexedDbFileContentIndexStore } from "../../../../../src/applications/common/api/worker/search/IndexedDbFileContentIndexStore"
import {
	FileContentTableDefinitions,
	OfflineStorageFileContentIndexStore,
} from "../../../../../src/applications/common/api/worker/search/OfflineStorageFileContentIndexStore"
import { FileContentIndexStore } from "../../../../../src/applications/common/api/worker/search/FileContentIndexStore"
import { FileContentIndexOS, FileContentMetaOS } from "../../../../../src/applications/common/api/worker/search/IndexTables"
import { typedValues } from "../../../../../src/platform-kit/utils"
import { createSearchIndexDbStub, DbStub } from "./DbStub"

const offlineDatabaseTestKey = new Uint8Array([3957386659, 354339016, 3786337319, 3366334248])

function runStoreSuite(
	name: string,
	createStore: (budgetBytes: number, nowProvider: () => number) => Promise<{ store: FileContentIndexStore; dbStub?: DbStub }>,
) {
	o.spec(name, () => {
		o.test("deduplicates by (fileId, version) and replaces tokens on new version", async () => {
			let now = 1000
			const { store } = await createStore(1024 * 1024, () => now)
			const fileId: IdTuple = ["fileList", "file1"]
			const parentId: IdTuple = ["mailList", "mail1"]

			o.check(await store.hasVersion("mail", fileId, "v1")).equals(null)

			await store.putIndexedFile({
				fileId,
				version: "v1",
				parentType: "mail",
				parentId,
				folderId: ["folders", "inbox"],
				fileName: "notes.txt",
				ownerGroup: "group1",
				timestamp: 5000,
				extractedText: "alpha beta invoice",
			})

			o.check(await store.hasVersion("mail", fileId, "v1")).equals("indexed")
			o.check(await store.hasVersion("mail", fileId, "v2")).equals(null)

			const v1Hits = await store.search(["alpha"], { parentType: "mail" })
			o.check(v1Hits.length).equals(1)
			o.check(v1Hits[0].parentId).deepEquals(parentId)
			o.check(v1Hits[0].fileName).equals("notes.txt")

			// Re-index new version v2
			now = 2000
			await store.putIndexedFile({
				fileId,
				version: "v2",
				parentType: "mail",
				parentId,
				folderId: ["folders", "inbox"],
				fileName: "notes.txt",
				ownerGroup: "group1",
				timestamp: 6000,
				extractedText: "gamma delta receipt",
			})

			o.check(await store.hasVersion("mail", fileId, "v1")).equals(null)
			o.check(await store.hasVersion("mail", fileId, "v2")).equals("indexed")
			o.check((await store.search(["alpha"], { parentType: "mail" })).length).equals(0)
			o.check((await store.search(["gamma"], { parentType: "mail" })).length).equals(1)
		})

		o.test("enforces LRU storage budget and refreshes recency on search hits", async () => {
			let now = 100
			// Budget fits roughly 2 small files, not 3
			const { store } = await createStore(1300, () => now)

			await store.putIndexedFile({
				fileId: ["fl", "f1"],
				version: "v1",
				parentType: "drive",
				parentId: ["fl", "f1"],
				folderId: ["folders", "root"],
				fileName: "first.txt",
				ownerGroup: "g1",
				timestamp: 100,
				extractedText: "tokenone " + "filler ".repeat(30),
			})
			now = 200
			await store.putIndexedFile({
				fileId: ["fl", "f2"],
				version: "v1",
				parentType: "drive",
				parentId: ["fl", "f2"],
				folderId: ["folders", "root"],
				fileName: "second.txt",
				ownerGroup: "g1",
				timestamp: 200,
				extractedText: "tokentwo " + "filler ".repeat(30),
			})

			// Access first.txt so it becomes more recently used than second.txt
			now = 300
			const hit1 = await store.search(["tokenone"], { parentType: "drive" })
			o.check(hit1.length).equals(1)

			// Insert third.txt -> forces eviction of second.txt (oldest access)
			now = 400
			await store.putIndexedFile({
				fileId: ["fl", "f3"],
				version: "v1",
				parentType: "drive",
				parentId: ["fl", "f3"],
				folderId: ["folders", "root"],
				fileName: "third.txt",
				ownerGroup: "g1",
				timestamp: 300,
				extractedText: "tokenthree " + "filler ".repeat(30),
			})

			o.check((await store.search(["tokenone"], { parentType: "drive" })).length).equals(1)
			o.check((await store.search(["tokentwo"], { parentType: "drive" })).length).equals(0)
			o.check((await store.search(["tokenthree"], { parentType: "drive" })).length).equals(1)
			const stats = await store.getStats()
			o.check(stats.usedBytes <= stats.budgetBytes).equals(true)
		})

		o.test("supports deleteByFileId, deleteByParentId, deleteByOwnerGroup, clear, and cursors", async () => {
			const { store } = await createStore(1024 * 1024, () => 1000)

			await store.putIndexedFile({
				fileId: ["fl", "att1"],
				version: "v1",
				parentType: "mail",
				parentId: ["ml", "mail1"],
				folderId: null,
				fileName: "a1.txt",
				ownerGroup: "g1",
				timestamp: 1000,
				extractedText: "quarterly budget report",
			})
			await store.putIndexedFile({
				fileId: ["fl", "att2"],
				version: "v1",
				parentType: "mail",
				parentId: ["ml", "mail1"],
				folderId: null,
				fileName: "a2.txt",
				ownerGroup: "g1",
				timestamp: 1000,
				extractedText: "quarterly forecast",
			})
			await store.putIndexedFile({
				fileId: ["fl", "drive1"],
				version: "v1",
				parentType: "drive",
				parentId: ["fl", "drive1"],
				folderId: ["folders", "root"],
				fileName: "spec.md",
				ownerGroup: "g2",
				timestamp: 2000,
				extractedText: "architecture specification",
			})

			await store.setCursor("drive_cursor", { lastElementId: "drive1", done: false })
			o.check(await store.getCursor<{ lastElementId: string; done: boolean }>("drive_cursor")).deepEquals({
				lastElementId: "drive1",
				done: false,
			})

			// Delete single attachment
			await store.deleteByFileId("mail", ["fl", "att1"])
			o.check((await store.search(["budget"], { parentType: "mail" })).length).equals(0)
			o.check((await store.search(["forecast"], { parentType: "mail" })).length).equals(1)

			// Delete parent mail removes remaining attachment
			await store.deleteByParentId("mail", ["ml", "mail1"])
			o.check((await store.search(["forecast"], { parentType: "mail" })).length).equals(0)

			// Delete by ownerGroup removes drive file
			await store.deleteByOwnerGroup("g2")
			o.check((await store.search(["architecture"], { parentType: "drive" })).length).equals(0)

			// Mark skipped and clear
			await store.markSkipped({
				fileId: ["fl", "bad"],
				version: "v1",
				parentType: "mail",
				parentId: ["ml", "mail2"],
				folderId: null,
				fileName: "bad.txt",
				ownerGroup: "g1",
				timestamp: 3000,
			})
			o.check(await store.hasVersion("mail", ["fl", "bad"], "v1")).equals("skipped")

			await store.clear()
			o.check(await store.hasVersion("mail", ["fl", "bad"], "v1")).equals(null)
			o.check(await store.getCursor("drive_cursor")).equals(null)
			o.check((await store.getStats()).indexedCount).equals(0)
		})
	})
}

o.spec("FileContentIndexStore", () => {
	runStoreSuite("IndexedDbFileContentIndexStore", async (budgetBytes, nowProvider) => {
		const symmetricCipherUtils = new SymmetricCipherUtils(random)
		const aes = new Aes(
			new SymmetricCipherFacade(new AesCbcFacade(), new AeadFacade(symmetricCipherUtils), new SymmetricKeyDeriver(), symmetricCipherUtils),
		)
		const indexEncryptionUtils = new IndexEncryptionUtils(aes)
		const dbStub = createSearchIndexDbStub()
		const dbWrapper = new EncryptedDbWrapper(dbStub as Partial<DbFacade> as DbFacade)
		dbWrapper.init({
			key: symmetricCipherUtils.aes256RandomKey(),
			initializationVector: symmetricCipherUtils.generateInitializationVector(),
		})
		const store = new IndexedDbFileContentIndexStore(dbWrapper, aes, indexEncryptionUtils, budgetBytes, nowProvider)
		return { store, dbStub }
	})

	runStoreSuite("OfflineStorageFileContentIndexStore", async (budgetBytes, nowProvider) => {
		const sqlCipherFacade = new DesktopSqlCipher(":memory:", false)
		await sqlCipherFacade.openDb("testUser", offlineDatabaseTestKey)
		for (const { definition } of typedValues(FileContentTableDefinitions)) {
			await sqlCipherFacade.run(definition, [])
		}
		const store = new OfflineStorageFileContentIndexStore(sqlCipherFacade, budgetBytes, nowProvider)
		return { store }
	})

	o.test("IndexedDb store encrypts keys and payloads in IndexedDB", async () => {
		const symmetricCipherUtils = new SymmetricCipherUtils(random)
		const aes = new Aes(
			new SymmetricCipherFacade(new AesCbcFacade(), new AeadFacade(symmetricCipherUtils), new SymmetricKeyDeriver(), symmetricCipherUtils),
		)
		const indexEncryptionUtils = new IndexEncryptionUtils(aes)
		const dbStub = createSearchIndexDbStub()
		const dbWrapper = new EncryptedDbWrapper(dbStub as Partial<DbFacade> as DbFacade)
		dbWrapper.init({
			key: symmetricCipherUtils.aes256RandomKey(),
			initializationVector: symmetricCipherUtils.generateInitializationVector(),
		})
		const store = new IndexedDbFileContentIndexStore(dbWrapper, aes, indexEncryptionUtils, 1024 * 1024)

		await store.putIndexedFile({
			fileId: ["fl", "secretId"],
			version: "v1",
			parentType: "mail",
			parentId: ["ml", "mailSecret"],
			folderId: null,
			fileName: "secret-plan.txt",
			ownerGroup: "g1",
			timestamp: 1000,
			extractedText: "topsecretkeyword",
		})

		const metaEntries = Object.entries(dbStub.getObjectStore(FileContentMetaOS).content)
		const indexEntries = Object.entries(dbStub.getObjectStore(FileContentIndexOS).content)
		o.check(metaEntries.length).equals(1)
		o.check(indexEntries.length).equals(1)

		const serializedAll = JSON.stringify({ metaEntries, indexEntries })
		o.check(serializedAll.includes("topsecretkeyword")).equals(false)
		o.check(serializedAll.includes("secret-plan.txt")).equals(false)
		o.check(serializedAll.includes("mailSecret")).equals(false)
	})
})
