/**
 * Type definitions for Chipwave.
 */
export as namespace Chipwave;

export = Chipwave;

declare class Chipwave {
  constructor(options?: Chipwave.Options);
  static create(options?: Chipwave.Options): Chipwave;

  /** Start the station. Call from a user gesture to satisfy autoplay rules. */
  play(): Promise<void>;
  /** Silence. */
  stop(): void;
  /** Play or stop. */
  toggle(): Promise<void> | void;
  /** Next track in the queue (a pure function of the seed). */
  next(): Chipwave;
  /** Jump to a brand new random seed. */
  random(): Chipwave;
  /** Volume up by `amount` (default 0.1). */
  up(amount?: number): Chipwave;
  /** Volume down by `amount` (default 0.1). */
  down(amount?: number): Chipwave;
  /** Set volume, 0 to 1. */
  setVolume(v: number): Chipwave;
  /** Mute without losing the level. */
  setMuted(muted: boolean): Chipwave;
  /** Set tempo in bpm, 80 to 180. */
  setTempo(bpm: number): Chipwave;
  /** Set the seed (number or string). Same seed, same station. */
  setSeed(seed: number | string): Chipwave;
  /** Rate the current track: +1 or -1 (0 clears). Pressing again clears it. */
  rate(v: number): Chipwave;
  /** Thumbs up the current track. */
  like(): Chipwave;
  /** Thumbs down the current track. */
  dislike(): Chipwave;
  /** Lock the station to one genre (see GENRES). null or omitted unlocks. */
  setGenreLock(genre: string | null): Chipwave;
  /** The current genre lock, or null. */
  getGenreLock(): string | null;
  /** Change key, scale or tempo in place. */
  tune(options: Chipwave.TuneOptions): Chipwave;
  /** Snapshot of the current state. */
  state(): Chipwave.State;
  /** Counters. */
  stats(): { notes: number; bars: number; playing: boolean };
  /** The AnalyserNode, for meters and scopes. */
  analyser(): AnalyserNode;
  /** Subscribe to an event: "play", "stop", "track", "rate" or "blocked". */
  on(event: string, fn: (state: Chipwave.State) => void): Chipwave;
  /** Unsubscribe. */
  off(event: string, fn: (state: Chipwave.State) => void): Chipwave;
  /** Stop and close the audio context. */
  dispose(): Chipwave;

  readonly version: string;
  readonly playing: boolean;
  readonly name: string;
  readonly seed: number;
  readonly volume: number;
  readonly tempo: number;
  readonly muted: boolean;
}

declare namespace Chipwave {
  interface Options {
    /** Auto-advance to a new seed after radioLoops loops. Default true. */
    radio?: boolean;
    /** Loops per seed before the radio advances. Default 1. */
    radioLoops?: number;
    /** Bars per loop, minimum 8. Default 24. */
    radioBars?: number;
    /** Fade bars at a track boundary. Default 2. */
    fadeBars?: number;
    /** Any number or string. Same seed, same station. Default "chipwave". */
    seed?: number | string;
    /** 0 to 1. Default 0.75. */
    volume?: number;
    /** 80 to 180. Default: a bpm drawn from the seed's genre band. */
    tempo?: number;
    /** Scale name. See SCALES. */
    scale?: string;
    /** Key, 0-11, C=0. */
    key?: number;
  }

  interface TuneOptions {
    tempo?: number;
    scale?: string;
    key?: number;
  }

  interface State {
    playing: boolean;
    muted: boolean;
    seed: number;
    track: string;
    trackNo: number;
    bpm: number;
    /** Current genre band name. */
    genre: string;
    /** Whether radio auto-advance is on. */
    radio: boolean;
    key: string;
    progression: string;
    bar: number;
    step: number;
    section: string;
    /** Which of the eight takes won. */
    take: number;
    /** Current track rating: 1, -1 or 0. */
    rating: number;
    volume: number;
    swing: number;
    /** True after autoplay was rejected; call play() from a user gesture to retry. */
    blocked: boolean;
  }

  const VERSION: string;
  const SCALES: Record<string, number[]>;
  const GENRES: { name: string; lo: number; hi: number }[];
}
