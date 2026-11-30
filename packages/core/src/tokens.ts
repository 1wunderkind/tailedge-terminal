import type { OutcomeToken } from "@tailedge/shared";

export type TokenRejection =
  | "missing_outcomes"
  | "missing_token_ids"
  | "outcome_token_length_mismatch"
  | "not_binary"
  | "ambiguous_labels"
  | "empty_label"
  | "missing_token_id"
  | "duplicate_token_id";

export type BinaryTokens =
  | { ok: true; yes: OutcomeToken; no: OutcomeToken }
  | { ok: false; reason: TokenRejection };

/**
 * Align outcome labels with token ids by label, not by a fixed array position.
 * Exactly one Yes and one No are accepted. Any other structure is rejected.
 */
export function identifyBinaryTokens(outcomes: unknown, tokenIds: unknown): BinaryTokens {
  const decodedOutcomes = decodeList(outcomes);
  if (!decodedOutcomes.ok) {
    return { ok: false, reason: decodedOutcomes.reason === "missing" ? "missing_outcomes" : "ambiguous_labels" };
  }
  const decodedTokens = decodeList(tokenIds);
  if (!decodedTokens.ok) {
    return { ok: false, reason: decodedTokens.reason === "missing" ? "missing_token_ids" : "ambiguous_labels" };
  }
  if (decodedOutcomes.values.length !== decodedTokens.values.length) {
    return { ok: false, reason: "outcome_token_length_mismatch" };
  }
  if (decodedOutcomes.values.length !== 2) return { ok: false, reason: "not_binary" };

  const aligned: OutcomeToken[] = [];
  for (let index = 0; index < decodedOutcomes.values.length; index += 1) {
    const label = decodedOutcomes.values[index] ?? "";
    const tokenId = decodedTokens.values[index] ?? "";
    const trimmed = label.trim();
    if (!trimmed) return { ok: false, reason: "empty_label" };
    if (!tokenId.trim()) return { ok: false, reason: "missing_token_id" };
    aligned.push({
      label: trimmed,
      normalizedLabel: trimmed.toLowerCase(),
      tokenId: tokenId.trim(),
      sourceIndex: index,
    });
  }
  const yes = aligned.filter((item) => item.normalizedLabel === "yes");
  const no = aligned.filter((item) => item.normalizedLabel === "no");
  if (yes.length !== 1 || no.length !== 1) return { ok: false, reason: "ambiguous_labels" };
  const yesToken = yes[0];
  const noToken = no[0];
  if (!yesToken || !noToken) return { ok: false, reason: "ambiguous_labels" };
  if (yesToken.tokenId === noToken.tokenId) return { ok: false, reason: "duplicate_token_id" };
  return { ok: true, yes: yesToken, no: noToken };
}

function decodeList(value: unknown): { ok: true; values: string[] } | { ok: false; reason: "missing" | "invalid" } {
  if (value === null || value === undefined || value === "") return { ok: false, reason: "missing" };
  let raw: unknown = value;
  if (typeof value === "string") {
    try {
      raw = JSON.parse(value) as unknown;
    } catch {
      return { ok: false, reason: "invalid" };
    }
  }
  if (!Array.isArray(raw)) return { ok: false, reason: "invalid" };
  const values: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" || typeof item === "number") values.push(String(item));
    else return { ok: false, reason: "invalid" };
  }
  return { ok: true, values };
}
