import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import ErrorPage from "./error";

describe("the app error page", () => {
  it("says what happened and offers Reload, never the raw error message", () => {
    const error = Object.assign(new Error("D1_ERROR: no such table: secrets at 10.0.0.4:8787"), { digest: "2871561723" });
    render(<ErrorPage error={error} reset={() => {}} />);
    expect(screen.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeInTheDocument();
    expect(screen.getByText("This page hit an error. Reload to try again.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    expect(screen.getByText("Error 2871561723")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("D1_ERROR");
  });
});
