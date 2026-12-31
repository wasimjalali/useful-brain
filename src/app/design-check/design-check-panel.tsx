"use client";

import { useState } from "react";

import { CopyIcon, FileTextIcon, RotateCcwIcon } from "@/components/icons";
import { Button, IconButton } from "@/ui/button";
import { CitationChip } from "@/ui/citation-chip";
import { Dialog, DIALOG_PANEL } from "@/ui/dialog";
import { Field, SearchField } from "@/ui/field";
import { FilterChip } from "@/ui/chip";
import { Highlight } from "@/ui/highlight";
import { InlineAlert } from "@/ui/inline-alert";
import { Kbd, KeyCombo } from "@/ui/kbd";
import { Segmented } from "@/ui/segmented";
import {
  AnswerSkeleton,
  PassageSkeleton,
  TableRowsSkeleton,
} from "@/ui/skeleton";
import { StatusDot, StatusPill } from "@/ui/status";
import { StatusLabel } from "@/ui/status-label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderRow,
  TableRow,
  TableRowActions,
} from "@/ui/table";
import { WorkspaceBrandingProvider } from "@/components/shell/workspace-branding";
import { SAMPLE_WORKSPACE_BRANDING } from "@/lib/workspace-branding";
import { DesignCheckGallery } from "./design-check-gallery";
import { Tip } from "@/ui/tip";

/* Forced states for review only. Real components use :hover, :active and
   :focus-visible; these attribute selectors mirror them so the sheet can show
   every state at once. */
const FORCE_CSS = `
.dc-force [data-force="focus"] { outline: none; box-shadow: 0 0 0 2px var(--card), 0 0 0 4px var(--foreground); }
.dc-force [data-force="focus"][data-variant="soft"] { box-shadow: inset 0 0 0 1px var(--app-edge), 0 0 0 2px var(--card), 0 0 0 4px var(--foreground); }
.dc-force [data-force="hover"][data-variant="default"] { opacity: .86; }
.dc-force [data-force="hover"][data-variant="soft"] { background: var(--border-strong); }
.dc-force [data-force="hover"][data-variant="ghost"][data-size="default"] { background: var(--fill); }
.dc-force [data-force="active"][data-variant="default"] { opacity: .76; transform: scale(.98); }
.dc-force [data-force="active"][data-variant="soft"] { background: var(--border-strong); transform: scale(.98); }
.dc-force [data-force="active"][data-variant="ghost"][data-size="default"] { background: var(--border-strong); transform: scale(.98); }
.dc-force [data-size="icon"][data-force="hover"] { background: var(--fill); color: var(--foreground); }
.dc-force [data-size="icon"][data-force="active"] { background: var(--border-strong); color: var(--foreground); }
.dc-force [data-slot="toggle"][data-force="hover"] { background: var(--border-strong); }
.dc-force .ub-cite[data-force="hover"] { background: var(--primary); color: var(--primary-foreground); }
.dc-force [data-slot="table-row"][data-force="hover"] { background: var(--fill); }
.dc-force [data-slot="table-row"][data-force="hover"] [data-row-actions] { opacity: 1; }
`;

const noop = () => {};

const STATES = ["default", "hover", "focus", "active", "disabled"] as const;

function force(state: (typeof STATES)[number]) {
  return state === "default" || state === "disabled"
    ? {}
    : ({ "data-force": state } as Record<string, string>);
}

