"use client";

import { useState, type ReactNode } from "react";

import {
  ChevronRightIcon,
  CpuIcon,
  LockIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  PlugIcon,
  SunIcon,
  UserRoundIcon,
  XIcon,
} from "@/components/icons";
import { GithubConnector } from "@/components/settings/github-connector";
import { SettingsGroup, SettingsRow } from "@/components/settings/settings-rows";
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
import { Meter } from "@/ui/meter";
import { Segmented } from "@/ui/segmented";
import { StatusDot, type StatusTone } from "@/ui/status";
import type {
  SettingsAccount,
  SettingsConnector,
  SettingsModelConfig,
  SettingsSection,
} from "@/lib/contracts/settings-view";
import { initials } from "@/lib/format";
import { modelDisplayName } from "@/lib/labels";
import { useTheme, type ThemeChoice } from "@/lib/theme";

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
};

type NavItem = { id: SettingsSection; label: string; icon: ReactNode };

// A new section (a GitHub connector page, say) is one more entry here and one more branch in SettingsBody.
const GENERAL_NAV: NavItem[] = [
  { id: "appearance", label: "Appearance", icon: <SunIcon /> },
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
  initialSection?: SettingsSection;
  isAdmin: boolean;
  onClose: () => void;
  onSignOut: () => void;
};

function SettingsBody({
  section,
  account,
  config,
  connectors,
  adminError,
  isAdmin,
  onSignOut,
}: SettingsProps & { section: SettingsSection }) {
  const { choice, resolved, setChoice } = useTheme();
  const [githubOpen, setGithubOpen] = useState(false);
  // What the GitHub panel last saw, so the list doesn't show a stale status after a change.
  const [githubStatus, setGithubStatus] = useState<SettingsConnector["status"] | null>(null);
  const admin = (section === "model" || section === "connectors") && isAdmin;

  if (section === "appearance") {
    return (
      <SettingsGroup>
        <SettingsRow
          description={
            choice === "system"
              ? `Follows your device. ${resolved === "dark" ? "Dark" : "Light"} right now.`
              : `Always ${choice}, whatever your device uses.`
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
          {account.role ? <SettingsRow title="Role">{account.role}</SettingsRow> : null}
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

  if (admin && adminError) {
    return (
      <p className="text-[13px] leading-5 text-foreground" role="alert">
        {adminError}
      </p>
    );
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
        </SettingsGroup>
      </>
    );
  }

  if (section === "connectors" && admin && githubOpen) {
    return <GithubConnector onBack={() => setGithubOpen(false)} onStatus={setGithubStatus} />;
  }

  if (section === "connectors" && admin) {
    return (
      <SettingsGroup>
        {(connectors ?? []).map((listed) => {
          const connector = listed.id === "github" && githubStatus ? { ...listed, status: githubStatus } : listed;
          const status = CONNECTOR_STATUS[connector.status];
          // Only a connector Brain wires (GitHub, outside the demo) gets a button; the rest show their status.
          const opens = connector.id === "github" && connector.connectable;
          return (
            <SettingsRow description={connector.description} key={connector.id} title={connector.name}>
              {connector.status === "not_connected" && opens ? null : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-fill py-0.5 pl-2 pr-2.5 text-[11px] text-foreground-3">
                  <StatusDot tone={status.tone} />
                  {status.label}
                </span>
              )}
              {opens ? (
                <Button onClick={() => setGithubOpen(true)} size={32}>
                  {connector.status === "not_connected" ? "Connect" : "Manage"}
                </Button>
              ) : null}
            </SettingsRow>
          );
        })}
      </SettingsGroup>
    );
  }

  return null;
}

/**
 * Settings laid out as shadcn's "sidebar in a dialog" block: the base Sidebar as the section nav, a breadcrumb header
 * and a body as tall as its rows. SettingsDialog puts it in the app window; /design-check shows it still.
 */
export function SettingsPanel(props: SettingsProps) {
  const { initialSection = "appearance", isAdmin, onClose } = props;
  const adminSection = initialSection === "model" || initialSection === "connectors";
  const [section, setSection] = useState<SettingsSection>(
    adminSection && !isAdmin ? "appearance" : initialSection,
  );

  function renderNav(item: NavItem) {
    const on = item.id === section;
    return (
      <SidebarMenuItem key={item.id}>
        <SidebarMenuButton
          aria-current={on ? "page" : undefined}
          className="ub-ring h-[34px] gap-2.5 px-2.5 text-[13px] text-foreground hover:bg-hover focus-visible:outline-transparent data-active:bg-fill-picked data-active:font-medium data-active:shadow-picked [&_svg]:text-foreground-3"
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
      className="min-h-0 items-stretch overflow-hidden rounded-2xl"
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
      <div className="flex min-w-0 flex-1 flex-col">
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
        <div className="flex flex-col gap-6 px-6 pb-6">
          <SettingsBody {...props} section={section} />
        </div>
      </div>
    </SidebarProvider>
  );
}

export function SettingsDialog(props: SettingsProps) {
  return (
    // Anchored to the top, so the window grows downward as a section's rows need, instead of jumping both ways.
    <Dialog ariaLabel="Settings" onClose={props.onClose} top={96} width={760}>
      <SettingsPanel {...props} />
    </Dialog>
  );
}
