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

function Highlight({ text, term }: { text: string; term: string }) {
  if (!term) return text;
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "ig"));
  return parts.map((part, index) =>
    part.toLowerCase() === term.toLowerCase() ? (
      <mark key={index} className="bg-transparent font-medium text-[#ffe08a]">
        {part}
      </mark>
    ) : (
      <span key={index}>{part}</span>
    ),
  );
}

export default function ResultCard({
  hit,
  term,
  active,
  onSelect,
}: {
  hit: SearchHit;
  term: string;
  active: boolean;
  onSelect: (hit: SearchHit) => void;
}) {
  const meta = [
    hit.speaker,
    episodeCode(hit.season, hit.episode),
    formatClock(hit.startSec),
  ]
    .filter(Boolean)
    .join(" · ");

  const frame = `/api/frame?season=${hit.season}&episode=${hit.episode}&start=${hit.startSec}`;

  return (
    <button
      type="button"
      onClick={() => onSelect(hit)}
      className={`relative min-h-48 overflow-hidden rounded-2xl border text-left shadow-sm ${active ? "border-accent" : "border-black/10"}`}
    >
      <img src={frame} alt="" className="absolute inset-0 h-full w-full object-cover" />
      <span className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/40 to-black/15" />
      <span className="relative flex min-h-48 flex-col justify-end px-4 py-4 text-white">
        <span className="text-base leading-7">
          <Highlight text={hit.zh || "（无中文）"} term={term} />
        </span>
        <span className="mt-1 text-sm leading-6 text-white/80">
          <Highlight text={hit.en || "（无英文）"} term={term} />
        </span>
        <span className="mt-2 text-xs text-white/70">{meta}</span>
      </span>
    </button>
  );
}
