import { expect, test } from "bun:test";
import { firstWordOmitted, wordMismatches } from "../src/quality/take-checks.js";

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
    // A written clock in the script is read aloud as its hour and minutes.
    if (!/\d\.\d/.test(written)) expect(check(written, spoken)).toBe(true);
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
  expect(firstWordOmitted("Nine forty-six was the time.", words("9.46 was the time.")).omitted).toBe(false);
  expect(firstWordOmitted("Zero forty-five was the time.", words("0.45 was the time.")).omitted).toBe(false);
  expect(firstWordOmitted("Ten oh five was the time.", words("10:05 was the time.")).omitted).toBe(false);
  expect(firstWordOmitted("Ten oh five was the time.", words("11:05 was the time.")).omitted).toBe(true);
});
