// A link opened signed out is sent to sign-in with the way back to it. Only the real stack shows that the proxy's header
// (src/proxy.ts) reaches the page through OpenNext; src/app/links-survive-sign-in.test.tsx covers every kind of link and
// the form. The demo signs in only a browser's own page load, so a plain request here is a signed-out person's.
import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

for (const link of ["/library?doc=doc-1", "/chat/conversation-1?doc=doc-1&c=2", "/admin/people"]) {
  test(`${link} asks for sign-in and names the way back`, async ({ request }) => {
    const response = await request.get(`${link}${link.includes("?") ? "&" : "?"}utm_source=chatgpt.com`, {
      headers: { "x-linked-page": "/chat?doc=forged" },
      maxRedirects: 0,
    });
    // A page that already started streaming redirects from its HTML instead of a Location.
    const answer = response.headers().location ?? (await response.text());
    expect(answer).toContain(`/login?${new URLSearchParams({ next: link })}`);
    expect(answer).not.toContain("forged");
  });
}
