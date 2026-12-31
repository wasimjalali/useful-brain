import { FileTextIcon } from "@/components/icons";
import { ADD_DOCUMENTS, NOTHING_LIVE } from "@/lib/empty-library";
import { ButtonLink } from "@/ui/button";
import { EmptyState } from "@/ui/empty-state";

/** Stands in for an admin page's list on an install whose library is still empty. */
export function NothingLive() {
  return (
    <EmptyState description={ADD_DOCUMENTS} icon={<FileTextIcon />} title={NOTHING_LIVE}>
      <ButtonLink href="/admin/sources" variant="primary">
        Open Sources
      </ButtonLink>
    </EmptyState>
  );
}
