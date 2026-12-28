"use client";

import { cva } from "class-variance-authority";
import { useId, useState, type InputHTMLAttributes, type ReactNode } from "react";

import { EyeIcon, EyeOffIcon, SearchIcon, XIcon } from "@/components/icons";
import { Field as BaseField, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { iconButtonClass } from "@/ui/button";

/**
 * The app's text field on the base InputGroup: a soft well with a hairline edge that lifts to the picked surface and
 * takes the focus ring while anything inside has focus. Invalid draws a destructive edge; disabled goes flat and muted.
 * `raised` starts on the picked surface with the float elevation, for a form that stands alone on the page (sign-in).
 * The base's own focus look (darker border, halo) is replaced through the same variants so only one applies.
 */
const box = cva(
  [
    "gap-2 rounded-card border-0 bg-fill px-3 shadow-edge",
    "transition-[background-color,box-shadow] duration-(--app-dur-tone) ease-out",
    "focus-within:bg-fill-picked focus-within:shadow-field-focus",
    "has-[[data-slot=input-group-control]:focus]:bg-fill-picked has-[[data-slot=input-group-control]:focus]:shadow-field-focus",
    "has-disabled:opacity-100 has-[>[data-align=inline-end]]:[&>input]:pr-0 has-[>[data-align=inline-start]]:[&>input]:pl-0",
    "data-[invalid=true]:bg-fill-picked data-[invalid=true]:shadow-invalid data-[invalid=true]:focus-within:shadow-invalid-focus",
    "data-[disabled=true]:cursor-not-allowed data-[disabled=true]:bg-fill data-[disabled=true]:text-muted-foreground data-[disabled=true]:shadow-none",
  ],
  {
    variants: {
      size: { 36: "h-9", 40: "h-10", 44: "h-11" },
      raised: { true: "bg-fill-picked shadow-field-raised", false: "" },
    },
  },
);

const INPUT =
  "px-0 text-sm disabled:pointer-events-auto disabled:cursor-not-allowed disabled:text-muted-foreground disabled:opacity-100";

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "className" | "size"> & {
  label: string;
  size?: 40 | 44;
  raised?: boolean;
  /** A rule to know before typing. An error takes its place. */
  hint?: string;
  error?: string;
  trailing?: ReactNode;
};

export function Field({
  label,
  size = 40,
  raised = false,
  hint,
  error,
  trailing,
  id,
  disabled,
  "aria-describedby": describedBy,
  ...props
}: FieldProps) {
  const generated = useId();
  const inputId = id ?? generated;
  const errorId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;
  const noteId = error ? errorId : hint ? hintId : undefined;
  return (
    <BaseField className="gap-1.5">
      <FieldLabel className="text-xs leading-4 font-medium text-muted-foreground" htmlFor={inputId}>
        {label}
      </FieldLabel>
      <InputGroup
        className={box({ size, raised })}
        data-disabled={disabled ? "true" : undefined}
        data-invalid={error ? "true" : undefined}
      >
        <InputGroupInput
          {...props}
          aria-describedby={[describedBy, noteId].filter(Boolean).join(" ") || undefined}
          aria-invalid={error ? true : props["aria-invalid"]}
          className={INPUT}
          disabled={disabled}
          id={inputId}
        />
        {trailing ? (
          <InputGroupAddon
            align="inline-end"
            className="cursor-auto py-0 pr-0 has-[>button]:mr-0 group-data-[disabled=true]/input-group:opacity-100"
          >
            {trailing}
          </InputGroupAddon>
        ) : null}
      </InputGroup>
      {error ? (
        // Not a live alert: the input names it through aria-describedby, and forms announce their own errors once.
        <FieldError className="text-xs leading-4" id={errorId} role={undefined}>
          {error}
        </FieldError>
      ) : hint ? (
        <FieldDescription className="text-xs leading-4 text-muted-foreground" id={hintId}>
          {hint}
        </FieldDescription>
      ) : null}
    </BaseField>
  );
}

/**
 * A text input for a setting row, whose title already names it: the same well as Field, named by `aria-label` (no
 * visible label) and 36px tall to sit level with the row's text, with any error left-aligned under it.
 */
export function RowInput({
  label,
  error,
  id,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "className" | "size" | "aria-label"> & { label: string; error?: string }) {
  const generated = useId();
  const inputId = id ?? generated;
  const errorId = `${inputId}-error`;
  return (
    <div className="flex flex-col gap-1.5 text-left">
      <InputGroup className={box({ size: 36, raised: false })} data-invalid={error ? "true" : undefined}>
        <InputGroupInput
          {...props}
          aria-describedby={error ? errorId : undefined}
          aria-invalid={error ? true : undefined}
          aria-label={label}
          className={INPUT}
          id={inputId}
        />
      </InputGroup>
      {error ? (
        <p className="m-0 text-xs leading-4 text-destructive" id={errorId}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * A password Field with a reveal toggle in its trailing slot, the base InputGroupButton. The toggle's name says what a
 * press does ("Show password" or "Hide password") and `aria-pressed` says whether the password shows.
 */
export function PasswordField(props: Omit<FieldProps, "type" | "trailing">) {
  const [shown, setShown] = useState(false);
  return (
    <Field
      {...props}
      trailing={
        <InputGroupButton
          aria-label={shown ? "Hide password" : "Show password"}
          aria-pressed={shown}
          className={iconButtonClass}
          onClick={() => setShown((value) => !value)}
          size="icon-sm"
        >
          {shown ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
        </InputGroupButton>
      }
      type={shown ? "text" : "password"}
    />
  );
}

export function SearchField({
  label,
  value,
  onChange,
  placeholder,
  width,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  width?: number;
  maxLength?: number;
}) {
  return (
    <InputGroup className={box({ size: 36 })} style={width ? { width, maxWidth: "100%" } : undefined}>
      <InputGroupAddon className="p-0">
        <SearchIcon aria-hidden="true" className="size-4 shrink-0 text-foreground-3" />
      </InputGroupAddon>
      <InputGroupInput
        aria-label={label}
        // The browser's own clear button would sit beside ours.
        className={`${INPUT} [&::-webkit-search-cancel-button]:hidden`}
        maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        type="search"
        value={value}
      />
      {value ? (
        <InputGroupAddon align="inline-end" className="cursor-auto p-0 has-[>button]:mr-0">
          <InputGroupButton
            aria-label="Clear search"
            className="ub-press-glyph rounded-md text-foreground-3 transition-[background-color,color] duration-(--app-dur-tone) ease-out hover:bg-fill hover:text-foreground active:bg-fill-hover active:text-foreground"
            onClick={() => onChange("")}
            size="icon-xs"
          >
            <XIcon className="size-3.5" />
          </InputGroupButton>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  );
}
