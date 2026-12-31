import { useEffect } from "react";
import { useMotion } from "../lib/motion";
import { YEARS } from "../lib/spec";
import { Btn } from "./ui";

/** Steps through snapshots in order, holding each for two seconds, then stops. Nothing is shown between years. The page keeps the playing state, so any choice made on it can stop the steps. */
export function Timeline({ year, go, locked, playing, setPlaying }: { year: number; go: (y: number, auto?: boolean) => void; locked?: boolean; playing: boolean; setPlaying: (on: boolean) => void }) {
  const reduced = useMotion((s) => s.reduced), i = YEARS.indexOf(year), last = i === YEARS.length - 1;
  useEffect(() => { if (locked || reduced) setPlaying(false); }, [locked, reduced, setPlaying]);
  useEffect(() => {
    if (!playing) return;
    const stop = () => { if (document.hidden) setPlaying(false); };
    document.addEventListener("visibilitychange", stop);
    const t = setTimeout(() => (last ? setPlaying(false) : go(YEARS[i + 1]!, true)), 2000);
    return () => { clearTimeout(t); document.removeEventListener("visibilitychange", stop); };
  }, [playing, i, last, go, setPlaying]);
  const pick = (y: number) => { setPlaying(false); go(y); };
  const start = () => { if (last) go(YEARS[0]!, true); setPlaying(true); };
  return (
    <div className="timeline" role="group" aria-label="Snapshot year">
      {!reduced && <Btn icon={playing ? "pause" : last ? "replay" : "play"} kind="solid" disabled={locked} onClick={() => (playing ? setPlaying(false) : start())}>{playing ? "Pause" : last ? "Replay" : "Play"}</Btn>}
      <Btn icon="left" hideLabel disabled={i <= 0} onClick={() => pick(YEARS[i - 1]!)}>Previous snapshot</Btn>
      <div className="stops">{YEARS.map((y) => <button key={y} type="button" aria-pressed={y === year} onClick={() => pick(y)}><i />{y}</button>)}</div>
      <Btn icon="right" hideLabel disabled={last} onClick={() => pick(YEARS[i + 1]!)}>Next snapshot</Btn>
    </div>
  );
}
