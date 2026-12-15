import {
  aborted,
  matchWord,
  type Access,
  type PortOutput,
} from "@corbits-experimental/core-protocol";
import type { Role } from "../db/store.ts";

export type AccessDecision = PortOutput<"access", "decide">["decision"];

export interface PluginApprovalRule {
  readonly id?: string;
  readonly action: string;
  readonly resource?: string;
  readonly decision: AccessDecision;
  readonly reason?: string;
}

export interface WorkspaceAccessOptions {
  /** Resolves a principal's workspace roles for a tenant. */
  readonly rolesFor: (tenantId: string, principalId: string) => readonly Role[];
  /** Plugin approval rules evaluated before default workspace role grants. */
  readonly rules?: readonly PluginApprovalRule[];
  /** Actions that non-admin workspace members may execute without elevation. */
  readonly readOnlyActions?: readonly string[];
}

const DEFAULT_READ_ONLY_ACTIONS = ["read", "list", "get", "inspect"];

function matchesRuleValue(pattern: string, value: string): boolean {
  if (pattern === "*" || pattern === value) return true;
  if (value.includes(":") && matchWord(pattern, value)) return true;
  if (pattern.endsWith("*")) return value.startsWith(pattern.slice(0, -1));
  return false;
}

/** Thin Core Access port enforcing workspace roles and plugin approval rules. */
export function createWorkspaceAccess(options: WorkspaceAccessOptions): Access {
  const rules = options.rules ?? [];
  const readOnly = new Set(
    options.readOnlyActions ?? DEFAULT_READ_ONLY_ACTIONS,
  );

  return {
    decide(request, context, signal) {
      if (signal.aborted) return Promise.resolve(aborted());

      const workspaceId =
        context.labels?.workspaceId ?? context.labels?.tenantId;
      const principal = context.principal;
      if (!workspaceId || !principal) {
        return Promise.resolve({
          ok: true,
          output: {
            decision: "deny",
            reason: "Workspace or principal is missing.",
          },
        });
      }

      const roles = options.rolesFor(workspaceId, principal);
      if (roles.length === 0) {
        return Promise.resolve({
          ok: true,
          output: {
            decision: "deny",
            reason: "Principal is not a member of this workspace.",
          },
        });
      }

      const matchedRule = rules.find(
        (rule) =>
          matchesRuleValue(rule.action, request.action) &&
          matchesRuleValue(rule.resource ?? "*", request.resource),
      );
      if (matchedRule) {
        const matched = matchedRule.id
          ? { matched: [{ grantId: matchedRule.id }] }
          : {};
        const reason = matchedRule.reason ? { reason: matchedRule.reason } : {};
        const askRequest =
          matchedRule.decision === "ask"
            ? {
                request: {
                  action: request.action,
                  resource: request.resource,
                  agent: request.agent,
                },
              }
            : {};
        return Promise.resolve({
          ok: true,
          output: {
            decision: matchedRule.decision,
            ...matched,
            ...reason,
            ...askRequest,
          },
        });
      }

      if (roles.some((role) => role === "owner" || role === "admin")) {
        return Promise.resolve({
          ok: true,
          output: {
            decision: "allow",
            matched: [{ grantId: `role:${roles[0]}` }],
          },
        });
      }

      if (roles.includes("member") && readOnly.has(request.action)) {
        return Promise.resolve({
          ok: true,
          output: {
            decision: "allow",
            matched: [{ grantId: "role:member:read" }],
          },
        });
      }

      return Promise.resolve({
        ok: true,
        output: {
          decision: "deny",
          reason: "Workspace role does not permit this action.",
        },
      });
    },
  };
}
