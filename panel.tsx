import type { PanelProps } from "@infinitary/contracts";
import { Button, Empty, RowMenu, StatusDot } from "@infinitary/ui";
import { type CSSProperties, useEffect, useState } from "react";
import { useMenuRoom } from "./room";
import { asStyle, type Style, STYLES } from "./shapes";
import type { Failure } from "./sound";
import Visualizer, { type Listening } from "./visualizer";
import { type Access, asNow, elapsedMs, isTrack, type Now, timeText, type Track } from "./playing";

const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

const oneLine: CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontSize: "var(--text-sm)",
};

const twoLines: CSSProperties = {
  display: "-webkit-box",
  WebkitBoxOrient: "vertical",
  WebkitLineClamp: 2,
  overflow: "hidden",
};

const mono: CSSProperties = { fontFamily: "var(--font-mono)" };

const QUIET_WORDS = {
  closed: "Music is closed",
  stopped: "Nothing playing",
  waiting: "Music is open. The song shows at the next play, pause or track change.",
  unavailable: "Not hearing from Music. Trying again within a minute.",
};

const ACCESS_WORDS: Partial<Record<Access, string>> = {
  asking: "macOS is asking whether this panel may read Music.",
  denied:
    "Cover and progress are off. Turn on Music for Now playing cover in System Settings, Privacy & Security, Automation.",
  missing: "Cover and progress need the panel's helper, which is not built on this Mac.",
  error: "Cover and progress could not be read from Music.",
};

const stateWords = (track: Track): string =>
  !track.current
    ? `Last heard ${clock.format(track.heardAt)}`
    : track.status === "playing"
      ? "Playing"
      : "Paused";

function Cover({ track }: { track: Track }) {
  const box: CSSProperties = {
    width: 56,
    height: 56,
    flex: "none",
    borderRadius: "var(--radius-s)",
    background: "var(--bg-3)",
    color: "var(--fg-3)",
  };
  if (track.cover) {
    const of = track.album ?? track.title;
    return <img src={track.cover} alt={`Cover of ${of}`} style={{ ...box, objectFit: "cover" }} />;
  }
  return (
    <div style={{ ...box, display: "grid", placeItems: "center" }} role="img" aria-label="No cover">
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <path d="M7.5 15V4.5l8-1.5v10.5" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="5.25" cy="15" r="2.25" />
        <circle cx="13.25" cy="13.5" r="2.25" />
      </svg>
    </div>
  );
}

/** The elapsed time now, redrawn as each second of the song passes while it plays in sight. */
function useElapsed(now: Now | null, inSight: boolean): number | null {
  const [, redraw] = useState(0);
  const track = isTrack(now) ? now : null;
  const elapsed = track ? elapsedMs(track, Date.now()) : null;
  const moving =
    inSight &&
    track?.status === "playing" &&
    elapsed !== null &&
    (track.lengthMs === null || elapsed < track.lengthMs);
  useEffect(() => {
    if (!moving || elapsed === null) return;
    const timer = setTimeout(() => redraw((n) => n + 1), 1010 - (elapsed % 1000));
    return () => clearTimeout(timer);
  });
  return elapsed;
}

function Times({ track, elapsed }: { track: Track; elapsed: number | null }) {
  if (elapsed === null && track.lengthMs === null) return null;
  return (
    <span style={{ marginLeft: "auto", color: "var(--fg-3)" }}>
      {elapsed === null ? "Length " : null}
      <span style={mono}>
        {elapsed === null ? null : <span style={{ color: "var(--fg-2)" }}>{timeText(elapsed)}</span>}
        {elapsed !== null && track.lengthMs !== null ? " / " : null}
        {track.lengthMs === null ? null : timeText(track.lengthMs)}
      </span>
    </span>
  );
}

function Progress({ elapsed, lengthMs, playing }: { elapsed: number; lengthMs: number; playing: boolean }) {
  return (
    <div
      role="progressbar"
      aria-label="Progress in the song"
      aria-valuemin={0}
      aria-valuemax={Math.round(lengthMs / 1000)}
      aria-valuenow={Math.floor(elapsed / 1000)}
      aria-valuetext={`${timeText(elapsed)} of ${timeText(lengthMs)}`}
      style={{ height: 3, borderRadius: "var(--radius-pill)", background: "var(--line-1)", overflow: "hidden" }}
    >
      <div
        style={{
          width: `${(elapsed / lengthMs) * 100}%`,
          height: "100%",
          background: playing ? "var(--accent)" : "var(--idle)",
        }}
      />
    </div>
  );
}

function AccessLine({ access, onAsk }: { access: Access | null; onAsk: () => void }) {
  if (access === "ask") {
    return (
      <div>
        <Button variant="secondary" size="sm" onClick={onAsk}>
          Allow cover and progress
        </Button>
      </div>
    );
  }
  const words = access ? ACCESS_WORDS[access] : undefined;
  return words ? <span style={{ fontSize: "var(--text-xs)", color: "var(--fg-3)" }}>{words}</span> : null;
}

const LISTENING_WORDS: Record<Listening, string> = {
  resting: "On. Not listening until a song plays in sight.",
  reduced: "On. Not listening while Reduce motion is on.",
  starting: "Starting. Motion is simulated for now.",
  live: "On. Listening to Music only.",
  quiet: "No sound from Music. Motion is simulated.",
};

