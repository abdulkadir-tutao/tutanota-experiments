import path from "node:path"
import { defineConfig } from "vite"
import solidPlugin from "vite-plugin-solid"

export default defineConfig({
	plugins: [solidPlugin()],
	resolve: {
		alias: {
			"@tuta/bridge": path.resolve(__dirname, "../bridge/src/index.ts"),
		},
	},
	server: {
		port: 5173,
		strictPort: true,
		fs: {
			allow: [path.resolve(__dirname, "../..")],
		},
	},
	worker: {
		format: "es",
	},
	build: {
		target: "es2022",
		outDir: "dist",
		emptyOutDir: true,
	},
})
