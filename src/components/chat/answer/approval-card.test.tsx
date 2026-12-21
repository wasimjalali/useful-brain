import { cleanup, render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import { ApprovalCard } from "./approval-card";

afterEach(cleanup);

const createdAt = Date.UTC(2026, 8, 6, 9, 42);
const card = (
  <ApprovalCard
    approval={{ status: "done", ticketId: "SUP-4821", priority: "P1", customer: "Halvorsen Freight", subject: "Sync stalled", createdAt }}
  />
);

describe("a created ticket's time", () => {
  it("is UTC, labelled, in the server render and the viewer's own in the browser", () => {
    expect(renderToString(card)).toContain("09:42 UTC");
    const local = new Date(createdAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    const { container } = render(card);
    expect(container).toHaveTextContent(local);
    expect(container).not.toHaveTextContent("UTC");
  });
});
