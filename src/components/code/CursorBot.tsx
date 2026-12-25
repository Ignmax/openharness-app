import React, { useEffect, useState } from "react";

// The orchestrator of Code: a calm cursor on the chat bar. It only moves while work is going on.
export function CursorBot({ working, say }: { working: boolean; say: string }) {
  // The last few steps of this run stay readable; an idle bot forgets them, a question card does not.
  const [steps, setSteps] = useState<string[]>([]);
  useEffect(() => {
    setSteps((s) => (!working ? (say ? s : []) : say && say !== "Working" && s.at(-1) !== say ? [...s, say].slice(-4) : s));
  }, [working, say]);
  return (
    <div className={`cbot${working ? " work" : ""}`}>
      <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true">
        <path d="M9 5.5 37 19c2 1 1.800 3.800-.3 4.500l-11 3.600-3.700 11c-.700 2.100-3.600 2.200-4.500.2L5 9c-1-2.200 1.800-4.500 4-3.500Z" />
        <circle cx="15.500" cy="16" r="2.100" />
        <circle cx="23" cy="19.500" r="2.100" />
      </svg>
      <div>
        {steps.filter((x, i) => i < steps.length - 1 || x !== say).slice(-3).map((x, i) => (
          <small key={i}>{x}</small>
        ))}
        <span role="status">{say}</span>
      </div>
    </div>
  );
}
