export type Episode = {
  id: string;
  season: number;
  episode: number;
  title: string | null;
  objectKey: string | null;
  bytes: number | null;
};

export type SubtitleLine = {
  id: string;
  episodeId: string;
  seq: number;
  startSec: number;
  endSec: number;
  en: string;
  zh: string;
  speaker: string | null;
};

export type Cue = {
  seq: number;
  startSec: number;
  endSec: number;
  en: string;
  zh: string;
  speaker: string | null;
};

export type SearchHit = {
  id: string;
  season: number;
  episode: number;
  startSec: number;
  endSec: number;
  en: string;
  zh: string;
  speaker: string | null;
};
