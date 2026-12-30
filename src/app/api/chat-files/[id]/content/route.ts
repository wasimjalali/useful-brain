import { streamUploadToBrain } from "@/lib/cf/brain-stream";
import { CHAT_FILE_MAX_BYTES } from "@/lib/contracts/chat-files";

export const dynamic = "force-dynamic";

/** PUT /api/chat-files/<id>/content: the file's bytes, straight through to be read. Answers once it's read, or why it wasn't. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return streamUploadToBrain(request, {
    ids: [id],
    path: `/chat-files/${encodeURIComponent(id)}/content`,
    maxBytes: CHAT_FILE_MAX_BYTES,
  });
}
