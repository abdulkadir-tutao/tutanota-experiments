import o from "@tutao/otest"
import m from "mithril"
import { DriveFileTypeRef } from "@tutao/entities/drive"
import { func, matchers, object, verify, when } from "testdouble"
import { createDataFile } from "../../../src/applications/common/api/worker/utils/DataFile"
import { MAX_EDITABLE_TEXT_BYTES, resolveDriveEditor } from "../../../src/applications/drive-app/drive/workspace/DriveEditorRegistry"
import { DriveNativePreview } from "../../../src/applications/drive-app/drive/workspace/DriveNativePreviews"
import { DriveWorkspaceDialog } from "../../../src/applications/drive-app/drive/workspace/DriveWorkspaceDialog"
import type { DriveWorkspaceFileIO } from "../../../src/applications/drive-app/drive/workspace/DriveWorkspaceIO"
import { modal, ModalComponent } from "../../../src/ui/base/Modal"
import { DriveZetaOfficeEditor, isSharedArrayBufferSupported } from "../../../src/applications/drive-app/drive/workspace/DriveZetaOfficeEditor"
import { createTestEntity } from "../TestUtils"

o.spec("DriveWorkspaceDialog & Previews", function () {
	o.test("detects SharedArrayBuffer support and renders graceful fallback when unavailable", function () {
		const originalSab = globalThis.SharedArrayBuffer
		try {
			;(globalThis as Record<string, unknown>).SharedArrayBuffer = undefined
			o.check(isSharedArrayBufferSupported()).equals(false)

			const container = document.createElement("div")
			m.render(
				container,
				m(DriveZetaOfficeEditor, {
					fileName: "report.docx",
					data: new Uint8Array([1, 2, 3]),
					onDirtyChange: () => {},
					onRequestSave: () => {},
					onRequestClose: () => {},
					onDownload: () => {},
					onError: () => {},
					onRegisterHandle: () => {},
				}),
			)
			o.check(container.querySelector('[data-testid="zetaoffice-sab-fallback"]') != null).equals(true)
			o.check(container.querySelector("iframe") == null).equals(true)
		} finally {
			;(globalThis as Record<string, unknown>).SharedArrayBuffer = originalSab
		}
	})

	o.test("plain-text preview HTML-escapes XSS payloads and enforces 2 MB editable cap", function () {
		const xssPayload = `<script>window.__xss=1</script><img src=x onerror=alert(1)>`
		const bytes = new TextEncoder().encode(xssPayload)
		const descriptor = resolveDriveEditor("text/plain", "note.txt")!

		const container = document.createElement("div")
		m.render(
			container,
			m(DriveNativePreview, {
				descriptor,
				fileName: "note.txt",
				data: bytes,
				initialEditMode: false,
				onDirtyChange: () => {},
				onError: () => {},
				onRegisterHandle: () => {},
				onDownload: () => {},
			}),
		)

		const pre = container.querySelector('[data-testid="drive-text-preview"]')
		o.check(pre != null).equals(true)
		o.check(pre!.textContent).equals(xssPayload)
		o.check(pre!.querySelector("script")).equals(null)
		o.check(pre!.querySelector("img")).equals(null)

		// Oversized > 2 MB text cannot enter edit mode
		const oversized = new Uint8Array(MAX_EDITABLE_TEXT_BYTES + 1)
		const oversizedContainer = document.createElement("div")
		m.render(
			oversizedContainer,
			m(DriveNativePreview, {
				descriptor,
				fileName: "huge.log",
				data: oversized,
				initialEditMode: true,
				onDirtyChange: () => {},
				onError: () => {},
				onRegisterHandle: () => {},
				onDownload: () => {},
			}),
		)
		o.check(oversizedContainer.querySelector('[data-testid="drive-text-editor"]')).equals(null)
		o.check(oversizedContainer.textContent!.includes("2 MB")).equals(true)
	})

	o.test("clean requestClose closes immediately without confirmation; dirty prompts and respects cancel/confirm", async function () {
		const io: DriveWorkspaceFileIO = object()
		const modalHost: Pick<typeof modal, "display" | "remove"> = {
			display: func() as (component: ModalComponent, needsBg?: boolean) => void,
			remove: func() as (component: ModalComponent) => void,
		}
		const file = createTestEntity(DriveFileTypeRef, { _id: ["l", "1"], name: "hello.txt", mimeType: "text/plain", folder: ["f", "1"] })
		when(io.loadDriveFile(file)).thenResolve(createDataFile("hello.txt", "text/plain", new TextEncoder().encode("hi")))

		const confirmClean = func() as () => Promise<boolean>
		let officeLoaderCalled = false
		const cleanDialog = new DriveWorkspaceDialog({
			io,
			source: { mode: "existing", file, descriptor: resolveDriveEditor("text/plain", "hello.txt")! },
			confirmDiscard: confirmClean,
			modalHost,
			notifyToast: () => {},
			loadOfficeEditorComponent: async () => {
				officeLoaderCalled = true
				return DriveZetaOfficeEditor
			},
		})
		await cleanDialog.initialize()
		o.check(officeLoaderCalled).equals(false)

		await cleanDialog.requestClose()
		verify(confirmClean(), { times: 0 })
		verify(modalHost.remove(cleanDialog), { times: 1 })

		// New unsaved file is dirty: cancel keeps open, confirm closes
		const modalHost2: Pick<typeof modal, "display" | "remove"> = {
			display: func() as (component: ModalComponent, needsBg?: boolean) => void,
			remove: func() as (component: ModalComponent) => void,
		}
		const confirmDirty = func() as () => Promise<boolean>
		when(confirmDirty()).thenResolve(false, true)
		const dirtyDialog = new DriveWorkspaceDialog({
			io,
			source: {
				mode: "new",
				dataFile: createDataFile("Untitled.txt", "text/plain", new Uint8Array(0)),
				parentFolderId: ["f", "1"],
				descriptor: resolveDriveEditor("text/plain", "Untitled.txt")!,
			},
			confirmDiscard: confirmDirty,
			modalHost: modalHost2,
			notifyToast: () => {},
		})
		await dirtyDialog.initialize()

		await dirtyDialog.requestClose()
		verify(modalHost2.remove(dirtyDialog), { times: 0 })

		await dirtyDialog.requestClose()
		verify(modalHost2.remove(dirtyDialog), { times: 1 })
	})

	o.test("try/finally ensures modal closes even when editor dispose throws, and error boundary shows Download fallback", async function () {
		const io: DriveWorkspaceFileIO = object()
		const modalHost: Pick<typeof modal, "display" | "remove"> = {
			display: func() as (component: ModalComponent, needsBg?: boolean) => void,
			remove: func() as (component: ModalComponent) => void,
		}
		const file = createTestEntity(DriveFileTypeRef, { _id: ["l", "2"], name: "broken.txt", mimeType: "text/plain", folder: ["f", "1"] })
		when(io.loadDriveFile(file)).thenReject(new Error("Decryption failed"))

		const errorDialog = new DriveWorkspaceDialog({
			io,
			source: { mode: "existing", file, descriptor: resolveDriveEditor("text/plain", "broken.txt")! },
			confirmDiscard: async () => true,
			modalHost,
			notifyToast: () => {},
		})
		await errorDialog.initialize()

		const container = document.createElement("div")
		m.render(container, errorDialog.view({} as any))
		o.check(container.querySelector('[data-testid="drive-workspace-error"]') != null).equals(true)
		o.check(container.textContent!.includes("Decryption failed")).equals(true)

		// Verify dispose error cannot block closing
		;(errorDialog as any).activeEditorHandle = {
			exportBytes: async () => new Uint8Array(0),
			dispose: async () => {
				throw new Error("worker crashed during cleanup")
			},
		}
		await errorDialog.requestClose()
		verify(modalHost.remove(errorDialog), { times: 1 })
	})
})
