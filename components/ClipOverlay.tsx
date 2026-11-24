"use client";

import { useEffect, useRef, useState } from "react";
import VideoPlayer from "@/components/VideoPlayer";
import type { SearchHit } from "@/types";

function formatClock(seconds: number) {
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const remain = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remain).padStart(2, "0")}`;
}

function episodeCode(season: number, episode: number) {
  return `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const lines: string[] = [];
  let line = "";
  for (const char of text) {
    const next = line + char;
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line);
      line = char;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function paintLines(ctx: CanvasRenderingContext2D, width: number, height: number, texts: string[]) {
  const zhSize = Math.round(width / 28);
  const enSize = Math.round(width / 36);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const wrapped = texts.flatMap((text, index) => {
    ctx.font = `${index === 0 ? zhSize : enSize}px "Microsoft YaHei", "PingFang SC", sans-serif`;
    return wrapText(ctx, text, width * 0.86).map((line) => ({ line, size: index === 0 ? zhSize : enSize }));
  });
  const lineHeight = Math.round(zhSize * 1.35);
  const blockHeight = wrapped.length * lineHeight + zhSize;
  const top = height - blockHeight - Math.round(height * 0.06);
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(0, top - zhSize * 0.4, width, blockHeight + zhSize * 0.5);
  wrapped.forEach((item, index) => {
    ctx.font = `${item.size}px "Microsoft YaHei", "PingFang SC", sans-serif`;
    ctx.fillStyle = index === 0 || item.size === zhSize ? "#ffffff" : "rgba(255,255,255,0.88)";
    ctx.fillText(item.line, width / 2, top + lineHeight * index + lineHeight / 2);
  });
}

export default function ClipOverlay({
  lines,
  index,
  onIndex,
  onClose,
}: {
  lines: SearchHit[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [playToken, setPlayToken] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const stageRef = useRef<HTMLDivElement>(null);
  const hit = lines[index];

  useEffect(() => {
    setPlaying(false);
  }, [index]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowLeft") onIndex((index - 1 + lines.length) % lines.length);
      if (event.key === "ArrowRight") onIndex((index + 1) % lines.length);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, lines.length, onClose, onIndex]);

  if (!hit) return null;
  const meta = [hit.speaker, episodeCode(hit.season, hit.episode), formatClock(hit.startSec)]
    .filter(Boolean)
    .join(" · ");

  function shift(step: number) {
    setPlaying(false);
    onIndex((index + step + lines.length) % lines.length);
  }

  function play() {
    setPlayToken((value) => value + 1);
    setPlaying(true);
  }

  async function downloadFrame() {
    if (!hit) return;
    setSaving(true);
    setSaveError("");
    try {
      const video = stageRef.current?.querySelector("video");
      const at = hit.startSec + (video && video.readyState >= 2 ? video.currentTime : 0);
      const caption = stageRef.current?.querySelector("[data-caption]");
      const linesOfText = caption?.textContent?.trim()
        ? [...caption.querySelectorAll("p")].map((node) => node.textContent ?? "").filter(Boolean)
        : [hit.zh, hit.en].filter(Boolean);
      const response = await fetch(
        `/api/frame?season=${hit.season}&episode=${hit.episode}&start=${at}`,
      );
      if (!response.ok) throw new Error("frame");
      const image = await createImageBitmap(await response.blob());
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas");
      ctx.drawImage(image, 0, 0);
      paintLines(ctx, canvas.width, canvas.height, linesOfText);
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!png) throw new Error("png");
      const url = URL.createObjectURL(png);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${episodeCode(hit.season, hit.episode)}-${formatClock(at).replace(":", "-")}.png`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      setSaveError("截图失败，请重试");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="切片"
        className="relative w-full max-w-3xl rounded-2xl bg-card px-6 py-6 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" onClick={onClose} className="absolute top-4 right-4 text-sm text-muted">
          关闭
        </button>
        <p className="pr-12 font-serif text-2xl leading-9">{hit.zh || "（无中文）"}</p>
        <p className="mt-2 text-sm leading-6 text-muted">{hit.en || "（无英文）"}</p>
        <p className="mt-3 text-xs tracking-wide text-muted">{meta}</p>

        <div ref={stageRef} className="relative mt-5">
          {playing ? (
            <VideoPlayer hit={hit} token={playToken} />
          ) : (
            <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-xl bg-black">
              <img
                src={`/api/frame?season=${hit.season}&episode=${hit.episode}&start=${hit.startSec}`}
                alt=""
                className="absolute inset-0 h-full w-full object-cover"
              />
              <button
                type="button"
                onClick={play}
                className="relative rounded-full bg-white/90 px-6 py-2 text-sm text-foreground"
              >
                播放
              </button>
            </div>
          )}
        </div>

        <div className="mt-4 flex items-center justify-between gap-3">
          <button type="button" onClick={() => void downloadFrame()} disabled={saving} className="text-sm text-accent">
            {saving ? "正在生成截图" : "下载带字幕的一帧"}
          </button>
          {saveError ? <span className="text-xs text-muted">{saveError}</span> : null}
        </div>

        <div className="mt-2 flex items-center justify-between">
          <button type="button" onClick={() => shift(-1)} className="rounded-lg px-3 py-2 text-sm">
            上一段
          </button>
          <span className="text-xs text-muted">
            {index + 1} / {lines.length}
          </span>
          <button type="button" onClick={() => shift(1)} className="rounded-lg px-3 py-2 text-sm">
            下一段
          </button>
        </div>
      </div>
    </div>
  );
}
