/*!
 * Copyright (c) 2024 PLANKA Software GmbH
 * Licensed under the Fair Use License: https://github.com/plankanban/planka/blob/master/LICENSE.md
 */

const { expect } = require('chai');

const {
  DEFAULT_PROTOCOL_VERSION,
  JSON_RPC_ERRORS,
  createMcpDispatcher,
} = require('../../utils/mcp/protocol');
const { McpToolError } = require('../../utils/mcp/validators');

describe('MCP JSON-RPC protocol dispatcher', () => {
  const createTestDispatcher = () =>
    createMcpDispatcher({
      tools: [
        {
          name: 'echo',
          description: 'Echoes text back',
          annotations: { readOnlyHint: true },
          inputSchema: {
            type: 'object',
            required: ['text'],
            properties: {
              text: { type: 'string' },
            },
          },
          async handler(args) {
            if (args.text === 'fail-tool') {
              throw new McpToolError('Controlled tool error', 'NOT_FOUND');
            }
            if (args.text === 'fail-internal') {
              throw new Error('Sensitive database details');
            }
            return { echoed: args.text };
          },
        },
      ],
      resources: [
        {
          uri: 'planka://projects',
          name: 'Projects',
          mimeType: 'application/json',
        },
      ],
      resourceTemplates: [
        {
          uriTemplate: 'planka://boards/{boardId}',
          name: 'Board',
          mimeType: 'application/json',
        },
      ],
      async readResource(uri) {
        if (uri === 'planka://projects') {
          return [{ uri, mimeType: 'application/json', text: '{"projects":[]}' }];
        }
        throw new McpToolError(`Unknown resource URI: ${uri}`, 'NOT_FOUND');
      },
    });

  const baseContext = {
    currentUser: { id: '1', name: 'Alice', role: 'admin' },
    serverVersion: '2.3.1',
  };

  it('handles initialize and negotiates protocol version', async () => {
    const dispatcher = createTestDispatcher();

    const res = await dispatcher.handlePayload(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'test-client', version: '1.0.0' },
        },
      },
      baseContext,
    );

    expect(res.statusCode).to.equal(200);
    expect(res.body.jsonrpc).to.equal('2.0');
    expect(res.body.id).to.equal(1);
    expect(res.body.result.protocolVersion).to.equal('2024-11-05');
    expect(res.body.result.serverInfo).to.deep.equal({ name: 'planka', version: '2.3.1' });
    expect(res.body.result.capabilities).to.have.keys(['tools', 'resources']);
  });

  it('falls back to default protocol version when client version is unsupported', async () => {
    const dispatcher = createTestDispatcher();

    const res = await dispatcher.handlePayload(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'initialize',
        params: { protocolVersion: '1999-01-01' },
      },
      baseContext,
    );

    expect(res.body.result.protocolVersion).to.equal(DEFAULT_PROTOCOL_VERSION);
  });

  it('returns 202 with empty body for notifications/initialized', async () => {
    const dispatcher = createTestDispatcher();

    const res = await dispatcher.handlePayload(
      {
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      },
      baseContext,
    );

    expect(res).to.deep.equal({ statusCode: 202, body: null });
  });

  it('responds to ping', async () => {
    const dispatcher = createTestDispatcher();

    const res = await dispatcher.handlePayload(
      { jsonrpc: '2.0', id: 'ping-1', method: 'ping' },
      baseContext,
    );

    expect(res).to.deep.equal({
      statusCode: 200,
      body: { jsonrpc: '2.0', id: 'ping-1', result: {} },
    });
  });

  it('lists tools without exposing internal handler functions', async () => {
    const dispatcher = createTestDispatcher();

    const res = await dispatcher.handlePayload(
      { jsonrpc: '2.0', id: 3, method: 'tools/list' },
      baseContext,
    );

    expect(res.statusCode).to.equal(200);
    expect(res.body.result.tools).to.have.lengthOf(1);
    expect(res.body.result.tools[0]).to.not.have.property('handler');
    expect(res.body.result.tools[0].name).to.equal('echo');
  });

  it('executes tools/call and returns content and structuredContent', async () => {
    const dispatcher = createTestDispatcher();

    const res = await dispatcher.handlePayload(
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'echo', arguments: { text: 'hello' } },
      },
      baseContext,
    );

    expect(res.statusCode).to.equal(200);
    expect(res.body.result.structuredContent).to.deep.equal({ echoed: 'hello' });
    expect(JSON.parse(res.body.result.content[0].text)).to.deep.equal({ echoed: 'hello' });
  });

  it('returns isError=true for McpToolError without failing JSON-RPC envelope', async () => {
    const dispatcher = createTestDispatcher();

    const res = await dispatcher.handlePayload(
      {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'echo', arguments: { text: 'fail-tool' } },
      },
      baseContext,
    );

    expect(res.statusCode).to.equal(200);
    expect(res.body.result.isError).to.equal(true);
    expect(res.body.result.content[0].text).to.equal('Controlled tool error');
  });

  it('masks unexpected internal errors with JSON-RPC -32603', async () => {
    const dispatcher = createTestDispatcher();

    const res = await dispatcher.handlePayload(
      {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'echo', arguments: { text: 'fail-internal' } },
      },
      baseContext,
    );

    expect(res.statusCode).to.equal(200);
    expect(res.body.error.code).to.equal(JSON_RPC_ERRORS.INTERNAL_ERROR);
    expect(res.body.error.message).to.equal('Internal server error');
  });

  it('returns -32602 for unknown tool names', async () => {
    const dispatcher = createTestDispatcher();

    const res = await dispatcher.handlePayload(
      {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'does_not_exist', arguments: {} },
      },
      baseContext,
    );

    expect(res.body.error.code).to.equal(JSON_RPC_ERRORS.INVALID_PARAMS);
  });

  it('lists and reads resources and resource templates', async () => {
    const dispatcher = createTestDispatcher();

    const listRes = await dispatcher.handlePayload(
      { jsonrpc: '2.0', id: 8, method: 'resources/list' },
      baseContext,
    );
    expect(listRes.body.result.resources).to.have.lengthOf(1);

    const tplRes = await dispatcher.handlePayload(
      { jsonrpc: '2.0', id: 9, method: 'resources/templates/list' },
      baseContext,
    );
    expect(tplRes.body.result.resourceTemplates).to.have.lengthOf(1);

    const readRes = await dispatcher.handlePayload(
      {
        jsonrpc: '2.0',
        id: 10,
        method: 'resources/read',
        params: { uri: 'planka://projects' },
      },
      baseContext,
    );
    expect(readRes.body.result.contents[0].text).to.equal('{"projects":[]}');
  });

  it('supports JSON-RPC batch requests and rejects empty batches', async () => {
    const dispatcher = createTestDispatcher();

    const emptyBatch = await dispatcher.handlePayload([], baseContext);
    expect(emptyBatch.statusCode).to.equal(400);
    expect(emptyBatch.body.error.code).to.equal(JSON_RPC_ERRORS.INVALID_REQUEST);

    const batch = await dispatcher.handlePayload(
      [
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 11, method: 'ping' },
        { jsonrpc: '2.0', id: 12, method: 'unknown/method' },
      ],
      baseContext,
    );

    expect(batch.statusCode).to.equal(200);
    expect(batch.body).to.have.lengthOf(2);
    expect(batch.body[0]).to.deep.equal({ jsonrpc: '2.0', id: 11, result: {} });
    expect(batch.body[1].error.code).to.equal(JSON_RPC_ERRORS.METHOD_NOT_FOUND);
  });

  it('rejects malformed requests with -32600', async () => {
    const dispatcher = createTestDispatcher();

    const res = await dispatcher.handlePayload({ foo: 'bar' }, baseContext);
    expect(res.statusCode).to.equal(200);
    expect(res.body.error.code).to.equal(JSON_RPC_ERRORS.INVALID_REQUEST);
  });
});
