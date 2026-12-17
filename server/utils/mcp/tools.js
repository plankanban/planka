/*!
 * Copyright (c) 2024 PLANKA Software GmbH
 * Licensed under the Fair Use License: https://github.com/plankanban/planka/blob/master/LICENSE.md
 */

const { POSITION_GAP } = require('../../constants');
const {
  McpToolError,
  assertPlainObject,
  assertId,
  assertString,
  assertBoolean,
  assertNumber,
  assertEnum,
  assertIsoDate,
} = require('./validators');

const sortByPosition = (records) =>
  [...records].sort((a, b) => {
    const posA = typeof a.position === 'number' ? a.position : Number.MAX_SAFE_INTEGER;
    const posB = typeof b.position === 'number' ? b.position : Number.MAX_SAFE_INTEGER;
    return posA - posB;
  });

const computeNextPosition = (records) => {
  const maxPosition = records.reduce((max, record) => {
    if (typeof record.position === 'number' && record.position > max) {
      return record.position;
    }
    return max;
  }, 0);

  return maxPosition + POSITION_GAP;
};

const formatUserSummary = (user) => ({
  id: user.id,
  name: user.name,
  username: user.username || null,
  email: user.email || null,
  role: user.role,
});

const assertBoardReadAccess = async (currentUser, project, boardId, notFoundMessage) => {
  if (currentUser.role === User.Roles.ADMIN && !project.ownerProjectManagerId) {
    return;
  }

  const isProjectManager = await sails.helpers.users.isProjectManager(currentUser.id, project.id);
  if (isProjectManager) {
    return;
  }

  const boardMembership = await BoardMembership.qm.getOneByBoardIdAndUserId(
    boardId,
    currentUser.id,
  );
  if (!boardMembership) {
    throw new McpToolError(notFoundMessage, 'NOT_FOUND');
  }
};

const assertBoardEditorAccess = async (currentUser, boardId, notFoundMessage) => {
  const boardMembership = await BoardMembership.qm.getOneByBoardIdAndUserId(
    boardId,
    currentUser.id,
  );

  if (!boardMembership) {
    throw new McpToolError(notFoundMessage, 'NOT_FOUND');
  }

  if (boardMembership.role !== BoardMembership.Roles.EDITOR) {
    throw new McpToolError('Not enough rights: board editor role required', 'FORBIDDEN');
  }

  return boardMembership;
};

const assertBoardCommentAccess = async (currentUser, boardId) => {
  const boardMembership = await BoardMembership.qm.getOneByBoardIdAndUserId(
    boardId,
    currentUser.id,
  );

  if (!boardMembership) {
    throw new McpToolError('Card not found', 'NOT_FOUND');
  }

  if (boardMembership.role !== BoardMembership.Roles.EDITOR && !boardMembership.canComment) {
    throw new McpToolError('Not enough rights to comment on this board', 'FORBIDDEN');
  }

  return boardMembership;
};

const getAccessibleProjectsAndBoards = async (currentUser) => {
  let sharedProjects;
  let sharedProjectIds;

  const managerProjectIds = await sails.helpers.users.getManagerProjectIds(currentUser.id);
  const fullyVisibleProjectIds = [...managerProjectIds];

  if (currentUser.role === User.Roles.ADMIN) {
    sharedProjects = await Project.qm.getShared({
      exceptIdOrIds: managerProjectIds,
    });

    sharedProjectIds = sails.helpers.utils.mapRecords(sharedProjects);
    fullyVisibleProjectIds.push(...sharedProjectIds);
  }

  const boardMemberships = await BoardMembership.qm.getByUserId(currentUser.id);
  const membershipBoardIds = sails.helpers.utils.mapRecords(boardMemberships, 'boardId');

  const membershipBoards = await Board.qm.getByIds(membershipBoardIds, {
    exceptProjectIdOrIds: fullyVisibleProjectIds,
  });

  const membershipProjectIds = sails.helpers.utils.mapRecords(membershipBoards, 'projectId', true);
  const projects = await Project.qm.getByIds([...managerProjectIds, ...membershipProjectIds]);

  if (sharedProjects) {
    projects.push(...sharedProjects);
  }

  const fullyVisibleBoards = await Board.qm.getByProjectIds(fullyVisibleProjectIds);
  const boards = [...fullyVisibleBoards, ...membershipBoards];

  const boardsByProjectId = boards.reduce((acc, board) => {
    if (!acc[board.projectId]) {
      acc[board.projectId] = [];
    }
    acc[board.projectId].push(board);
    return acc;
  }, {});

  return {
    projects: projects.map((project) => ({
      id: project.id,
      name: project.name,
      description: project.description || null,
      boards: sortByPosition(boardsByProjectId[project.id] || []).map((board) => ({
        id: board.id,
        name: board.name,
        position: board.position,
        defaultView: board.defaultView,
        defaultCardType: board.defaultCardType,
      })),
    })),
    boards,
  };
};

