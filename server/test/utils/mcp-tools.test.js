/*!
 * Copyright (c) 2024 PLANKA Software GmbH
 * Licensed under the Fair Use License: https://github.com/plankanban/planka/blob/master/LICENSE.md
 */

const { expect } = require('chai');

const { POSITION_GAP } = require('../../constants');
const { handleMcpPayload } = require('../../utils/mcp');
const { computeNextPosition } = require('../../utils/mcp/tools');
const { assertId, assertIsoDate, McpToolError } = require('../../utils/mcp/validators');
const mcpHandleController = require('../../api/controllers/mcp/handle');
const mcpMethodNotAllowedController = require('../../api/controllers/mcp/method-not-allowed');

const createCodedError = (code) => Object.assign(new Error(code), { code });

const wrapInterceptable = (promise) => {
  const wrapped = promise;
  wrapped.intercept = (code, handler) =>
    wrapInterceptable(
      promise.catch((err) => {
        if (err === code || (err && err.code === code)) {
          throw handler(err);
        }
        throw err;
      }),
    );
  return wrapped;
};

describe('MCP validators and helpers', () => {
  it('validates PLANKA record IDs', () => {
    expect(assertId('1357158568008091264', 'id')).to.equal('1357158568008091264');
    expect(() => assertId('0', 'id')).to.throw(McpToolError);
    expect(() => assertId('abc', 'id')).to.throw(McpToolError);
    expect(() => assertId('9999999999999999999', 'id')).to.throw(McpToolError);
    expect(() => assertId(undefined, 'id')).to.throw(McpToolError);
    expect(assertId(undefined, 'id', { required: false })).to.equal(undefined);
    expect(assertId(null, 'id', { allowNull: true })).to.equal(null);
  });

  it('validates ISO 8601 dates', () => {
    expect(assertIsoDate('2026-12-31T17:00:00.000Z', 'dueDate')).to.equal(
      '2026-12-31T17:00:00.000Z',
    );
    expect(assertIsoDate(null, 'dueDate', { allowNull: true })).to.equal(null);
    expect(() => assertIsoDate('not-a-date', 'dueDate')).to.throw(McpToolError);
  });

  it('computes next position using POSITION_GAP', () => {
    expect(computeNextPosition([])).to.equal(POSITION_GAP);
    expect(computeNextPosition([{ position: 65536 }, { position: 131072 }])).to.equal(
      131072 + POSITION_GAP,
    );
    expect(computeNextPosition([{ position: null }])).to.equal(POSITION_GAP);
  });
});

describe('MCP controllers feature flag', () => {
  let previousSails;

  beforeEach(() => {
    previousSails = global.sails;
  });

  afterEach(() => {
    global.sails = previousSails;
  });

  it('returns 404 when MCP_ENABLED is false', async () => {
    global.sails = { config: { custom: { mcpEnabled: false, version: '2.3.1' } } };

    let notFoundCalled = false;
    const ctx = {
      req: { body: { jsonrpc: '2.0', id: 1, method: 'ping' }, currentUser: { id: '1' } },
      res: {
        notFound() {
          notFoundCalled = true;
          return 'not-found';
        },
      },
    };

    const handleRes = await mcpHandleController.fn.call(ctx);
    expect(handleRes).to.equal('not-found');
    expect(notFoundCalled).to.equal(true);

    notFoundCalled = false;
    const methodRes = await mcpMethodNotAllowedController.fn.call(ctx);
    expect(methodRes).to.equal('not-found');
    expect(notFoundCalled).to.equal(true);
  });

  it('returns 405 with Allow: POST for GET/DELETE when MCP_ENABLED is true', async () => {
    global.sails = { config: { custom: { mcpEnabled: true, version: '2.3.1' } } };

    const headers = {};
    let statusCode;
    let payload;

    const ctx = {
      res: {
        set(name, value) {
          headers[name] = value;
        },
        status(code) {
          statusCode = code;
          return {
            json(body) {
              payload = body;
              return body;
            },
          };
        },
      },
    };

    await mcpMethodNotAllowedController.fn.call(ctx);
    expect(statusCode).to.equal(405);
    expect(headers.Allow).to.equal('POST');
    expect(payload.code).to.equal('E_METHOD_NOT_ALLOWED');
  });
});

