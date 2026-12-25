import React from "react";

// Soft spots of colour behind a chat. They drift very slowly while the chat is empty, shift once for every message you send
// and stand still during a conversation. Gradients instead of a blur filter, so the only work is moving finished layers.
export function Backdrop({ color, sent, still }: { color: string; sent: number; still: boolean }) {
  return (
    <div className={`bk${sent ? " quiet" : ""}${still ? " st" : ""}`} aria-hidden="true" style={{ "--bc": color } as React.CSSProperties}>
      <div data-k={sent % 4}>
        <i />
        <i />
        <i />
      </div>
    </div>
  );
}
