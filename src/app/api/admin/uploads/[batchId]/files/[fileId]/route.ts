import { streamUploadToBrain } from "@/lib/cf/brain-stream";
import { UPLOAD_MAX_BYTES } from "@/lib/contracts/sources";

export const dynamic = "force-dynamic";

/** Streams one upload to Brain and on into R2. Brain re-checks the session, the admin role and the declared size. */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ batchId: string; fileId: string }> },
): Promise<Response> {
  const { batchId, fileId } = await params;
  return streamUploadToBrain(request, {
    ids: [batchId, fileId],
    path: `/admin/uploads/${encodeURIComponent(batchId)}/files/${encodeURIComponent(fileId)}`,
    maxBytes: UPLOAD_MAX_BYTES,
  });
}
