// Clock times: said as hour and minutes ("nine forty-six", "ten oh five", "zero forty-five",
// "twenty-two thirty-five"; on the hour "thirteen hundred", "zero hundred"), written as one numeral
// (09:46, 10:05, 0:45, 13:00). The recognizer writes a clock it heard as H:MM, "H, MM", H.MM or,
// once seen, $HH.MM (audio-dashboard PR #145).
// A clock is hour 0-23 and minutes 00-59; "oh", "o" or "zero" comes only before minutes 1-9.

const DIGITS = "zero one two three four five six seven eight nine".split(" ");
const TEENS = "ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = ["twenty", "thirty", "forty", "fifty"];

/** 10-59 said as words: "ten", "nineteen", "forty", "forty six". */
function minuteWords(words: readonly string[]): number | null {
  if (words.length === 1) {
    const teen = TEENS.indexOf(words[0]);
    if (teen >= 0) return 10 + teen;
    const tens = TENS.indexOf(words[0]);
    return tens < 0 ? null : (tens + 2) * 10;
  }
  if (words.length === 2) {
    const tens = TENS.indexOf(words[0]), unit = DIGITS.indexOf(words[1]);
    if (tens >= 0 && unit >= 1) return (tens + 2) * 10 + unit;
  }
  return null;
}

/** Minutes after the hour: "hundred" for 00, "forty six", or "oh"/"o"/"zero" and a digit for 01-09. */
function minutes(words: readonly string[]): number | null {
  if (words.length === 1 && words[0] === "hundred") return 0;
  if (words.length === 2 && (words[0] === "oh" || words[0] === "o" || words[0] === "zero")) {
    const unit = DIGITS.indexOf(words[1]);
    return unit >= 1 ? unit : null;
  }
  return minuteWords(words);
}

function spokenClock(words: readonly string[]): [number, number] | null {
  // Each way the opening words can be the hour; at most one leaves valid minutes.
  const hours: [number, number][] = [];
  if (words[0] === "zero" || words[0] === "oh") hours.push([0, 1]);
  const small = [...DIGITS, ...TEENS].indexOf(words[0]);
  if (small >= 1) hours.push([small, 1]);
  if (words[0] === "twenty") {
    const unit = DIGITS.indexOf(words[1] ?? "");
    if (unit >= 1 && unit <= 3) hours.push([20 + unit, 2]);
    hours.push([20, 1]);
  }
  for (const [hour, length] of hours) {
    const minute = minutes(words.slice(length));
    if (minute !== null) return [hour, minute];
  }
  return null;
}

// The text between two tokens decides what they are: "9:46" is a clock, "9/46" a fraction, "9, 46"
// a list in a script. Words said as a clock sit apart by whitespace only ("nine, forty-six" is two
// numbers).
const SAID_GAP = /^\s+$/;
const HEARD_PAIR_GAP = /^(?::|,\s*)$/;

function writtenClock(tokens: readonly string[], gaps: readonly string[], heard: boolean): [number, number] | null {
  // Only H:MM is a clock in a script; the recognizer also writes one as "H, MM".
  if (tokens.length === 2 && /^\d{1,2}$/.test(tokens[0]) && /^\d{2}$/.test(tokens[1])) {
    const clock = heard ? HEARD_PAIR_GAP.test(gaps[0] ?? "") : gaps[0] === ":";
    return clock ? [Number(tokens[0]), Number(tokens[1])] : null;
  }
  // H.MM is a decimal in a script ("3.14"), so only the recognizer's side reads it as a clock, and
  // only there may a stray "$" sit on it: a script's "$22.07" stays money.
  if (!heard) return null;
  const dotted = tokens.length === 2 && tokens[0] === "$" && gaps[0] === "" ? tokens[1] : tokens.length === 1 ? tokens[0] : "";
  const match = /^(\d{1,2})\.(\d{2})$/.exec(dotted);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

function key(prefix: string, clock: [number, number] | null): string[] {
  if (!clock) return [];
  const [hour, minute] = clock;
  return hour <= 23 && minute <= 59 ? [`${prefix}:${hour}:${String(minute).padStart(2, "0")}`] : [];
}

/**
 * The clock keys of a whole span ("clock:9:46"); two spans name the same clock time when they share
 * one. `gaps[k]` is the text between tokens k and k+1. A script names a clock only by saying it or
 * writing H:MM; the recognizer (`heard`) also writes H.MM, "H, MM", $H.MM and, for a clock said
 * aloud, bare HMM/HHMM (905, 2235). That last form gets its own "clock-said:" key, which only a
 * spoken clock also carries, so it never matches a script's 9:05 or "nine hundred five".
 */
export function clockKeys(tokens: readonly string[], gaps: readonly string[], options: { heard?: boolean; previous?: string } = {}): string[] {
  if (!tokens.length) return [];
  const heard = options.heard === true;
  const written = writtenClock(tokens, gaps, heard);
  if (written) return key("clock", written);
  if (heard && tokens.length === 1) {
    const bare = /^(\d{1,2})(\d{2})$/.exec(tokens[0]);
    if (bare && tokens[0].length >= 3) return key("clock-said", [Number(bare[1]), Number(bare[2])]);
  }
  if (!gaps.slice(0, tokens.length - 1).every(gap => SAID_GAP.test(gap))) return [];
  const words = tokens.flatMap(token => token.toLowerCase().split("-")).filter(Boolean);
  const said = spokenClock(words);
  if (!said || !saidInClockContext(said, words, options.previous)) return [];
  return [...key("clock", said), ...key("clock-said", said)];
}

// Words that put a said hour-and-minutes in clock context, as audio-dashboard's read-along does.
const CLOCK_CONTEXT = new Set(["at", "by", "until", "till", "around", "near", "since", "before", "after", "from", "about"]);

/**
 * A said hour-and-minutes is also how a year ("nineteen forty-six") or a score ("three ten") is
 * said, so it names a clock only in clock context: an "oh"/"o"/"zero" minute ("nine oh five"),
 * hour zero ("zero forty-five"), or a lead-in word. Hours 19 and 20 need "at" itself, because
 * "since nineteen forty-six" and "by twenty twenty-six" are years.
 */
function saidInClockContext([hour]: [number, number], words: readonly string[], previous?: string): boolean {
  const ohMinute = words.length >= 2 && ["oh", "o", "zero"].includes(words[words.length - 2]);
  if (ohMinute || hour === 0) return true;
  const lead = (previous ?? "").toLowerCase();
  return hour === 19 || hour === 20 ? lead === "at" : CLOCK_CONTEXT.has(lead);
}
