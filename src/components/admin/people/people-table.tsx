"use client";

import { useRef } from "react";

import { EllipsisIcon, EyeIcon, IconSprite, RotateCcwIcon, SpriteIcon } from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { Button, IconButton } from "@/ui/button";
import {
  HIDDEN_UNDER_42REM,
  HIDDEN_UNDER_64REM,
  PlainTableCell,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderRow,
  TableRow,
  TableRowActions,
} from "@/ui/table";
import type { InvitedRowView, PersonRowView } from "@/lib/contracts/admin-manage-view";
import { TextTip, Tip } from "@/ui/tip";

const COLUMNS = "minmax(0,1fr) 112px 140px 150px 110px 168px";
// Those fixed columns take all but a sliver of a laptop-width table. Under 64rem, Role moves under Department,
// so Name keeps room. Under 42rem (narrower than any app window) the readable
// count and last active go too.
const COMPACT_COLUMNS = {
  under64rem: "minmax(0,1fr) 104px 80px 104px 160px",
  under42rem: "minmax(0,1fr) 104px 160px",
};

// Every row repeats these glyphs, so the table draws each once (see IconSprite).
const ICONS = {
  "people-icon-view-as": EyeIcon,
  "people-icon-reenable": RotateCcwIcon,
  "people-icon-more": EllipsisIcon,
};

export type PeopleRowActions = {
  onViewAs: (person: PersonRowView) => void;
  onRoleChange: (person: PersonRowView, role: "Admin" | "Member") => void;
  onEditAccess: (person: PersonRowView) => void;
  onResetLink: (person: PersonRowView) => void;
  onRemove: (person: PersonRowView) => void;
  onReenable: (person: PersonRowView) => void;
  onErase: (person: PersonRowView) => void;
  onRevokeInvite: (invite: InvitedRowView) => void;
  onRenewInvite: (invite: InvitedRowView) => void;
  /** Row ids with a change in flight: their controls wait. */
  pending: ReadonlySet<string>;
};

function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");
}

function Identity({ initials, title, subtitle, tag }: { initials: string; title: string; subtitle: string; tag?: string }) {
  return (
    <PlainTableCell className="flex min-w-0 items-center gap-3">
      <span
        aria-hidden="true"
        className="grid size-[30px] shrink-0 place-items-center rounded-full bg-border-strong text-[11px] font-semibold tracking-[-0.02em] text-foreground"
      >
        {initials}
      </span>
      <span className="flex min-w-0 flex-col gap-px">
        <span className="flex min-w-0 items-center gap-2">
          <TextTip text={title}>
            <span className="truncate text-[13px] leading-[18px] font-medium">{title}</span>
          </TextTip>
          {tag ? (
            <span className="shrink-0 rounded-full bg-fill px-2 text-[11px] leading-[18px] font-medium text-foreground-2">{tag}</span>
          ) : null}
        </span>
        <TextTip text={subtitle}>
          <span className="truncate text-xs leading-4 text-muted-foreground">{subtitle}</span>
        </TextTip>
      </span>
    </PlainTableCell>
  );
}

/** The department, with the role under it once the Role column is hidden. */
function DepartmentCell({ department, role }: { department: string; role: string }) {
  return (
    <PlainTableCell className="flex min-w-0 flex-col gap-px">
      <TextTip text={department}>
        <span className="truncate text-[13px] leading-5">{department}</span>
      </TextTip>
      <span className="hidden truncate text-xs leading-4 text-muted-foreground @max-5xl:block">{role}</span>
    </PlainTableCell>
  );
}

