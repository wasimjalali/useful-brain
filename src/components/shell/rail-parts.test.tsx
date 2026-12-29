import { render } from "@testing-library/react";
import type { ComponentProps, ComponentType } from "react";
import { describe, expect, it } from "vitest";

import * as Base from "@/components/ui/sidebar";

import * as Parts from "./rail-parts";

type Set = Pick<typeof Parts, "SidebarInset" | "SidebarMenu" | "SidebarMenuAction" | "SidebarMenuButton" | "SidebarMenuItem">;

const contents = (
  Sidebar: ComponentType<ComponentProps<"div">>,
  { SidebarInset, SidebarMenu, SidebarMenuAction, SidebarMenuButton, SidebarMenuItem }: Set,
) => (
  <>
    <Sidebar aria-label="Workspace" className="ub-rail">
      <SidebarMenu className="ub-rail-group">
        <SidebarMenuItem className="ub-chat-wrap">
          <SidebarMenuButton asChild className="ub-row" isActive>
            <a href="#chat">Chat</a>
          </SidebarMenuButton>
          <SidebarMenuAction className="ub-chat-more" type="button">
            More
          </SidebarMenuAction>
        </SidebarMenuItem>
        <SidebarMenuItem>
          <SidebarMenuButton type="button">Search</SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </Sidebar>
    <SidebarInset className="ub-stage">Page</SidebarInset>
  </>
);

describe("the rail's parts", () => {
  it("draw what the base Sidebar draws, docked and inset", () => {
    const base = render(
      <Base.SidebarProvider className="ub-shell" cookieName={null} keyboardShortcut={null} mobileBreakpoint={null}>
        {contents((props) => <Base.Sidebar variant="inset" {...props} />, Base)}
      </Base.SidebarProvider>,
    );
    const parts = render(<Parts.SidebarProvider className="ub-shell">{contents(Parts.Sidebar, Parts)}</Parts.SidebarProvider>);
    expect(parts.container.innerHTML).toBe(base.container.innerHTML);
  });
});
