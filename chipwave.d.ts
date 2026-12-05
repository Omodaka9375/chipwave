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
  /** A copy of the full ratings map: keys are seed numbers (as strings),
   *  values +1 or -1. Ratings persist across reloads in the browser. */
  ratingsMap(): { [seed: string]: 1 | -1 };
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
  /** The current bar's note plan: every note scheduled this bar, per voice.
   *  Read-only snapshot; a fresh object is built at each barline. null before
   *  the first bar. Used for piano rolls, tracker grids and visualisers. */
  readonly plan: Chipwave.Plan | null;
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

  /** One bar's worth of scheduled notes, per voice. Same shapes the engine
   *  schedules from; MIDI note numbers, sixteenth positions, step lengths. */
  interface Plan {
    /** Walking bass: MIDI note, start step, length in steps. */
    bass: Note[];
    /** Sixteenth/eighth arpeggio: MIDI note, start step, length, accent 0.5-1.1. */
    arp: Note[];
    /** The lead line (includes echoes and sparkle blips). */
    lead: LeadNote[];
    /** Drum hits: "kick" | "snare" | "hat" | "open" with velocity 0..1. */
    drums: DrumHit[];
    /** Sustained chord pad: MIDI notes voiced with voice leading. */
    pad: PadChord[];
    /** The 047 chord shimmer: three MIDI tones cycled fast. */
    trem: TremChord[];
  }

  interface Note {
    /** Sixteenth step this note starts on (0-15). */
    pos: number;
    /** MIDI note number. */
    n: number;
    /** Length in sixteenth steps. */
    steps: number;
    /** Accent multiplier. Present on arps only. */
    vel?: number;
  }

  interface LeadNote extends Note {
    /** Gain multiplier. */
    gain: number;
    /** Waveform used: "w50" | "w25" | "w12" | "saw" | "tri" | "bell". */
    wave: string;
    /** True when the detuned unison twin also plays this note. */
    twin: boolean;
    /** Stereo pan, -0.35 to 0.35. */
    pan: number;
    /** Previous note for portamento slides, 0 = none. */
    slideFrom: number;
    /** Vibrato depth in cents; 0 or false = none. */
    vib: number | boolean;
  }

  interface DrumHit {
    pos: number;
    /** "kick" | "snare" | "hat" | "open". */
    type: string;
    /** 0 to 1. */
    vel: number;
  }

  interface PadChord {
    pos: number;
    /** The voiced chord, low to high MIDI. */
    tones: number[];
    steps: number;
    gain: number;
  }

  interface TremChord {
    pos: number;
    /** Three chord tones, cycled at ~40 Hz. */
    tones: number[];
    steps: number;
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
