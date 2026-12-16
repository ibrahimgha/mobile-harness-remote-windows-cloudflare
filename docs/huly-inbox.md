# Huly inbox pilot

The inbox is visible only to fully authenticated users and only in explicitly mapped chats. The PWA prefetches card snapshots on chat selection. To view them use **To Do** or send a draft containing only `/todo` with no attachments. The shortcut opens the panel without submitting or modifying the draft.

- Set `HULY_INBOX_URL` (HTTPS or HTTP loopback) and `HULY_REMOTE_INBOX_TOKEN` in the Remote's service environment. Set the same token and a comma-separated `HULY_REMOTE_INBOX_BOARDS` allowlist on the Huly Dashboard service and its existing sync timer. No token is sent to browsers. Treat this token as a read credential for the enabled boards.
- Map exact chat IDs in the Remote's private `.runtime/huly-inbox-boards.json`: `{ "<chat UUID>": { "workspace": "workspace-slug", "project": "ABC" } }`. Two chats in one folder can use different boards safely.
- The dashboard is the source of assigned cards and runs its existing timer. The inbox displays the last successful sync time, marks stale results, and retains the last loaded snapshot during a transient read failure. Refresh reloads that snapshot; it does not start a sync.
- Only an explicit confirmation submits work. The server verifies the selected IDs and their revisions against Huly, checks local queued/running prompts for exact card-ID mentions, then enqueues in the selected chat with the review's settings. A repeat with the same request ID returns existing receipts.
- Matching is local to the selected Remote. Externally started runs may lack card identifiers. Inspect discussions and files via the original Huly card. The Analyze action launches a deeper read-only assessment in the current chat on request.
- Boards with background assessment enabled show the creator, distinct returns to To Do, a concise summary, component and complexity. An unknown count never matches the zero-return filter. Verified card facts do not wait for the model. Never represent a previous assessment as current while a new one is pending.
- The dashboard owns the analysis schedule and cache; no polling or opening the sheet submits a prompt. Manual Retry assessment only clears the bounded failure state so the separate timer can try again. It requires the same full Remote access and mapped board as the inbox. See the dashboard's deployment notes for enablement.

Run `node scripts/check-huly-inbox-browser.mjs` (optionally `--webkit`) with an installed Playwright Core and browsers. The test only submits to an isolated API fixture.
