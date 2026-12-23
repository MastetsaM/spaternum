// The board (03-client_spec.md, What's on screen): + New card, Features and the filters above six columns, always
// all six, each with its count; the card detail beside them on the PC (the whole main area on the phone). Used by a
// project's Board tab (`project` given) and by All boards (`project` null: every active project, with a project
// filter and the project's name on each card). Online only.
// Cards come in the server's order and are never reordered here. The board is read again on a live board event for
// it (any project on All boards), a reconnect, or the app coming back to the front — several within 300 ms are one
// read, and a read waits while a card is being dragged. The address carries the open card (`card=<id>`): the phone
// adds it to the history so Back closes it; the PC replaces the address, like the Board tab itself.

import { Plus, Tags } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { loadSettings } from "../../api/settings";
import { COLUMNS, errorMessage, listAllCards, listCards, listFeatures, moveCard, type Card, type Column, type Feature } from "../../board/board";
import {
  applyFilter,
  cleanFilter,
  featureName,
  failure,
  filterFeatures,
  GONE_CARD,
  GONE_PROJECT,
  groupByColumn,
  localToday,
  NO_FILTER,
  pickFeature,
  pickProject,
  type BoardFilter,
} from "../../board/display";
import { moveOptimistic, undoMove } from "../../board/drag";
import { listProjects, type Project } from "../../projects/projects";
import { onLive, touchesBoard } from "../../sync/live";
import { CardDetail } from "./CardDetail";
import { CardTile } from "./CardTile";
import { Features } from "./Features";
import { NewCard } from "./NewCard";
import { useCardDrag } from "./useCardDrag";

const ON_PHONE = /android/i.test(navigator.userAgent); // as RECORDS_HERE: Android = the phone
const READ_DELAY = 300; // ms: events closer than this make one read

type Note = { text: string; error: boolean };

