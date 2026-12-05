/**
 * Sidebar slot contract: the registrant-side props composition for the
 * layout-owned `sidebar` slot, plus the holes this shell declares. The shell
 * owns column geometry (fold state machine, live clock);
 * everything between the section header and the list bottom is the
 * `sidebar.workspaces` registrant's (ui-workspace), and the foot is the
 * `sidebar.settings` registrant's (ui-settings), followed by optional footer
 * actions in `sidebar.footer.action`.
 */
import type { PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: pulls ui-layout's SlotMap merge (the 'sidebar' entry) into every
// program that sees this contract, so PropsRuntime<'sidebar'> resolves.
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { WorkspaceId } from '@deepseek-ai/dsh-client-runtime/client'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /**
     * The workspace/session browsing region: section header, search, the
     * grouped/flat session list, and every workspace dialog. Declared by this
     * package's 'sidebar' entry (declaring is claiming); ui-workspace
     * registers the browser.
     */
    'sidebar.workspaces': { kind: 'single'; scope: 'root'; owner: SidebarSectionOwnerProps }
    /**
     * The settings seat at the sidebar foot. Declared by this package's
     * 'sidebar' entry; ui-settings registers its trigger row + modal panel.
     * The sidebar passes only its column state — it holds no settings state.
     */
    'sidebar.settings': { kind: 'single'; scope: 'root'; owner: SidebarSettingsOwnerProps }
    /**
     * Optional actions beside Settings at the sidebar foot. Declared by this
     * package's 'sidebar' entry; each action receives only the column state.
     */
    'sidebar.footer.action': { kind: 'list'; scope: 'root'; owner: SidebarFooterActionOwnerProps }
    /**
     * The workbench: the icon rail down the content column's left edge,
     * aggregating the user's tool plugins (成果日历 / 看板 / 画布 …) as icon
     * buttons. Declared by this package's 'sidebar' entry; each tool plugin
     * registers one list entry whose icon opens the plugin's own floating
     * panel/overlay. The shell owns only the rail geometry; occupants own
     * their icons (and the legacy card form while 'cards' survives).
     */
    'sidebar.workbench': { kind: 'list'; scope: 'root'; owner: SidebarWorkbenchOwnerProps }
    /**
     * The todo board: a fixed-height section between the workbench and the
     * workspace browser (待办事项), a sibling of both. Declared by this
     * package's 'sidebar' entry; ui-todo registers the whole section
     * (header with count badge + clear-done action, scrollable fixed-height
     * list, add input). The shell owns nothing but the seat's position.
     */
    'sidebar.todo': { kind: 'single'; scope: 'root'; owner: SidebarTodoOwnerProps }
  }
}

/**
 * Owner share of the browser hole — the only facts crossing the shell/region
 * boundary. Business data and actions arrive through the region's own inject.
 */
export interface SidebarSectionOwnerProps {
  /** Shell fold-state output: wide renders the full browser, rail the icon column. */
  wide: boolean
  /** Rail icons request expansion; the browser rides the wide flip for focus. */
  expandSidebar: () => void
}

/**
 * Owner share of the sidebar settings seat: the seat lives in the icon rail
 * permanently, so the shell always passes wide:false (icon form), in both
 * column states.
 */
export interface SidebarSettingsOwnerProps {
  /** Always false: the seat renders its rail icon form. */
  wide: boolean
}

/** Owner share of an action rendered beside Settings at the rail foot. */
export interface SidebarFooterActionOwnerProps {
  /** Always false: the seat renders its rail icon form. */
  wide: boolean
}

/** Owner share of the workbench icon rail: the column display state and form. */
export interface SidebarWorkbenchOwnerProps {
  /** Whether the sidebar renders wide content (false = 56px rail). */
  wide: boolean
  /**
   * Rendering form the shell asks for: 'rail' is a 32px icon button in the
   * left icon column (it opens the occupant's own floating panel); 'cards'
   * is the legacy full-width entry card. The shell currently always passes
   * 'rail'; occupants that predate the field simply never see it and keep
   * rendering cards.
   */
  variant: 'cards' | 'rail'
}

/** Owner share of the todo-board section: the column display state only. */
export interface SidebarTodoOwnerProps {
  /** Whether the sidebar renders wide content (false = 56px rail). */
  wide: boolean
}

/**
 * Registrant-private injected share (arrives via the register inject
 * factory). The shell keeps only its own controls: starting a Session from
 * the New Session button and toggling the column.
 */
export type SidebarRootInjected = {
  /**
   * Start a New Session: with a workspace, reuse-or-create its blank session
   * and open it; without one, inherit the current Session Workspace, then the
   * recent Workspace, or clear into the New Session pure view when none exist.
   */
  startSession: (workspaceId?: WorkspaceId) => void
  /** Toggle the sidebar column through the layout service. */
  toggleSidebar: () => void
}

/**
 * Full component props: layout owner state/actions plus the declared holes'
 * render shares, this package's injected callbacks, and the standard locale
 * seat. No store is registered.
 */
export type SidebarRootComponentProps =
  PropsRuntime<'sidebar'>
  & PropsRenderSlots<'sidebar.workspaces' | 'sidebar.settings' | 'sidebar.footer.action' | 'sidebar.workbench' | 'sidebar.todo'>
  & SidebarRootInjected & PropsLocale<'sidebar'>
