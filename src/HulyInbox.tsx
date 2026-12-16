import { useCallback, useEffect, useRef, useState } from "react";
import "./hulyInbox.css";

type Request = <T>(url: string, init?: RequestInit) => Promise<T>;
type Settings = { model: string; reasoningEffort: string; speed: string };
type Card = { id: string; title: string; description: string; status: string; priority: string;
  url: string; queue: string; modifiedAt: string | null };
type Snapshot = { enabled: boolean; board?: string; syncedAt?: string; syncFailed?: boolean; cards?: Card[]; message?: string };
type Mode = "group" | "separate" | "analyze";
const empty: Card[] = [];

export function HulyInbox({ chatId, request, settings, onAccepted }: {
  chatId: string; request: Request; settings?: Settings; onAccepted: () => void;
}) {
  const endpoint = `/api/chats/${encodeURIComponent(chatId)}/huly-inbox`;
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Card[]>([]);
  const [filter, setFilter] = useState(false);
  const [instructions, setInstructions] = useState("");
  const [review, setReview] = useState<{ mode: Mode; id: string; cards: Card[]; instructions: string;
    settings?: Settings }>();
  const [receipt, setReceipt] = useState("");
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const previous = useRef<Snapshot | undefined>(undefined);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++sequence.current;
    try {
      const next = await request<Snapshot>(endpoint, { signal: AbortSignal.timeout(6000) });
      if (sequence.current !== seq) return;
      if (next.message) {
        setError(next.message);
        if (!previous.current) setSnapshot(next);
        return;
      }
      if (previous.current?.cards && next.cards) {
        const old = new Map(previous.current.cards.map(c => [c.id, c.modifiedAt]));
        const updated = next.cards.filter(c => !old.has(c.id) || old.get(c.id) !== c.modifiedAt);
        if (updated.length) setChanged(current => new Set([...current, ...updated.map(c => c.id)]));
      }
      previous.current = next;
      setSnapshot(next);
      setError("");
    } catch (failure) {
      if (sequence.current !== seq) return;
      setError(failure instanceof Error ? failure.message : "Could not load Huly.");
    }
  }, [endpoint, request]);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, opened ? 15000 : 60000);
    return () => { ++sequence.current; clearInterval(timer); };
  }, [opened, refresh]);
  useEffect(() => {
    const open = () => {
      if (snapshot?.enabled && !modal.current?.open) {
        modal.current?.showModal();
        setOpened(true);
      }
    };
    window.addEventListener("codex-huly-inbox", open);
    return () => window.removeEventListener("codex-huly-inbox", open);
  }, [snapshot?.enabled]);

  const cards = snapshot?.cards ?? empty;
  if (!snapshot?.enabled) return null;
  const old = !!error || !!snapshot?.syncFailed || !snapshot?.syncedAt ||
    Date.now() - Date.parse(snapshot.syncedAt) > 5 * 60_000;
  const date = snapshot?.syncedAt ? new Date(snapshot.syncedAt).toLocaleTimeString([], {
    hour: "numeric", minute: "2-digit",
  }) : "";
  const prepare = (mode: Mode, chosen: Card[]) => {
    setReceipt("");
    setReview({ mode, id: crypto.randomUUID(), cards: chosen, instructions, settings });
  };
  const dispatch = async () => {
    if (!review || busy) return;
    setBusy(true);
    setReceipt("");
    try {
      const result = await request<{ jobs: { id: string }[] }>(`${endpoint}/dispatch`, {
        method: "POST", signal: AbortSignal.timeout(40000), body: JSON.stringify({
          mode: review.mode, requestId: review.id, instructions: review.instructions, settings: review.settings,
          selection: review.cards.map(({ id, modifiedAt }) => ({ id, modifiedAt })),
        }),
      });
      setReview(undefined);
      setSelected([]);
      setInstructions("");
      setReceipt(`Accepted in this chat: ${result.jobs.length} ${result.jobs.length === 1 ? "prompt" : "prompts"}.`);
      onAccepted();
      void refresh();
    } catch (failure) {
      setReceipt(failure instanceof Error ? failure.message : "Could not confirm dispatch.");
    } finally { setBusy(false); }
  };

  return <>
    <button className="huly-trigger" type="button" aria-haspopup="dialog" data-huly-ready={snapshot?.enabled ? "true" : undefined}
      onClick={() => { modal.current?.showModal(); setOpened(true); }}>
      To Do{snapshot ? <b>{cards.length}</b> : null}
    </button>
    <dialog ref={modal} className="huly-sheet" aria-labelledby="huly-sheet-title"
      onCancel={event => { if (busy) event.preventDefault(); }}
      onClose={() => setOpened(false)}>
      <header className="huly-heading">
        <div><p>Huly inbox</p><h2 id="huly-sheet-title">{snapshot?.board ?? "To Do"}</h2></div>
        <button type="button" disabled={busy} onClick={() => modal.current?.close()}>Close</button>
      </header>
      <div className="huly-sync">
        <span role="status">{error || (old ? date ? `May be stale · Last synced ${date}` : "Snapshot unavailable" : `Synced ${date}`)}</span>
        <button type="button" onClick={() => void refresh()}>Refresh</button>
      </div>
      <div className="huly-list">
        {snapshot?.enabled && !review ? <>
          <label className="huly-option"><input type="checkbox" checked={filter} onChange={event => setFilter(event.target.checked)} /> Hide queued and running</label>
          {!cards.length ? <p>{old ? "No cards in the last snapshot." : "No pending cards assigned to you."}</p> : null}
          {cards.filter(c => !filter || c.queue === "not-matched").map(card => {
            const picked = selected.some(item => item.id === card.id);
            return <article key={card.id} className={changed.has(card.id) ? "huly-card huly-changed" : "huly-card"}>
              <div className="huly-card-meta"><strong>{card.id}</strong><span>{card.status}</span>
                {card.queue !== "not-matched" ? <span>{card.queue}</span> : null}
                {changed.has(card.id) ? <span>Updated</span> : null}</div>
              <h3>{card.title}</h3>
              <p>{card.description.replace(/\s+/g, " ").trim().slice(0, 180) || "Open Huly for card details."}</p>
              <details><summary>Details</summary>
                <p>{card.description || "No description in this snapshot."}</p>
                <p>Priority: {card.priority} · {card.queue === "not-matched" ? "No matching job on this Remote" : card.queue}</p>
                {/^https?:\/\//i.test(card.url) ? <a href={card.url} target="_blank" rel="noreferrer">Open comments and attachments in Huly</a> : null}
              </details>
              <div className="huly-actions">
                <label className="huly-option"><input type="checkbox" checked={picked} disabled={!picked && selected.length >= 20}
                  onChange={() => setSelected(picked ? selected.filter(item => item.id !== card.id) : [...selected, card])} /> Select</label>
                <button type="button" onClick={() => prepare("separate", [card])}>Work on this</button>
                <button type="button" onClick={() => prepare("analyze", [card])}>Analyze</button>
              </div>
            </article>;
          })}
        </> : null}
        {review ? <section className="huly-review">
          <h3>{review.mode === "analyze" ? "Review analysis request" : "Review dispatch"}</h3>
          <p>{review.mode === "group" ? "One prompt for these cards" : review.mode === "separate" ? "One prompt per card" : "Read-only analysis in this chat"}</p>
          <ul>{review.cards.map(card => <li key={card.id}>{card.id}: {card.title}</li>)}</ul>
          {review.settings ? <p>{review.settings.model} / {review.settings.reasoningEffort} / {review.settings.speed}</p> : null}
          <label>Instructions<textarea maxLength={2000} disabled={busy || !!receipt} value={review.instructions}
            onChange={event => { const value = event.target.value; setInstructions(value); setReview({ ...review, instructions: value }); }} /></label>
          <div className="huly-actions">
            <button type="button" disabled={busy} onClick={() => { setReview(undefined); setReceipt(""); }}>Back</button>
            <button className="huly-primary" type="button" disabled={busy} onClick={() => void dispatch()}>
              {busy ? "Verifying cards…" : receipt ? "Retry same request" : "Send to this chat"}
            </button>
          </div>
        </section> : null}
        {receipt ? <p className="huly-receipt" role="status">{receipt}</p> : null}
      </div>
      {!review && selected.length ? <footer className="huly-actions huly-selection">
        <strong>{selected.length} selected</strong>
        <button type="button" onClick={() => prepare("separate", selected)}>Queue separately</button>
        <button type="button" onClick={() => prepare("group", selected)}>Group selected</button>
      </footer> : null}
    </dialog>
  </>;
}
