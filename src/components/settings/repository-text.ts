import type { GithubRepositoryOption } from "@/lib/contracts/github-connector";

/** What an admin typed or pasted for a repository: "owner/name" or any link into it on github.com. */
export type RepositoryText = {
  repository: string;
  /** From a link to a folder (`/tree/main/docs`). A branch with a slash can't be told from a folder: both show in the form. */
  branch?: string;
  pathPrefix?: string;
};

const NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

/** Null for text that names no repository. Brain checks the name again. */
export function readRepositoryText(value: string): RepositoryText | null {
  const text = value.trim();
  if (NAME.test(text)) return { repository: text };
  const link = /^(?:https?:\/\/)?(?:www\.)?github\.com\/(.+)$/i.exec(text)?.[1];
  if (!link) return null;
  const [owner = "", name = "", view, branch, ...path] = link.split(/[?#]/)[0]!.split("/").filter(Boolean);
  const repository = `${owner}/${name.replace(/\.git$/, "")}`;
  if (!NAME.test(repository)) return null;
  if (view !== "tree" || !branch) return { repository };
  try {
    return { repository, branch: decodeURIComponent(branch), pathPrefix: path.map(decodeURIComponent).join("/") };
  } catch {
    // Broken escapes in the link: its repository still reads.
    return { repository };
  }
}

/** The repository to start on: the only one listed, or the only private one, since any token reads public ones. */
export function onlyRepository(repositories: GithubRepositoryOption[]): GithubRepositoryOption | null {
  if (repositories.length === 1) return repositories[0]!;
  const own = repositories.filter((item) => item.private);
  return own.length === 1 ? own[0]! : null;
}
