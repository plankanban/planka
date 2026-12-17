/*!
 * Copyright (c) 2024 PLANKA Software GmbH
 * Licensed under the Fair Use License: https://github.com/plankanban/planka/blob/master/LICENSE.md
 */

const { createMcpDispatcher } = require('./protocol');
const { tools } = require('./tools');
const { resources, resourceTemplates, readResource } = require('./resources');

const dispatcher = createMcpDispatcher({
  tools,
  resources,
  resourceTemplates,
  readResource,
});

module.exports = {
  handleMcpPayload: dispatcher.handlePayload,
};
