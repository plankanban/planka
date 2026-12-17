/*!
 * Copyright (c) 2024 PLANKA Software GmbH
 * Licensed under the Fair Use License: https://github.com/plankanban/planka/blob/master/LICENSE.md
 */

module.exports = {
  async fn() {
    if (!sails.config.custom.mcpEnabled) {
      return this.res.notFound();
    }

    this.res.set('Allow', 'POST');

    return this.res.status(405).json({
      code: 'E_METHOD_NOT_ALLOWED',
      message:
        'This MCP endpoint operates in stateless Streamable HTTP mode. Send JSON-RPC 2.0 requests via POST /api/mcp.',
    });
  },
};
