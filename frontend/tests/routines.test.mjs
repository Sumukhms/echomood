// Time-of-day mood suggestions ("On weekdays in the evening you usually feel calm")
import test from "node:test";
import assert from "node:assert/strict";
import { suggestForNow, partOfDay } from "../src/routines.js";

const at = (y, m, d, h) => new Date(y, m - 1, d, h, 15);
const entry = (mood, date) => ({ mood, timestamp: date.toISOString().slice(0, 19) }); // server: UTC, no zone
const tuesdayEvening = new Date(2026, 11, 15, 18, 30);

test("parts of the day, including after midnight", () => {
  assert.equal(partOfDay(tuesdayEvening).id, "evening");
  assert.equal(partOfDay(new Date(2026, 0, 1, 2)).id, "night");
  assert.equal(partOfDay(new Date(2026, 0, 1, 5)).id, "morning");
});

test("a clear weekday-evening habit is suggested", () => {
  const h = [entry("calm", at(2026, 12, 14, 19)), entry("calm", at(2026, 12, 10, 20)),
    entry("calm", at(2026, 12, 9, 18)), entry("happy", at(2026, 12, 8, 21)), entry("focused", at(2026, 12, 14, 9))];
  assert.deepEqual(suggestForNow(h, tuesdayEvening),
    { mood: "calm", count: 3, total: 4, part: "evening", dayKind: "weekdays" });
});

test("too little data or no clear winner gives no suggestion", () => {
  const two = [entry("calm", at(2026, 12, 14, 19)), entry("calm", at(2026, 12, 10, 20))];
  assert.equal(suggestForNow(two, tuesdayEvening), null);
  const mixed = ["calm", "happy", "sad", "party"].map((m, i) => entry(m, at(2026, 12, 8 + i, 19)));
  assert.equal(suggestForNow(mixed, tuesdayEvening), null);
});

test("weekend habits are used on weekends", () => {
  const saturdayMorning = new Date(2026, 11, 19, 10, 0);
  const h = [entry("party", at(2026, 12, 13, 10)), entry("party", at(2026, 12, 12, 11)), entry("party", at(2026, 12, 6, 9)),
    entry("focused", at(2026, 12, 15, 10)), entry("focused", at(2026, 12, 16, 9))];
  assert.equal(suggestForNow(h, saturdayMorning).mood, "party");
  assert.equal(suggestForNow(h, saturdayMorning).dayKind, "weekends");
});

test("bad data is ignored", () => {
  assert.equal(suggestForNow([{ mood: "calm" }, { timestamp: "nonsense" }], tuesdayEvening), null);
  assert.equal(suggestForNow(undefined, tuesdayEvening), null);
});
