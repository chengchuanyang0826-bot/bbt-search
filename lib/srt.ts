export type RawCue = {
  startSec: number;
  endSec: number;
  lines: string[];
};

export type DraftCue = {
  startSec: number;
  endSec: number;
  en: string;
  zh: string;
};

export type Cue = {
  seq: number;
  startSec: number;
  endSec: number;
  en: string;
  zh: string;
  speaker: string | null;
};

const TIMECODE =
  /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/;

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function toSeconds(hours: string, minutes: string, seconds: string, fraction: string): number {
  const millis = Number(fraction.padEnd(3, "0").slice(0, 3));
  return round3(
    Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) + millis / 1000,
  );
}

/** 把 srt 时间码换成秒。`00:01:23,450` → `83.450`。 */
export function parseSrt(input: string): RawCue[] {
  const text = input.replace(/^\uFEFF/, "").replace(/\r/g, "").trim();
  if (!text) return [];

  const cues: RawCue[] = [];
  for (const block of text.split(/\n\s*\n/)) {
    const rows = block.split("\n").map((row) => row.trim()).filter((row) => row.length > 0);
    const timeIndex = rows.findIndex((row) => TIMECODE.test(row));
    if (timeIndex < 0) continue;
    const match = rows[timeIndex].match(TIMECODE);
    if (!match) continue;
    cues.push({
      startSec: toSeconds(match[1], match[2], match[3], match[4]),
      endSec: toSeconds(match[5], match[6], match[7], match[8]),
      lines: rows.slice(timeIndex + 1),
    });
  }
  return cues;
}

function overlap(a: RawCue, b: RawCue): number {
  return Math.min(a.endSec, b.endSec) - Math.max(a.startSec, b.startSec);
}

/**
 * 一份双语字幕：第一行写入 en，其余行合并写入 zh。
 * 两份单语字幕：以英语为基准，取重叠最长的中文；重叠不足 0.3 秒则 zh 留空。
 */
function stripTags(line: string): string {
  return line.replace(/\{[^}]*\}/g, "").trim();
}

function hasChinese(line: string): boolean {
  return /\p{Script=Han}/u.test(line);
}

function splitLanguages(lines: string[]): { en: string; zh: string } {
  const en: string[] = [];
  const zh: string[] = [];
  for (const raw of lines) {
    const line = stripTags(raw);
    if (!line) continue;
    if (hasChinese(line)) zh.push(line);
    else en.push(line);
  }
  return { en: en.join("\n"), zh: zh.join("\n") };
}

export function alignSubtitles(primary: RawCue[], secondary?: RawCue[]): DraftCue[] {
  if (!secondary) {
    return primary.map((cue) => ({
      startSec: cue.startSec,
      endSec: cue.endSec,
      ...splitLanguages(cue.lines),
    }));
  }

  return primary.map((cue) => {
    let best: RawCue | undefined;
    let bestOverlap = 0;
    for (const candidate of secondary) {
      const seconds = overlap(cue, candidate);
      if (seconds > bestOverlap) {
        bestOverlap = seconds;
        best = candidate;
      }
    }
    return {
      startSec: cue.startSec,
      endSec: cue.endSec,
      en: cue.lines.join("\n"),
      zh: best && bestOverlap >= 0.3 ? best.lines.join("\n") : "",
    };
  });
}

const SPEAKER = /^([\p{L}\p{N}][\p{L}\p{N} .'-]{0,20})[:：]\s*(.*)$/u;

function peelSpeaker(line: string): { speaker: string | null; text: string } {
  const match = line.trim().match(SPEAKER);
  if (!match) return { speaker: null, text: line.trim() };
  const name = match[1].trim();
  if (name.split(/\s+/).length > 3) return { speaker: null, text: line.trim() };
  return { speaker: name, text: match[2].trim() };
}

/** 去掉行首称呼，丢掉中英都为空的条目，并按顺序编号。 */
export function clearText(drafts: DraftCue[]): Cue[] {
  const cues: Cue[] = [];
  for (const draft of drafts) {
    let speaker: string | null = null;
    const take = (value: string) =>
      value
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const peeled = peelSpeaker(line);
          if (peeled.speaker && !speaker) speaker = peeled.speaker;
          return peeled.text;
        })
        .filter(Boolean)
        .join("\n");

    const en = take(draft.en);
    const zh = take(draft.zh);
    if (!en && !zh) continue;
    cues.push({
      seq: cues.length + 1,
      startSec: round3(draft.startSec),
      endSec: round3(draft.endSec),
      en,
      zh,
      speaker,
    });
  }
  return cues;
}