export function BoardView({ project }: { project: Project | null }) {
  const settings = loadSettings()!;
  const projectId = project?.id ?? null;
  const allBoards = project === null;
  const [search, setSearch] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const cardId = search.get("card");

  const [cards, setCards] = useState<Card[] | null>(null); // null = loading, or the first read failed
  const [loadError, setLoadError] = useState("");
  const [projectGone, setProjectGone] = useState(false);
  const [note, setNote] = useState<Note | null>(null); // a failed move, a card gone
  const [features, setFeatures] = useState<Feature[]>([]);
  const [projects, setProjects] = useState<Project[] | null>(null); // All boards
  const [filter, setFilter] = useState<BoardFilter>(NO_FILTER);
  const [panel, setPanel] = useState<"" | "new" | "features">("");
  const [tick, setTick] = useState(0); // the open card reads itself again when it changes
  const [today, setToday] = useState(localToday());

  const seq = useRef(0); // only the latest read (or move) is shown
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const waiting = useRef(false); // a read came while dragging: it runs after the drop
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const scroller = useRef<HTMLDivElement>(null);
  const columnEls = useRef(new Map<Column, HTMLElement>());

  async function read() {
    const mine = ++seq.current;
    try {
      const list = projectId ? await listCards(settings, projectId) : await listAllCards(settings);
      const [feats, projs] = await Promise.all([
        projectId ? listFeatures(settings, projectId) : allFeatures(list),
        projectId ? null : listProjects(settings),
      ]);
      if (mine !== seq.current) return;
      setCards(list);
      setFeatures(feats);
      if (projs) setProjects([...projs].sort((a, b) => a.name.localeCompare(b.name)));
      setLoadError("");
      setProjectGone(false); // the project came back (restored)
      setToday(localToday());
      setTick((t) => t + 1);
      setFilter((f) => cleanFilter(f, projs ? projs.map((p) => p.id) : null, projectId || f.project ? feats : null));
    } catch (e) {
      if (mine !== seq.current) return;
      if (projectId && failure(e) === "gone") setProjectGone(true);
      else setLoadError(errorMessage(e));
    }
  }

  // All boards: the features of every project with cards on it, and of the picked project (for its filter)
  async function allFeatures(list: Card[]): Promise<Feature[]> {
    const ids = new Set(list.map((c) => c.project_id));
    if (filterRef.current.project) ids.add(filterRef.current.project);
    // A project archived since the cards were read has no features to show; any other failure fails the read
    const lists = await Promise.all(
      [...ids].map((id) => listFeatures(settings, id).catch((e) => (failure(e) === "gone" ? ([] as Feature[]) : Promise.reject(e)))),
    );
    return lists.flat();
  }

  const drag = useCardDrag({
    scroller,
    columns: columnEls,
    onDrop: (card, to) => void move(card, to),
    onEnd: () => {
      if (!waiting.current) return;
      waiting.current = false;
      void read();
    },
  });

  function schedule() {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (drag.active()) waiting.current = true;
      else void read();
    }, READ_DELAY);
  }

  // A new board (another project) starts from nothing
  useEffect(() => {
    setCards(null);
    setLoadError("");
    setProjectGone(false);
    setNote(null);
    setFeatures([]);
    setFilter(NO_FILTER);
    setPanel("");
    void read();
    const off = onLive((event) => touchesBoard(event, projectId) && schedule());
    const onVisible = () => document.visibilityState === "visible" && schedule(); // day counts, archived projects
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      off();
      document.removeEventListener("visibilitychange", onVisible);
      clearTimeout(timer.current);
      seq.current++; // an answer still on its way is dropped
    };
  }, [projectId]);

  // ---- The open card, in the address ----
  const withCard = (id: string | null) => {
    const next = new URLSearchParams(search);
    if (id) next.set("card", id);
    else next.delete("card");
    return next;
  };
  const openCard = (id: string) => {
    if (drag.swallowClick() || id === cardId) return;
    // The phone adds it to the history, so Back closes it; another card while one is open replaces it
    const push = ON_PHONE && !cardId;
    setSearch(withCard(id), { replace: !push, state: push ? { boardCard: true } : location.state });
  };
  const closeCard = () => {
    if (ON_PHONE && (location.state as { boardCard?: boolean } | null)?.boardCard) navigate(-1);
    else setSearch(withCard(null), { replace: true });
  };

  /** The card left the board elsewhere (404): it goes, with a note, and the board is read again. */
  function gone(id: string) {
    setCards((c) => c && c.filter((x) => x.id !== id));
    setNote({ text: GONE_CARD, error: false });
    if (id === cardId) closeCard();
    schedule();
  }

  /** Shows the move at once, then asks the server; a refusal puts the card back and says why. */
  async function move(card: Card, to: Column): Promise<Card | string | null> {
    seq.current++; // a read already on its way would show the old column
    setNote(null);
    setCards((c) => c && moveOptimistic(c, card.id, to));
    try {
      const moved = await moveCard(settings, card.id, to);
      setCards((c) => c && c.map((x) => (x.id === moved.id ? moved : x)));
      schedule(); // the order inside the new column comes from the server
      return moved;
    } catch (e) {
      if (failure(e) === "gone") {
        gone(card.id);
        return null;
      }
      const label = COLUMNS.find((c) => c.id === card.column)?.label ?? card.column;
      const why = errorMessage(e);
      setCards((c) => c && undoMove(c, card.id, card.column, to));
      setNote({ text: `"${card.title}" went back to ${label}: ${why}`, error: true });
      return why;
    }
  }

  if (projectGone) return <p className="muted">{GONE_PROJECT}</p>;
  if (cards === null)
    return loadError ? (
      <p className="error">
        {loadError}{" "}
        <button
          onClick={() => {
            setLoadError("");
            void read();
          }}
        >
          Retry
        </button>
      </p>
    ) : (
      <p className="muted">Loading…</p>
    );

  const groups = groupByColumn(applyFilter(cards, filter));
  const featureButtons = filterFeatures(features, filter, allBoards);
  const featureProject = projectId ?? filter.project; // whose features the Features panel edits
  const openDetail = cardId !== null;

  return (
    <div className={`board${openDetail ? " with-detail" : ""}${drag.ghost ? " is-dragging" : ""}`}>
      <div className="board-main">
        <div className="board-tools">
          <button className={panel === "new" ? "on" : ""} onClick={() => setPanel(panel === "new" ? "" : "new")}>
            <Plus size={16} /> New card
          </button>
          {featureProject && (
            <button className={panel === "features" ? "on" : ""} onClick={() => setPanel(panel === "features" ? "" : "features")}>
              <Tags size={16} /> Features
            </button>
          )}
        </div>
        {allBoards && (
          <div className="board-filters" aria-label="Project filter">
            <button className={filter.project === null ? "on" : ""} onClick={() => setFilter((f) => pickProject(f, null))}>
              All
            </button>
            {(projects ?? []).map((p) => (
              <button key={p.id} className={filter.project === p.id ? "on" : ""} onClick={() => { setFilter((f) => pickProject(f, p.id)); schedule(); }}>
                {p.name}
              </button>
            ))}
          </div>
        )}
        {featureButtons.length > 0 && (
          <div className="board-filters" aria-label="Feature filter">
            <button className={filter.feature === null ? "on" : ""} onClick={() => setFilter((f) => pickFeature(f, null))}>
              All
            </button>
            {featureButtons.map((f) => (
              <button key={f.id} className={filter.feature === f.id ? "on" : ""} onClick={() => setFilter((x) => pickFeature(x, f.id))}>
                {f.name}
              </button>
            ))}
          </div>
        )}
        {panel === "new" && (
          <NewCard
            key={filter.project ?? ""}
            projectId={projectId}
            projects={projects}
            preset={filter}
            onCreated={(card) => {
              setCards((c) => c && [...c, card]);
              schedule();
            }}
            onClose={() => setPanel("")}
          />
        )}
        {panel === "features" && featureProject && (
          <Features
            projectId={featureProject}
            features={features.filter((f) => f.project_id === featureProject)}
            onChanged={() => void read()}
            onClose={() => setPanel("")}
          />
        )}
        {loadError && (
          <p className="error">
            {loadError} <button onClick={() => void read()}>Retry</button>
          </p>
        )}
        {note && <p className={note.error ? "error" : "muted"}>{note.text}</p>}
        {cards.length === 0 && <p className="muted">No cards yet.</p>}
        <div className="board-columns" ref={scroller}>
          {COLUMNS.map((col) => (
            <section
              key={col.id}
              className={`board-column${drag.ghost?.over === col.id ? " drop" : ""}`}
              ref={(el) => {
                if (el) columnEls.current.set(col.id, el);
                else columnEls.current.delete(col.id);
              }}
            >
              <h3 className="board-column-head">
                {col.label} <span className="muted">{groups[col.id].length}</span>
              </h3>
              <ul>
                {groups[col.id].map((card) => (
                  <CardTile
                    key={card.id}
                    card={card}
                    feature={featureName(card, features)}
                    showProject={allBoards}
                    today={today}
                    selected={card.id === cardId}
                    dragging={drag.ghost?.card.id === card.id}
                    onOpen={() => openCard(card.id)}
                    onPress={(e) => drag.start(e, card)}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
      {openDetail && (
        <CardDetail
          key={cardId}
          id={cardId}
          allBoards={allBoards}
          features={features}
          tick={tick}
          onClose={closeCard}
          onGone={() => gone(cardId)}
          onChanged={(card) => {
            setCards((c) => c && c.map((x) => (x.id === card.id ? { ...x, ...card } : x)));
            schedule();
          }}
          onMove={move}
          onArchived={(card) => {
            setCards((c) => c && c.filter((x) => x.id !== card.id));
            closeCard();
            schedule();
          }}
          onFeaturesChanged={() => void read()}
        />
      )}
      {drag.ghost && (
        <div className="card-ghost" style={{ left: drag.ghost.x, top: drag.ghost.y }} aria-hidden>
          {drag.ghost.card.title}
        </div>
      )}
    </div>
  );
}
