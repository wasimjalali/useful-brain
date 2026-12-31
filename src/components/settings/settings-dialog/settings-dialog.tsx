"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import {
  Building2Icon,
  ChevronRightIcon,
  CpuIcon,
  LockIcon,
  MonitorIcon,
  MoonIcon,
  PlugIcon,
  SettingsIcon,
  SunIcon,
  UserRoundIcon,
  XIcon,
} from "@/components/icons";
import { ChatRetentionGroup, type SetChatRetention } from "@/components/settings/chat-retention-group";
import { ConnectorsSection } from "@/components/settings/connectors-section";
import type { SetConnector } from "@/components/settings/connector-switch";
import { ProfileGroup, type ChangePassword } from "@/components/settings/profile-group";
import { SettingsGroup, SettingsRow, SettingsRowsSkeleton } from "@/components/settings/settings-rows";
import { Features, WorkspaceForm, WorkspaceNames } from "@/components/settings/workspace-section";
import { SETTINGS_WINDOW } from "@/components/shell/overlay-windows";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from "@/components/ui/sidebar";
import { IconButton } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { Meter } from "@/ui/meter";
import { Segmented } from "@/ui/segmented";
import { Tip } from "@/ui/tip";
import type { ChatRetentionView } from "@/lib/contracts/chat-retention";
import type {
  ConnectorPanel,
  SettingsAccount,
  SettingsConnector,
  SettingsModelConfig,
  SettingsSection,
} from "@/lib/contracts/settings-view";
import { modelDisplayName } from "@/lib/labels";
import { useTheme, type ThemeChoice } from "@/lib/theme";
import { SOFTWARE_VERSION } from "@/lib/version";
import type { WorkspaceNames as Names } from "@/lib/workspace-branding";

export { SETTINGS_WINDOW };

// The narrowest phones have room for the three words alone.
const THEME_ICON = "size-4 max-[359px]:hidden";
const THEME_OPTIONS = [
  { value: "system", label: "System", icon: <MonitorIcon className={THEME_ICON} /> },
  { value: "light", label: "Light", icon: <SunIcon className={THEME_ICON} /> },
  { value: "dark", label: "Dark", icon: <MoonIcon className={THEME_ICON} /> },
];

type NavItem = { id: SettingsSection; label: string; icon: ReactNode };

// A new section is one more entry here and one more branch in SettingsBody. A new setting is a row in a section's group.
const PERSONAL_NAV: NavItem[] = [
  { id: "general", label: "General", icon: <SettingsIcon /> },
  { id: "account", label: "Account", icon: <UserRoundIcon /> },
];
const ADMIN_NAV: NavItem[] = [
  { id: "workspace", label: "Workspace", icon: <Building2Icon /> },
  { id: "connectors", label: "Connectors", icon: <PlugIcon /> },
  { id: "model", label: "Model and retrieval", icon: <CpuIcon /> },
];
const LABEL = Object.fromEntries([...PERSONAL_NAV, ...ADMIN_NAV].map((item) => [item.id, item.label])) as Record<
  SettingsSection,
  string
>;
const isAdminSection = (section: SettingsSection) => ADMIN_NAV.some((item) => item.id === section);

/** A model's display name on the right, and its raw id as the description when the two differ. */
function ModelRow({ title, id }: { title: string; id: string }) {
  const name = modelDisplayName(id);
  return (
    <SettingsRow description={name === id ? undefined : <span className="font-mono text-[11px]">{id}</span>} title={title}>
      {name}
    </SettingsRow>
  );
}

function Mono({ children }: { children: ReactNode }) {
  return <span className="font-mono text-xs tabular-nums">{children}</span>;
}

