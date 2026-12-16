import type { DictKey } from "@/lib/i18n";
import type { Action, Outcome, RuleStatus, RuleType } from "@/lib/kyverno/types";

export const TYPE_LABEL: Record<RuleType, { text: string; label: string }> = {
  validate: { text: "text-foreground", label: "Validate" },
  mutate: { text: "text-mutate", label: "Mutate" },
  generate: { text: "text-generate", label: "Generate" },
  verifyImages: { text: "text-verify", label: "VerifyImages" },
};

export const ACTION_LABEL: Record<Action, string> = { Enforce: "Enforce / Deny", Audit: "Audit", Warn: "Warn" };

/** Ordered from most to least severe; lists and the score bar follow this order. */
export const OUTCOMES: Outcome[] = ["blocked", "audited", "warned", "unknown", "passed", "unmatched"];

export const OUTCOME_META: Record<Outcome, { dot: string; badge: string; text: string; label: DictKey; exp: DictKey }> = {
  blocked: { dot: "bg-block", badge: "bg-block/12 text-block", text: "text-block", label: "out_blocked", exp: "exp_blocked" },
  audited: { dot: "bg-audit", badge: "bg-audit/20 text-audit-ink", text: "text-audit-ink", label: "out_audited", exp: "exp_audited" },
  warned: { dot: "bg-warn", badge: "bg-warn/25 text-audit-ink", text: "text-audit-ink", label: "out_warned", exp: "exp_warned" },
  unknown: { dot: "bg-unknown", badge: "bg-unknown/20 text-foreground", text: "text-foreground", label: "out_unknown", exp: "exp_unknown" },
  passed: { dot: "bg-allow", badge: "bg-allow/12 text-allow", text: "text-allow", label: "out_passed", exp: "exp_passed" },
  unmatched: { dot: "bg-idle", badge: "bg-muted text-muted-foreground", text: "text-muted-foreground", label: "out_unmatched", exp: "exp_unmatched" },
};

export const STATUS_META: Record<RuleStatus, { badge: string; label: DictKey }> = {
  skipped: { badge: "bg-muted text-muted-foreground", label: "st_skipped" },
  pass: { badge: "bg-allow/12 text-allow", label: "st_pass" },
  fail: { badge: "bg-block/12 text-block", label: "st_fail" },
  mutated: { badge: "bg-mutate/12 text-mutate", label: "st_mutated" },
  generated: { badge: "bg-generate/12 text-generate", label: "st_generated" },
  error: { badge: "bg-unknown/20 text-foreground", label: "st_error" },
};
