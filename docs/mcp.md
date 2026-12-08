# Model Context Protocol (MCP) Server

PLANKA includes an opt-in, built-in [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server using the **Streamable HTTP** transport (stateless JSON-RPC 2.0 over `POST /api/mcp`). It allows AI agents and LLM clients (such as Claude Code, Cursor, VS Code Copilot, and custom agents) to inspect and manage PLANKA boards, lists, cards, tasks, labels, members, and comments directly.

## Enabling MCP

MCP is **disabled by default**. Set the following environment variable on the PLANKA server to enable it:

```bash
MCP_ENABLED=true
```

When disabled, `/api/mcp` responds with `404 Not Found`.

## Authentication & Permissions

`/api/mcp` uses PLANKA's standard API authentication and authorization:

- **API Key (recommended for AI agents):** Pass `X-Api-Key: <your-api-key>` (generated via User Settings or `POST /api/users/:id/api-key`).
- **Bearer Access Token:** Pass `Authorization: Bearer <access-token>`.

Every tool and resource enforces the authenticated user's exact PLANKA permissions (Admin, Project Manager, Board Editor, Board Viewer, or comment-only access). All write operations run through PLANKA's native helpers so real-time WebSocket updates, activity logs, webhooks, and notifications work identically to actions in the web UI.

## Client Configuration

### Claude Code / Cursor / Generic Streamable HTTP MCP Client

```json
{
  "mcpServers": {
    "planka": {
      "type": "http",
      "url": "https://your-planka-instance.example.com/api/mcp",
      "headers": {
        "X-Api-Key": "YOUR_PLANKA_API_KEY"
      }
    }
  }
}
```

### Quick Verification with `curl`

```bash
# Initialize session
curl -X POST http://localhost:3000/api/mcp \
  -H "Content-Type: application/json" \
  -H "X-Api-Key: YOUR_PLANKA_API_KEY" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}'

# List available tools
curl -X POST http://localhost:3000/api/mcp \
  -H "Content-Type: application/json" \
  -H "X-Api-Key: YOUR_PLANKA_API_KEY" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
```

## Available Tools

### Read Tools

| Tool | Description |
| --- | --- |
| `get_current_user` | Get the authenticated user's profile and role. |
| `list_projects` | List all accessible projects and their boards. |
| `get_board` | Get a board's ordered lists, cards, labels, members, and task completion counts. |
| `search_cards` | Search cards across one or all accessible boards by keyword, list, label, assignee, or due date. |
| `get_card` | Get full card details including description, labels, members, checklists/tasks, and comments. |
| `list_comments` | List comments on a card with pagination (`beforeId`). |

### Write Tools

| Tool | Required Role | Description |
| --- | --- | --- |
| `create_list` | Board Editor | Create a list on a board (auto-positioned at end if omitted). |
| `create_card` | Board Editor | Create a card in a list (auto-positioned at end if omitted). |
| `update_card` | Board Editor | Update a card's name, description, due date, completion status, or type. |
| `move_card` | Board Editor | Move a card to another list or board (auto-positioned at end if omitted). |
| `delete_card` | Board Editor | Permanently delete a card and its contents. |
| `create_task_list` | Board Editor | Create a checklist (task list) on a card. |
| `create_task` | Board Editor | Add a task item to a task list. |
| `update_task` | Board Editor | Update a task (completion, name, assignee, or position). |
| `add_comment` | Board Editor or `canComment` | Post a Markdown comment on a card. |
| `manage_card_labels` | Board Editor | Add or remove a board label on a card. |
| `manage_card_members` | Board Editor | Assign or unassign a board member on a card. |

## Available Resources

| URI / Template | Description |
| --- | --- |
| `planka://projects` | JSON list of all accessible projects and boards. |
| `planka://boards/{boardId}` | Full Kanban board overview. |
| `planka://cards/{cardId}` | Full card detail view. |
