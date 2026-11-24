"use client";

import { useEffect, useRef, useState } from "react";
import type { Cue, SearchHit } from "@/types";

function waitForMetadata(video: HTMLVideoElement, url: string) {
  return new Promise<void>((resolve, reject) => {
    const finish = () => {
      video.removeEventListener("loadedmetadata", ready);
      video.removeEventListener("error", fail);
    };
    const ready = () => {
      finish();
      resolve();
    };
    const fail = () => {
      finish();
      reject(new Error("media"));
    };
    video.addEventListener("loadedmetadata", ready);
    video.addEventListener("error", fail);
    video.src = url;
  });
}

export default function VideoPlayer({
  hit,
  token,
}: {
  hit: SearchHit | null;
  token: number;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const loadedKey = useRef("");
  const clipStart = useRef(0);
  const clipEnd = useRef(15);
  const cuesRef = useRef(new Map<string, Cue[]>());
  const requestId = useRef(0);
  const [started, setStarted] = useState(false);
  const [opening, setOpening] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState("");
  const [caption, setCaption] = useState<Cue | null>(null);

  function syncCaption() {
    const video = videoRef.current;
    if (!video || !loadedKey.current) {
      setCaption(null);
      return;
    }
    if (video.currentTime >= clipEnd.current) video.pause();
    const time = clipStart.current + video.currentTime;
    const episodeKey = loadedKey.current.split(":").slice(0, 2).join(":");
    const cue =
      cuesRef.current.get(episodeKey)?.find((item) => item.startSec <= time && time < item.endSec) ?? null;
    setCaption(cue);
  }

  useEffect(() => {
    if (!hit) return;
    const current = ++requestId.current;
    const episodeKey = `${hit.season}:${hit.episode}`;
    const key = `${episodeKey}:${hit.startSec}`;
    const video = videoRef.current;
    if (!video) return;

    async function open() {
      if (!video) return;
      setError("");
      setBlocked(false);
      const tasks: Promise<void>[] = [];

      if (!cuesRef.current.has(episodeKey)) {
        tasks.push(
          fetch(`/api/cues?season=${hit!.season}&episode=${hit!.episode}`).then(async (response) => {
            if (!response.ok) throw new Error("cues");
            const body = (await response.json()) as { cues: Cue[] };
            cuesRef.current.set(episodeKey, body.cues);
          }),
        );
      }
      let nextUrl = "";
      if (loadedKey.current !== key) {
        tasks.push(
          fetch(
            `/api/playback?season=${hit!.season}&episode=${hit!.episode}&start=${hit!.startSec}`,
          ).then(async (response) => {
            if (!response.ok) throw new Error("playback");
            const body = (await response.json()) as { url: string; durationSec: number };
            nextUrl = body.url;
            clipEnd.current = body.durationSec;
          }),
        );
      }
      if (tasks.length) setOpening(true);
      await Promise.all(tasks);
      if (requestId.current !== current) return;

      if (nextUrl) {
        video.pause();
        await waitForMetadata(video, nextUrl);
        if (requestId.current !== current) return;
        loadedKey.current = key;
        clipStart.current = hit!.startSec;
        setStarted(true);
      }

      video.muted = false;
      video.volume = 1;
      video.currentTime = 0;
      syncCaption();
      try {
        await video.play();
        if (requestId.current !== current) return;
        setBlocked(false);
      } catch {
        if (requestId.current !== current) return;
        setBlocked(true);
      }
      setOpening(false);
    }

    open().catch(() => {
      if (requestId.current !== current) return;
      setOpening(false);
      setError("这一集暂时无法播放");
    });
  }, [hit, token]);

  async function resume() {
    const video = videoRef.current;
    if (!video) return;
    try {
      await video.play();
      setBlocked(false);
    } catch {
      setBlocked(true);
    }
  }

  return (
    <div>
      <div className="relative aspect-video overflow-hidden rounded-xl bg-card">
        <video
          ref={videoRef}
          controls
          playsInline
          preload="metadata"
          onTimeUpdate={syncCaption}
          onSeeked={syncCaption}
          className={started ? "h-full w-full bg-black" : "hidden"}
        />
        {!started && !opening ? (
          <div className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-muted">
            点一条台词开始播放
          </div>
        ) : null}
        {opening ? (
          <div className="absolute inset-0 grid place-items-center bg-card/80 text-sm text-muted">正在打开这一句</div>
        ) : null}
        {caption ? (
          <div data-caption className="pointer-events-none absolute inset-x-0 bottom-12 px-4 text-center">
            <p className="text-base text-white [text-shadow:0_1px_4px_rgba(0,0,0,0.85)]">{caption.zh}</p>
            <p className="text-sm text-white/90 [text-shadow:0_1px_4px_rgba(0,0,0,0.85)]">{caption.en}</p>
          </div>
        ) : null}
        {blocked ? (
          <button
            type="button"
            onClick={() => void resume()}
            className="absolute inset-0 grid place-items-center text-base text-foreground"
          >
            点击播放
          </button>
        ) : null}
      </div>
      {error ? <p className="mt-2 text-sm text-muted">{error}</p> : null}
    </div>
  );
}
