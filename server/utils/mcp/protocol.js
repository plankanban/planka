/*!
 * Copyright (c) 2024 PLANKA Software GmbH
 * Licensed under the Fair Use License: https://github.com/plankanban/planka/blob/master/LICENSE.md
 */

const { McpToolError } = require('./validators');

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];
const DEFAULT_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

const JSON_RPC_ERRORS = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
};

const SERVER_INSTRUCTIONS = [
  'PLANKA Kanban MCP server.',
  'Start by calling list_projects to discover accessible projects and board IDs,',
  'then call get_board or search_cards to inspect lists, cards, labels, and members.',
  'Write tools enforce the authenticated user permissions and broadcast real-time updates.',
].join(' ');

const buildResultResponse = (id, result) => ({
  jsonrpc: '2.0',
  id,
  result,
});

const buildErrorResponse = (id, code, message, data) => {
  const error = { code, message };
  if (data !== undefined) {
    error.data = data;
  }

  return {
    jsonrpc: '2.0',
    id: id === undefined ? null : id,
    error,
  };
};

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const negotiateProtocolVersion = (requestedVersion) => {
  if (
    typeof requestedVersion === 'string' &&
    SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
  ) {
    return requestedVersion;
  }

  return DEFAULT_PROTOCOL_VERSION;
};

const createMcpDispatcher = ({ tools, resources, resourceTemplates, readResource }) => {
  const toolsByName = new Map(tools.map((tool) => [tool.name, tool]));

  const publicTools = tools.map(({ name, description, inputSchema, annotations }) => ({
    name,
    description,
    inputSchema,
    ...(annotations ? { annotations } : {}),
  }));

  const handleSingleMessage = async (message, context) => {
    if (
      !isPlainObject(message) ||
      message.jsonrpc !== '2.0' ||
      typeof message.method !== 'string'
    ) {
      return buildErrorResponse(
        isPlainObject(message) ? message.id : null,
        JSON_RPC_ERRORS.INVALID_REQUEST,
        'Invalid JSON-RPC 2.0 request',
      );
    }

    const { id, method, params } = message;
    const isNotification = id === undefined;

    if (params !== undefined && !isPlainObject(params)) {
      if (isNotification) {
        return null;
      }
      return buildErrorResponse(id, JSON_RPC_ERRORS.INVALID_PARAMS, 'params must be an object');
    }

    const safeParams = params || {};

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return null;
    }

    if (isNotification) {
      return null;
    }

    try {
      switch (method) {
        case 'initialize': {
          const protocolVersion = negotiateProtocolVersion(safeParams.protocolVersion);

          return buildResultResponse(id, {
            protocolVersion,
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
            },
            serverInfo: {
              name: 'planka',
              version: context.serverVersion || '0.0.0',
            },
            instructions: SERVER_INSTRUCTIONS,
          });
        }

        case 'ping':
          return buildResultResponse(id, {});

        case 'tools/list':
          return buildResultResponse(id, {
            tools: publicTools,
          });

        case 'tools/call': {
          const { name, arguments: toolArguments } = safeParams;

          if (typeof name !== 'string' || name.length === 0) {
            return buildErrorResponse(
              id,
              JSON_RPC_ERRORS.INVALID_PARAMS,
              'Tool name must be a non-empty string',
            );
          }

          const tool = toolsByName.get(name);
          if (!tool) {
            return buildErrorResponse(id, JSON_RPC_ERRORS.INVALID_PARAMS, `Unknown tool: ${name}`);
          }

          try {
            const data = await tool.handler(toolArguments || {}, context);

            return buildResultResponse(id, {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(data, null, 2),
                },
              ],
              structuredContent: data,
            });
          } catch (error) {
            if (error instanceof McpToolError) {
              return buildResultResponse(id, {
                content: [
                  {
                    type: 'text',
                    text: error.message,
                  },
                ],
                isError: true,
              });
            }

            throw error;
          }
        }

        case 'resources/list':
          return buildResultResponse(id, {
            resources,
          });

        case 'resources/templates/list':
          return buildResultResponse(id, {
            resourceTemplates,
          });

        case 'resources/read': {
          const { uri } = safeParams;

          if (typeof uri !== 'string' || uri.length === 0) {
            return buildErrorResponse(
              id,
              JSON_RPC_ERRORS.INVALID_PARAMS,
              'Resource uri must be a non-empty string',
            );
          }

          try {
            const contents = await readResource(uri, context);
            return buildResultResponse(id, { contents });
          } catch (error) {
            if (error instanceof McpToolError) {
              return buildErrorResponse(id, JSON_RPC_ERRORS.INVALID_PARAMS, error.message);
            }

            throw error;
          }
        }

        default:
          return buildErrorResponse(
            id,
            JSON_RPC_ERRORS.METHOD_NOT_FOUND,
            `Method not found: ${method}`,
          );
      }
    } catch (error) {
      if (context.logger && typeof context.logger.error === 'function') {
        context.logger.error('MCP request failed:', error);
      }

      return buildErrorResponse(id, JSON_RPC_ERRORS.INTERNAL_ERROR, 'Internal server error');
    }
  };

  const handlePayload = async (payload, context) => {
    if (Array.isArray(payload)) {
      if (payload.length === 0) {
        return {
          statusCode: 400,
          body: buildErrorResponse(
            null,
            JSON_RPC_ERRORS.INVALID_REQUEST,
            'Batch request must not be empty',
          ),
        };
      }

      const responses = (
        await Promise.all(payload.map((item) => handleSingleMessage(item, context)))
      ).filter((response) => response !== null);

      if (responses.length === 0) {
        return { statusCode: 202, body: null };
      }

      return { statusCode: 200, body: responses };
    }

    const response = await handleSingleMessage(payload, context);

    if (response === null) {
      return { statusCode: 202, body: null };
    }

    return { statusCode: 200, body: response };
  };

  return {
    handlePayload,
  };
};

module.exports = {
  SUPPORTED_PROTOCOL_VERSIONS,
  DEFAULT_PROTOCOL_VERSION,
  JSON_RPC_ERRORS,
  SERVER_INSTRUCTIONS,
  createMcpDispatcher,
};
