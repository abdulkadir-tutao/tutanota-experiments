/* generated file, don't edit. */

import { McpServerStatus } from "../types/McpServerStatus"
import { McpToolInvocationLog } from "../types/McpToolInvocationLog"
/**
 * Desktop control interface for managing the local MCP server and reading metadata logs.
 */
export interface McpServerFacade {
	/**
	 * Get current MCP server status.
	 */
	getStatus(): Promise<McpServerStatus>

	/**
	 * Enable or disable the local MCP server and persist preference.
	 */
	setEnabled(enabled: boolean): Promise<McpServerStatus>

	/**
	 * Retrieve or initialize the Bearer token for authenticating local MCP clients.
	 */
	getToken(): Promise<string>

	/**
	 * Rotate the Bearer token and persist the new encrypted token.
	 */
	regenerateToken(): Promise<string>

	/**
	 * Return the recent in-memory ring buffer of MCP tool invocation metadata.
	 */
	getInvocationLogs(): Promise<ReadonlyArray<McpToolInvocationLog>>
}
