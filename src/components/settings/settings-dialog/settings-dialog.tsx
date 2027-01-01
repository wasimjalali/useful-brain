"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { ProblemAlert } from "@/components/auth/problem-alert";
import { Building2Icon, PlugIcon, UserRoundIcon, XIcon } from "@/components/icons";
import { AccountSection } from "@/components/settings/account-section";
import { AppsSection } from "@/components/settings/apps-section";
import { DocumentsSection, type DocumentsView } from "@/components/settings/documents-section";
import { FeaturesSection, featuresWord, type SetFeature } from "@/components/settings/features-section";
import { KeepChatsSection, keepWord, type SetChatRetention } from "@/components/settings/keep-chats-section";
import { LookSection, THEME_WORD } from "@/components/settings/look-section";
import { NamesSection } from "@/components/settings/names-section";
import type { OwnSettings } from "@/components/settings/own-settings";
import type { ChangePassword } from "@/components/settings/password-form";
import { Controls, PendingPicture, RowsPending } from "@/components/settings/section-parts";
import { VersionSection } from "@/components/settings/version-section";
import { SETTINGS_WINDOW } from "@/components/shell/overlay-windows";
import { useWorkspaceBranding } from "@/components/shell/workspace-branding";
import type { AdminSettings, ConnectorPanel, SettingsAccount, SettingsSection } from "@/lib/contracts/settings-view";
import { useTheme } from "@/lib/theme";
import { VERSION } from "@/lib/version";
import type { WorkspaceNames } from "@/lib/workspace-branding";
import { Dialog } from "@/ui/dialog";

import { FilesIcon, HistoryIcon, SunMoonIcon, ToggleRightIcon } from "./section-icons";

import "../settings.css";

export { SETTINGS_WINDOW };

/** An admin's own data on its way, here, or why it isn't. */
export type AdminState =
  | { status: "loading" }
  | { status: "ready"; data: AdminSettings }
  | { status: "error"; message: string; retryable: boolean };

type NavItem = { id: SettingsSection; label: string; icon: ReactNode };

// A new section is one more entry here and one more branch in Section.
const YOURS: NavItem[] = [
  { id: "look", label: "Look", icon: <SunMoonIcon /> },
  { id: "account", label: "Account", icon: <UserRoundIcon /> },
  { id: "apps", label: "Your apps", icon: <PlugIcon /> },
];
const EVERYONES: NavItem[] = [
  { id: "names", label: "Names", icon: <Building2Icon /> },
  { id: "documents", label: "Documents", icon: <FilesIcon /> },
  { id: "features", label: "Features", icon: <ToggleRightIcon /> },
  { id: "keep-chats", label: "Keep chats", icon: <HistoryIcon /> },
];
const ITEMS = [...YOURS, ...EVERYONES];
const labelOf = (section: SettingsSection) => ITEMS.find(({ id }) => id === section)?.label ?? "Version";
const isYours = (section: SettingsSection) => YOURS.some(({ id }) => id === section);

type SettingsProps = {
  account: SettingsAccount;
  own: OwnSettings;
  /** Reads their own data again. What's on screen stays until the answer. */
  onReadOwn: () => void;
  onDisconnectApp: (id: string) => Promise<string | null>;
  /** Changes the person's own password. Left out when the account has none. */
  onChangePassword?: ChangePassword;
  /** Set for admins, whose sections for the whole company it brings. */
  admin?: {
    state: AdminState;
    onRetry: () => void;
    /** These save for everyone and resolve to an error message, or null once saved. */
    onSaveNames: (names: WorkspaceNames) => Promise<string | null>;
    onSetFeature: SetFeature;
    onSetChatRetention: SetChatRetention;
  };
  /** The connector it opens on, in Documents. It comes before `initialSection`. */
  initialPanel?: ConnectorPanel;
  initialSection?: SettingsSection;
  onClose: () => void;
};

/** What stands beside a section's name while it's open or under the pointer: what's set now. */
function useValues({ own, admin }: SettingsProps): Partial<Record<SettingsSection, string | null>> {
  const { choice } = useTheme();
  const apps = own.status === "ready" ? (own.access?.apps.length ?? 0) : 0;
  const data = admin?.state.status === "ready" ? admin.state.data : null;
  return {
    look: THEME_WORD[choice],
    ...(apps > 0 ? { apps: String(apps) } : {}),
    ...(data
      ? {
          documents: String(data.documents.total),
          features: featuresWord(data.connectors),
          "keep-chats": keepWord(data.chats),
        }
      : {}),
  };
}

