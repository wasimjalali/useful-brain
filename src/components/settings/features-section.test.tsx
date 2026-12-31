import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { FeaturesSection, featuresWord, type FeatureId, type SetFeature } from "@/components/settings/features-section";
import type { SettingsConnector } from "@/lib/contracts/settings-view";

type Status = SettingsConnector["status"];
const features = (files: Status, apps: Status, desk: Status): SettingsConnector[] => [
  { id: "uploads", status: "active" },
  { id: "chat-files", status: files },
  { id: "connected-apps", status: apps },
  { id: "support-desk", status: desk },
];

/** A save Brain accepts changes the row, as the host does. */
function setup(connectors: SettingsConnector[], answer: () => Promise<string | null> = async () => null) {
  const onSet = vi.fn<SetFeature>(answer);
  function Host() {
    const [rows, setRows] = useState(connectors);
    return (
      <FeaturesSection
        connectors={rows}
        onSet={async (id, status) => {
          const problem = await onSet(id, status);
          const on: Status = id === "support-desk" ? "connected" : "on";
          const off: Status = id === "support-desk" ? "revoked" : "off";
          if (problem === null) setRows((all) => all.map((row) => (row.id === id ? { ...row, status: status === "active" ? on : off } : row)));
          return problem;
        }}
      />
    );
  }
  render(<Host />);
  return onSet;
}
const control = (name: string) => screen.getByRole("switch", { name });
const press = (element: HTMLElement) => act(async () => void fireEvent.click(element));
/** The parts of the picture that fade. */
const faded = () => [...document.querySelectorAll('.ub-set-pic [data-off="true"]')].map((part) => part.textContent);

describe("Features", () => {
  it.each<[FeatureId, string, string, string, string[]]>([
    ["chat-files", "Add files to a chat", "Nobody can add a file, and files already added aren't read any more. Answers already given stay in their chats.", "Turn off files", ["Contract.pdfOnly you can see it", ""]],
    ["connected-apps", "Use Claude and ChatGPT", "Every connected app loses access at once.", "Turn off access", ["Claude", "ChatGPT"]],
    ["support-desk", "Send support tickets", "Approving a ticket, new or already waiting, turns it down instead.", "Turn off tickets", ["New ticket"]],
  ])("turns %s off only after saying what that ends, and on again in one click", async (id, name, ends, yes, parts) => {
    const onSet = setup(features("on", "on", "connected"));
    expect(faded()).toEqual([]);
    await press(control(name));
    const confirm = screen.getByRole("alertdialog");
    expect(confirm).toHaveTextContent(ends);
    await press(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(onSet).not.toHaveBeenCalled();
    expect(control(name)).toBeChecked();

    await press(control(name));
    await press(screen.getByRole("button", { name: yes }));
    expect(onSet).toHaveBeenCalledExactlyOnceWith(id, "revoked");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(control(name)).not.toBeChecked();
    expect(faded()).toEqual(parts);

    await press(control(name));
    expect(onSet).toHaveBeenLastCalledWith(id, "active");
    expect(control(name)).toBeChecked();
    // It's disabled while the change runs, which drops focus in a browser; it gets it back after.
    expect(control(name)).toHaveFocus();
  });

  it.each([
    ["Brain refuses", async () => "You cannot access that resource.", "You cannot access that resource."],
    ["the call rejects", () => Promise.reject(new Error("network down")), "Couldn't change support tickets. Try again."],
  ])("keeps the switch and the picture as saved when %s, and says why", async (_, answer, says) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    setup(features("on", "on", "revoked"), answer);
    expect(faded()).toEqual(["New ticket"]);
    await press(control("Send support tickets"));
    expect(screen.getByRole("alert")).toHaveTextContent(says);
    expect(control("Send support tickets")).not.toBeChecked();
    expect(control("Send support tickets")).toBeEnabled();
    expect(faded()).toEqual(["New ticket"]);
  });

  it("each switch says its note: where document text goes, and what tickets do while they're off", () => {
    setup(features("on", "off", "revoked"));
    const says = (name: string, note: string) => {
      expect(screen.getByText(note)).toBeInTheDocument();
      expect(control(name)).toHaveAccessibleDescription(note);
    };
    says("Add files to a chat", "Only they can see them");
    says("Use Claude and ChatGPT", "With their own account. The text of documents they open goes to that app's company.");
    says("Send support tickets", "Approving a ticket turns it down while this is off.");
  });

  it("a feature this install can't run has no switch and no part in the picture, faded or not", () => {
    setup([{ id: "support-desk", status: "not_connected" }]);
    expect(screen.getByText("Not set up here")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(faded()).toEqual([]);
    expect(document.querySelector(".ub-set-composer")).toHaveTextContent(/^Ask your company anything$/);
  });

  it("counts for the sidebar", () => {
    expect(featuresWord(features("on", "on", "connected"))).toBe("All on");
    expect(featuresWord(features("on", "off", "revoked"))).toBe("1 of 3");
    expect(featuresWord(features("on", "off", "not_connected"))).toBe("1 of 2");
    expect(featuresWord([{ id: "support-desk", status: "not_connected" }])).toBeNull();
  });
});
