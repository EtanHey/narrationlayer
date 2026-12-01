import { expect, test } from "bun:test";
import { deriveSpeechAliases, normalizeForSpeech } from "../src/text-normalize.js";
import { normalizeWordTimingsForScript } from "../src/word-timing-repair.js";

for (const [input, expected] of [
  ["9pm", "nine p m"], ["9 pm", "nine p m"], ["9 p.m.", "nine p m"],
  ["9PM", "nine p m"], ["11:30am", "eleven thirty a m"],
  ["11:30 a.m.", "eleven thirty a m"], ["at 21:00", "at twenty-one hundred"],
  ["by 21:15", "by twenty-one fifteen"], ["9:05pm", "nine oh five p m"],
  ["at 00:00", "at zero hundred"], ["at 12:00", "at twelve hundred"],
  ["PR #123", "pull request one twenty-three"], ["PR 123", "pull request one twenty-three"],
  ["pull request #123", "pull request one twenty-three"], ["e.g.", "for example"], ["i.e.", "that is"],
  ["vs.", "versus"], ["vs", "versus"], ["approx.", "approximately"], ["~5", "about five"],
  ["5%", "five percent"], ["%", "percent"], ["2.5x", "two point five times"], ["2x", "two times"],
  ["v2.3", "version two point three"], ["Use v2.3. Try ~5.", "Use version two point three. Try about five."],
]) test(`spoken form ${input}`, () => expect(normalizeForSpeech(input)).toBe(expected));

for (const input of ["PM spoke with AM about the plan.", "13pm 24:00 9:65pm", "v2beta", "Fix the #1 priority", "See issue #12", "x86", "12:34 long", "10:30 meeting"]) {
  test(`protected or unchanged ${input}`, () => expect(normalizeForSpeech(input)).toBe(input));
}

for (const [script, expected] of [
  ["by 9pm", [["by", 0, .25], ["9pm", .25, 1]]],
  ["by 9 p.m.", [["by", 0, .25], ["9", .25, .5], ["p.m.", .5, 1]]],
] satisfies Array<[string, Array<Array<string | number>>]>) test(`align authored ${script}`, () => {
  const raw = ["by", "nine", "p", "m"].map((word, i) => ({ index: i, word, start: i * .25, end: (i + 1) * .25 }));
  const copy = structuredClone(raw);
  const spoken = normalizeForSpeech(script);
  const result = normalizeWordTimingsForScript(script, raw, 1, deriveSpeechAliases(script, spoken));
  expect(result.words.map(({ word, start, end }) => [word, start, end])).toEqual(expected);
  expect(result.estimated).toBe(false);
  expect(raw).toEqual(copy);
});

test("explicit alias resolves a changed token with shared LCS pieces", () => {
  expect(deriveSpeechAliases("by 9pm", "by nine p m")).toContainEqual({ term: "9pm", spoken: "nine p m" });
  expect(deriveSpeechAliases("by 9pm", "by something else")).not.toContainEqual({ term: "9pm", spoken: "nine p m" });
});

test("aligns the complete clock span between neighboring words", () => {
  const raw = ["by", "nine", "p", "m", "tomorrow"].map((word, i) => ({ index: i, word, start: i * .2, end: (i + 1) * .2 }));
  const script = "by 9pm tomorrow";
  const result = normalizeWordTimingsForScript(script, raw, 1, deriveSpeechAliases(script, normalizeForSpeech(script)));
  expect(result.words.map(({ word, start, end }) => [word, start, end])).toEqual([["by", 0, .2], ["9pm", .2, .8], ["tomorrow", .8, 1]]);
});

test("pronunciation overlays affect only the engine and respect protected spans", async () => {
  const { prepareSpeechChannels } = await import("../src/text-normalize.js");
  const display = "Foobar at 9pm `Foobar` https://example.com/Foobar";
  expect(prepareSpeechChannels(display, [{ term: "Foobar", spoken: "foo bar" }])).toEqual({
    displayText: display,
    synthInput: "foo bar at nine p m `foo bar` https://example dot com/foo bar",
  });
});

test("protected code and URLs retain legacy speech, without new expansions", () => {
  expect(normalizeForSpeech("`9pm foo_bar` https://github.com/x86/9pm")).toBe("`9pm foo bar` https://github dot com/x86/9pm");
});