type SettingsProps = {
  account: SettingsAccount;
  /** Required for admins. Read from live config, never hard-coded. */
  config?: SettingsModelConfig;
  connectors?: SettingsConnector[];
  /** Admins only: how long chats are kept. Null where that can't be chosen: the demo. */
  chats?: ChatRetentionView | null;
  /** Set when loading the admin data failed. Shown in the admin sections only. */
  adminError?: string;
  /** True while the admin data is read: the admin sections show skeleton rows in place. */
  adminLoading?: boolean;
  /** Reads the admin data again after a failure. Left out when asking again can't help. */
  onRetryAdmin?: () => void;
  /** Admins only: saves the workspace names and resolves to an error message, or null once saved. */
  onSaveWorkspace?: (names: Names) => Promise<string | null>;
  /** Admins only: revokes or restores Support desk and resolves to an error message, or null once its row shows the change. */
  onSetSupportDesk?: SetConnector;
  /** Admins only: turns Claude and ChatGPT on or off, the same way. */
  onSetConnectedApps?: SetConnector;
  /** Admins only: turns files in chats on or off, the same way. */
  onSetChatFiles?: SetConnector;
  /** Admins only: changes how long chats are kept and resolves to an error message, or null once saved. */
  onSetChatRetention?: SetChatRetention;
  /** Changes the person's own password. Left out when the account has none. */
  onChangePassword?: ChangePassword;
  /** The person's own connected apps, at the end of Account. It reads its own data. */
  connectedApps?: ReactNode;
  /** The connector it opens on, in Connectors. */
  initialPanel?: ConnectorPanel;
  initialSection?: SettingsSection;
  isAdmin: boolean;
  onClose: () => void;
  onSignOut: () => void;
};

/** The groups each admin section fills in once its data is read, as rows in each. */
const LOADING_ROWS: Partial<Record<SettingsSection, number[]>> = { workspace: [2], connectors: [3, 1], model: [3, 5] };

/** What an admin section shows until its data is in: skeleton rows the size of the real ones, or the error and Retry. */
function AdminPending({ section, error, onRetry }: { section: SettingsSection; error?: string; onRetry?: () => void }) {
  if (error) return <ProblemAlert action={onRetry ? { label: "Retry", onClick: onRetry } : undefined}>{error}</ProblemAlert>;
  return (
    <div className="flex flex-col gap-6" role="status">
      <span className="sr-only">Loading settings</span>
      {LOADING_ROWS[section]?.map((rows, index) => <SettingsRowsSkeleton key={index} label rows={rows} />)}
    </div>
  );
}

