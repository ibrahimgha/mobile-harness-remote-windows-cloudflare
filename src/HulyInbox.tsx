import { useCallback, useEffect, useRef, useState } from "react";
import "./hulyInbox.css";

type Request = <T>(url: string, init?: RequestInit) => Promise<T>;
type Settings = { model: string; reasoningEffort: string; speed: string };
const complexityOrder = ["Very High", "High", "Medium", "Low", "Unclear"] as const;
type Complexity = (typeof complexityOrder)[number];
type Assessment = { summary: string; component: string; complexity: Complexity; provisional: boolean;
  why: string; latestReturnReason: string };
type Card = { id: string; title: string; description: string; status: string; priority: string;
  url: string; queue: string; modifiedAt: string | null; addedBy?: string | null; returnCount?: number | null;
  assessment?: Assessment | null; analysisState?: "pending" | "ready" | "failed"; analysisRetryAvailable?: boolean;
  returns?: { at: string; from: string }[];
  coverage?: { description: boolean; comments: boolean; attachments: boolean } };
type Snapshot = { enabled: boolean; board?: string; syncedAt?: string; syncFailed?: boolean; cards?: Card[];
  analysisEnabled?: boolean; analysisRetry?: boolean; message?: string };
type Mode = "group" | "separate" | "analyze";
const empty: Card[] = [];