test("aliases deduplicate normalized forms and never emit partial or merged terms", () => {
  const text = "i.e. v2.3 and 9pm, then 9pm";
  const aliases = deriveSpeechAliases(text, normalizeForSpeech(text));
  const keys = aliases.map(a => `${a.term.toLowerCase().replace(/[^a-z0-9]/g, "")}\0${a.spoken.toLowerCase().replace(/[^a-z0-9]/g, "")}`);
  expect(new Set(keys).size).toBe(keys.length);
  expect(aliases.some(a => /\s/.test(a.term) || /^\d$/.test(a.term))).toBe(false);
  expect(aliases).toContainEqual({ term: "v2.3", spoken: "version two point three" });
});

test.each([
  "~21:00Z", "21:5x", "~21:0x", "PR 1/2", "PR 2026-10-22]",
  "~2026-11-01", "4b-1x", "PR #275/#276/#277", "~200–400ms", "6pm-mini",
])("leaves structured text untouched: %s", (text) => {
  expect(normalizeForSpeech(text)).toBe(text);
});

test.each([
  ["~30/30 GB", "~30/30 GB"],
  ["stable VS", "stable VS"],
  ["bge-large-en-v1.5", "bge-large-en-v1 dot 5"],
  ["v2026.10.27-0abede3", "v2026 dot 10 dot 27-0abede3"],
  ["v0.1.3-nightly", "v0 dot 1 dot 3-nightly"],
  ["fable 5x high", "fable 5x high"],
  ["Opus 5x high", "Opus 5x high"],
  ["fable 5x\nhigh", "fable 5x\nhigh"],
  ["PR #137 + #138", "PR #137 + #138"],
  ["at 21:00-mini", "at 21:00-mini"],
  ["6 p.m.-mini", "6 p dot m.-mini"],
  ["| 6x | Secret alerts", "| 6x | Secret alerts"],
  ["/node/v22.22.0/bin/node", "/node/v22 dot 22 dot 0/bin/node"],
])("keeps ambiguous identifier speech at its legacy form: %s", (input, expected) => {
  expect(normalizeForSpeech(input)).toBe(expected);
});

test.each([
  ["9am-5pm", "nine a m-five p m"],
  ["9 a.m.-5 p.m.", "nine a m-five p m"],
  ["9:30pm-10pm", "nine thirty p m-ten p m"],
  ["10am-12pm", "ten a m-twelve p m"],
  ["from 9pm-11pm", "from nine p m-eleven p m"],
  ["1am-2am", "one a m-two a m"],
  ["9am - 5pm", "nine a m - five p m"],
  ["9pm–10pm", "nine p m–ten p m"],
  ["6pm-mini", "6pm-mini"],
  ["6 p.m.-mini", "6 p dot m.-mini"],
  ["~98.5%", "about ninety-eight point five percent"],
  ["VS", "VS"], ["Vs.", "Vs."],
])("speech contract %s", (input, expected) => {
  expect(normalizeForSpeech(input)).toBe(expected);
});

test.each([
  ["~5%", "about five percent"],
  ["~50% of users", "about fifty percent of users"],
  ["~100%", "about one hundred percent"],
  ["~98.5%", "about ninety-eight point five percent"],
  ["9am-5pm-ish", "9am-5pm-ish"],
  ["1pm-2pm-mini", "1pm-2pm-mini"],
  ["5pm-6pm-7pm", "five p m-six p m-seven p m"],
  ["5pm-6pm-7pm-mini", "5pm-6pm-7pm-mini"],
  ["9 a.m.-5 p.m.-mini", "9 a dot m.-5 p dot m.-mini"],
  ["9-10pm", "9-ten p m"],
  ["~98.5%-99%", "about ninety-eight point five percent-ninety-nine percent"],
])("percentage and complete range contract %s", (input, expected) => {
  expect(normalizeForSpeech(input)).toBe(expected);
});

test.each([
  ["~5%-10%", "about five percent-ten percent"],
  ["~5%/10%", "about five percent/ten percent"],
  ["~5%–10%", "about five percent–ten percent"],
  ["~5%:", "about five percent:"],
  ["~5%-ish", "about five percent-ish"],
  ["word%", "word percent"],
  ["é%", "é percent"],
  ["v5%", "v5 percent"],
  ["%", "percent"],
])("percent boundaries %s", (input, expected) => {
  expect(normalizeForSpeech(input)).toBe(expected);
});