function SettingsBody({
  section,
  account,
  config,
  connectors,
  chats,
  adminError,
  adminLoading,
  onRetryAdmin,
  onSaveWorkspace,
  onSetSupportDesk,
  onSetConnectedApps,
  onSetChatFiles,
  onSetChatRetention,
  onChangePassword,
  connectedApps,
  initialPanel,
  isAdmin,
  onSignOut,
}: SettingsProps & { section: SettingsSection }) {
  const { choice, resolved, setChoice } = useTheme();
  const [panel, setPanel] = useState<ConnectorPanel | null>(initialPanel ?? null);

  if (section === "general") {
    return (
      <>
        <SettingsGroup label="Appearance">
          <SettingsRow
            description={
              choice === "system"
                ? `Follows your device (${resolved === "dark" ? "dark" : "light"} now).`
                : `Always ${choice}.`
            }
            title="Theme"
          >
            <Segmented
              label="Theme"
              onChange={(value) => setChoice(value as ThemeChoice)}
              options={THEME_OPTIONS}
              value={choice}
            />
          </SettingsRow>
        </SettingsGroup>
        {/* An admin has them in Workspace. */}
        {isAdmin ? null : <WorkspaceNames />}
      </>
    );
  }

  if (section === "account") {
    return (
      <>
        <ProfileGroup account={account} onChangePassword={onChangePassword} onSignOut={onSignOut} />
        <SettingsGroup label="Access">
          {account.role ? (
            <SettingsRow
              // The admin role manages the workspace; it never widens what answers can read.
              description={isAdmin ? "Admin doesn't grant read access to documents." : undefined}
              title="Role"
            >
              {account.role}
            </SettingsRow>
          ) : null}
          {account.department ? <SettingsRow title="Department">{account.department}</SettingsRow> : null}
          <SettingsRow description="Answers only use documents you can read." title="Documents you can read">
            {account.totalDocuments ? (
              <Meter
                className="w-24"
                label="Documents you can read"
                percent={(account.readableDocuments / account.totalDocuments) * 100}
                valueText={`${account.readableDocuments} of ${account.totalDocuments}`}
              />
            ) : null}
            <Mono>
              {account.totalDocuments === undefined
                ? account.readableDocuments
                : `${account.readableDocuments} of ${account.totalDocuments}`}
            </Mono>
          </SettingsRow>
        </SettingsGroup>
        {connectedApps}
      </>
    );
  }

  if (!isAdmin) return null;
  const pending =
    adminError || adminLoading ? <AdminPending error={adminError} onRetry={onRetryAdmin} section={section} /> : null;

  if (section === "workspace") {
    return (
      <>
        {onSaveWorkspace ? <WorkspaceForm onSave={onSaveWorkspace} /> : null}
        {pending ?? (
          <>
            {chats ? <ChatRetentionGroup chats={chats} onSet={onSetChatRetention} /> : null}
            <Features connectors={connectors ?? []} onSetChatFiles={onSetChatFiles} onSetConnectedApps={onSetConnectedApps} />
          </>
        )}
      </>
    );
  }

  if (pending) return pending;

  if (section === "model" && config) {
    return (
      <>
        <SettingsGroup label="Models">
          <ModelRow id={config.answerModel} title="Answer" />
          <ModelRow id={config.embeddingModel} title="Embeddings" />
          <ModelRow id={config.rerankerModel} title="Reranker" />
        </SettingsGroup>
        <SettingsGroup label="Retrieval">
          <SettingsRow description="How passages are found for a question." title="Search">
            {config.retrieval}
          </SettingsRow>
          <SettingsRow description="The most passages the model reads for one answer." title="Passages per answer">
            <Mono>{config.passagesPerAnswer}</Mono>
          </SettingsRow>
          <SettingsRow description="Weaker matches than this are left out." title="Rerank floor">
            <Mono>{config.rerankFloor}</Mono>
          </SettingsRow>
          <SettingsRow description="The version of your documents that answers use now." title="Active generation">
            <Mono>{config.activeGeneration}</Mono>
          </SettingsRow>
          <SettingsRow description="Changes only through a measured eval." title="Configuration version">
            {/* Focusable, so the keyboard reaches the full version in its hint. */}
            <Tip text={config.configVersion}>
              <span className="ub-ring block max-w-56 truncate rounded-sm font-mono text-xs" tabIndex={0}>
                {config.configVersion}
              </span>
            </Tip>
          </SettingsRow>
        </SettingsGroup>
      </>
    );
  }

  if (section === "connectors") {
    return (
      <ConnectorsSection
        connectors={connectors ?? []}
        onPanel={setPanel}
        onSetSupportDesk={onSetSupportDesk}
        panel={panel}
      />
    );
  }

  return null;
}

/**
 * Settings laid out as shadcn's "sidebar in a dialog" block: the base Sidebar as the section nav, a breadcrumb header
 * and a body column. It fills its box: the nav and header stay put, and only the body scrolls, keeping each section's
 * own scroll position. SettingsDialog puts it in the app window at SETTINGS_WINDOW; /design-check shows it still.
 */
