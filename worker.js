// The web Worker's entry (wrangler.jsonc `main`): OpenNext's Worker, built into .open-next, with the security headers
// on every answer. Here and not in next.config `headers()`, which skips what src/proxy.ts answers itself and
// /_next/image. Static files never reach a Worker: public/_headers covers them.
import openNext from "./.open-next/worker.js";

import { withSecurityHeaders } from "./src/lib/cf/security-headers";

export default withSecurityHeaders(openNext);
