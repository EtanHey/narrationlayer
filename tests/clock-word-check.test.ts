import { expect, test } from "bun:test";
import { firstWordOmitted, wordMismatches } from "../src/quality/take-checks.js";
import { normalizeForSpeech } from "../src/text-normalize.js";

// Clock times are said as hour and minutes ("nine forty-six", "ten oh five", "zero forty-five") and
// Whisper writes each one as a single numeral: 9.46, 10:05, 0.45, "22, 35" and once $22.07
// (audio-dashboard PR #145: 6 invented clips through the real engine, 2 passed).
const words = (text: string) => text.split(" ").filter(Boolean).map((word, i) => ({ word, start: i, end: i + 1 }));
const check = (sent: string, heard: string) => wordMismatches(sent, words(heard), { setting: "a" }).pass;

// PR #145's takes, as its table records them: the script said, and what the recognizer wrote.
const pr145: [string, string][] = [
  ["The audit ended at twenty-two thirty-five.", "The audit ended at 22, 35."],
  ["The audit ended at nine forty-six.", "The audit ended at 9.46."],
  ["The audit ended at nine forty-six.", "The audit ended at 9:46."],
  ["The audit ended at zero forty-five.", "The audit ended at 0.45."],
  ["The audit ended at ten zero five.", "The audit ended at 10:05."],
  ["The audit ended at twenty-two zero seven.", "The audit ended at $22.07."],
  ["The audit ended at twenty-two zero seven.", "The audit ended at 22:07."],
  ["The audit ended at ten oh five.", "The audit ended at 10:05."],
];
for (const [sent, heard] of pr145) {
  test(`PR #145 take passes: ${sent} / ${heard}`, () => {
    expect(check(sent, heard)).toBe(true);
  });
}

// Every written form against every spoken form it names, in both directions where the written form
// is a clock on either side: H:MM, HH:MM, H, MM, a leading zero, hour zero; heard-side H.MM.
const clocks: [string, string][] = [
  ["at nine forty-six", "at 09:46"],
  ["at nine oh five", "at 9:05"],
  ["at nine zero five", "at 09:05"],
  ["at nine oh five", "at 9, 05"],
  ["at zero forty-five", "at 0:45"],
  ["at zero forty-five", "at 00:45"],
  ["at oh forty-five", "at 00:45"],
  ["at oh forty-five", "at 0.45"],
  ["at twenty-two thirty-five", "at 22:35"],
  ["at twenty-two thirty-five", "at 22.35"],
  ["at ten o five", "at 10:05"],
  ["at twenty-three fifty-nine", "at 23:59"],
  ["at zero oh one", "at 00:01"],
];
for (const [spoken, written] of clocks) {
  test(`clock said and written match: ${spoken} / ${written}`, () => {
    expect(check(spoken, written)).toBe(true);
    // A written H:MM in the script is read aloud as its hour and minutes; H.MM and "H, MM" are a
    // decimal and a list there (round 1).
    if (written.includes(":")) expect(check(written, spoken)).toBe(true);
  });
}

test("a written clock in the script matches the recognizer's other written forms", () => {
  expect(check("It ends at 09:46.", "It ends at 9.46.")).toBe(true);
  expect(check("It ends at 22:07.", "It ends at $22.07.")).toBe(true);
  expect(check("It ends at 00:45.", "It ends at 0.45.")).toBe(true);
  expect(check("It ends at 10:05.", "It ends at 10, 05.")).toBe(true);
});

// Tight: hour 0-23, minutes 00-59, two-digit minutes, oh/zero only before minutes 1-9.
const notClocks: [string, string][] = [
  ["at twenty-four oh five", "at 24:05"],
  ["at nine oh sixty", "at 9:60"],
  ["at nine sixty", "at 9.60"],
  ["at nine five", "at 9.05"],
  ["at nine oh five", "at 9:5"],
  ["at nine oh fifteen", "at 9:15"],
  ["at nine forty-six", "at 9:47"],
  ["at nine forty-six", "at 19:46"],
  ["at ten oh five", "at 10:50"],
];
for (const [spoken, written] of notClocks) {
  test(`not the same clock fails: ${spoken} / ${written}`, () => {
    expect(check(spoken, written)).toBe(false);
  });
}

// Decimals that are not times keep their behaviour: the script's decimal is a number, never a clock.
test("decimals keep their number behaviour", () => {
  expect(check("Pi is three point one four.", "Pi is 3.14.")).toBe(true);
  expect(check("Pi is 3.14.", "Pi is three point one four.")).toBe(true);
  expect(check("Pi is 3.14.", "Pi is three fourteen.")).toBe(false);
  expect(check("Build 2.45 shipped.", "Build two forty-five shipped.")).toBe(false);
  expect(check("Build two point four five shipped.", "Build 2.45 shipped.")).toBe(true);
});

