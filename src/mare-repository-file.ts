/**
 * Reads a file of our own repository as it is on main. With the token of the GitHub operations it goes through the API,
 * which works also when the repository is private; without it, or if the token is refused, through the public address.
 */
const REPOSITORY = "devidlabel/devidlabel-ai-assistant-backend";

export async function fetchRepositoryFile(env: { GITHUB_OPERATIONS_TOKEN?: string }, path: string, userAgent: string): Promise<Response> {
  const token = (env.GITHUB_OPERATIONS_TOKEN ?? "").trim();
  if (token) {
    const response = await fetch(`https://api.github.com/repos/${REPOSITORY}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=main`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github.raw+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": userAgent },
      cf: { cacheTtl: 0, cacheEverything: false },
    } as RequestInit);
    if (response.status !== 401 && response.status !== 403) return response;
  }
  return fetch(`https://raw.githubusercontent.com/${REPOSITORY}/main/${path}`, {
    headers: { Accept: "application/json", "User-Agent": userAgent },
    cf: { cacheTtl: 0, cacheEverything: false },
  } as RequestInit);
}
