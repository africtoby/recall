import assert from "node:assert/strict";
import test from "node:test";
import { formatStroops, parseXlmToStroops, STROOPS_PER_XLM, validateRows, RecallError } from "./index.ts";

const recipientA = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const recipientB = "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const rows = [
  { seller_id: "Venue", order_id: "V-01", recipient_address: recipientA, amount_xlm: "20" },
  { seller_id: "Partner", order_id: "P-02", recipient_address: recipientB, amount_xlm: "50" },
  { seller_id: "Venue", order_id: "V-03", recipient_address: recipientA, amount_xlm: "100" },
];

test("parses seven decimal places exactly", () => assert.equal(parseXlmToStroops("0.0000001"), 1n));
test("formats integer stroops without precision loss", () => assert.equal(formatStroops(12_345_678n), "1.2345678"));
test("rejects negative and zero values", () => {
  assert.throws(() => parseXlmToStroops("-1"), new RegExp(RecallError.InvalidAmount));
  assert.throws(() => parseXlmToStroops("0"), new RegExp(RecallError.InvalidAmount));
});
test("rejects precision beyond seven decimal places", () => assert.throws(() => parseXlmToStroops("1.00000001")));
test("rejects values above signed i128 stroops", () => assert.throws(() => parseXlmToStroops("17014118346046923173168730371588.4105728"), new RegExp("amount_overflow")));
test("rejects duplicate seller and order rows", () => assert.throws(() => validateRows([...rows, rows[0]]), new RegExp(RecallError.DuplicateOrder)));
test("allows a repeated wallet across distinct orders and totals exactly 170 XLM", () => {
  const allocations = validateRows(rows);
  assert.equal(allocations[0].recipientAddress, allocations[2].recipientAddress);
  assert.equal(allocations.reduce((total, row) => total + BigInt(row.amountStroops), 0n), 170n * STROOPS_PER_XLM);
});
test("rejects a malformed row from the invalid fixture", () => assert.throws(() => validateRows([{ seller_id: "Partner", order_id: "P-02", recipient_address: recipientB, amount_xlm: "1.00000001" }])));