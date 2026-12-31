const NO_FRAMING = "frame-ancestors 'none'";

/**
 * The same response, never to be read as another type than it says, nor shown in a frame. A policy it already carries
 * (the image optimiser's, the consent page's) is added to, not replaced by or doubled with a second one.
 */
function secured(response: Response): Response {
  const copy = new Response(response.body, response);
  copy.headers.set("x-content-type-options", "nosniff");
  const policy = copy.headers.get("content-security-policy");
  if (!policy) {
    copy.headers.set("content-security-policy", NO_FRAMING);
  } else if (!policy.includes("frame-ancestors")) {
    copy.headers.set("content-security-policy", `${policy.replace(/[;\s]+$/, "")}; ${NO_FRAMING}`);
  }
  return copy;
}

/** A Worker whose every answer carries the security headers. */
export function withSecurityHeaders<Env, Context>(worker: {
  fetch(request: Request, env: Env, context: Context): Promise<Response>;
}) {
  return {
    fetch: async (request: Request, env: Env, context: Context) => secured(await worker.fetch(request, env, context)),
  };
}