const OFF_WORDS: Record<Failure, string> = {
  silent:
    "Turned off: no sound arrived. Motion is simulated. Check Screen & System Audio Recording in System Settings, Privacy & Security.",
  refused:
    "Turned off: macOS did not let it listen. Motion is simulated. Check Screen & System Audio Recording in System Settings, Privacy & Security.",
  missing: "Turned off: the sound helper is not built on this Mac. Motion is simulated.",
  failed: "Turned off: the sound helper stopped working. Motion is simulated.",
};

function Menu({
  style,
  onStyle,
  on,
  words,
  onChange,
  onOpenChange,
}: {
  onOpenChange: (open: boolean) => void;
  style: Style;
  onStyle: (style: Style) => void;
  on: boolean;
  words: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <RowMenu
      label="Now playing options"
      onOpenChange={onOpenChange}
      style={{ margin: "calc(-1 * var(--space-2)) 0" }}
      items={[
        ...STYLES.map(({ id, label }) => ({ id, label, chosen: style === id, onSelect: () => onStyle(id) })),
        { separator: true },
        { id: "sync", label: "Sound sync", detail: words, checked: on, onSelect: () => onChange(!on) },
      ]}
    />
  );
}

// Surface failures even when the options menu is closed.
function Trouble({ words }: { words: string | null }) {
  return words ? (
    <span role="status" style={{ fontSize: "var(--text-xs)", color: "var(--fg-3)" }}>
      {words}
    </span>
  ) : null;
}

export default function Panel({ store, rail, invoke, theme }: PanelProps) {
  const [now, setNow] = useState<Now | null>(null);
  const [access, setAccess] = useState<Access | null>(null);
  const [sync, setSync] = useState(false);
  const [style, setStyle] = useState<Style>("ribbon");
  const [note, setNote] = useState<Failure | null>(null);
  const [listening, setListening] = useState<Listening>("resting");

  useEffect(() => {
    let live = true;
    const read = () =>
      void Promise.all(["now", "access", "sync", "syncNote", "style"].map((key) => store.get(key))).then(([song, may, on, why, chosen]) => {
        if (!live) return;
        setSync(on === true);
        setStyle(asStyle(chosen));
        setNote((why as Failure | undefined) ?? null);
        setNow(asNow(song));
        setAccess((may as Access | undefined) ?? null);
      });
    read();
    const stop = store.subscribe(read);
    return () => {
      live = false;
      stop();
    };
  }, [store]);

  useEffect(() => {
    if (!rail || !now) return;
    rail.summarize(
      isTrack(now) && now.current
        ? [{ line: now.title, lead: stateWords(now), tone: now.status === "playing" ? "ok" : "info" }]
        : null,
    );
  }, [rail, now]);

  const elapsed = useElapsed(now, !rail?.collapsed);
  const [menuOpen, setMenuOpen] = useState(false);
  const room = useMenuRoom(menuOpen);
  const accessLine = <AccessLine access={access} onAsk={() => void invoke("ask", null)} />;

  const heard = isTrack(now) && now.current && now.status === "playing" ? listening : "resting";
  const menu = (
    <Menu
      onOpenChange={setMenuOpen}
      style={style}
      onStyle={(chosen) => {
        setStyle(chosen);
        void store.set("style", chosen);
      }}
      on={sync}
      words={sync ? LISTENING_WORDS[heard] : "Off. Motion is simulated."}
      onChange={(on) => {
        setSync(on);
        setNote(null);
        void invoke("sync", on);
      }}
    />
  );
  const trouble = <Trouble words={sync ? (heard === "quiet" ? LISTENING_WORDS.quiet : null) : note && OFF_WORDS[note]} />;

  if (!now) return <Empty>Listening for Music</Empty>;
  if (!isTrack(now)) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)", minHeight: room }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)" }}>
          <Empty>{QUIET_WORDS[now.status]}</Empty>
          {menu}
        </div>
        {now.status === "waiting" ? accessLine : null}
        {trouble}
      </div>
    );
  }

  const playing = now.current && now.status === "playing";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)", minWidth: 0, minHeight: room }}>
      <div style={{ display: "flex", gap: "var(--space-3)", alignItems: "center", minWidth: 0 }}>
        <Cover track={now} />
        <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
          <span
            title={now.title}
            style={{
              ...twoLines,
              fontSize: "var(--text-base)",
              lineHeight: 1.3,
              fontWeight: "var(--weight-medium)",
              color: now.current ? "var(--fg-1)" : "var(--fg-2)",
            }}
          >
            {now.title}
          </span>
          {now.artist ? (
            <span title={now.artist} style={{ ...oneLine, color: "var(--fg-2)" }}>
              {now.artist}
            </span>
          ) : null}
          {now.album ? (
            <span title={now.album} style={{ ...oneLine, color: "var(--fg-3)" }}>
              {now.album}
            </span>
          ) : null}
        </div>
      </div>
      <Visualizer
        style={style}
        playing={playing}
        collapsed={!!rail?.collapsed}
        theme={theme}
        sync={sync}
        invoke={invoke}
        onListening={setListening}
      />
      {elapsed !== null && now.lengthMs !== null ? (
        <Progress elapsed={elapsed} lengthMs={now.lengthMs} playing={playing} />
      ) : null}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "var(--space-2)",
          fontSize: "var(--text-xs)",
          color: "var(--fg-2)",
        }}
      >
        <StatusDot tone={playing ? "ok" : "idle"} label={stateWords(now)} nativeTitle={false} />
        <span>{stateWords(now)}</span>
        <Times track={now} elapsed={elapsed} />
        <span style={{ marginLeft: elapsed === null && now.lengthMs === null ? "auto" : 0 }}>{menu}</span>
      </div>
      {accessLine}
      {trouble}
    </div>
  );
}
