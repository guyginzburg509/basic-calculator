/**
 * Waits until the stack under test answers through the UI's own origin
 * (nginx → API), so a just-started stack doesn't produce confusing failures.
 * @param {import('@playwright/test').FullConfig} config
 */
export default async function globalSetup(config) {
  const baseURL = config.projects[0].use.baseURL;
  const deadline = Date.now() + 30_000;
  let last = 'no response';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseURL}/api/v1/operations`);
      if (res.ok) return;
      last = `HTTP ${res.status}`;
    } catch (err) {
      last = err.message;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Stack at ${baseURL} is not ready (${last}). Start it with: docker compose up -d --build`);
}