export function SettingsPanel(props: SettingsProps) {
  const { initialPanel, isAdmin, onClose } = props;
  const initialSection = initialPanel ? "connectors" : (props.initialSection ?? "general");
  const [section, setSection] = useState<SettingsSection>(
    isAdminSection(initialSection) && !isAdmin ? "general" : initialSection,
  );
  const body = useRef<HTMLDivElement>(null);
  const scrolled = useRef(new Map<SettingsSection, number>());
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = scrolled.current.get(section) ?? 0;
  }, [section]);

  function renderNav(item: NavItem) {
    const on = item.id === section;
    return (
      <SidebarMenuItem className="max-md:flex-auto" key={item.id}>
        <SidebarMenuButton
          aria-current={on ? "page" : undefined}
          className="ub-ring h-[34px] max-md:h-11 gap-2.5 px-2.5 text-[13px] text-foreground transition-[background-color,color,scale] duration-(--app-dur-tone) not-disabled:active:scale-(--app-press) hover:bg-hover focus-visible:outline-transparent data-active:bg-fill-picked data-active:font-medium data-active:shadow-picked [&_svg]:text-foreground-3 max-md:justify-center max-md:[&_svg]:hidden"
          isActive={on}
          onClick={() => setSection(item.id)}
          type="button"
        >
          {item.icon}
          <span>{item.label}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  }

  return (
    <SidebarProvider
      className="relative h-full min-h-0 items-stretch overflow-hidden rounded-2xl max-md:flex-col"
      cookieName={null}
      keyboardShortcut={null}
      mobileBreakpoint={null}
    >
      <Sidebar aria-label="Settings sections" className="h-auto w-52 shrink-0 self-stretch bg-sidebar py-3 md:pb-10 max-md:w-full max-md:border-b max-md:border-border max-md:py-1" collapsible="none" role="navigation">
        <SidebarContent>
          <SidebarGroup className="px-2.5 py-1">
            <SidebarGroupContent>
              <SidebarMenu className="gap-px max-md:flex-row max-md:flex-wrap">{PERSONAL_NAV.map(renderNav)}</SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
          {isAdmin ? (
            <SidebarGroup className="px-2.5 py-1">
              <SidebarGroupLabel className="h-7 px-2.5 text-xs leading-4 font-medium text-muted-foreground max-md:hidden">Admin</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu className="gap-px max-md:flex-row max-md:flex-wrap">{ADMIN_NAV.map(renderNav)}</SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ) : null}
        </SidebarContent>
      </Sidebar>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 pl-6 pr-3 max-md:pl-4 max-md:[&>button]:size-11">
          <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
            <ol className="flex items-center gap-1.5 text-[13px] leading-5 text-muted-foreground">
              <li>Settings</li>
              <li aria-hidden="true" className="inline-flex">
                <ChevronRightIcon className="size-3.5" />
              </li>
              <li className="min-w-0">
                <h2 aria-current="page" className="truncate font-medium text-foreground">
                  {LABEL[section]}
                </h2>
              </li>
            </ol>
          </nav>
          {section === "model" && isAdmin ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-fill py-0.5 pl-1.5 pr-2 text-[11px] text-muted-foreground">
              <LockIcon aria-hidden="true" className="size-3" />
              Read-only
            </span>
          ) : null}
          <IconButton aria-label="Close settings" onClick={onClose}>
            <XIcon className="size-4" />
          </IconButton>
        </header>
        {/* Focusable, so the keyboard can scroll a section that has no control of its own. */}
        <div
          aria-label={LABEL[section]}
          className="ub-ring-inset flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 pb-6 max-md:px-4"
          data-settings-body=""
          onScroll={(event) => scrolled.current.set(section, event.currentTarget.scrollTop)}
          ref={body}
          role="region"
          tabIndex={0}
        >
          <SettingsBody {...props} section={section} />
        </div>
      </div>
      {/* The foot of the sections, or of the window on a phone, where the sections are on top. */}
      <p className="shrink-0 border-border text-xs leading-4 text-muted-foreground max-md:border-t max-md:px-4 max-md:py-2 md:absolute md:bottom-4 md:left-5">
        {SOFTWARE_VERSION}
      </p>
    </SidebarProvider>
  );
}

export function SettingsDialog(props: SettingsProps) {
  return (
    // One size for every section, so switching sections never moves the window.
    <Dialog
      ariaLabel="Settings"
      height={SETTINGS_WINDOW.height}
      onClose={props.onClose}
      top={SETTINGS_WINDOW.top}
      width={SETTINGS_WINDOW.width}
    >
      <SettingsPanel {...props} />
    </Dialog>
  );
}
