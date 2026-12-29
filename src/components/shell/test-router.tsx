import { act } from "@testing-library/react";
import { createContext, startTransition, use, useCallback, useContext, useEffect, useInsertionEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { vi } from "vitest";

/**
 * A stand-in for Next's app router, for tests that switch pages: `vi.mock("next/navigation", () => import(".../test-router"))`
 * and render <TestApp>. Like Next, it switches in a transition, keeps a visited page's elements until a refresh, keeps
 * one instance of a page while only its query or address changes, and follows history.pushState and replaceState without
 * changing the page: either drops a switch still on its way, as Back does, which brings the entry's own page.
 */
type Page = ReactNode | Promise<ReactNode>;
type Location = { url: string; page: string; pushed?: boolean };

const Router = createContext<{ url: string; push: (href: string) => void; refresh: () => void } | null>(null);

/** Every router.refresh() of the app on screen. Clear it in beforeEach. */
export const refreshed = vi.fn();

/** The router of the app on screen, to switch pages without a link. */
export const testRouter = { push: (href: string): void => void href };

/** Presses the browser's Back or Forward, and waits until it landed. */
export const travel = (way: "back" | "forward") =>
  act(async () => {
    const landed = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
    window.history[way]();
    await landed;
  });

function useTestRouter() {
  const router = useContext(Router);
  if (!router) throw new Error("Render <TestApp> to use the test router.");
  return router;
}

export const usePathname = () => new URL(useTestRouter().url, "http://web.test").pathname;
export function useSearchParams() {
  const { url } = useTestRouter();
  return useMemo(() => new URL(url, "http://web.test").searchParams, [url]);
}
export const useRouter = () => useTestRouter();

function Slot({ page }: { page: Page }) {
  return page instanceof Promise ? use(page) : page;
}

export function TestApp({
  start,
  pages,
  shell,
}: {
  start: string;
  /** What the server sends for a page. Called again only once a refresh dropped what's kept. */
  pages: (href: string) => Page;
  shell: (children: ReactNode) => ReactNode;
}) {
  const [location, setLocation] = useState<Location>({ url: start, page: start });
  const [kept, setKept] = useState<{ pages: Map<string, Page> }>(() => ({ pages: new Map() }));

  // What each history entry shows: like Next, the page on screen when it was made, then the pushed page once it commits.
  const shown = useRef({ page: start });
  // Like Next, the address follows a pushed page only once it commits, before any of its effects run. The address New
  // chat already moved to gets no second entry.
  useInsertionEffect(() => {
    if (!location.pushed || `${window.location.pathname}${window.location.search}` === location.url) return;
    History.prototype.pushState.call(window.history, { page: location.page }, "", location.url);
  }, [location]);
  useEffect(() => {
    shown.current = { page: location.page };
    // The prototype's: the page's own replaceState below also moves the address.
    if (`${window.location.pathname}${window.location.search}` === location.url) {
      History.prototype.replaceState.call(window.history, shown.current, "");
    }
  }, [location]);
  useEffect(() => {
    window.history.replaceState(shown.current, "", start);
    const follow = (url?: string | URL | null) => {
      if (url) startTransition(() => setLocation({ page: shown.current.page, url: String(url) }));
    };
    const back = (event: PopStateEvent) => {
      const url = `${window.location.pathname}${window.location.search}`;
      startTransition(() => setLocation({ url, ...(event.state as Omit<Location, "url">) }));
    };
    const { pushState, replaceState } = window.history;
    window.history.pushState = function (_data, unused, url) {
      pushState.call(this, shown.current, unused, url);
      follow(url);
    };
    window.history.replaceState = function (_data, unused, url) {
      replaceState.call(this, shown.current, unused, url);
      follow(url);
    };
    window.addEventListener("popstate", back);
    return () => {
      window.removeEventListener("popstate", back);
      window.history.pushState = pushState;
      window.history.replaceState = replaceState;
    };
  }, [start]);

  const push = useCallback((href: string) => {
    startTransition(() => setLocation({ url: href, page: href, pushed: true }));
  }, []);
  useEffect(() => {
    testRouter.push = push;
  }, [push]);
  const refresh = useCallback(() => {
    refreshed();
    startTransition(() => setKept({ pages: new Map() }));
  }, []);
  const router = useMemo(() => ({ url: location.url, push, refresh }), [location.url, push, refresh]);

  if (!kept.pages.has(location.page)) kept.pages.set(location.page, pages(location.page));
  return (
    <Router.Provider value={router}>
      {shell(<Slot key={location.page.split("?")[0]} page={kept.pages.get(location.page)} />)}
    </Router.Provider>
  );
}