export function HulyInbox({ chatId, request, settings, jobs, onAccepted }: {
  jobs: { status: string; composerText?: string; promptPreview: string }[];
  chatId: string; request: Request; settings?: Settings; onAccepted: () => void;
}) {
  const endpoint = `/api/chats/${encodeURIComponent(chatId)}/huly-inbox`;
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Card[]>([]);
  const [filter, setFilter] = useState(false);
  const [zeroReturns, setZeroReturns] = useState(false);
  const [author, setAuthor] = useState("");
  const [complexity, setComplexity] = useState("");
  const [retrying, setRetrying] = useState("");
  const [retryStatus, setRetryStatus] = useState<{ id: string; text: string }>();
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

  if (!snapshot?.enabled) return null;
  // The snapshot checks all pending jobs. Live updates also catch a job starting
  // between polls, or a newer queued mention masking a running one.
  const running = new Set(jobs.filter(job => job.status === "running").flatMap(job =>
    (job.composerText ?? job.promptPreview ?? "").toUpperCase().match(/[\w-]+-\d+(?![\w-])/g) ?? []));
  const cards = (snapshot.cards ?? empty).filter(card => card.status.trim().toLowerCase() !== "in progress" ||
    (card.queue !== "running" && !running.has(card.id.toUpperCase())));
  const old = !!error || !!snapshot?.syncFailed || !snapshot?.syncedAt ||
    Date.now() - Date.parse(snapshot.syncedAt) > 5 * 60_000;
  const date = snapshot?.syncedAt ? new Date(snapshot.syncedAt).toLocaleTimeString([], {
    hour: "numeric", minute: "2-digit",
  }) : "";
  const analysisEnabled = !!snapshot.analysisEnabled;
  const authors = [...new Set(cards.flatMap(card => card.addedBy ? [card.addedBy] : []))].sort((a, b) => a.localeCompare(b));
  const rank = (card: Card) => {
    const index = card.analysisState === "ready" && card.assessment
      ? complexityOrder.indexOf(card.assessment.complexity) : -1;
    return index < 0 ? complexityOrder.length : index;
  };
  const visible = cards.filter(card => (!filter || card.queue === "not-matched") &&
    (!analysisEnabled || ((!zeroReturns || card.returnCount === 0) &&
      (!author || author === card.addedBy) &&
      (!complexity || (card.analysisState === "ready" && complexity === card.assessment?.complexity)))));
  if (analysisEnabled) visible.sort((a, b) => rank(a) - rank(b));
  const retryAssessment = async (card: Card) => {
    if (retrying) return;
    setRetrying(card.id);
    setRetryStatus(undefined);
    try {
      const { queued } = await request<{ queued: boolean }>(`${endpoint}/retry-assessment`, {
        method: "POST", body: JSON.stringify({ card: card.id }), signal: AbortSignal.timeout(7000),
      });
      setRetryStatus({ id: card.id, text: queued ? "Assessment queued." : "No retry needed yet." });
      void refresh();
    } catch (failure) {
      setRetryStatus({ id: card.id, text: failure instanceof Error ? failure.message : "Could not retry assessment." });
    } finally { setRetrying(""); }
  };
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
      if (!result.jobs?.length) throw new Error("No prompt confirmed. Retry the same request.");
      setReview(undefined);
      setSelected([]);
      setInstructions("");
      modal.current?.close();
      onAccepted();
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
          <div className="huly-filters" aria-label="Filter cards">
            <label className="huly-option"><input type="checkbox" checked={filter} onChange={event => setFilter(event.target.checked)} /> Hide queued and running</label>
            {analysisEnabled ? <>
              <label className="huly-option"><input type="checkbox" checked={zeroReturns} onChange={event => setZeroReturns(event.target.checked)} /> Zero returns</label>
              <label>Added by <select aria-label="Added by" value={author} onChange={event => setAuthor(event.target.value)}>
                <option value="">Anyone</option>
                {author && !authors.includes(author) ? <option value={author}>{author}</option> : null}
                {authors.map(name => <option key={name}>{name}</option>)}
              </select></label>
              <label>Complexity <select aria-label="Complexity" value={complexity} onChange={event => setComplexity(event.target.value)}>
                <option value="">Any</option>{complexityOrder.map(level => <option key={level}>{level}</option>)}
              </select></label>
            </> : null}
          </div>
          {!cards.length ? <p>{old ? "No cards in the last snapshot." : "No pending cards assigned to you."}</p> : null}
          {cards.length && !visible.length ? <p>No cards match these filters.</p> : null}
          {visible.map(card => {
            const picked = selected.some(item => item.id === card.id);
            const assessment = card.assessment;
            const validLink = /^https?:\/\//i.test(card.url);
            return <article key={card.id} className={changed.has(card.id) ? "huly-card huly-changed" : "huly-card"}
              aria-label={card.id}>
              <div className="huly-card-meta"><strong>{card.id}</strong><span>{card.status}</span>
                {card.queue !== "not-matched" ? <span>{card.queue}</span> : null}
                {changed.has(card.id) ? <span>Updated</span> : null}</div>
              <h3>{validLink ? <a href={card.url} target="_blank" rel="noreferrer">{card.title}</a> : card.title}</h3>
              {analysisEnabled ? <>
                <dl className="huly-facts">
                  <div><dt>Added by</dt><dd>{card.addedBy ?? "Unknown"}</dd></div>
                  <div><dt>Returned</dt><dd>{card.returnCount ?? "Unknown"}</dd></div>
                  <div><dt>Complexity</dt><dd>{assessment
                    ? `${assessment.complexity}${assessment.provisional ? " (provisional)" : ""}` : "Not assessed"}</dd></div>
                  <div><dt>Queue</dt><dd>{card.queue === "not-matched" ? "No local match" : card.queue}</dd></div>
                </dl>
                {assessment ? <p className="huly-component">Component: {assessment.component}</p> : null}
                {card.analysisState !== "ready" ? <p className="huly-analysis-state">
                  {card.analysisState === "failed" ? assessment ? "Showing previous summary. Refresh failed." : "Assessment unavailable."
                    : assessment ? "Showing previous summary. Updating." : "Analyzing"}
                </p> : null}
              </> : null}
              <p>{assessment?.summary ?? (card.description.replace(/\s+/g, " ").trim().slice(0, 180) || "Open Huly for card details.")}</p>
              <details><summary>Details</summary>
                {assessment ? <p>Complexity: {assessment.why}</p> : null}
                {card.returnCount ? <p>Latest return: {assessment?.latestReturnReason || "Reason not verified."}</p> : null}
                {card.returns?.length ? <ul className="huly-returns">{card.returns.slice().reverse().map(({ at, from }, i) =>
                  <li key={`${at}-${i}`}>{new Date(at).toLocaleString()} from {from || "an unknown status"}</li>)}</ul> : null}
                {card.coverage && (!card.coverage.description || !card.coverage.comments || !card.coverage.attachments) ?
                  <p>Some card evidence was unavailable.</p> : null}
                <p>{card.description || "No description in this snapshot."}</p>
                <p>Priority: {card.priority} · {card.queue === "not-matched" ? "No matching job on this Remote" : card.queue}</p>
                {validLink ? <a href={card.url} target="_blank" rel="noreferrer">Open comments and attachments in Huly</a> : null}
              </details>
              <div className="huly-actions">
                <label className="huly-option"><input type="checkbox" checked={picked} disabled={!picked && selected.length >= 20}
                  onChange={() => setSelected(picked ? selected.filter(item => item.id !== card.id) : [...selected, card])} /> Select</label>
                <button type="button" onClick={() => prepare("separate", [card])}>Work on this</button>
                <button type="button" onClick={() => prepare("analyze", [card])}>Analyze</button>
                {snapshot.analysisRetry && card.analysisRetryAvailable ? <button type="button" disabled={!!retrying}
                  onClick={() => void retryAssessment(card)}>{retrying === card.id ? "Retrying" : "Retry assessment"}</button> : null}
              </div>
              {retryStatus?.id === card.id ? <p className="huly-receipt" role="status">{retryStatus.text}</p> : null}
            </article>;
          })}
          {analysisEnabled ? <p className="huly-total">{visible.length === cards.length ? `${cards.length} total` :
            `${visible.length} of ${cards.length} cards`}</p> : null}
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
