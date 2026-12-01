// Clock times: said as hour and minutes ("nine forty-six", "ten oh five", "zero forty-five",
// "twenty-two thirty-five"), written as one numeral (09:46, 10:05, 0:45). The recognizer writes a
// clock it heard as H:MM, "H, MM", H.MM or, once seen, $HH.MM (audio-dashboard PR #145).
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

/** Minutes after the hour: "forty six", or "oh"/"o"/"zero" and a digit for 01-09. */
function minutes(words: readonly string[]): number | null {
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

function writtenClock(tokens: readonly string[], heard: boolean): [number, number] | null {
  // "09:46" and "22, 35" reach here as two tokens; the separator is gone, so the minutes' two
  // digits are what mark a clock.
  if (tokens.length === 2 && /^\d{1,2}$/.test(tokens[0]) && /^\d{2}$/.test(tokens[1])) {
    return [Number(tokens[0]), Number(tokens[1])];
  }
  // H.MM is a decimal in a script ("3.14"), so only the recognizer's side reads it as a clock, and
  // only there may a stray "$" sit on it: a script's "$22.07" stays money.
  if (!heard) return null;
  const dotted = tokens.length === 2 && tokens[0] === "$" ? tokens[1] : tokens.length === 1 ? tokens[0] : "";
  const match = /^(\d{1,2})\.(\d{2})$/.exec(dotted);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

/**
 * The clock key of a whole span ("clock:9:46"), or null. Two spans name the same clock time when
 * they share it. `heard` marks the recognizer's side, the only side where H.MM and $H.MM are clocks.
 */
export function clockKey(tokens: readonly string[], options: { heard?: boolean } = {}): string | null {
  if (!tokens.length) return null;
  const words = tokens.flatMap(token => token.toLowerCase().split("-")).filter(Boolean);
  const clock = writtenClock(tokens, options.heard === true) ?? spokenClock(words);
  if (!clock) return null;
  const [hour, minute] = clock;
  return hour <= 23 && minute <= 59 ? `clock:${hour}:${String(minute).padStart(2, "0")}` : null;
}
