"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ClipOverlay from "@/components/ClipOverlay";
import ResultCard from "@/components/ResultCard";
import type { SearchHit } from "@/types";

const examples = ["谢尔顿", "Bazinga", "物理", "Penny", "室友", "狭缝"];

type Status = "loading" | "ready" | "empty" | "error";

export default function SearchPage() {
  const [input, setInput] = useState("");
  const [term, setTerm] = useState("");
  const [lines, setLines] = useState<SearchHit[]>([]);
  const [status, setStatus] = useState<Status>("loading");
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const composing = useRef(false);

  const loadRandom = useCallback(async () => {
    setStatus("loading");
    setTerm("");
    setOpenIndex(null);
    try {
      const response = await fetch("/api/random");
      if (!response.ok) throw new Error("random failed");
      const body = (await response.json()) as { lines: SearchHit[] };
      setLines(body.lines);
      setStatus(body.lines.length ? "ready" : "empty");
      document.title = "The Big Bang Theory";
    } catch {
      setStatus("error");
    }
  }, []);

  const search = useCallback(async (raw: string) => {
    const next = raw.trim().replace(/[%_]/g, "");
    const url = new URL(window.location.href);
    setOpenIndex(null);
    if (!next) {
      url.searchParams.delete("search");
      const nextUrl = url.searchParams.size ? `${url.pathname}?${url.searchParams}` : url.pathname;
      window.history.replaceState(null, "", nextUrl);
      await loadRandom();
      return;
    }

    setStatus("loading");
    try {
      const response = await fetch(`/api/search?q=${encodeURIComponent(next)}`);
      if (!response.ok) throw new Error("search failed");
      const body = (await response.json()) as { lines: SearchHit[] };
      setTerm(next);
      setLines(body.lines);
      setStatus(body.lines.length ? "ready" : "empty");
      url.searchParams.set("search", next);
      window.history.replaceState(null, "", `${url.pathname}?${url.searchParams}`);
      document.title = `The Big Bang Theory · ${next}`;
    } catch {
      setStatus("error");
    }
  }, [loadRandom]);

  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get("search") ?? "";
    if (initial.trim()) {
      setInput(initial);
      void search(initial);
      return;
    }
    void loadRandom();
  }, [loadRandom, search]);

  function submit() {
    if (composing.current || status === "loading") return;
    void search(input);
  }

  return (
    <main className="pb-16">
      <header className="sticky top-0 z-20 bg-background/95 px-6 pt-8 pb-5 backdrop-blur">
        <div className="relative mx-auto flex h-64 max-w-3xl items-center justify-center overflow-hidden rounded-2xl shadow-md">
          <img src="/cast.jpg" alt="" className="absolute inset-0 h-full w-full object-cover object-center" />
          <div className="absolute inset-0 bg-black/40" />
          <div className="relative px-6 text-center text-white">
            <p className="text-xs tracking-[0.45em] text-white/80">生活大爆炸</p>
            <h1 className="mt-2 font-serif text-4xl tracking-tight">The Big Bang Theory</h1>
            <p className="mt-3 font-serif text-base text-white/90 italic">“我妈带我去检查过。我没有疯。”</p>
          </div>
        </div>

        <form
          className="relative mx-auto mt-6 max-w-2xl"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <label htmlFor="q" className="sr-only">
            搜索台词
          </label>
          <input
            id="q"
            name="q"
            type="search"
            value={input}
            placeholder="搜索台词，中文或英文"
            onChange={(event) => setInput(event.target.value)}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={() => {
              composing.current = false;
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              if (composing.current || event.nativeEvent.isComposing) {
                event.preventDefault();
                return;
              }
              event.preventDefault();
              submit();
            }}
            className="h-14 w-full rounded-full border border-black/10 bg-card px-6 pr-14 text-base shadow-sm outline-none placeholder:text-muted"
          />
          <button
            type="submit"
            disabled={status === "loading"}
            aria-label="搜索"
            className="absolute top-1/2 right-3 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-accent disabled:text-muted"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
          </button>
        </form>

        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {examples.map((word) => (
            <button
              key={word}
              type="button"
              onClick={() => {
                setInput(word);
                void search(word);
              }}
              className="rounded-full border border-black/10 bg-card px-3 py-1 text-sm text-muted"
            >
              {word}
            </button>
          ))}
        </div>
      </header>

      <section className="mx-auto mt-2 grid w-full max-w-6xl grid-cols-1 gap-4 px-6 min-[800px]:grid-cols-3">
        {status === "loading"
          ? Array.from({ length: 9 }, (_, item) => (
              <div key={item} className="h-36 animate-pulse rounded-2xl bg-white" />
            ))
          : null}
        {status === "empty" ? <p className="text-sm text-muted">没有找到这句台词</p> : null}
        {status === "error" ? (
          <div className="text-sm text-muted">
            <p>搜索失败，请重试</p>
            <button type="button" onClick={submit} className="mt-2 text-accent">
              重试
            </button>
          </div>
        ) : null}
        {status === "ready"
          ? lines.map((hit, index) => (
              <ResultCard
                key={hit.id}
                hit={hit}
                term={term}
                active={openIndex === index}
                onSelect={() => setOpenIndex(index)}
              />
            ))
          : null}
      </section>

      {openIndex !== null ? (
        <ClipOverlay
          lines={lines}
          index={openIndex}
          onIndex={setOpenIndex}
          onClose={() => setOpenIndex(null)}
        />
      ) : null}
    </main>
  );
}