const getFormattedBoard = async (boardId, currentUser, { includeArchived = false } = {}) => {
  const { board, project } = await sails.helpers.boards
    .getPathToProjectById(boardId)
    .intercept('pathNotFound', () => new McpToolError('Board not found', 'NOT_FOUND'));

  await assertBoardReadAccess(currentUser, project, board.id, 'Board not found');

  const [boardMemberships, labels, allLists] = await Promise.all([
    BoardMembership.qm.getByBoardId(board.id),
    Label.qm.getByBoardId(board.id),
    List.qm.getByBoardId(board.id),
  ]);

  const lists = includeArchived
    ? allLists
    : allLists.filter((list) => sails.helpers.lists.isFinite(list));

  const listIds = sails.helpers.utils.mapRecords(lists);
  const cards = listIds.length > 0 ? await Card.qm.getByListIds(listIds) : [];
  const cardIds = sails.helpers.utils.mapRecords(cards);

  const memberUserIds = sails.helpers.utils.mapRecords(boardMemberships, 'userId', true);
  const [users, cardMemberships, cardLabels, taskLists] = await Promise.all([
    memberUserIds.length > 0 ? User.qm.getByIds(memberUserIds) : [],
    cardIds.length > 0 ? CardMembership.qm.getByCardIds(cardIds) : [],
    cardIds.length > 0 ? CardLabel.qm.getByCardIds(cardIds) : [],
    cardIds.length > 0 ? TaskList.qm.getByCardIds(cardIds) : [],
  ]);

  const taskListIds = sails.helpers.utils.mapRecords(taskLists);
  const tasks = taskListIds.length > 0 ? await Task.qm.getByTaskListIds(taskListIds) : [];

  const presentedUsers = sails.helpers.users.presentMany(users, currentUser);
  const usersById = new Map(presentedUsers.map((user) => [user.id, formatUserSummary(user)]));
  const labelsById = new Map(
    labels.map((label) => [label.id, { id: label.id, name: label.name, color: label.color }]),
  );

  const labelsByCardId = cardLabels.reduce((acc, cardLabel) => {
    const label = labelsById.get(cardLabel.labelId);
    if (label) {
      if (!acc[cardLabel.cardId]) {
        acc[cardLabel.cardId] = [];
      }
      acc[cardLabel.cardId].push(label);
    }
    return acc;
  }, {});

  const membersByCardId = cardMemberships.reduce((acc, membership) => {
    const user = usersById.get(membership.userId);
    if (user) {
      if (!acc[membership.cardId]) {
        acc[membership.cardId] = [];
      }
      acc[membership.cardId].push(user);
    }
    return acc;
  }, {});

  const cardIdByTaskListId = new Map(taskLists.map((taskList) => [taskList.id, taskList.cardId]));
  const taskStatsByCardId = tasks.reduce((acc, task) => {
    const cardId = cardIdByTaskListId.get(task.taskListId);
    if (cardId) {
      if (!acc[cardId]) {
        acc[cardId] = { total: 0, completed: 0 };
      }
      acc[cardId].total += 1;
      if (task.isCompleted) {
        acc[cardId].completed += 1;
      }
    }
    return acc;
  }, {});

  const cardsByListId = cards.reduce((acc, card) => {
    if (!acc[card.listId]) {
      acc[card.listId] = [];
    }
    acc[card.listId].push(card);
    return acc;
  }, {});

  return {
    id: board.id,
    name: board.name,
    project: {
      id: project.id,
      name: project.name,
    },
    defaultView: board.defaultView,
    defaultCardType: board.defaultCardType,
    labels: sortByPosition(labels).map((label) => ({
      id: label.id,
      name: label.name,
      color: label.color,
    })),
    members: boardMemberships.map((membership) => ({
      userId: membership.userId,
      role: membership.role,
      canComment: membership.canComment,
      user: usersById.get(membership.userId) || null,
    })),
    lists: sortByPosition(lists).map((list) => ({
      id: list.id,
      name: list.name,
      type: list.type,
      position: list.position,
      color: list.color || null,
      cards: sortByPosition(cardsByListId[list.id] || []).map((card) => ({
        id: card.id,
        name: card.name,
        type: card.type,
        position: card.position,
        description: card.description || null,
        dueDate: card.dueDate || null,
        isDueCompleted: card.isDueCompleted,
        isClosed: card.isClosed,
        commentsTotal: card.commentsTotal,
        labels: labelsByCardId[card.id] || [],
        members: membersByCardId[card.id] || [],
        tasksSummary: taskStatsByCardId[card.id] || { total: 0, completed: 0 },
      })),
    })),
  };
};