describe('MCP tools and resources execution', () => {
  const savedGlobals = {};
  const GLOBAL_KEYS = [
    'sails',
    'User',
    'Project',
    'Board',
    'BoardMembership',
    'List',
    'Card',
    'Label',
    'CardLabel',
    'CardMembership',
    'TaskList',
    'Task',
    'Comment',
  ];

  const adminUser = {
    id: '10',
    name: 'Admin Alice',
    username: 'alice',
    email: 'alice@example.com',
    role: 'admin',
  };

  const viewerUser = {
    id: '20',
    name: 'Viewer Bob',
    username: 'bob',
    email: 'bob@example.com',
    role: 'boardUser',
  };

  const project = { id: '100', name: 'Core Product', description: 'Main roadmap' };
  const board = {
    id: '200',
    projectId: '100',
    name: 'Sprint 1',
    position: 65536,
    defaultView: 'kanban',
    defaultCardType: 'project',
  };
  const todoList = { id: '300', boardId: '200', name: 'To Do', type: 'active', position: 65536 };
  const doneList = { id: '301', boardId: '200', name: 'Done', type: 'closed', position: 131072 };
  const archiveList = { id: '302', boardId: '200', name: null, type: 'archive', position: null };
  const labelBug = { id: '400', boardId: '200', name: 'Bug', color: 'berry-red', position: 65536 };
  const card1 = {
    id: '500',
    boardId: '200',
    listId: '300',
    creatorUserId: '10',
    type: 'project',
    position: 65536,
    name: 'Fix login redirect',
    description: 'Redirect fails after OIDC callback',
    dueDate: '2026-12-20T00:00:00.000Z',
    isDueCompleted: false,
    isClosed: false,
    commentsTotal: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
  };
  const taskList1 = {
    id: '600',
    cardId: '500',
    name: 'Checklist',
    position: 65536,
    showOnFrontOfCard: true,
    hideCompletedTasks: false,
  };
  const task1 = {
    id: '700',
    taskListId: '600',
    name: 'Add regression test',
    isCompleted: false,
    position: 65536,
    assigneeUserId: '10',
    linkedCardId: null,
  };
  const comment1 = {
    id: '800',
    cardId: '500',
    userId: '10',
    text: 'Investigating callback state',
    createdAt: '2026-12-02T00:00:00.000Z',
    updatedAt: null,
  };

  let membershipsByUserAndBoard;
  let capturedCalls;

  beforeEach(() => {
    GLOBAL_KEYS.forEach((key) => {
      savedGlobals[key] = global[key];
    });

    capturedCalls = [];
    membershipsByUserAndBoard = {
      '10:200': { userId: '10', boardId: '200', role: 'editor', canComment: null },
      '20:200': { userId: '20', boardId: '200', role: 'viewer', canComment: true },
    };

    global.User = {
      Roles: { ADMIN: 'admin', PROJECT_OWNER: 'projectOwner', BOARD_USER: 'boardUser' },
      qm: {
        getByIds: async (ids) => [adminUser, viewerUser].filter((u) => ids.includes(u.id)),
        getOneById: async (id) => [adminUser, viewerUser].find((u) => u.id === id) || null,
      },
    };

    global.Project = {
      qm: {
        getShared: async () => [project],
        getByIds: async (ids) => (ids.includes(project.id) ? [project] : []),
      },
    };

    global.Board = {
      qm: {
        getByIds: async (ids, { exceptProjectIdOrIds = [] } = {}) =>
          ids.includes(board.id) && !exceptProjectIdOrIds.includes(board.projectId) ? [board] : [],
        getByProjectIds: async (ids) => (ids.includes(project.id) ? [board] : []),
      },
    };

    global.BoardMembership = {
      Roles: { EDITOR: 'editor', VIEWER: 'viewer' },
      qm: {
        getByUserId: async (userId) =>
          Object.values(membershipsByUserAndBoard).filter((m) => m.userId === userId),
        getByBoardId: async (boardId) =>
          Object.values(membershipsByUserAndBoard).filter((m) => m.boardId === boardId),
        getOneByBoardIdAndUserId: async (boardId, userId) =>
          membershipsByUserAndBoard[`${userId}:${boardId}`] || null,
      },
    };

    global.List = {
      Types: { ACTIVE: 'active', CLOSED: 'closed', ARCHIVE: 'archive', TRASH: 'trash' },
      KANBAN_TYPES: ['active', 'closed'],
      qm: {
        getByBoardId: async () => [todoList, doneList, archiveList],
        getOneById: async (id, { boardId } = {}) =>
          [todoList, doneList, archiveList].find(
            (l) => l.id === id && (!boardId || l.boardId === boardId),
          ) || null,
      },
    };

    global.Card = {
      Types: { PROJECT: 'project', STORY: 'story' },
      qm: {
        getByListIds: async (listIds) => (listIds.includes(card1.listId) ? [card1] : []),
        getByListId: async (listId) => (listId === card1.listId ? [card1] : []),
      },
    };

    global.Label = {
      qm: {
        getByBoardId: async () => [labelBug],
        getOneById: async (id) => (id === labelBug.id ? labelBug : null),
      },
    };

    global.CardLabel = {
      qm: {
        getByCardId: async () => [{ id: '900', cardId: '500', labelId: '400' }],
        getByCardIds: async () => [{ id: '900', cardId: '500', labelId: '400' }],
        getOneByCardIdAndLabelId: async (cardId, labelId) =>
          cardId === '500' && labelId === '400'
            ? { id: '900', cardId: '500', labelId: '400' }
            : null,
      },
    };

    global.CardMembership = {
      qm: {
        getByCardId: async () => [{ id: '950', cardId: '500', userId: '10' }],
        getByCardIds: async () => [{ id: '950', cardId: '500', userId: '10' }],
        getOneByCardIdAndUserId: async (cardId, userId) =>
          cardId === '500' && userId === '10' ? { id: '950', cardId: '500', userId: '10' } : null,
      },
    };

    global.TaskList = {
      qm: {
        getByCardId: async () => [taskList1],
        getByCardIds: async () => [taskList1],
      },
    };

    global.Task = {
      qm: {
        getByTaskListId: async () => [task1],
        getByTaskListIds: async () => [task1],
      },
    };

    global.Comment = {
      qm: {
        getByCardId: async () => [comment1],
      },
    };

    global.sails = {
      helpers: {
        utils: {
          mapRecords: (records, key = 'id', unique = false) => {
            const values = records.map((r) => r[key]).filter(Boolean);
            return unique ? Array.from(new Set(values)) : values;
          },
        },
        users: {
          getManagerProjectIds: async () => [],
          isProjectManager: async () => false,
          isBoardMember: async (userId, boardId) =>
            Boolean(membershipsByUserAndBoard[`${userId}:${boardId}`]),
          presentMany: (users) => users,
        },
        lists: {
          isFinite: (list) => list.type === 'active' || list.type === 'closed',
          getPathToProjectById: (id) => {
            const list = [todoList, doneList, archiveList].find((l) => l.id === id);
            if (!list) {
              return wrapInterceptable(Promise.reject(createCodedError('pathNotFound')));
            }
            return wrapInterceptable(Promise.resolve({ list, board, project }));
          },
          createOne: {
            with: async (payload) => {
              capturedCalls.push({ helper: 'lists.createOne', payload });
              return { id: '399', ...payload.values, boardId: payload.values.board.id };
            },
          },
        },
        boards: {
          getPathToProjectById: (id) => {
            if (id !== board.id) {
              return wrapInterceptable(Promise.reject(createCodedError('pathNotFound')));
            }
            return wrapInterceptable(Promise.resolve({ board, project }));
          },
        },
        cards: {
          getPathToProjectById: (id) => {
            if (id !== card1.id) {
              return wrapInterceptable(Promise.reject(createCodedError('pathNotFound')));
            }
            return wrapInterceptable(
              Promise.resolve({ card: card1, list: todoList, board, project }),
            );
          },
          createOne: {
            with: (payload) => {
              capturedCalls.push({ helper: 'cards.createOne', payload });
              return wrapInterceptable(
                Promise.resolve({
                  id: '501',
                  name: payload.values.name,
                  position: payload.values.position,
                  listId: payload.values.list.id,
                  boardId: payload.values.board.id,
                }),
              );
            },
          },
          updateOne: {
            with: (payload) => {
              capturedCalls.push({ helper: 'cards.updateOne', payload });
              return wrapInterceptable(
                Promise.resolve({
                  ...payload.record,
                  ...payload.values,
                  listId: payload.values.list ? payload.values.list.id : payload.record.listId,
                }),
              );
            },
          },
          deleteOne: {
            with: async (payload) => {
              capturedCalls.push({ helper: 'cards.deleteOne', payload });
              return payload.record;
            },
          },
        },
        taskLists: {
          getPathToProjectById: (id) => {
            if (id !== taskList1.id) {
              return wrapInterceptable(Promise.reject(createCodedError('pathNotFound')));
            }
            return wrapInterceptable(
              Promise.resolve({ taskList: taskList1, card: card1, list: todoList, board, project }),
            );
          },
          createOne: {
            with: async (payload) => {
              capturedCalls.push({ helper: 'taskLists.createOne', payload });
              return { id: '601', name: payload.values.name, position: payload.values.position };
            },
          },
        },
        tasks: {
          getPathToProjectById: (id) => {
            if (id !== task1.id) {
              return wrapInterceptable(Promise.reject(createCodedError('pathNotFound')));
            }
            return wrapInterceptable(
              Promise.resolve({
                task: task1,
                taskList: taskList1,
                card: card1,
                list: todoList,
                board,
                project,
              }),
            );
          },
          createOne: {
            with: async (payload) => {
              capturedCalls.push({ helper: 'tasks.createOne', payload });
              return { id: '701', name: payload.values.name, position: payload.values.position };
            },
          },
          updateOne: {
            with: async (payload) => {
              capturedCalls.push({ helper: 'tasks.updateOne', payload });
              return { ...payload.record, ...payload.values };
            },
          },
        },
        comments: {
          createOne: {
            with: async (payload) => {
              capturedCalls.push({ helper: 'comments.createOne', payload });
              return { id: '801', text: payload.values.text, cardId: payload.values.card.id };
            },
          },
        },
        cardLabels: {
          createOne: {
            with: (payload) => {
              capturedCalls.push({ helper: 'cardLabels.createOne', payload });
              return wrapInterceptable(
                Promise.resolve({
                  id: '901',
                  cardId: payload.values.card.id,
                  labelId: payload.values.label.id,
                }),
              );
            },
          },
          deleteOne: {
            with: async (payload) => {
              capturedCalls.push({ helper: 'cardLabels.deleteOne', payload });
              return payload.record;
            },
          },
        },
        cardMemberships: {
          createOne: {
            with: (payload) => {
              capturedCalls.push({ helper: 'cardMemberships.createOne', payload });
              return wrapInterceptable(
                Promise.resolve({
                  id: '951',
                  cardId: payload.values.card.id,
                  userId: payload.values.user.id,
                }),
              );
            },
          },
          deleteOne: {
            with: async (payload) => {
              capturedCalls.push({ helper: 'cardMemberships.deleteOne', payload });
              return payload.record;
            },
          },
        },
      },
    };
  });

  afterEach(() => {
    GLOBAL_KEYS.forEach((key) => {
      global[key] = savedGlobals[key];
    });
  });

  const callTool = (name, args, user = adminUser) =>
    handleMcpPayload(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      },
      { currentUser: user, request: {}, serverVersion: '2.3.1' },
    );

  it('lists all 17 tools', async () => {
    const res = await handleMcpPayload(
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { currentUser: adminUser, request: {}, serverVersion: '2.3.1' },
    );

    expect(res.body.result.tools).to.have.lengthOf(17);
  });

  it('returns accessible projects and nested boards in list_projects', async () => {
    const res = await callTool('list_projects', {});
    const data = res.body.result.structuredContent;

    expect(data.projects).to.have.lengthOf(1);
    expect(data.projects[0].name).to.equal('Core Product');
    expect(data.projects[0].boards[0].id).to.equal('200');
  });

  it('returns structured board view in get_board excluding archive by default', async () => {
    const res = await callTool('get_board', { boardId: '200' });
    const data = res.body.result.structuredContent;

    expect(data.lists).to.have.lengthOf(2);
    expect(data.lists[0].name).to.equal('To Do');
    expect(data.lists[0].cards).to.have.lengthOf(1);
    expect(data.lists[0].cards[0].labels[0].name).to.equal('Bug');
    expect(data.lists[0].cards[0].tasksSummary).to.deep.equal({ total: 1, completed: 0 });
  });

  it('filters cards in search_cards by query, label, assignee, and dueOnly', async () => {
    const matchRes = await callTool('search_cards', {
      query: 'oidc',
      labelId: '400',
      assigneeUserId: '10',
      dueOnly: true,
    });
    expect(matchRes.body.result.structuredContent.total).to.equal(1);

    const noMatchRes = await callTool('search_cards', { query: 'nonexistent' });
    expect(noMatchRes.body.result.structuredContent.total).to.equal(0);
  });

  it('returns detailed card context in get_card', async () => {
    const res = await callTool('get_card', { cardId: '500' });
    const data = res.body.result.structuredContent;

    expect(data.name).to.equal('Fix login redirect');
    expect(data.taskLists[0].tasks[0].name).to.equal('Add regression test');
    expect(data.comments[0].text).to.equal('Investigating callback state');
  });

  it('creates a card with auto-computed next position and enforces editor role', async () => {
    const res = await callTool('create_card', { listId: '300', name: 'New AI task' });
    expect(res.body.result.isError).to.equal(undefined);
    expect(res.body.result.structuredContent.card.position).to.equal(65536 + POSITION_GAP);

    const forbidden = await callTool(
      'create_card',
      { listId: '300', name: 'Unauthorized card' },
      viewerUser,
    );
    expect(forbidden.body.result.isError).to.equal(true);
    expect(forbidden.body.result.content[0].text).to.include('editor role required');
  });

  it('moves a card to a finite list and to archive list', async () => {
    const res = await callTool('move_card', { cardId: '500', listId: '301' });
    expect(res.body.result.structuredContent.card.listId).to.equal('301');
    expect(capturedCalls[0].payload.values.position).to.equal(POSITION_GAP);

    const archiveRes = await callTool('move_card', { cardId: '500', listId: '302' });
    expect(archiveRes.body.result.structuredContent.card.listId).to.equal('302');
    expect(capturedCalls[1].payload.values.position).to.equal(null);
  });

  it('allows viewer with canComment to add_comment and blocks viewer without canComment', async () => {
    const allowed = await callTool(
      'add_comment',
      { cardId: '500', text: 'Looks good' },
      viewerUser,
    );
    expect(allowed.body.result.isError).to.equal(undefined);
    expect(allowed.body.result.structuredContent.comment.text).to.equal('Looks good');

    membershipsByUserAndBoard['20:200'].canComment = false;
    const blocked = await callTool(
      'add_comment',
      { cardId: '500', text: 'Should fail' },
      viewerUser,
    );
    expect(blocked.body.result.isError).to.equal(true);
  });

  it('manages card labels, card members, tasks, and card deletion', async () => {
    const addLabel = await callTool('manage_card_labels', {
      cardId: '500',
      labelId: '400',
      action: 'add',
    });
    expect(addLabel.body.result.structuredContent.action).to.equal('added');

    const removeLabel = await callTool('manage_card_labels', {
      cardId: '500',
      labelId: '400',
      action: 'remove',
    });
    expect(removeLabel.body.result.structuredContent.action).to.equal('removed');

    const addMember = await callTool('manage_card_members', {
      cardId: '500',
      userId: '10',
      action: 'add',
    });
    expect(addMember.body.result.structuredContent.action).to.equal('added');

    const updateTask = await callTool('update_task', {
      taskId: '700',
      isCompleted: true,
    });
    expect(updateTask.body.result.structuredContent.task.isCompleted).to.equal(true);

    const deleted = await callTool('delete_card', { cardId: '500' });
    expect(deleted.body.result.structuredContent.deletedCard.id).to.equal('500');
  });

  it('reads planka://projects, planka://boards/{id}, and planka://cards/{id} resources', async () => {
    const projectsRes = await handleMcpPayload(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'resources/read',
        params: { uri: 'planka://projects' },
      },
      { currentUser: adminUser, request: {}, serverVersion: '2.3.1' },
    );
    expect(JSON.parse(projectsRes.body.result.contents[0].text).projects).to.have.lengthOf(1);

    const boardRes = await handleMcpPayload(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'resources/read',
        params: { uri: 'planka://boards/200' },
      },
      { currentUser: adminUser, request: {}, serverVersion: '2.3.1' },
    );
    expect(JSON.parse(boardRes.body.result.contents[0].text).id).to.equal('200');

    const cardRes = await handleMcpPayload(
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'resources/read',
        params: { uri: 'planka://cards/500' },
      },
      { currentUser: adminUser, request: {}, serverVersion: '2.3.1' },
    );
    expect(JSON.parse(cardRes.body.result.contents[0].text).id).to.equal('500');
  });
});
