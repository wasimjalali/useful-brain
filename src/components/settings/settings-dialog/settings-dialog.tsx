"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import {
  ChevronRightIcon,
  CpuIcon,
  LockIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  PlugIcon,
  SettingsIcon,
  SunIcon,
  UserRoundIcon,
  XIcon,
} from "@/components/icons";
import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import { ConnectorLogo } from "@/components/connector-logo";
import { StateTag } from "@/components/settings/connector-parts";
import { DriveConnector } from "@/components/settings/drive-connector";
import { GithubConnector } from "@/components/settings/github-connector";
import { SettingsGroup, SettingsRow, SettingsRowsSkeleton } from "@/components/settings/settings-rows";
import { SETTINGS_WINDOW } from "@/components/shell/overlay-windows";
import { useWorkspaceBranding } from "@/components/shell/workspace-branding";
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
import { Button, IconButton } from "@/ui/button";
import { Dialog } from "@/ui/dialog";
import { RowInput } from "@/ui/field";
import { InlineAlert } from "@/ui/inline-alert";
import { Meter } from "@/ui/meter";
import { Segmented } from "@/ui/segmented";
import type { StatusTone } from "@/ui/status";
import { Tip } from "@/ui/tip";
import type {
  SettingsAccount,
  SettingsConnector,
  SettingsModelConfig,
  SettingsSection,
} from "@/lib/contracts/settings-view";
import { initials } from "@/lib/format";
import { modelDisplayName } from "@/lib/labels";
import { useTheme, type ThemeChoice } from "@/lib/theme";
import { parseWorkspaceBranding, type WorkspaceBranding } from "@/lib/workspace-branding";

export { SETTINGS_WINDOW };

const THEME_OPTIONS = [
  { value: "system", label: "System", icon: <MonitorIcon className="size-4" /> },
  { value: "light", label: "Light", icon: <SunIcon className="size-4" /> },
  { value: "dark", label: "Dark", icon: <MoonIcon className="size-4" /> },
];

const CONNECTOR_STATUS: Record<
  SettingsConnector["status"],
  { label: string; tone: StatusTone }
> = {
  active: { label: "Active", tone: "success" },
  connected: { label: "Connected", tone: "success" },
  needs_token: { label: "Needs a new token", tone: "warning" },
  not_connected: { label: "Not connected", tone: "faint" },
  revoked: { label: "Revoked", tone: "danger" },
};

// What revoking really does: approvals and resumes through a revoked connector are refused in the same transaction
// as the ticket write (`CONNECTOR_ACTIVE`). The agent still proposes tickets; approving one turns it down.
const REVOKE_BODY =
  "Useful Brain stops creating tickets. Approving a ticket, new or already waiting, turns it down instead. Tickets already created stay. Restoring it later doesn't bring back tickets turned down meanwhile.";
const REVOKED_NOTE = "Support desk is revoked. Approving a ticket turns it down until you restore it.";

/** The connectors with a panel of their own. */
const PANELS = ["github", "google-drive"] as const;
type PanelId = (typeof PANELS)[number];

type NavItem = { id: SettingsSection; label: string; icon: ReactNode };

// A new section is one more entry here and one more branch in SettingsBody. A new setting is a row in a section's group.
const GENERAL_NAV: NavItem[] = [
  { id: "general", label: "General", icon: <SettingsIcon /> },
  { id: "account", label: "Account", icon: <UserRoundIcon /> },
];
const ADMIN_NAV: NavItem[] = [
  { id: "model", label: "Model and retrieval", icon: <CpuIcon /> },
  { id: "connectors", label: "Connectors", icon: <PlugIcon /> },
];
const LABEL = Object.fromEntries([...GENERAL_NAV, ...ADMIN_NAV].map((item) => [item.id, item.label])) as Record<
  SettingsSection,
  string
>;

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
  /** Set when loading the admin data failed. Shown in the admin sections only. */
  adminError?: string;
  /** True while the admin data is read: the admin sections show skeleton rows in place. */
  adminLoading?: boolean;
  /** Reads the admin data again after a failure. Left out when asking again can't help. */
  onRetryAdmin?: () => void;
  /** Admins only: saves the workspace names and resolves to an error message, or null once saved. */
  onSaveWorkspace?: (branding: WorkspaceBranding) => Promise<string | null>;
  /** Admins only: revokes or restores Support desk and resolves to an error message, or null once its row shows the change. */
  onSetSupportDesk?: (status: "active" | "revoked") => Promise<string | null>;
  initialSection?: SettingsSection;
  isAdmin: boolean;
  onClose: () => void;
  onSignOut: () => void;
};

