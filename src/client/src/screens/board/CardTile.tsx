// One card on the board (03-client_spec.md, A card): a flat tile with the title (two lines at most), then the meta
// line — project (All boards), durations, due date (red when past), comment count, feature — and the blocked line.
// A click opens the card detail; a press starts a drag (BoardView's pointer handlers).

import { Ban, MessageSquare } from "lucide-react";
import type { PointerEvent } from "react";
import type { Card } from "../../board/board";
import { blockedLabel, dueLabel, durationLabel, isOverdue } from "../../board/display";

type Props = {
  card: Card;
  feature: string | null; // the feature's name
  showProject: boolean; // All boards
  today: string;
  selected: boolean; // its detail is open
  dragging: boolean; // it's the card being dragged
  onOpen: () => void;
  onPress: (e: PointerEvent<HTMLElement>) => void;
};

export function CardTile({ card, feature, showProject, today, selected, dragging, onOpen, onPress }: Props) {
  const classes = ["card-tile", card.blocked && "blocked", selected && "on", dragging && "dragging"].filter(Boolean);
  return (
    <li
      className={classes.join(" ")}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen())}
      onPointerDown={onPress}
      onContextMenu={(e) => e.preventDefault()} // a long press on Android would open the webview's menu
    >
      <div className="card-title">{card.title}</div>
      <div className="card-meta">
        {showProject && <span className="card-project">{card.project_name}</span>}
        <span>{durationLabel(card)}</span>
        {card.due_date && <span className={isOverdue(card.due_date, today) ? "error" : ""}>{dueLabel(card.due_date)}</span>}
        {card.comment_count > 0 && (
          <span className="card-comments" title={`${card.comment_count} comments`}>
            <MessageSquare size={13} /> {card.comment_count}
          </span>
        )}
        {feature && <span className="tag">{feature}</span>}
      </div>
      {card.blocked && (
        <div className="card-blocked error">
          <Ban size={13} /> {blockedLabel(card)}
        </div>
      )}
    </li>
  );
}
