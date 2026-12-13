import { ZetaHelperThread } from "./zetaHelper.js"

const zHT = new ZetaHelperThread()
let xModel = null
let xModifiable = null
let modifyListener = null

function detachModifyListener() {
	if (xModifiable && modifyListener) {
		try {
			xModifiable.removeModifyListener(modifyListener)
		} catch {
			// ignore listener removal failures during teardown
		}
	}
	xModifiable = null
	modifyListener = null
}

function closeCurrentModel() {
	detachModifyListener()
	if (xModel) {
		try {
			xModel.close(true)
		} catch {
			try {
				xModel.dispose()
			} catch {
				// ignore close/dispose failures
			}
		}
		xModel = null
	}
}

function attachModifyListener(model) {
	detachModifyListener()
	try {
		const queried = typeof model.queryInterface === "function" ? model.queryInterface(zHT.zetajs.type.interface(zHT.css.util.XModifiable)) : null
		xModifiable = queried || (typeof model.addModifyListener === "function" ? model : null)
		if (xModifiable && typeof xModifiable.addModifyListener === "function") {
			modifyListener = zHT.zetajs.unoObject([zHT.css.util.XModifyListener], {
				modified() {
					zHT.thrPort.postMessage({ cmd: "dirty", dirty: true })
				},
				disposing() {},
			})
			xModifiable.addModifyListener(modifyListener)
		}
	} catch {
		// some formats or states may not expose XModifiable
	}
}

zHT.thrPort.onmessage = (event) => {
	const msg = event.data
	if (!msg || typeof msg !== "object") return

	try {
		switch (msg.cmd) {
			case "open": {
				closeCurrentModel()
				const fileUrl = `file://${msg.vfsPath}`
				xModel = zHT.desktop.loadComponentFromURL(fileUrl, "_default", 0, [])
				if (!xModel) {
					throw new Error(`Unable to open document: ${msg.fileName || msg.vfsPath}`)
				}
				attachModifyListener(xModel)
				zHT.thrPort.postMessage({ cmd: "opened" })
				break
			}
			case "save": {
				if (!xModel) {
					throw new Error("No open document to save.")
				}
				const queriedStorable =
					typeof xModel.queryInterface === "function" ? xModel.queryInterface(zHT.zetajs.type.interface(zHT.css.frame.XStorable)) : null
				const xStorable = queriedStorable || (typeof xModel.storeToURL === "function" ? xModel : null)
				if (!xStorable || typeof xStorable.storeToURL !== "function") {
					throw new Error("Document does not support saving.")
				}
				if (typeof xStorable.hasLocation === "function" && xStorable.hasLocation() && !xStorable.isReadonly()) {
					xStorable.store()
				} else {
					xStorable.storeToURL(`file://${msg.vfsPath}`, [])
				}
				try {
					if (xModifiable && typeof xModifiable.setModified === "function") {
						xModifiable.setModified(false)
					} else if (typeof xModel.setModified === "function") {
						xModel.setModified(false)
					}
				} catch {
					// ignore setModified failures
				}
				zHT.thrPort.postMessage({ cmd: "dirty", dirty: false })
				zHT.thrPort.postMessage({ cmd: "saved" })
				break
			}
			case "dispose": {
				closeCurrentModel()
				zHT.thrPort.postMessage({ cmd: "disposed" })
				break
			}
		}
	} catch (err) {
		zHT.thrPort.postMessage({
			cmd: "error",
			code: "UNO_ERROR",
			message: err instanceof Error ? err.message : String(err),
		})
	}
}

zHT.thrPort.postMessage({ cmd: "worker-ready" })