function Section({
  section,
  view,
  onView,
  onSection,
  account,
  own,
  onReadOwn,
  onDisconnectApp,
  onChangePassword,
  admin,
}: SettingsProps & {
  section: SettingsSection;
  view: DocumentsView;
  onView: (view: DocumentsView) => void;
  onSection: (section: SettingsSection) => void;
}) {
  if (section === "look") return <LookSection name={account.name} />;
  if (section === "account") {
    return <AccountSection account={account} onChangePassword={onChangePassword} onRetry={onReadOwn} own={own} />;
  }
  if (section === "apps") {
    const rows = admin?.state.status === "ready" ? admin.state.data.connectors : null;
    const canTurnOn = rows?.some(({ id }) => id === "connected-apps") ?? false;
    return (
      <AppsSection
        notSetUp={rows !== null && !canTurnOn}
        onDisconnect={onDisconnectApp}
        onRead={onReadOwn}
        onTurnOn={canTurnOn ? () => onSection("features") : undefined}
        own={own}
      />
    );
  }
  if (!admin) return null;
  // The shell has the names, so they need nothing read.
  if (section === "names") return <NamesSection onSave={admin.onSaveNames} />;

  const { state } = admin;
  if (state.status !== "ready") {
    return (
      <>
        <PendingPicture />
        <Controls>
          {state.status === "error" ? (
            <ProblemAlert action={state.retryable ? { label: "Retry", onClick: admin.onRetry } : undefined}>{state.message}</ProblemAlert>
          ) : (
            <RowsPending rows={section === "keep-chats" ? 1 : 3} />
          )}
        </Controls>
      </>
    );
  }
  const { connectors, chats, answers, documents, people } = state.data;
  if (section === "documents") {
    return <DocumentsSection connectors={connectors} documents={documents} onView={onView} people={people} view={view} />;
  }
  if (section === "features") return <FeaturesSection connectors={connectors} onSet={admin.onSetFeature} />;
  if (section === "keep-chats") return <KeepChatsSection chats={chats} onSet={admin.onSetChatRetention} />;
  return <VersionSection answers={answers} />;
}

/**
 * Settings: a quiet sidebar and, beside it, the open section's picture over its controls. It fills its box: the sidebar
 * and the close button stay put and only the section scrolls, keeping its own place. SettingsDialog puts it in the app
 * window at SETTINGS_WINDOW; /design-check shows it still.
 */
export function SettingsPanel(props: SettingsProps) {
  const { admin, initialPanel, initialSection = "look", onClose } = props;
  const wanted = initialPanel ? "documents" : initialSection;
  const [section, setSection] = useState<SettingsSection>(admin || isYours(wanted) ? wanted : "look");
  const [view, setView] = useState<DocumentsView>(initialPanel ?? null);
  const [visit, setVisit] = useState(0);
  const values = useValues(props);
  const { companyName } = useWorkspaceBranding();
  const nav = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const scrolled = useRef(new Map<SettingsSection, number>());

  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = scrolled.current.get(section) ?? 0;
  }, [section]);
  // On a phone the sidebar is a strip: it brings the open section into sight, with some of the one before it.
  useEffect(() => {
    const strip = nav.current;
    const item = strip?.querySelector<HTMLElement>("[aria-current]");
    if (strip && item) strip.scrollLeft = item.offsetLeft - 60;
  }, [section]);

  function open(id: SettingsSection) {
    // Pressed again, Documents starts over at its sources, without what went wrong in the one that was open.
    if (id === section && view !== null) {
      setView(null);
      setVisit((value) => value + 1);
    }
    setSection(id);
  }

  const items = (list: NavItem[]) =>
    list.map(({ id, label, icon }) => (
      <li key={id}>
        <button aria-current={id === section ? "page" : undefined} className="ub-set-item ub-ring" onClick={() => open(id)} type="button">
          {icon}
          <span>{label}</span>
          {/* The section says it too. */}
          {values[id] ? <small aria-hidden="true">{values[id]}</small> : null}
        </button>
      </li>
    ));
  const at = ITEMS.findIndex(({ id }) => id === section);

  return (
    <div className="ub-set">
      <nav aria-label="Settings sections" className="ub-set-nav" ref={nav}>
        <p aria-hidden="true" className="ub-set-title">
          Settings
        </p>
        <div
          className="ub-set-items"
          data-open={at >= 0}
          style={{ "--set-at": Math.max(at, 0), "--set-below": at >= YOURS.length ? 1 : 0 } as CSSProperties}
        >
          <ul role="list">{items(YOURS)}</ul>
          {admin ? (
            <>
              <p className="ub-set-company" id="settings-company">
                {companyName ?? "Your company"}
              </p>
              <ul aria-labelledby="settings-company" role="list">
                {items(EVERYONES)}
              </ul>
            </>
          ) : null}
        </div>
        {admin ? (
          <button
            aria-current={section === "version" ? "page" : undefined}
            className="ub-set-version ub-ring"
            onClick={() => open("version")}
            type="button"
          >
            Version {VERSION}
          </button>
        ) : (
          <p className="ub-set-version">Version {VERSION}</p>
        )}
      </nav>
      <div className="ub-set-main">
        <button aria-label="Close settings" className="ub-set-close ub-ring ub-press-glyph" onClick={onClose} type="button">
          <XIcon />
        </button>
        {/* Focusable, so the keyboard can scroll a section that has no control of its own. */}
        <div
          aria-label={labelOf(section)}
          className="ub-set-body ub-ring-inset"
          data-settings-body=""
          onScroll={(event) => scrolled.current.set(section, event.currentTarget.scrollTop)}
          ref={body}
          role="region"
          tabIndex={0}
        >
          <div className="ub-set-in" key={`${section}-${visit}`}>
            <h3 className="sr-only">{labelOf(section)}</h3>
            <Section {...props} onSection={(id) => {
                setSection(id);
                // The button that asked goes with its section.
                body.current?.focus();
              }}
              onView={setView} section={section} view={view} />
          </div>
        </div>
      </div>
    </div>
  );
}

export function SettingsDialog(props: SettingsProps) {
  return (
    // One size for every section, so switching sections never moves the window.
    <Dialog
      ariaLabel="Settings"
      focusWindow
      height={SETTINGS_WINDOW.height}
      onClose={props.onClose}
      top={SETTINGS_WINDOW.top}
      width={SETTINGS_WINDOW.width}
    >
      <SettingsPanel {...props} />
    </Dialog>
  );
}