/** A person's rarer actions. Your own row only has Edit access, and a removed person's only Erase data. */
function PersonMenu({
  person,
  busy,
  onRoleChange,
  onEditAccess,
  onResetLink,
  onRemove,
  onErase,
}: {
  person: PersonRowView;
  busy: boolean;
  onRoleChange: (role: "Admin" | "Member") => void;
  onEditAccess: () => void;
  onResetLink: () => void;
  onRemove: () => void;
  onErase: () => void;
}) {
  // An item that opens a dialog moves focus to the More button first, so the dialog gives focus back there when it
  // closes (the menu item it would otherwise remember is gone by then).
  const trigger = useRef<HTMLButtonElement>(null);
  const then = (action: () => void) => () => {
    trigger.current?.focus();
    action();
  };
  return (
    <DropdownMenu modal={false}>
      <Tip text="More">
        <DropdownMenuTrigger asChild disabled={busy}>
          <IconButton aria-label={`More for ${person.name}`} disabled={busy} ref={trigger}>
            <SpriteIcon className="size-4" id="people-icon-more" />
          </IconButton>
        </DropdownMenuTrigger>
      </Tip>
      {person.removed ? (
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={then(onErase)} variant="destructive">
            Erase data
          </DropdownMenuItem>
        </DropdownMenuContent>
      ) : (
        <DropdownMenuContent align="end">
          {person.self ? null : (
            <DropdownMenuItem onSelect={then(() => onRoleChange(person.role === "Admin" ? "Member" : "Admin"))}>
              {person.role === "Admin" ? "Remove admin role" : "Make admin"}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={then(onEditAccess)}>Edit access</DropdownMenuItem>
          {person.self ? null : (
            <>
              <DropdownMenuItem onSelect={then(onResetLink)}>Make reset link</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={then(onRemove)} variant="destructive">
                Remove
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  );
}

export function PeopleTable({
  people,
  readableTotal,
  actions,
}: {
  people: PersonRowView[];
  readableTotal?: number;
  actions: PeopleRowActions;
}) {
  return (
    <>
      <IconSprite icons={ICONS} />
      <Table columns={COLUMNS} compactColumns={COMPACT_COLUMNS} label="People">
        <TableHeaderRow>
          <TableHead>Name</TableHead>
          <TableHead className={HIDDEN_UNDER_64REM}>Role</TableHead>
          <TableHead>Department</TableHead>
          <TableHead className={HIDDEN_UNDER_42REM}>Can read</TableHead>
          <TableHead className={HIDDEN_UNDER_42REM}>Last active</TableHead>
          <TableHead>
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableHeaderRow>
        <TableBody>
          {people.map((person) => {
            const busy = actions.pending.has(person.id);
            return (
              <TableRow
                // Removed people read dimmed: muted text, which still meets contrast.
                className={cn(person.removed && "text-muted-foreground")}
                data-removed={person.removed || undefined}
                key={person.id}
                tall
              >
                <Identity
                  initials={initialsOf(person.name)}
                  subtitle={person.email}
                  tag={person.removed ? "Removed" : person.self ? "You" : undefined}
                  title={person.name}
                />
                <TableCell className={cn("text-foreground-3", HIDDEN_UNDER_64REM)}>{person.role}</TableCell>
                <DepartmentCell department={person.department} role={person.role} />
                <PlainTableCell className={cn("text-[13px] leading-5", HIDDEN_UNDER_42REM)}>
                  {person.readableCount}
                  {readableTotal ? (
                    <>
                      {" "}
                      <span className="text-muted-foreground">of {readableTotal}</span>
                    </>
                  ) : null}
                </PlainTableCell>
                <TableCell
                  className={cn(person.lastActiveLabel === "Never" && "text-muted-foreground", HIDDEN_UNDER_42REM)}
                >
                  {person.lastActiveLabel}
                </TableCell>
                <TableRowActions>
                  {person.removed ? (
                    <Button
                      aria-label={`Re-enable ${person.name}`}
                      disabled={busy}
                      icon={<SpriteIcon className="size-3.5" id="people-icon-reenable" />}
                      onClick={() => actions.onReenable(person)}
                      size={32}
                      variant="secondary"
                    >
                      Re-enable
                    </Button>
                  ) : (
                    <Button
                      aria-label={`View as ${person.name}`}
                      icon={<SpriteIcon className="size-3.5" id="people-icon-view-as" />}
                      onClick={() => actions.onViewAs(person)}
                      size={32}
                      variant="secondary"
                    >
                      View as
                    </Button>
                  )}
                  <PersonMenu
                    busy={busy}
                    onEditAccess={() => actions.onEditAccess(person)}
                    onErase={() => actions.onErase(person)}
                    onRemove={() => actions.onRemove(person)}
                    onResetLink={() => actions.onResetLink(person)}
                    onRoleChange={(role) => actions.onRoleChange(person, role)}
                    person={person}
                  />
                </TableRowActions>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </>
  );
}