// Whisper's stray "$" on a clock passes only when the script side is a clock; money is unchanged.
test("a stray dollar sign on a clock never weakens money matching", () => {
  expect(check("It costs $22.07.", "It costs $22.07.")).toBe(true);
  expect(check("It costs $22.07.", "It costs 22:07.")).toBe(false);
  expect(check("It costs $22.07.", "It costs twenty-two oh seven.")).toBe(false);
  expect(check("It costs $9.46.", "It costs nine forty-six.")).toBe(false);
  expect(check("It costs twenty-two dollars.", "It costs $22.07.")).toBe(false);
  expect(check("at twenty-two oh seven", "at $22.08")).toBe(false);
  expect(check("at twenty-two oh seven", "at €22.07")).toBe(false);
});

test("years and counts keep their number behaviour", () => {
  expect(check("In twenty twenty-six it shipped.", "In 2026 it shipped.")).toBe(true);
  expect(check("We had twenty two cats.", "We had 22 cats.")).toBe(true);
});

test("an opening clock heard as one numeral is not a first-word omission", () => {
  // A bare opening "Nine forty-six" has no clock context (it is said like the year "nineteen forty-six"), so it
  // stays a number pair: the numeral counts as a miss. The oh-minute and hour-zero forms are clocks on their own.
  expect(firstWordOmitted("Nine forty-six was the time.", words("9.46 was the time.")).omitted).toBe(true);
  expect(firstWordOmitted("Zero forty-five was the time.", words("0.45 was the time.")).omitted).toBe(false);
  expect(firstWordOmitted("Ten oh five was the time.", words("10:05 was the time.")).omitted).toBe(false);
  expect(firstWordOmitted("Ten oh five was the time.", words("11:05 was the time.")).omitted).toBe(true);
});

// Round 1 (Codex P2): adjacent H and MM tokens are not a clock once their separator is gone. The
// script side must itself be a clock, said as hour and minutes or written H:MM; a fraction, list,
// decimal or money in the script never becomes one.
test("a script fraction or list never becomes a clock", () => {
  expect(check("Use 9/46 of the batch.", "Use 9.46 of the batch.")).toBe(false);
  expect(check("The codes are 9, 46, and 12.", "The codes are 9.46 and 12.")).toBe(false);
  expect(check("The codes are nine, forty-six, and twelve.", "The codes are 9.46 and 12.")).toBe(false);
  expect(check("Pi is 3.14.", "Pi is 3:14.")).toBe(false);
  expect(check("at 9, 05", "at nine oh five")).toBe(false);
  expect(check("Use 9/46 of the batch.", "Use 9/46 of the batch.")).toBe(true);
  expect(check("The codes are 9, 46, and 12.", "The codes are 9, 46, and 12.")).toBe(true);
});

// Round 1 (live, theo-c4s + whisper-cli large-v3-turbo on 9991b822e): Whisper also writes a clock
// with no separator at all, 905 and 2235. HMM/HHMM counts only against a clock said aloud.
const live: [string, string][] = [
  ["The build went green at nine forty-six a m, and the page went out at ten oh five a m.",
    "The build went green at 9.46 a.m. and the page went out at 10.05 a.m."],
  ["The shift starts at ten thirty-five p m and the backup runs at 0:45.",
    "The shift starts at 10:35 p.m. and the backup runs at 0:45."],
  ["Standup moved to nine oh five, and the deploy finished at twenty-two thirty-five.",
    "Stand up moved to 905 and the deploy finished at 2235."],
];
for (const [sent, heard] of live) {
  test(`live take passes: ${heard}`, () => {
    expect(check(sent, heard)).toBe(true);
  });
}

test("a clock heard with no separator matches only a clock said aloud", () => {
  expect(check("at nine forty-six", "at 946")).toBe(true);
  expect(check("at zero forty-five", "at 045")).toBe(true);
  expect(check("at oh forty-five", "at 0045")).toBe(true);
  expect(check("at twenty-three fifty-nine", "at 2359")).toBe(true);
  // A script number keeps its number match and never becomes a clock.
  expect(check("It took nine hundred five days.", "It took 905 days.")).toBe(true);
  expect(check("It took two thousand two hundred thirty-five days.", "It took 2235 days.")).toBe(true);
  expect(check("It took nine hundred five days.", "It took 9:05 days.")).toBe(false);
  expect(check("It took two thousand two hundred thirty-five days.", "It took 22:35 days.")).toBe(false);
  expect(check("It took 905 days.", "It took 9:05 days.")).toBe(false);
  // A written clock in the script is not what Whisper's bare 905 stands for.
  expect(check("It was 9:05.", "It was 905.")).toBe(false);
  // Tight: hour 0-23, minutes 00-59, three or four digits, the same clock.
  expect(check("at twenty-four oh five", "at 2405")).toBe(false);
  expect(check("at nine sixty", "at 960")).toBe(false);
  expect(check("at nine oh five", "at 95")).toBe(false);
  expect(check("at nine oh five", "at 9050")).toBe(false);
  expect(check("at nine oh five", "at 906")).toBe(false);
  expect(check("at nine oh five", "at $905")).toBe(false);
});