function Row({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="grid items-center gap-3 [grid-template-columns:96px_1fr]">
      <span className="text-xs leading-4 font-medium text-muted-foreground">{name}</span>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t border-border pt-5">
      <h2 className="text-xs leading-4 font-medium text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

export function DesignCheckPanel({ theme }: { theme: "light" | "dark" }) {
  const [view, setView] = useState("cited");
  const [theme3, setTheme3] = useState("system");
  const [query, setQuery] = useState("leave");
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);

  return (
    <div
      className={`dc-force rounded-stage bg-background p-2.5 text-foreground ${theme === "dark" ? "dark" : ""}`}
      style={{ ["--app-ring-gap" as string]: "var(--card)" }}
    >
      <style>{FORCE_CSS}</style>
      <div
        className="flex flex-col gap-5 rounded-stage bg-card p-6"
        style={{ boxShadow: "0 0 0 1px var(--app-edge), var(--app-shadow-stage)" }}
      >
        <h1 className="text-2xl leading-8 font-semibold tracking-tight">Design check, {theme}</h1>

        <Group title="Buttons">
          {(["primary", "secondary", "ghost"] as const).map((variant) => (
            <Row key={variant} name={variant}>
              {STATES.map((state) => (
                <Tip key={state} text={state}>
                  <Button
                    disabled={state === "disabled"}
                    icon={variant === "secondary" ? <RotateCcwIcon className="size-3.5" /> : undefined}
                    size={36}
                    variant={variant}
                    {...force(state)}
                  >
                    {variant === "primary" ? "Approve and run" : "Retry"}
                  </Button>
                </Tip>
              ))}
            </Row>
          ))}
          <Row name="sizes">
            <Button size={32} variant="primary">32</Button>
            <Button size={34} variant="primary">34</Button>
            <Button size={36} variant="primary">36</Button>
          </Row>
          <Row name="icon">
            {STATES.map((state) => (
              <IconButton
                aria-label={`Copy ${state}`}
                disabled={state === "disabled"}
                key={state}
                {...force(state)}
              >
                <CopyIcon className="size-[15px]" />
              </IconButton>
            ))}
          </Row>
        </Group>

        <Group title="Chips">
          <Row name="filter">
            {STATES.map((state) => (
              <FilterChip count={12} disabled={state === "disabled"} key={state} {...force(state)}>
                {state}
              </FilterChip>
            ))}
            <FilterChip count={34} pressed>All</FilterChip>
          </Row>
          <Row name="citation">
            <CitationChip n={1} />
            <CitationChip data-force="hover" n={2} />
            <CitationChip data-force="focus" n={3} />
            <CitationChip active={pinned} n={4} onClick={() => setPinned((v) => !v)} />
          </Row>
          <Row name="status">
            <StatusPill tone="active">Active</StatusPill>
            <StatusPill tone="draft">Draft</StatusPill>
            <StatusPill tone="failed">Failed</StatusPill>
            <StatusDot tone="success" />
            <StatusDot tone="warning" />
            <StatusDot tone="danger" />
            <StatusDot tone="faint" />
            <Kbd>esc</Kbd>
            <KeyCombo keys={["⌘", "K"]} />
          </Row>
          <Row name="label">
            <StatusLabel tone="neutral">Member</StatusLabel>
            <StatusLabel tone="success">Admin</StatusLabel>
            <StatusLabel tone="warning">Paused</StatusLabel>
            <StatusLabel tone="danger">Failed</StatusLabel>
          </Row>
        </Group>

        <Group title="Segmented">
          <Row name="radiogroup">
            <Segmented
              label="Theme"
              onChange={setTheme3}
              options={[
                { value: "system", label: "System" },
                { value: "light", label: "Light" },
                { value: "dark", label: "Dark" },
              ]}
              value={theme3}
            />
          </Row>
          <Row name="tablist">
            <Segmented
              label="Evidence"
              mode="tablist"
              onChange={setView}
              options={[
                { value: "cited", label: "Cited", count: 2 },
                { value: "retrieved", label: "Retrieved", count: 8 },
              ]}
              value={view}
            />
          </Row>
          <Row name="disabled">
            <Segmented
              label="Who can read, with one option off"
              onChange={noop}
              options={[
                { value: "everyone", label: "Everyone" },
                { value: "departments", label: "Departments" },
                { value: "people", label: "People", disabled: true },
              ]}
              value="everyone"
            />
          </Row>
        </Group>

        <Group title="Fields">
          <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
            <Field label="Default" placeholder="Email" />
            <Field defaultValue="maya.chen@brightwell.example" label="Filled, 44" size={44} />
            <Field defaultValue="maya.chen@gmail.com" error="Use your Brightwell email." label="Error" />
            <Field defaultValue="jordan.ellis@brightwell.example" disabled label="Disabled" />
          </div>
          <SearchField label="Search titles and sections" onChange={setQuery} placeholder="Search titles and sections" value={query} width={340} />
        </Group>

        <Group title="Table">
          <Table columns="minmax(0,1.6fr) 120px minmax(0,1fr) 140px" label="Documents">
            <TableHeaderRow>
              <TableHead>Document</TableHead>
              <TableHead>Department</TableHead>
              <TableHead>Who can read</TableHead>
              <TableHead>{" "}</TableHead>
            </TableHeaderRow>
            <TableBody>
              {["Parental Leave Policy", "P1 Incident Response"].map((title, index) => (
                <TableRow key={title} {...(index === 0 ? { "data-force": "hover" } : {})}>
                  <TableCell>
                    <span className="inline-flex items-center gap-2 text-base leading-5 font-medium">
                      <FileTextIcon className="size-4 text-foreground-3" />
                      {title}
                    </span>
                  </TableCell>
                  <TableCell>{index === 0 ? "HR" : "Support"}</TableCell>
                  <TableCell>Everyone</TableCell>
                  <TableRowActions>
                    <Button size={32} variant="secondary">Ask about this</Button>
                  </TableRowActions>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Group>

        <Group title="Highlight and alert">
          <p className="text-[13px] leading-[21px] text-foreground-3">
            You get <Highlight>18 weeks of fully paid parental leave</Highlight> per child.
            Eligible after <Highlight active>six months of continuous service</Highlight>.
          </p>
          <InlineAlert action={{ label: "Retry", onClick: () => {} }}>
            The answer stopped before it finished. Your question is saved.
          </InlineAlert>
          <InlineAlert>Couldn&apos;t load activity. The operations database didn&apos;t respond.</InlineAlert>
        </Group>

        <Group title="Loading">
          <div className="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
            <AnswerSkeleton />
            <TableRowsSkeleton rows={4} />
            <PassageSkeleton />
          </div>
        </Group>

        <Group title="Dialog">
          <div className={`w-full ${DIALOG_PANEL}`} style={{ width: 360, maxWidth: "100%" }}>
            <div className="flex flex-col gap-3 p-5">
              <h3 className="text-lg leading-6 font-semibold">Upload documents</h3>
              <div className="flex justify-end gap-2">
                <Button variant="ghost">Cancel</Button>
                <Button variant="primary">Add to draft</Button>
              </div>
            </div>
          </div>
          <Row name="live">
            <Button onClick={() => setOpen(true)}>Open dialog</Button>
          </Row>
        </Group>

        <WorkspaceBrandingProvider value={SAMPLE_WORKSPACE_BRANDING}>
          <DesignCheckGallery />
        </WorkspaceBrandingProvider>
      </div>
      {open ? (
        <Dialog ariaLabel="Example dialog" onClose={() => setOpen(false)} top={96} width={480}>
          <div className={`${theme === "dark" ? "dark " : ""}flex flex-col gap-3 rounded-2xl bg-card p-5 text-foreground`}>
            <h3 className="text-lg leading-6 font-semibold">Example dialog</h3>
            <Field label="Name" />
            <div className="flex justify-end gap-2">
              <Button onClick={() => setOpen(false)} variant="ghost">Cancel</Button>
              <Button onClick={() => setOpen(false)} variant="primary">Save</Button>
            </div>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