// Etan's clock rule (audio-dashboard PR #145): a clock time with no part of the day is said
// 24-hour as its hour and minutes, never with an invented "a m"/"p m"; :00 is "hundred".
test.each([
  ["at 22:35", "at twenty-two thirty-five"],
  ["at 09:46", "at nine forty-six"],
  ["at 9:46", "at nine forty-six"],
  ["at 10:05", "at ten oh five"],
  ["at 00:45", "at zero forty-five"],
  ["at 0:45", "at zero forty-five"],
  ["at 00:00", "at zero hundred"],
  ["at 13:00", "at thirteen hundred"],
  ["at 00:05", "at zero oh five"],
  ["at 23:59", "at twenty-three fifty-nine"],
  ["The build went green at 09:46, and the page went out at 10:05.", "The build went green at nine forty-six, and the page went out at ten oh five."],
  ["The shift starts at 22:35 and the backup runs at 0:45.", "The shift starts at twenty-two thirty-five and the backup runs at zero forty-five."],
  ["from 09:00 until 17:30", "from nine hundred until seventeen thirty"],
  ["by 9:46 this morning", "by nine forty-six this morning"],
])("24-hour clock %s", (input, expected) => {
  expect(normalizeForSpeech(input)).toBe(expected);
});

test.each([
  ["3:05 p.m.", "three oh five p m"],
  ["10:15 pm", "ten fifteen p m"],
  ["at 10:15 pm", "at ten fifteen p m"],
  ["7:30 AM", "seven thirty a m"],
  ["at 7:30 AM", "at seven thirty a m"],
  ["at 09:46 am", "at nine forty-six a m"],
])("a 12-hour clock keeps its written part of the day %s", (input, expected) => {
  expect(normalizeForSpeech(input)).toBe(expected);
});

test.each([
  "9/46", "won 3-2", "a 1:2 ratio", "a 2:1 split", "John 3:16", "at 1:2", "at 2:1",
  "at 24:00", "at 25:10", "at 23:60", "at 9:60", "at 123:45", "22:35", "at 09:46-mini",
])("non-clock numbers stay as written: %s", (input) => {
  expect(normalizeForSpeech(input)).toBe(input);
});

test("read-along: 09:46 stays one script word over \"nine forty-six\"", () => {
  const script = "Green at 09:46, then out.";
  const spoken = normalizeForSpeech(script);
  expect(spoken).toBe("Green at nine forty-six, then out.");
  const raw = ["Green", "at", "nine", "forty-six,", "then", "out."].map((word, i) => ({ index: i, word, start: i * .5, end: (i + 1) * .5 }));
  const result = normalizeWordTimingsForScript(script, raw, 3, deriveSpeechAliases(script, spoken));
  expect(result.words.map(({ word, start, end }) => [word, start, end])).toEqual([
    ["Green", 0, .5], ["at", .5, 1], ["09:46,", 1, 2], ["then", 2, 2.5], ["out.", 2.5, 3],
  ]);
  expect(result.estimated).toBe(false);
});

// Live (theo-c4s, 1 Dec): Whisper wrote "twenty-two thirty-five" as "2235" and "zero forty-five"
// as "045."; every word then matched the script ignoring punctuation, and the read-along showed
// the recognizer's spelling instead of the script's "22:35" and "0:45.".
test("read-along keeps the script's spelling when the recognizer drops a clock's colon", () => {
  const script = "The shift starts at 22:35 and the backup runs at 0:45.";
  const heard = ["The", "shift", "starts", "at", "2235", "and", "the", "backup", "runs", "at", "045."];
  const raw = heard.map((word, i) => ({ index: i, word, start: i * .5, end: (i + 1) * .5 }));
  const result = normalizeWordTimingsForScript(script, raw, 5.5, deriveSpeechAliases(script, normalizeForSpeech(script)));
  expect(result.words.map(({ word }) => word)).toEqual(["The", "shift", "starts", "at", "22:35", "and", "the", "backup", "runs", "at", "0:45."]);
  expect(result.words.map(({ start, end }) => [start, end])).toEqual(raw.map(({ start, end }) => [start, end]));
  expect(result.rawWords.map(({ word }) => word)).toEqual(heard);
});

// Codex review of #164: the read-along must keep the symbols the recognizer kept ("-5", "$400",
// "<5"), as master does. Only a script word whose colon the recognizer dropped takes the script spelling.
test("read-along keeps leading symbols the recognizer wrote", () => {
  for (const script of ["It fell -5.", "It cost $400.", "Keep it <5."]) {
    const heard = script.split(" ");
    const raw = heard.map((word, i) => ({ index: i, word, start: i * .5, end: (i + 1) * .5 }));
    const result = normalizeWordTimingsForScript(script, raw, heard.length * .5, deriveSpeechAliases(script, normalizeForSpeech(script)));
    expect(result.words.map(({ word }) => word)).toEqual(heard);
  }
});