// Round 2 (Codex P2): a said hour-and-minutes is also how a year or a score is said, so it names a
// clock only in clock context: a lead-in word ("at", "by", "until", ...; hours 19 and 20 need "at"
// itself), an oh/zero minute, or hour zero. Each case below passed on round 1 and fails on master.
test("a said year or score is not a clock without clock context", () => {
  expect(check("The year was nineteen forty-six.", "The year was $19.46.")).toBe(false);
  expect(check("The year was nineteen forty-six.", "The year was 19.46.")).toBe(false);
  expect(check("The score was three ten.", "The score was 3.10.")).toBe(false);
  expect(check("It has been that way since nineteen forty-six.", "It has been that way since 19.46.")).toBe(false);
  expect(check("Ship it by twenty twenty-six.", "Ship it by 20.26.")).toBe(false);
});

test("a said clock in clock context still matches its numeral", () => {
  expect(check("The train left at nineteen forty-six.", "The train left at 19.46.")).toBe(true);
  expect(check("We meet around nine forty-six.", "We meet around 9.46.")).toBe(true);
  expect(check("It closes by twenty-two thirty-five.", "It closes by 22:35.")).toBe(true);
  expect(check("Standup moved to nine oh five.", "Stand up moved to 905.")).toBe(true);
  expect(check("The backup runs zero forty-five.", "The backup runs 0.45.")).toBe(true);
});

// PR #164 says a clock on the hour as "<hour> hundred" ("thirteen hundred", "zero hundred"). The
// hundred form keeps the clock-context rule above: "nineteen hundred" is a year unless "at" leads it.
test("a clock said on the hour as hundred matches its numeral in clock context", () => {
  expect(check("at thirteen hundred", "at 13:00")).toBe(true);
  expect(check("at zero hundred", "at 0:00")).toBe(true);
  expect(check("at zero hundred", "at 00:00")).toBe(true);
  expect(check("at nineteen hundred", "at 19:00")).toBe(true);
  expect(check("at twenty-one hundred", "at 21:00")).toBe(true);
  expect(check("at thirteen hundred", "at 1300")).toBe(true);
  expect(check("at 13:00", "at thirteen hundred")).toBe(true);
});

test("a said hundred stays a number outside clock context", () => {
  expect(check("The year was nineteen hundred.", "The year was 19:00.")).toBe(false);
  expect(check("Ship it by twenty hundred.", "Ship it by 20:00.")).toBe(false);
  expect(check("at thirteen hundred", "at 14:00")).toBe(false);
  expect(check("at thirteen hundred five", "at 13:05")).toBe(false);
  // Plain number matching is unchanged.
  expect(check("nine hundred people", "900 people")).toBe(true);
});

// End to end: each row of PR #164's table, normalized to the spoken text sent to the voice, then
// word-checked against the numeral Whisper writes for it.
const spokenThenHeard: [string, string][] = [
  ["The audit ended at 22:35.", "The audit ended at 22:35."],
  ["The audit ended at 09:46.", "The audit ended at 9.46."],
  ["The audit ended at 9:46.", "The audit ended at 9.46."],
  ["The audit ended at 10:05.", "The audit ended at 10:05."],
  ["The audit ended at 00:45.", "The audit ended at 0:45."],
  ["The audit ended at 0:45.", "The audit ended at 0:45."],
  ["The audit ended at 00:00.", "The audit ended at 00:00."],
  ["The audit ended at 13:00.", "The audit ended at 13:00."],
  ["The audit ended at 00:05.", "The audit ended at 0:05."],
  ["The audit ended at 9:05.", "The audit ended at 905."],
];
for (const [script, heard] of spokenThenHeard) {
  test(`normalized clock passes the word check: ${script} / ${heard}`, () => {
    const spoken = normalizeForSpeech(script);
    expect(spoken).not.toContain(":");
    expect(check(spoken, heard)).toBe(true);
  });
}
