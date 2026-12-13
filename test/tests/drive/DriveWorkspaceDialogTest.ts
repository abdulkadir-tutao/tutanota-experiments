import o from "@tutao/otest"
import { object } from "testdouble"
import stream from "mithril/stream"
import { DriveWorkspaceDialog, DriveWorkspaceDialogConfig } from "../../../src/applications/drive-app/drive/editor/DriveWorkspaceDialog"
import { DriveWorkspaceIO } from "../../../src/applications/drive-app/drive/editor/DriveWorkspaceIO"
import { ThemeController } from "../../../src/ui/ThemeController"

o.spec("DriveWorkspaceDialog", function () {
	function makeConfig(): DriveWorkspaceDialogConfig {
		const themeController = {
			observableThemeId: stream("light"),
		} as unknown as ThemeController

		return {
			route: {
				kind: "plaintext",
				editable: true,
				mimeType: "text/plain",
				extension: ".txt",
				badgeLabel: "TXT",
			},
			fileName: "notes.txt",
			mimeType: "text/plain",
			parentFolderId: ["list", "el"],
			existingFile: null,
			isNewFile: false,
			initialBytes: new Uint8Array(0),
			io: object() as DriveWorkspaceIO,
			themeController,
		}
	}

	o.test("closes immediately without confirm prompt when clean", async function () {
		let confirmCalls = 0
		let closeCalls = 0
		let disposed = false
		const revoked: string[] = []

		const dialog = new DriveWorkspaceDialog(makeConfig(), {
			confirmDiscard: async () => {
				confirmCalls++
				return true
			},
			closeModal: () => {
				closeCalls++
			},
			revokeObjectUrl: (url) => {
				revoked.push(url)
			},
		})

		dialog.registerBlobUrlForTest("blob:test-1")
		dialog.registerHandleForTest({
			serialize: async () => new Uint8Array(0),
			dispose: () => {
				disposed = true
			},
		})

		const closed = await dialog.requestClose()
		o.check(closed).equals(true)
		o.check(confirmCalls).equals(0)
		o.check(closeCalls).equals(1)
		o.check(disposed).equals(true)
		o.check(revoked).deepEquals(["blob:test-1"])
	})

	o.test("prompts confirm when dirty and aborts close if user cancels", async function () {
		let confirmCalls = 0
		let closeCalls = 0
		let disposed = false

		const dialog = new DriveWorkspaceDialog(makeConfig(), {
			confirmDiscard: async () => {
				confirmCalls++
				return false
			},
			closeModal: () => {
				closeCalls++
			},
		})

		dialog.setDirtyForTest(true)
		dialog.registerHandleForTest({
			serialize: async () => new Uint8Array(0),
			dispose: () => {
				disposed = true
			},
		})

		const closed = await dialog.requestClose()
		o.check(closed).equals(false)
		o.check(confirmCalls).equals(1)
		o.check(closeCalls).equals(0)
		o.check(disposed).equals(false)
	})

	o.test("cleanup errors in dispose and revokeObjectURL never block closing", async function () {
		let closeCalls = 0
		const revoked: string[] = []

		const dialog = new DriveWorkspaceDialog(makeConfig(), {
			confirmDiscard: async () => true,
			closeModal: () => {
				closeCalls++
			},
			revokeObjectUrl: (url) => {
				revoked.push(url)
				throw new Error("revoke boom")
			},
		})

		dialog.setDirtyForTest(true)
		dialog.registerBlobUrlForTest("blob:a")
		dialog.registerBlobUrlForTest("blob:b")
		dialog.registerHandleForTest({
			serialize: async () => new Uint8Array(0),
			dispose: () => {
				throw new Error("dispose boom")
			},
		})

		const closed = await dialog.requestClose()
		o.check(closed).equals(true)
		o.check(closeCalls).equals(1)
		o.check(revoked).deepEquals(["blob:a", "blob:b"])
	})
})
