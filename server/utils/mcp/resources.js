/*!
 * Copyright (c) 2024 PLANKA Software GmbH
 * Licensed under the Fair Use License: https://github.com/plankanban/planka/blob/master/LICENSE.md
 */

const { McpToolError, assertId } = require('./validators');
const { getAccessibleProjectsAndBoards, getFormattedBoard, getFormattedCard } = require('./tools');

const BOARD_URI_PATTERN = /^planka:\/\/boards\/([^/]+)$/;
const CARD_URI_PATTERN = /^planka:\/\/cards\/([^/]+)$/;

const resources = [
  {
    uri: 'planka://projects',
    name: 'Accessible Projects',
    description: 'All PLANKA projects and boards accessible to the authenticated user.',
    mimeType: 'application/json',
  },
];

const resourceTemplates = [
  {
    uriTemplate: 'planka://boards/{boardId}',
    name: 'Board Overview',
    description: 'Full Kanban board with ordered lists, cards, labels, and members.',
    mimeType: 'application/json',
  },
  {
    uriTemplate: 'planka://cards/{cardId}',
    name: 'Card Details',
    description: 'Full card details including description, checklists/tasks, labels, and comments.',
    mimeType: 'application/json',
  },
];

const readResource = async (uri, { currentUser }) => {
  if (uri === 'planka://projects') {
    const { projects } = await getAccessibleProjectsAndBoards(currentUser);
    return [
      {
        uri,
        mimeType: 'application/json',
        text: JSON.stringify({ projects }, null, 2),
      },
    ];
  }

  const boardMatch = BOARD_URI_PATTERN.exec(uri);
  if (boardMatch) {
    const boardId = assertId(boardMatch[1], 'boardId');
    const board = await getFormattedBoard(boardId, currentUser);
    return [
      {
        uri,
        mimeType: 'application/json',
        text: JSON.stringify(board, null, 2),
      },
    ];
  }

  const cardMatch = CARD_URI_PATTERN.exec(uri);
  if (cardMatch) {
    const cardId = assertId(cardMatch[1], 'cardId');
    const card = await getFormattedCard(cardId, currentUser);
    return [
      {
        uri,
        mimeType: 'application/json',
        text: JSON.stringify(card, null, 2),
      },
    ];
  }

  throw new McpToolError(`Unknown resource URI: ${uri}`, 'NOT_FOUND');
};

module.exports = {
  resources,
  resourceTemplates,
  readResource,
};