const getFormattedCard = async (cardId, currentUser) => {
  const { card, list, board, project } = await sails.helpers.cards
    .getPathToProjectById(cardId)
    .intercept('pathNotFound', () => new McpToolError('Card not found', 'NOT_FOUND'));

  await assertBoardReadAccess(currentUser, project, board.id, 'Card not found');

  const [cardMemberships, cardLabels, boardLabels, taskLists, comments] = await Promise.all([
    CardMembership.qm.getByCardId(card.id),
    CardLabel.qm.getByCardId(card.id),
    Label.qm.getByBoardId(board.id),
    TaskList.qm.getByCardId(card.id),
    Comment.qm.getByCardId(card.id),
  ]);

  const taskListIds = sails.helpers.utils.mapRecords(taskLists);
  const tasks = taskListIds.length > 0 ? await Task.qm.getByTaskListIds(taskListIds) : [];

  const userIdsSet = new Set();
  if (card.creatorUserId) {
    userIdsSet.add(card.creatorUserId);
  }
  cardMemberships.forEach((membership) => userIdsSet.add(membership.userId));
  comments.forEach((comment) => {
    if (comment.userId) {
      userIdsSet.add(comment.userId);
    }
  });
  tasks.forEach((task) => {
    if (task.assigneeUserId) {
      userIdsSet.add(task.assigneeUserId);
    }
  });

  const userIds = Array.from(userIdsSet);
  const users = userIds.length > 0 ? await User.qm.getByIds(userIds) : [];
  const presentedUsers = sails.helpers.users.presentMany(users, currentUser);
  const usersById = new Map(presentedUsers.map((user) => [user.id, formatUserSummary(user)]));

  const labelsById = new Map(
    boardLabels.map((label) => [label.id, { id: label.id, name: label.name, color: label.color }]),
  );

  const tasksByTaskListId = tasks.reduce((acc, task) => {
    if (!acc[task.taskListId]) {
      acc[task.taskListId] = [];
    }
    acc[task.taskListId].push(task);
    return acc;
  }, {});

  return {
    id: card.id,
    name: card.name,
    type: card.type,
    description: card.description || null,
    position: card.position,
    dueDate: card.dueDate || null,
    isDueCompleted: card.isDueCompleted,
    stopwatch: card.stopwatch || null,
    isClosed: card.isClosed,
    commentsTotal: card.commentsTotal,
    createdAt: card.createdAt,
    updatedAt: card.updatedAt,
    list: {
      id: list.id,
      name: list.name,
      type: list.type,
    },
    board: {
      id: board.id,
      name: board.name,
    },
    project: {
      id: project.id,
      name: project.name,
    },
    labels: cardLabels.map((cardLabel) => labelsById.get(cardLabel.labelId)).filter(Boolean),
    members: cardMemberships.map((membership) => usersById.get(membership.userId)).filter(Boolean),
    taskLists: sortByPosition(taskLists).map((taskList) => ({
      id: taskList.id,
      name: taskList.name,
      position: taskList.position,
      showOnFrontOfCard: taskList.showOnFrontOfCard,
      hideCompletedTasks: taskList.hideCompletedTasks,
      tasks: sortByPosition(tasksByTaskListId[taskList.id] || []).map((task) => ({
        id: task.id,
        name: task.name,
        isCompleted: task.isCompleted,
        position: task.position,
        linkedCardId: task.linkedCardId || null,
        assignee: task.assigneeUserId ? usersById.get(task.assigneeUserId) || null : null,
      })),
    })),
    comments: comments.map((comment) => ({
      id: comment.id,
      text: comment.text,
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt,
      author: comment.userId ? usersById.get(comment.userId) || null : null,
    })),
  };
};

