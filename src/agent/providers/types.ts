// What a model provider may be given and what it may return (technical-doc §7.4, prompts.md §7.1).
// I-6: no model ever receives file content. The input type is the guard: its history is core's `GatedHistory` (probe
// texts and typed answers, no string sourced from a file), the pack is the pack's own text, and the ticket text is
// what the counterparty already holds. There is no field that could carry a record or a file.
import type { ClaimInput, GatedHistory } from '@veil/core';

export interface PackSummary {
  id: string;
  symptom: string;
  causes: { id: string; title: string }[];
  probes: { id: string; text: string; label: 'public' | 'secret'; costBits: number }[];
}

export type { ClaimInput };

export interface SuggestInput {
  ticketText: string;
  pack: PackSummary;
  history: GatedHistory;
  remainingBits: number;
}

/** Probe drafts only. Each goes through the same parser, typer and gate as any other probe (prompts.md §7.4). */
export interface Suggestion {
  probes: string[];
}

export interface ModelProvider {
  name: 'rovo' | 'claude' | 'nebius' | 'meta' | 'none';
  available(): Promise<boolean>;
  suggest(input: SuggestInput): Promise<Suggestion>;
  /**
   * English to a question (roadmap §2.2 #11). The input is core's `ClaimInput`: the person's sentence and what the schema
   * itself holds, with no place for a record or a file (I-6). The reply is the same probe text as `suggest`, and goes through
   * the same parser, typer and gate before a person sees it.
   */
  draftClaim(input: ClaimInput): Promise<Suggestion>;
}
