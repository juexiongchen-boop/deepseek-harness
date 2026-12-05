# OpenPencil for DSH

The OpenPencil workbench button opens the local editor at `http://127.0.0.1:1420/` in an independent right-edge drawer. Closing the drawer leaves the conversation and other plugins' panels unchanged. The editor and MCP connection indicators use `/open-pencil/status`; when the editor is offline, the drawer displays startup instructions.

The client registers only in `sidebar.workbench`. The `shell.sidepanel` slot accepts a single component, so the drawer does not register there or change the layout service's sidepanel state. This allows OpenPencil to coexist with the knowledge graph, which owns that slot in the local profile.
