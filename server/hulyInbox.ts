import fs from "node:fs/promises";

type Board = { workspace: string; project: string };
export type InboxCard = {
  id: string; title: string; description: string; url: string; status: string;
  priority: string; modifiedAt: string | null;
};
type Snapshot = { board: string; syncedAt: string; syncFailed: boolean; cards: InboxCard[]; analysisEnabled?: boolean };

export async function hulyBoard(chatId: string): Promise<Board | undefined> {
  if (!process.env.HULY_INBOX_URL || !process.env.HULY_REMOTE_INBOX_TOKEN) return;
  try {
    const config = JSON.parse(await fs.readFile(".runtime/huly-inbox-boards.json", "utf8"));
    const board = Object.hasOwn(config, chatId) && config[chatId];
    if (board && [board.workspace, board.project].every(value =>
      typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value))) return board;
  } catch { /* Optional, machine-local mapping. */ }
}

async function source<T>(board: Board, verify: string[] = [], retry?: string): Promise<T> {
  const url = new URL(retry ? "/api/remote-inbox/retry/" : "/api/remote-inbox/", process.env.HULY_INBOX_URL);
  if (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) {
    throw new Error("Huly inbox requires HTTPS or loopback");
  }
  url.searchParams.set("workspace", board.workspace);
  url.searchParams.set("project", board.project);
  for (const id of verify) url.searchParams.append("verify", id);
  if (retry) url.searchParams.set("card", retry);
  const response = await fetch(url, {
    method: retry ? "POST" : "GET",
    headers: { "X-Huly-Inbox-Token": process.env.HULY_REMOTE_INBOX_TOKEN! },
    redirect: "error", signal: AbortSignal.timeout(verify.length ? 23000 : 4500),
  });
  if (!response.ok) throw new Error("Huly inbox is unavailable");
  return await response.json() as T;
}

export const hulySnapshot = (board: Board) => source<Snapshot>(board);
export const retryHulyAssessment = (board: Board, id: string) => source<{ queued: boolean }>(board, [], id);

export async function verifyHulySelection(board: Board, cards: InboxCard[]) {
  const live = await source<{ cards: Pick<InboxCard, "id" | "modifiedAt">[] }>(board, cards.map(card => card.id));
  return cards.every(card => live.cards.some(current => current.id === card.id &&
    (current.modifiedAt ? Date.parse(current.modifiedAt) === Date.parse(card.modifiedAt ?? "") : !card.modifiedAt)));
}

export function hulyCardMention(text: string | undefined, id: string) {
  return new RegExp(`(?:^|[^\\w-])${id.replace(/[^\w-]/g, "\\$&")}(?![\\w-])`, "i").test(text ?? "");
}
