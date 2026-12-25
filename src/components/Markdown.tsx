"use client";

import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import { splitBlocks } from "@/lib/ui-u2";
import { parseMarkdown, type Block, type Inline } from "@/lib/markdown";
import { lang, tr } from "@/lib/i18n";

// Renders chat Markdown as React elements only: no dangerouslySetInnerHTML, so text can never become HTML.

function renderInline(nodes: Inline[], key = ""): React.ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}${i}`;
    switch (n.t) {
      case "text":
        return <React.Fragment key={k}>{n.v}</React.Fragment>;
      case "br":
        return <br key={k} />;
      case "strong":
        return <strong key={k}>{renderInline(n.c, `${k}-`)}</strong>;
      case "em":
        return <em key={k}>{renderInline(n.c, `${k}-`)}</em>;
      case "del":
        return <del key={k}>{renderInline(n.c, `${k}-`)}</del>;
      case "code":
        return <code key={k}>{n.v}</code>;
      case "link":
        return (
          <a key={k} href={n.href} target="_blank" rel="noopener noreferrer">
            {renderInline(n.c, `${k}-`)}
          </a>
        );
    }
  });
}

function CodeBlock({ lang, text, open }: { lang: string; text: string; open: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const preRef = useRef<HTMLPreElement | null>(null);
  const copy = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // Clipboard API blocked (permission or embedded view): fall back to a selection copy.
      const sel = window.getSelection();
      if (preRef.current && sel) {
        const range = document.createRange();
        range.selectNodeContents(preRef.current);
        sel.removeAllRanges();
        sel.addRange(range);
        ok = document.execCommand("copy");
        // Leave the code selected when copying failed, so ⌘C still works.
        if (ok) sel.removeAllRanges();
      }
    }
    if (!ok) return;
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="md-code">
      <div className="md-code-bar">
        <span>{lang || tr("code")}</span>
        <button
          type="button"
          onClick={copy}
          disabled={open}
          aria-label={copied ? tr("Copied") : tr("Copy {name}", { name: lang || tr("code") })}
          className="md-copy"
        >
          {copied ? (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m5 12.5 4.5 4.5L19 7.5" />
            </svg>
          ) : (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
              <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
            </svg>
          )}
          <span aria-live="polite">{copied ? tr("Copied") : tr("Copy")}</span>
        </button>
      </div>
      <pre ref={preRef}>
        <code>{text}</code>
      </pre>
    </div>
  );
}

function renderBlock(b: Block, i: number): React.ReactNode {
  switch (b.type) {
    case "para":
      return <p key={i}>{renderInline(b.c)}</p>;
    case "heading": {
      // Answers sit inside a page that already has headings: h1-h2 become h3, the rest h4.
      const Tag = b.level <= 2 ? "h3" : "h4";
      return <Tag key={i}>{renderInline(b.c)}</Tag>;
    }
    case "code":
      return <CodeBlock key={i} lang={b.lang} text={b.text} open={b.open} />;
    case "quote":
      return <blockquote key={i}>{renderInline(b.c)}</blockquote>;
    case "hr":
      return <hr key={i} />;
    case "list": {
      const items = b.items.map((it, j) => (
        <li key={j} style={it.depth ? { marginLeft: `${it.depth * 1.1}em` } : undefined}>
          {renderInline(it.c)}
        </li>
      ));
      return b.ordered ? (
        <ol key={i} start={b.start === 1 ? undefined : b.start}>
          {items}
        </ol>
      ) : (
        <ul key={i}>{items}</ul>
      );
    }
    case "table":
      return (
        <div key={i} className="md-table">
          <table>
            <thead>
              <tr>
                {b.head.map((c, j) => (
                  <th key={j}>{renderInline(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, j) => (
                <tr key={j}>
                  {r.map((c, k) => (
                    <td key={k}>{renderInline(c)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

// While an answer streams only its last piece changes, so only that one is parsed again.
const Piece = memo(function Piece({ text }: { text: string; lang: string }) {
  return <>{parseMarkdown(text).map(renderBlock)}</>;
});

export function Markdown({ text }: { text: string }) {
  const pieces = useMemo(() => splitBlocks(text), [text]);
  return (
    <div className="md">
      {pieces.map((p, i) => (
        <Piece key={i} text={p} lang={lang()} />
      ))}
    </div>
  );
}