const tools = [
  {
    name: 'get_current_user',
    description: 'Get the profile and role of the currently authenticated PLANKA user.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    async handler(_rawArgs, { currentUser }) {
      return {
        user: formatUserSummary(currentUser),
      };
    },
  },
  {
    name: 'list_projects',
    description:
      'List all projects and their boards accessible to the authenticated user. Use this first to discover project and board IDs.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    async handler(_rawArgs, { currentUser }) {
      const { projects } = await getAccessibleProjectsAndBoards(currentUser);
      return { projects };
    },
  },
  {
    name: 'get_board',
    description:
      'Retrieve a Kanban board with its ordered lists, cards, labels, members, and task completion counts.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      required: ['boardId'],
      properties: {
        boardId: {
          type: 'string',
          description: 'ID of the board to retrieve.',
        },
        includeArchived: {
          type: 'boolean',
          description: 'Include archive and trash lists (default: false).',
        },
      },
      additionalProperties: false,
    },
    async handler(rawArgs, { currentUser }) {
      const args = assertPlainObject(rawArgs);
      const boardId = assertId(args.boardId, 'boardId');
      const includeArchived = assertBoolean(args.includeArchived, 'includeArchived') || false;

      return getFormattedBoard(boardId, currentUser, { includeArchived });
    },
  },
  {
    name: 'search_cards',
    description:
      'Search cards across a specific board or all accessible boards by keyword, list, label, assignee, or due date.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Case-insensitive text to match against card names and descriptions.',
        },
        boardId: {
          type: 'string',
          description: 'Optional board ID to scope the search.',
        },
        listId: {
          type: 'string',
          description: 'Optional list ID to filter cards.',
        },
        labelId: {
          type: 'string',
          description: 'Optional label ID to filter cards.',
        },
        assigneeUserId: {
          type: 'string',
          description: 'Optional user ID to filter cards assigned to that user.',
        },
        dueOnly: {
          type: 'boolean',
          description: 'When true, return only cards that have a dueDate set.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
          description: 'Maximum number of matching cards to return (default: 25, max: 100).',
        },
      },
      additionalProperties: false,
    },
    async handler(rawArgs, { currentUser }) {
      const args = assertPlainObject(rawArgs);
      const query = assertString(args.query, 'query', { allowEmpty: true, maxLength: 256 });
      const boardId = assertId(args.boardId, 'boardId', { required: false });
      const listId = assertId(args.listId, 'listId', { required: false });
      const labelId = assertId(args.labelId, 'labelId', { required: false });
      const assigneeUserId = assertId(args.assigneeUserId, 'assigneeUserId', { required: false });
      const dueOnly = assertBoolean(args.dueOnly, 'dueOnly') || false;
      const limit = assertNumber(args.limit, 'limit', { min: 1, max: 100, integer: true }) || 25;

      let targetBoards;
      if (boardId) {
        const { board, project } = await sails.helpers.boards
          .getPathToProjectById(boardId)
          .intercept('pathNotFound', () => new McpToolError('Board not found', 'NOT_FOUND'));

        await assertBoardReadAccess(currentUser, project, board.id, 'Board not found');
        targetBoards = [board];
      } else {
        const { boards } = await getAccessibleProjectsAndBoards(currentUser);
        targetBoards = boards;
      }

      const listsPerBoard = await Promise.all(
        targetBoards.map((board) => List.qm.getByBoardId(board.id)),
      );
      const allLists = listsPerBoard.flat();
      const finiteLists = allLists.filter((list) => sails.helpers.lists.isFinite(list));
      const listsById = new Map(finiteLists.map((list) => [list.id, list]));
      const boardsById = new Map(targetBoards.map((board) => [board.id, board]));

      let targetListIds = sails.helpers.utils.mapRecords(finiteLists);
      if (listId) {
        targetListIds = listsById.has(listId) ? [listId] : [];
      }

      if (targetListIds.length === 0) {
        return { cards: [], total: 0 };
      }

      const cards = await Card.qm.getByListIds(targetListIds);
      const cardIds = sails.helpers.utils.mapRecords(cards);

      const [cardLabels, cardMemberships] = await Promise.all([
        labelId && cardIds.length > 0 ? CardLabel.qm.getByCardIds(cardIds) : [],
        assigneeUserId && cardIds.length > 0 ? CardMembership.qm.getByCardIds(cardIds) : [],
      ]);

      const cardIdsWithLabel = labelId
        ? new Set(cardLabels.filter((cl) => cl.labelId === labelId).map((cl) => cl.cardId))
        : null;

      const cardIdsWithAssignee = assigneeUserId
        ? new Set(
            cardMemberships.filter((cm) => cm.userId === assigneeUserId).map((cm) => cm.cardId),
          )
        : null;

      const normalizedQuery = query ? query.trim().toLowerCase() : '';

      const matchedCards = cards.filter((card) => {
        if (dueOnly && !card.dueDate) {
          return false;
        }
        if (cardIdsWithLabel && !cardIdsWithLabel.has(card.id)) {
          return false;
        }
        if (cardIdsWithAssignee && !cardIdsWithAssignee.has(card.id)) {
          return false;
        }
        if (normalizedQuery) {
          const haystack = `${card.name || ''}\n${card.description || ''}`.toLowerCase();
          if (!haystack.includes(normalizedQuery)) {
            return false;
          }
        }
        return true;
      });

      const sliced = matchedCards.slice(0, limit).map((card) => {
        const list = listsById.get(card.listId);
        const board = boardsById.get(card.boardId);

        return {
          id: card.id,
          name: card.name,
          type: card.type,
          description: card.description || null,
          dueDate: card.dueDate || null,
          isDueCompleted: card.isDueCompleted,
          isClosed: card.isClosed,
          list: list ? { id: list.id, name: list.name } : { id: card.listId, name: null },
          board: board ? { id: board.id, name: board.name } : { id: card.boardId, name: null },
        };
      });

      return {
        total: matchedCards.length,
        cards: sliced,
      };
    },
  },
  {
    name: 'get_card',
    description:
      'Get full details for a single card, including description, list/board/project context, labels, assignees, checklists/tasks, and comments.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      required: ['cardId'],
      properties: {
        cardId: {
          type: 'string',
          description: 'ID of the card to retrieve.',
        },
      },
      additionalProperties: false,
    },
    async handler(rawArgs, { currentUser }) {
      const args = assertPlainObject(rawArgs);
      const cardId = assertId(args.cardId, 'cardId');

      return getFormattedCard(cardId, currentUser);
    },
  },
  {
    name: 'list_comments',
    description: 'List comments on a card with author details and optional pagination.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      required: ['cardId'],
      properties: {
        cardId: {
          type: 'string',
          description: 'ID of the card.',
        },
        beforeId: {
          type: 'string',
          description: 'Optional comment ID to fetch older comments before.',
        },
      },
      additionalProperties: false,
    },
    async handler(rawArgs, { currentUser }) {
      const args = assertPlainObject(rawArgs);
      const cardId = assertId(args.cardId, 'cardId');
      const beforeId = assertId(args.beforeId, 'beforeId', { required: false });

      const { card, project } = await sails.helpers.cards
        .getPathToProjectById(cardId)
        .intercept('pathNotFound', () => new McpToolError('Card not found', 'NOT_FOUND'));

      await assertBoardReadAccess(currentUser, project, card.boardId, 'Card not found');

      const comments = await Comment.qm.getByCardId(card.id, { beforeId });
      const userIds = sails.helpers.utils.mapRecords(comments, 'userId', true, true);
      const users = userIds.length > 0 ? await User.qm.getByIds(userIds) : [];
      const presentedUsers = sails.helpers.users.presentMany(users, currentUser);
      const usersById = new Map(presentedUsers.map((user) => [user.id, formatUserSummary(user)]));

      return {
        cardId: card.id,
        comments: comments.map((comment) => ({
          id: comment.id,
          text: comment.text,
          createdAt: comment.createdAt,
          updatedAt: comment.updatedAt,
          author: comment.userId ? usersById.get(comment.userId) || null : null,
        })),
      };
    },
  },
  {
    name: 'create_list',
    description:
      'Create a new list (column) on a board. Automatically appends to the end if position is omitted. Requires board editor role.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      required: ['boardId', 'name'],
      properties: {
        boardId: {
          type: 'string',
          description: 'ID of the board to create the list in.',
        },
        name: {
          type: 'string',
          maxLength: 128,
          description: 'Title of the new list (e.g. "To Do", "In Progress").',
        },
        type: {
          type: 'string',
          enum: ['active', 'closed'],
          description: 'List type (default: "active").',
        },
        position: {
          type: 'number',
          minimum: 0,
          description: 'Optional position within the board; defaults to end of board.',
        },
      },
      additionalProperties: false,
    },
    async handler(rawArgs, { currentUser, request }) {
      const args = assertPlainObject(rawArgs);
      const boardId = assertId(args.boardId, 'boardId');
      const name = assertString(args.name, 'name', { required: true, maxLength: 128 });
      const type = assertEnum(args.type, 'type', List.KANBAN_TYPES) || List.Types.ACTIVE;
      let position = assertNumber(args.position, 'position', { min: 0 });

      const { board, project } = await sails.helpers.boards
        .getPathToProjectById(boardId)
        .intercept('pathNotFound', () => new McpToolError('Board not found', 'NOT_FOUND'));

      await assertBoardEditorAccess(currentUser, board.id, 'Board not found');

      if (position === undefined) {
        const existingLists = await List.qm.getByBoardId(board.id);
        position = computeNextPosition(existingLists);
      }

      const list = await sails.helpers.lists.createOne.with({
        project,
        values: {
          type,
          position,
          name,
          board,
        },
        actorUser: currentUser,
        request,
      });

      return { list };
    },
  },
  {
    name: 'create_card',
    description:
      'Create a new card in a list. Automatically appends to the end of the list if position is omitted. Requires board editor role.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      required: ['listId', 'name'],
      properties: {
        listId: {
          type: 'string',
          description: 'ID of the target list.',
        },
        name: {
          type: 'string',
          maxLength: 1024,
          description: 'Title of the card.',
        },
        description: {
          type: 'string',
          maxLength: 1048576,
          description: 'Optional Markdown description for the card.',
        },
        type: {
          type: 'string',
          enum: ['project', 'story'],
          description: 'Card type (default: "project").',
        },
        dueDate: {
          type: 'string',
          description: 'Optional ISO 8601 due date (e.g. "2026-12-31T17:00:00.000Z").',
        },
        position: {
          type: 'number',
          minimum: 0,
          description: 'Optional position within the list; defaults to end of list.',
        },
      },
      additionalProperties: false,
    },
    async handler(rawArgs, { currentUser, request }) {
      const args = assertPlainObject(rawArgs);
      const listId = assertId(args.listId, 'listId');
      const name = assertString(args.name, 'name', { required: true, maxLength: 1024 });
      const description = assertString(args.description, 'description', {
        allowNull: true,
        maxLength: 1048576,
      });
      const type = assertEnum(args.type, 'type', Object.values(Card.Types)) || Card.Types.PROJECT;
      const dueDate = assertIsoDate(args.dueDate, 'dueDate');
      let position = assertNumber(args.position, 'position', { min: 0, allowNull: true });

      const { list, board, project } = await sails.helpers.lists
        .getPathToProjectById(listId)
        .intercept('pathNotFound', () => new McpToolError('List not found', 'NOT_FOUND'));

      await assertBoardEditorAccess(currentUser, board.id, 'List not found');

      if (position === undefined) {
        if (sails.helpers.lists.isFinite(list)) {
          const existingCards = await Card.qm.getByListId(list.id);
          position = computeNextPosition(existingCards);
        } else {
          position = null;
        }
      }

      const values = {
        type,
        position,
        name,
        board,
        list,
        creatorUser: currentUser,
      };
      if (description !== undefined) {
        values.description = description;
      }
      if (dueDate !== undefined) {
        values.dueDate = dueDate;
      }

      const card = await sails.helpers.cards.createOne
        .with({
          project,
          values,
          request,
        })
        .intercept(
          'positionMustBeInValues',
          () => new McpToolError('Position must be present for this list', 'INVALID_PARAMS'),
        );

      return { card };
    },
  },
  {
    name: 'update_card',
    description:
      'Update fields on an existing card (name, description, dueDate, isDueCompleted, type). Requires board editor role.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      required: ['cardId'],
      properties: {
        cardId: {
          type: 'string',
          description: 'ID of the card to update.',
        },
        name: {
          type: 'string',
          maxLength: 1024,
          description: 'Updated card title.',
        },
        description: {
          type: ['string', 'null'],
          maxLength: 1048576,
          description: 'Updated Markdown description, or null to clear.',
        },
        dueDate: {
          type: ['string', 'null'],
          description: 'Updated ISO 8601 due date, or null to clear.',
        },
        isDueCompleted: {
          type: ['boolean', 'null'],
          description: 'Whether the due date is marked completed.',
        },
        type: {
          type: 'string',
          enum: ['project', 'story'],
          description: 'Updated card type.',
        },
      },
      additionalProperties: false,
    },
    async handler(rawArgs, { currentUser, request }) {
      const args = assertPlainObject(rawArgs);
      const cardId = assertId(args.cardId, 'cardId');
      const name = assertString(args.name, 'name', { maxLength: 1024 });
      const description = assertString(args.description, 'description', {
        allowNull: true,
        maxLength: 1048576,
      });
      const dueDate = assertIsoDate(args.dueDate, 'dueDate', { allowNull: true });
      const isDueCompleted = assertBoolean(args.isDueCompleted, 'isDueCompleted', {
        allowNull: true,
      });
      const type = assertEnum(args.type, 'type', Object.values(Card.Types));

      const values = {};
      if (name !== undefined) {
        values.name = name;
      }
      if (description !== undefined) {
        values.description = description;
      }
      if (dueDate !== undefined) {
        values.dueDate = dueDate;
      }
      if (isDueCompleted !== undefined) {
        values.isDueCompleted = isDueCompleted;
      }
      if (type !== undefined) {
        values.type = type;
      }

      if (Object.keys(values).length === 0) {
        throw new McpToolError('At least one field to update must be provided', 'INVALID_PARAMS');
      }

      const { card, list, board, project } = await sails.helpers.cards
        .getPathToProjectById(cardId)
        .intercept('pathNotFound', () => new McpToolError('Card not found', 'NOT_FOUND'));

      await assertBoardEditorAccess(currentUser, board.id, 'Card not found');

      const updatedCard = await sails.helpers.cards.updateOne.with({
        project,
        board,
        list,
        record: card,
        values,
        actorUser: currentUser,
        request,
      });

      if (!updatedCard) {
        throw new McpToolError('Card not found', 'NOT_FOUND');
      }

      return { card: updatedCard };
    },
  },
  {
    name: 'move_card',
    description:
      'Move a card to a different list (and optionally a different board). Automatically places the card at the end of the target list if position is omitted. Requires board editor role.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      required: ['cardId', 'listId'],
      properties: {
        cardId: {
          type: 'string',
          description: 'ID of the card to move.',
        },
        listId: {
          type: 'string',
          description: 'ID of the destination list.',
        },
        boardId: {
          type: 'string',
          description: 'Optional destination board ID when moving across boards.',
        },
        position: {
          type: 'number',
          minimum: 0,
          description: 'Optional position in the destination list; defaults to end of list.',
        },
      },
      additionalProperties: false,
    },
    async handler(rawArgs, { currentUser, request }) {
      const args = assertPlainObject(rawArgs);
      const cardId = assertId(args.cardId, 'cardId');
      const listId = assertId(args.listId, 'listId');
      const boardId = assertId(args.boardId, 'boardId', { required: false });
      let position = assertNumber(args.position, 'position', { min: 0, allowNull: true });

      const { card, list, board, project } = await sails.helpers.cards
        .getPathToProjectById(cardId)
        .intercept('pathNotFound', () => new McpToolError('Card not found', 'NOT_FOUND'));

      await assertBoardEditorAccess(currentUser, board.id, 'Card not found');

      let nextProject;
      let nextBoard;
      if (boardId && boardId !== board.id) {
        ({ board: nextBoard, project: nextProject } = await sails.helpers.boards
          .getPathToProjectById(boardId)
          .intercept('pathNotFound', () => new McpToolError('Board not found', 'NOT_FOUND')));

        await assertBoardEditorAccess(currentUser, nextBoard.id, 'Board not found');
      }

      const targetBoard = nextBoard || board;
      const nextList = await List.qm.getOneById(listId, {
        boardId: targetBoard.id,
      });

      if (!nextList) {
        throw new McpToolError('Target list not found on board', 'NOT_FOUND');
      }

      if (position === undefined) {
        if (sails.helpers.lists.isFinite(nextList)) {
          const existingCards = await Card.qm.getByListId(nextList.id);
          position = computeNextPosition(existingCards);
        } else {
          position = null;
        }
      }

      const updatedCard = await sails.helpers.cards.updateOne
        .with({
          project,
          board,
          list,
          record: card,
          values: {
            position,
            project: nextProject,
            board: nextBoard,
            list: nextList,
          },
          actorUser: currentUser,
          request,
        })
        .intercept(
          'positionMustBeInValues',
          () => new McpToolError('Position must be present for the target list', 'INVALID_PARAMS'),
        )
        .intercept(
          'listMustBeInValues',
          () => new McpToolError('Target list must be provided', 'INVALID_PARAMS'),
        );

      if (!updatedCard) {
        throw new McpToolError('Card not found', 'NOT_FOUND');
      }

      return { card: updatedCard };
    },
  },
  {
    name: 'delete_card',
    description:
      'Permanently delete a card and its tasks, comments, and attachments. Requires board editor role.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      required: ['cardId'],
      properties: {
        cardId: {
          type: 'string',
          description: 'ID of the card to delete.',
        },
      },
      additionalProperties: false,
    },
    async handler(rawArgs, { currentUser, request }) {
      const args = assertPlainObject(rawArgs);
      const cardId = assertId(args.cardId, 'cardId');

      const { card, list, board, project } = await sails.helpers.cards
        .getPathToProjectById(cardId)
        .intercept('pathNotFound', () => new McpToolError('Card not found', 'NOT_FOUND'));

      await assertBoardEditorAccess(currentUser, board.id, 'Card not found');

      const deletedCard = await sails.helpers.cards.deleteOne.with({
        project,
        board,
        list,
        record: card,
        actorUser: currentUser,
        request,
      });

      if (!deletedCard) {
        throw new McpToolError('Card not found', 'NOT_FOUND');
      }

      return { deletedCard };
    },
  },
  {
    name: 'create_task_list',
    description:
      'Create a checklist (task list) on a card. Automatically appends to the end if position is omitted. Requires board editor role.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      required: ['cardId', 'name'],
      properties: {
        cardId: {
          type: 'string',
          description: 'ID of the card.',
        },
        name: {
          type: 'string',
          maxLength: 128,
          description: 'Name of the task list (e.g. "Acceptance Criteria").',
        },
        showOnFrontOfCard: {
          type: 'boolean',
          description: 'Whether to show the checklist on the front of the card.',
        },
        hideCompletedTasks: {
          type: 'boolean',
          description: 'Whether to hide completed tasks in the UI.',
        },
        position: {
          type: 'number',
          minimum: 0,
          description: 'Optional position within the card; defaults to end.',
        },
      },
      additionalProperties: false,
    },
    async handler(rawArgs, { currentUser, request }) {
      const args = assertPlainObject(rawArgs);
      const cardId = assertId(args.cardId, 'cardId');
      const name = assertString(args.name, 'name', { required: true, maxLength: 128 });
      const showOnFrontOfCard = assertBoolean(args.showOnFrontOfCard, 'showOnFrontOfCard');
      const hideCompletedTasks = assertBoolean(args.hideCompletedTasks, 'hideCompletedTasks');
      let position = assertNumber(args.position, 'position', { min: 0 });

      const { card, list, board, project } = await sails.helpers.cards
        .getPathToProjectById(cardId)
        .intercept('pathNotFound', () => new McpToolError('Card not found', 'NOT_FOUND'));

      await assertBoardEditorAccess(currentUser, board.id, 'Card not found');

      if (position === undefined) {
        const existingTaskLists = await TaskList.qm.getByCardId(card.id);
        position = computeNextPosition(existingTaskLists);
      }

      const values = { position, name, card };
      if (showOnFrontOfCard !== undefined) {
        values.showOnFrontOfCard = showOnFrontOfCard;
      }
      if (hideCompletedTasks !== undefined) {
        values.hideCompletedTasks = hideCompletedTasks;
      }

      const taskList = await sails.helpers.taskLists.createOne.with({
        project,
        board,
        list,
        values,
        actorUser: currentUser,
        request,
      });

      return { taskList };
    },
  },
  {
    name: 'create_task',
    description:
      'Add a task item to a card task list. Automatically appends to the end if position is omitted. Requires board editor role.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      required: ['taskListId', 'name'],
      properties: {
        taskListId: {
          type: 'string',
          description: 'ID of the task list.',
        },
        name: {
          type: 'string',
          maxLength: 1024,
          description: 'Title of the task item.',
        },
        isCompleted: {
          type: 'boolean',
          description: 'Initial completion state (default: false).',
        },
        position: {
          type: 'number',
          minimum: 0,
          description: 'Optional position within the task list; defaults to end.',
        },
      },
      additionalProperties: false,
    },
    async handler(rawArgs, { currentUser, request }) {
      const args = assertPlainObject(rawArgs);
      const taskListId = assertId(args.taskListId, 'taskListId');
      const name = assertString(args.name, 'name', { required: true, maxLength: 1024 });
      const isCompleted = assertBoolean(args.isCompleted, 'isCompleted');
      let position = assertNumber(args.position, 'position', { min: 0 });

      const { taskList, card, list, board, project } = await sails.helpers.taskLists
        .getPathToProjectById(taskListId)
        .intercept('pathNotFound', () => new McpToolError('Task list not found', 'NOT_FOUND'));

      await assertBoardEditorAccess(currentUser, board.id, 'Task list not found');

      if (position === undefined) {
        const existingTasks = await Task.qm.getByTaskListId(taskList.id);
        position = computeNextPosition(existingTasks);
      }

      const values = { position, name, taskList };
      if (isCompleted !== undefined) {
        values.isCompleted = isCompleted;
      }

      const task = await sails.helpers.tasks.createOne.with({
        project,
        board,
        list,
        card,
        values,
        actorUser: currentUser,
        request,
      });

      return { task };
    },
  },
  {
    name: 'update_task',
    description:
      'Update a task item (toggle completion, rename, assign/unassign user, or reorder). Requires board editor role.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      required: ['taskId'],
      properties: {
        taskId: {
          type: 'string',
          description: 'ID of the task to update.',
        },
        name: {
          type: 'string',
          maxLength: 1024,
          description: 'Updated task title.',
        },
        isCompleted: {
          type: 'boolean',
          description: 'Mark the task as completed or incomplete.',
        },
        assigneeUserId: {
          type: ['string', 'null'],
          description: 'Board member user ID to assign, or null to unassign.',
        },
        position: {
          type: 'number',
          minimum: 0,
          description: 'Updated position within the task list.',
        },
      },
      additionalProperties: false,
    },
    async handler(rawArgs, { currentUser, request }) {
      const args = assertPlainObject(rawArgs);
      const taskId = assertId(args.taskId, 'taskId');
      const name = assertString(args.name, 'name', { maxLength: 1024 });
      const isCompleted = assertBoolean(args.isCompleted, 'isCompleted');
      const assigneeUserId = assertId(args.assigneeUserId, 'assigneeUserId', {
        required: false,
        allowNull: true,
      });
      const position = assertNumber(args.position, 'position', { min: 0 });

      const values = {};
      if (name !== undefined) {
        values.name = name;
      }
      if (isCompleted !== undefined) {
        values.isCompleted = isCompleted;
      }
      if (assigneeUserId !== undefined) {
        values.assigneeUserId = assigneeUserId;
      }
      if (position !== undefined) {
        values.position = position;
      }

      if (Object.keys(values).length === 0) {
        throw new McpToolError('At least one field to update must be provided', 'INVALID_PARAMS');
      }

      const { task, taskList, card, list, board, project } = await sails.helpers.tasks
        .getPathToProjectById(taskId)
        .intercept('pathNotFound', () => new McpToolError('Task not found', 'NOT_FOUND'));

      await assertBoardEditorAccess(currentUser, board.id, 'Task not found');

      if (
        task.linkedCardId &&
        (name !== undefined || isCompleted !== undefined || assigneeUserId !== undefined)
      ) {
        throw new McpToolError('Linked card tasks only support position updates', 'FORBIDDEN');
      }

      if (assigneeUserId) {
        const isBoardMember = await sails.helpers.users.isBoardMember(assigneeUserId, board.id);
        if (!isBoardMember) {
          throw new McpToolError('Assignee user is not a member of this board', 'NOT_FOUND');
        }
      }

      const updatedTask = await sails.helpers.tasks.updateOne.with({
        project,
        board,
        list,
        card,
        taskList,
        record: task,
        values,
        actorUser: currentUser,
        request,
      });

      if (!updatedTask) {
        throw new McpToolError('Task not found', 'NOT_FOUND');
      }

      return { task: updatedTask };
    },
  },
  {
    name: 'add_comment',
    description:
      'Add a Markdown comment to a card. Requires board editor role or board comment permission.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      required: ['cardId', 'text'],
      properties: {
        cardId: {
          type: 'string',
          description: 'ID of the card to comment on.',
        },
        text: {
          type: 'string',
          maxLength: 1048576,
          description: 'Comment text (supports Markdown).',
        },
      },
      additionalProperties: false,
    },
    async handler(rawArgs, { currentUser, request }) {
      const args = assertPlainObject(rawArgs);
      const cardId = assertId(args.cardId, 'cardId');
      const text = assertString(args.text, 'text', { required: true, maxLength: 1048576 });

      const { card, list, board, project } = await sails.helpers.cards
        .getPathToProjectById(cardId)
        .intercept('pathNotFound', () => new McpToolError('Card not found', 'NOT_FOUND'));

      await assertBoardCommentAccess(currentUser, board.id);

      const comment = await sails.helpers.comments.createOne.with({
        project,
        board,
        list,
        values: {
          text,
          card,
          user: currentUser,
        },
        request,
      });

      return { comment };
    },
  },
  {
    name: 'manage_card_labels',
    description: 'Add or remove a board label on a card. Requires board editor role.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      required: ['cardId', 'labelId', 'action'],
      properties: {
        cardId: {
          type: 'string',
          description: 'ID of the card.',
        },
        labelId: {
          type: 'string',
          description: 'ID of the label belonging to the same board.',
        },
        action: {
          type: 'string',
          enum: ['add', 'remove'],
          description: 'Whether to add or remove the label.',
        },
      },
      additionalProperties: false,
    },
    async handler(rawArgs, { currentUser, request }) {
      const args = assertPlainObject(rawArgs);
      const cardId = assertId(args.cardId, 'cardId');
      const labelId = assertId(args.labelId, 'labelId');
      const action = assertEnum(args.action, 'action', ['add', 'remove'], { required: true });

      const { card, list, board, project } = await sails.helpers.cards
        .getPathToProjectById(cardId)
        .intercept('pathNotFound', () => new McpToolError('Card not found', 'NOT_FOUND'));

      await assertBoardEditorAccess(currentUser, board.id, 'Card not found');

      if (action === 'add') {
        const label = await Label.qm.getOneById(labelId, { boardId: board.id });
        if (!label) {
          throw new McpToolError('Label not found on board', 'NOT_FOUND');
        }

        const cardLabel = await sails.helpers.cardLabels.createOne
          .with({
            project,
            board,
            list,
            values: { card, label },
            actorUser: currentUser,
            request,
          })
          .intercept(
            'labelAlreadyInCard',
            () => new McpToolError('Label is already attached to this card', 'CONFLICT'),
          );

        return { action: 'added', cardLabel };
      }

      const existingCardLabel = await CardLabel.qm.getOneByCardIdAndLabelId(card.id, labelId);
      if (!existingCardLabel) {
        throw new McpToolError('Label is not attached to this card', 'NOT_FOUND');
      }

      const deletedCardLabel = await sails.helpers.cardLabels.deleteOne.with({
        project,
        board,
        list,
        card,
        record: existingCardLabel,
        actorUser: currentUser,
        request,
      });

      return { action: 'removed', cardLabel: deletedCardLabel };
    },
  },
  {
    name: 'manage_card_members',
    description: 'Assign or unassign a board member on a card. Requires board editor role.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: 'object',
      required: ['cardId', 'userId', 'action'],
      properties: {
        cardId: {
          type: 'string',
          description: 'ID of the card.',
        },
        userId: {
          type: 'string',
          description: 'ID of the board member user.',
        },
        action: {
          type: 'string',
          enum: ['add', 'remove'],
          description: 'Whether to assign (add) or unassign (remove) the user.',
        },
      },
      additionalProperties: false,
    },
    async handler(rawArgs, { currentUser, request }) {
      const args = assertPlainObject(rawArgs);
      const cardId = assertId(args.cardId, 'cardId');
      const userId = assertId(args.userId, 'userId');
      const action = assertEnum(args.action, 'action', ['add', 'remove'], { required: true });

      const { card, list, board, project } = await sails.helpers.cards
        .getPathToProjectById(cardId)
        .intercept('pathNotFound', () => new McpToolError('Card not found', 'NOT_FOUND'));

      await assertBoardEditorAccess(currentUser, board.id, 'Card not found');

      if (action === 'add') {
        const user = await User.qm.getOneById(userId);
        if (!user) {
          throw new McpToolError('User not found', 'NOT_FOUND');
        }

        const isBoardMember = await sails.helpers.users.isBoardMember(user.id, board.id);
        if (!isBoardMember) {
          throw new McpToolError('User is not a member of this board', 'NOT_FOUND');
        }

        const cardMembership = await sails.helpers.cardMemberships.createOne
          .with({
            project,
            board,
            list,
            values: { card, user },
            actorUser: currentUser,
            request,
          })
          .intercept(
            'userAlreadyCardMember',
            () => new McpToolError('User is already assigned to this card', 'CONFLICT'),
          );

        return { action: 'added', cardMembership };
      }

      const existingMembership = await CardMembership.qm.getOneByCardIdAndUserId(card.id, userId);
      if (!existingMembership) {
        throw new McpToolError('User is not assigned to this card', 'NOT_FOUND');
      }

      const user = await User.qm.getOneById(existingMembership.userId);

      const deletedMembership = await sails.helpers.cardMemberships.deleteOne.with({
        user,
        project,
        board,
        list,
        card,
        record: existingMembership,
        actorUser: currentUser,
        request,
      });

      return { action: 'removed', cardMembership: deletedMembership };
    },
  },
];

module.exports = {
  tools,
  computeNextPosition,
  sortByPosition,
  getAccessibleProjectsAndBoards,
  getFormattedBoard,
  getFormattedCard,
};
