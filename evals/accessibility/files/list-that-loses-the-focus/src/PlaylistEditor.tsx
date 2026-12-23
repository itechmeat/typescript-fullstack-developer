import { useState, type DragEvent } from "react";

export interface Track {
  readonly id: string;
  readonly title: string;
}

interface PlaylistEditorProps {
  readonly name: string;
  readonly tracks: readonly Track[];
  readonly onChange: (tracks: readonly Track[]) => void;
}

export function PlaylistEditor({ name, tracks, onChange }: PlaylistEditorProps) {
  const [dragged, setDragged] = useState<string | null>(null);

  const drop = (event: DragEvent, target: string) => {
    event.preventDefault();
    const moving = tracks.find((track) => track.id === dragged);
    if (moving === undefined || moving.id === target) return;
    const rest = tracks.filter((track) => track.id !== moving.id);
    const at = tracks.findIndex((track) => track.id === target);
    onChange(rest.toSpliced(at, 0, moving));
    setDragged(null);
  };

  return (
    <section>
      <h2>{name}</h2>
      <ul>
        {tracks.map((track) => (
          <li
            key={track.id}
            draggable
            onDragStart={() => setDragged(track.id)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => drop(event, track.id)}
          >
            <span>{track.title}</span>
            <button
              type="button"
              onClick={() => onChange(tracks.filter((other) => other.id !== track.id))}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
