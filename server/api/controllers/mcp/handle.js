/*!
 * Copyright (c) 2024 PLANKA Software GmbH
 * Licensed under the Fair Use License: https://github.com/plankanban/planka/blob/master/LICENSE.md
 */

/**
 * @swagger
 * /mcp:
 *   post:
 *     summary: Model Context Protocol (MCP) JSON-RPC endpoint
 *     description: Handles stateless Streamable HTTP MCP JSON-RPC 2.0 requests for AI agents and LLM clients. Disabled by default; enable with `MCP_ENABLED=true`.
 *     tags:
 *       - MCP
 *     operationId: handleMcpRequest
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - jsonrpc
 *               - method
 *             properties:
 *               jsonrpc:
 *                 type: string
 *                 example: "2.0"
 *               id:
 *                 oneOf:
 *                   - type: string
 *                   - type: number
 *                 example: 1
 *               method:
 *                 type: string
 *                 example: tools/list
 *               params:
 *                 type: object
 *     responses:
 *       200:
 *         description: JSON-RPC 2.0 response
 *       202:
 *         description: JSON-RPC 2.0 notification accepted
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       404:
 *         description: MCP endpoint is disabled
 */

const { handleMcpPayload } = require('../../../utils/mcp');

module.exports = {
  async fn() {
    if (!sails.config.custom.mcpEnabled) {
      return this.res.notFound();
    }

    const { statusCode, body } = await handleMcpPayload(this.req.body, {
      currentUser: this.req.currentUser,
      request: this.req,
      serverVersion: sails.config.custom.version,
      logger: sails.log,
    });

    if (statusCode === 202) {
      return this.res.status(202).end();
    }

    return this.res.status(statusCode).json(body);
  },
};
