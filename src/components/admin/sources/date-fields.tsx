import { useId } from "react";

import { FieldLegend, FieldSet } from "@/components/ui/field";
import type { DocumentDates } from "@/lib/contracts/library";
import { Field } from "@/ui/field";

/** Four-digit years only, so the browser's date input never offers a fifth. */
const LAST_DAY = "9999-12-31";

/** The two optional dates of a document, on the browser's own date input. */
export function DateFields({
  value,
  onChange,
  disabled = false,
  hint,
}: {
  value: DocumentDates;
  onChange: (value: DocumentDates) => void;
  disabled?: boolean;
  hint?: string;
}) {
  const hintId = useId();
  const shared = { "aria-describedby": hint ? hintId : undefined, disabled, max: LAST_DAY, type: "date" };
  return (
    <FieldSet className="gap-2.5">
      <FieldLegend className="mb-2.5 font-medium data-[variant=label]:text-[13px]" variant="label">
        Dates
      </FieldLegend>
      <div className="grid grid-cols-2 gap-3">
        <Field
          {...shared}
          label="Effective"
          onChange={(event) => onChange({ ...value, effectiveDate: event.target.value || null })}
          value={value.effectiveDate ?? ""}
        />
        <Field
          {...shared}
          label="Review by"
          onChange={(event) => onChange({ ...value, reviewBy: event.target.value || null })}
          value={value.reviewBy ?? ""}
        />
      </div>
      {hint ? (
        <span className="text-xs leading-4 text-muted-foreground" id={hintId}>
          {hint}
        </span>
      ) : null}
    </FieldSet>
  );
}
