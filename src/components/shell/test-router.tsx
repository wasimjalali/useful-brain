import { createContext, startTransition, use, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { vi } from "vitest";

/**
 * A stand-in for Next's app router, for tests that switch pages: `vi.mock("next/navigation", () => import(".../test-router"))`
 * and render <TestApp>. Like Next, it switches in a transition, keeps a visited page's elements until a refresh, gives
 * each visit a new instance, and follows history.pushState and replaceState without changing the page.
 */
type Page = ReactNode | Promise<ReactNode>;
type Location = { url: string; page: string; visit: number };

const Router = createContext<{ url: string; push: (href: string) => void; refresh: () => void } | null>(null);

/** Every router.refresh() of the app on screen. Clear it in beforeEach. */
export const refreshed = vi.fn();

/** The router of the app on screen, to switch pages without a link. */
export const testRouter = { push: (href: string): void => void href };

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
  const [location, setLocation] = useState<Location>({ url: start, page: start, visit: 0 });
  const [kept, setKept] = useState<{ pages: Map<string, Page> }>(() => ({ pages: new Map() }));

  useEffect(() => {
    window.history.replaceState(null, "", start);
    const follow = (url?: string | URL | null) => {
      if (url) startTransition(() => setLocation((current) => ({ ...current, url: String(url) })));
    };
    const { pushState, replaceState } = window.history;
    window.history.pushState = function (data, unused, url) {
      pushState.call(this, data, unused, url);
      follow(url);
    };
    window.history.replaceState = function (data, unused, url) {
      replaceState.call(this, data, unused, url);
      follow(url);
    };
    return () => {
      window.history.pushState = pushState;
      window.history.replaceState = replaceState;
    };
  }, [start]);

  const push = useCallback((href: string) => {
    startTransition(() => {
      window.history.pushState(null, "", href);
      setLocation((current) => ({ url: href, page: href, visit: current.visit + 1 }));
    });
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
      {shell(<Slot key={location.visit} page={kept.pages.get(location.page)} />)}
    </Router.Provider>
  );
}