const COMPANY_NAME_NOTE = "Shown on sign-in, invites and chats.";
const PRODUCT_NAME_NOTE = "Shown in the sidebar and on sign-in.";

/** A saved name, cut with an ellipsis past the field's width and shown whole on hover. */
function NameValue({ name }: { name: string }) {
  return (
    <Tip text={name}>
      <span className="block max-w-56 truncate">{name}</span>
    </Tip>
  );
}

/** The workspace names as a member sees them. */
function WorkspaceNames() {
  const saved = useWorkspaceBranding();
  return (
    <SettingsGroup footer="Only an admin can change these." label="Workspace">
      <SettingsRow description={COMPANY_NAME_NOTE} title="Company name">
        <NameValue name={saved.companyName} />
      </SettingsRow>
      <SettingsRow description={PRODUCT_NAME_NOTE} title="Product name">
        <NameValue name={saved.productName} />
      </SettingsRow>
    </SettingsGroup>
  );
}

/** The workspace names as an admin edits them, in the same rows: checked as you type, saved with one button. */
function WorkspaceForm({ onSave }: { onSave: (branding: WorkspaceBranding) => Promise<string | null> }) {
  const saved = useWorkspaceBranding();
  const [companyName, setCompanyName] = useState(saved.companyName);
  const [productName, setProductName] = useState(saved.productName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsed = parseWorkspaceBranding({ companyName, productName });
  const fieldError = (field: keyof WorkspaceBranding) => (!parsed.ok && parsed.field === field ? parsed.message : undefined);
  const unchanged =
    parsed.ok && parsed.value.companyName === saved.companyName && parsed.value.productName === saved.productName;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!parsed.ok || saving) return;
    setSaving(true);
    setError(null);
    try {
      setError(await onSave(parsed.value));
    } catch (rejected) {
      console.error("workspace_names_save_rejected", rejected);
      setError("Couldn't save the names. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={(event) => void onSubmit(event)}>
      <SettingsGroup label="Workspace">
        <SettingsRow description={COMPANY_NAME_NOTE} title="Company name">
          <div className="w-56">
            <RowInput
              error={fieldError("companyName")}
              label="Company name"
              name="companyName"
              onChange={(event) => setCompanyName(event.target.value)}
              value={companyName}
            />
          </div>
        </SettingsRow>
        <SettingsRow description={PRODUCT_NAME_NOTE} title="Product name">
          <div className="w-56">
            <RowInput
              error={fieldError("productName")}
              label="Product name"
              name="productName"
              onChange={(event) => setProductName(event.target.value)}
              value={productName}
            />
          </div>
        </SettingsRow>
      </SettingsGroup>
      {error ? <InlineAlert>{error}</InlineAlert> : null}
      <div className="flex justify-end">
        <Button disabled={!parsed.ok || unchanged || saving} size={32} type="submit" variant="primary">
          {saving ? "Saving" : "Save names"}
        </Button>
      </div>
    </form>
  );
}

/** What an admin section shows until its data is in: skeleton rows the size of the real ones, or the error and Retry. */
function AdminPending({ section, error, onRetry }: { section: SettingsSection; error?: string; onRetry?: () => void }) {
  if (error) {
    return <InlineAlert action={onRetry ? { label: "Retry", onClick: onRetry } : undefined}>{error}</InlineAlert>;
  }
  return (
    <div className="flex flex-col gap-6" role="status">
      <span className="sr-only">Loading settings</span>
      {section === "model" ? (
        <>
          <SettingsRowsSkeleton label rows={3} />
          <SettingsRowsSkeleton label rows={4} />
        </>
      ) : (
        <SettingsRowsSkeleton rows={3} />
      )}
    </div>
  );
}

/**
 * The connectors, one row each with its status. Only a connector Brain wires gets a button: GitHub and Google Drive
 * (outside the demo) open their panels, and Support desk, once connected, can be revoked (after a confirm) and restored.
 */
function ConnectorList({
  connectors,
  panelStatus,
  returnTo,
  onOpen,
  onSetSupportDesk,
}: {
  connectors: SettingsConnector[];
  /** What each panel last saw, so the list doesn't show a stale status after a change. */
  panelStatus: Record<PanelId, SettingsConnector["status"] | null>;
  /** The connector whose panel just closed: its button takes focus back. */
  returnTo: PanelId | null;
  onOpen: (id: PanelId) => void;
  onSetSupportDesk?: (status: "active" | "revoked") => Promise<string | null>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const deskRevoked = connectors.some((connector) => connector.id === "support-desk" && connector.status === "revoked");
  const deskButton = useRef<HTMLButtonElement>(null);
  const refocusDesk = useRef(false);

  const returnButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    returnButton.current?.focus();
  }, []);

  // The button is disabled while a change runs, which drops keyboard focus; it gets it back once the change ends.
  useEffect(() => {
    if (!busy && refocusDesk.current) {
      refocusDesk.current = false;
      deskButton.current?.focus();
    }
  }, [busy]);

  async function setDesk(status: "active" | "revoked") {
    if (!onSetSupportDesk || busy) return;
    refocusDesk.current = true;
    setBusy(true);
    setError(null);
    try {
      setError(await onSetSupportDesk(status));
    } catch (rejected) {
      console.error("support_desk_change_rejected", rejected);
      setError("Couldn't change Support desk. Try again.");
    } finally {
      setBusy(false);
      // Closed either way: a failure's message shows under the list, which the confirm would cover.
      setConfirming(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <SettingsGroup footer={deskRevoked ? REVOKED_NOTE : undefined}>
        {connectors.map((listed) => {
          const panel = PANELS.find((id) => id === listed.id);
          const connector = { ...listed, status: (panel && panelStatus[panel]) ?? listed.status };
          const status = CONNECTOR_STATUS[connector.status];
          const opens = panel && connector.connectable ? panel : null;
          const desk =
            connector.id === "support-desk" && onSetSupportDesk && (connector.status === "connected" || connector.status === "revoked")
              ? connector.status
              : null;
          return (
            <SettingsRow
              description={connector.description}
              key={connector.id}
              media={<ConnectorLogo id={connector.id} />}
              title={connector.name}
              wrap
            >
              {connector.status === "not_connected" && opens ? null : (
                <StateTag tone={status.tone}>{status.label}</StateTag>
              )}
              {opens ? (
                <Button onClick={() => onOpen(opens)} ref={opens === returnTo ? returnButton : undefined} size={32}>
                  {connector.status === "not_connected" ? "Connect" : "Manage"}
                </Button>
              ) : null}
              {/* One button that changes its label, so after a change focus returns to it rather than the page. */}
              {desk ? (
                <Button
                  disabled={busy}
                  onClick={desk === "connected" ? () => setConfirming(true) : () => void setDesk("active")}
                  ref={deskButton}
                  size={32}
                  variant="secondary"
                >
                  {desk === "connected" ? "Revoke" : busy ? "Restoring" : "Restore"}
                </Button>
              ) : null}
            </SettingsRow>
          );
        })}
      </SettingsGroup>
      {error ? <InlineAlert>{error}</InlineAlert> : null}
      {confirming ? (
        <ConfirmDialog
          body={REVOKE_BODY}
          busy={busy}
          confirmLabel="Revoke Support desk"
          onCancel={() => setConfirming(false)}
          onConfirm={() => void setDesk("revoked")}
          title="Revoke Support desk?"
        />
      ) : null}
    </div>
  );
}

function SettingsBody({
  section,
  account,
  config,
  connectors,
  adminError,
  adminLoading,
  onRetryAdmin,
  onSaveWorkspace,
  onSetSupportDesk,
  isAdmin,
  onSignOut,
}: SettingsProps & { section: SettingsSection }) {
  const { choice, resolved, setChoice } = useTheme();
  const [panel, setPanel] = useState<PanelId | null>(null);
  const [closedPanel, setClosedPanel] = useState<PanelId | null>(null);
  const [driveStatus, setDriveStatus] = useState<SettingsConnector["status"] | null>(null);
  const [githubStatus, setGithubStatus] = useState<SettingsConnector["status"] | null>(null);
  const admin = (section === "model" || section === "connectors") && isAdmin;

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
        {isAdmin && onSaveWorkspace ? <WorkspaceForm onSave={onSaveWorkspace} /> : <WorkspaceNames />}
      </>
    );
  }

  if (section === "account") {
    const name = account.name || account.email;
    return (
      <>
        <SettingsGroup>
          <SettingsRow
            description={account.name && account.name !== account.email ? account.email : undefined}
            media={
              <span
                aria-hidden="true"
                className="grid size-10 place-items-center rounded-full bg-fill text-sm leading-5 font-semibold text-foreground-3"
              >
                {initials(name)}
              </span>
            }
            title={<span className="break-words text-base leading-5 font-semibold">{name}</span>}
          >
            <Button icon={<LogOutIcon className="size-4" />} onClick={onSignOut} size={32} variant="secondary">
              Sign out
            </Button>
          </SettingsRow>
        </SettingsGroup>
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
      </>
    );
  }

  if (admin && (adminError || adminLoading)) {
    return <AdminPending error={adminError} onRetry={onRetryAdmin} section={section} />;
  }

  if (section === "model" && admin && config) {
    return (
      <>
        <SettingsGroup label="Models">
          <ModelRow id={config.answerModel} title="Answer" />
          <ModelRow id={config.embeddingModel} title="Embeddings" />
          <ModelRow id={config.rerankerModel} title="Reranker" />
        </SettingsGroup>
        <SettingsGroup label="Retrieval">
          <SettingsRow title="Search">
            {config.retrieval}
          </SettingsRow>
          <SettingsRow description="The most passages the model reads for one answer." title="Passages per answer">
            <Mono>{config.passagesPerAnswer}</Mono>
          </SettingsRow>
          <SettingsRow description="Passages that score lower are left out." title="Rerank floor">
            <Mono>{config.rerankFloor}</Mono>
          </SettingsRow>
          <SettingsRow description="The corpus version answers come from." title="Active generation">
            <Mono>{config.activeGeneration}</Mono>
          </SettingsRow>
          <SettingsRow description="Changes only through a measured eval." title="Configuration version">
            {/* Focusable, so the keyboard reaches the full version in its hint and can scroll this section. */}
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

  if (section === "connectors" && admin && panel) {
    const back = () => {
      setClosedPanel(panel);
      setPanel(null);
    };
    return panel === "github" ? (
      <GithubConnector onBack={back} onStatus={setGithubStatus} />
    ) : (
      <DriveConnector onBack={back} onStatus={setDriveStatus} />
    );
  }

  if (section === "connectors" && admin) {
    return (
      <ConnectorList
        connectors={connectors ?? []}
        onOpen={setPanel}
        onSetSupportDesk={onSetSupportDesk}
        panelStatus={{ github: githubStatus, "google-drive": driveStatus }}
        returnTo={closedPanel}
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
  const { initialSection = "general", isAdmin, onClose } = props;
  const adminSection = initialSection === "model" || initialSection === "connectors";
  const [section, setSection] = useState<SettingsSection>(
    adminSection && !isAdmin ? "general" : initialSection,
  );
  const body = useRef<HTMLDivElement>(null);
  const scrolled = useRef(new Map<SettingsSection, number>());
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = scrolled.current.get(section) ?? 0;
  }, [section]);

  function renderNav(item: NavItem) {
    const on = item.id === section;
    return (
      <SidebarMenuItem key={item.id}>
        <SidebarMenuButton
          aria-current={on ? "page" : undefined}
          className="ub-ring h-[34px] gap-2.5 px-2.5 text-[13px] text-foreground transition-[background-color,color,scale] duration-(--app-dur-tone) not-disabled:active:scale-(--app-press) hover:bg-hover focus-visible:outline-transparent data-active:bg-fill-picked data-active:font-medium data-active:shadow-picked [&_svg]:text-foreground-3"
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
      className="h-full min-h-0 items-stretch overflow-hidden rounded-2xl"
      cookieName={null}
      keyboardShortcut={null}
      mobileBreakpoint={null}
    >
      <Sidebar aria-label="Settings sections" className="h-auto w-52 shrink-0 self-stretch bg-sidebar py-3" collapsible="none" role="navigation">
        <SidebarContent>
          <SidebarGroup className="px-2.5 py-1">
            <SidebarGroupContent>
              <SidebarMenu className="gap-px">{GENERAL_NAV.map(renderNav)}</SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
          {isAdmin ? (
            <SidebarGroup className="px-2.5 py-1">
              <SidebarGroupLabel className="h-7 px-2.5 text-xs leading-4 font-medium text-muted-foreground">Admin</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu className="gap-px">{ADMIN_NAV.map(renderNav)}</SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ) : null}
        </SidebarContent>
      </Sidebar>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 pl-6 pr-3">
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
        <div
          className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 pb-6"
          data-settings-body=""
          onScroll={(event) => scrolled.current.set(section, event.currentTarget.scrollTop)}
          ref={body}
        >
          <SettingsBody {...props} section={section} />
        </div>
      </div>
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
