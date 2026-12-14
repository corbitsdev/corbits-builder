// Grants for people, as pure functions over `role_grant` rows: no store, no clock, no conditions.

export type Grant = {
  readonly resource: string;
  readonly action: string;
  readonly effect: "allow" | "deny";
};

/** Whether a glob (`*` matches any run of characters, including none) matches `value`. */
export function matchPattern(pattern: string, value: string): boolean {
  if (pattern === "*" || pattern === value) return true;
  if (!pattern.includes("*")) return false;
  const parts = pattern.split("*");
  const first = parts[0]!;
  const last = parts[parts.length - 1]!;
  if (first.length + last.length > value.length) return false;
  if (!value.startsWith(first) || !value.endsWith(last)) return false;
  let position = first.length;
  const end = value.length - last.length;
  for (const part of parts.slice(1, -1)) {
    const found = value.indexOf(part, position);
    if (found === -1 || found + part.length > end) return false;
    position = found + part.length;
  }
  return true;
}

/** The effect of the grants on one resource and action: a matching `deny` beats any `allow`. */
export function evaluate(
  grants: readonly Grant[],
  resource: string,
  action: string,
): "allow" | "deny" | undefined {
  let effect: "allow" | undefined;
  for (const grant of grants) {
    if (
      !matchPattern(grant.resource, resource) ||
      !matchPattern(grant.action, action)
    )
      continue;
    if (grant.effect === "deny") return "deny";
    effect = "allow";
  }
  return effect;
}

export const allows = (
  grants: readonly Grant[],
  resource: string,
  action: string,
): boolean => evaluate(grants, resource, action) === "allow";

/**
 * Whether an issuer holding `issuer` may hand out a role holding `role`. Evaluating a wildcard as
 * though it were one resource misses the issuer's narrower denies, so a wildcard grant is
 * delegable only when one issuer allow covers its whole pattern and no issuer deny could match
 * inside it. The role's own denies only narrow it, so they need no authority.
 */
export function mayDelegate(
  issuer: readonly Grant[],
  role: readonly Grant[],
): boolean {
  return role.every((grant) => {
    if (grant.effect === "deny") return true;
    if (grant.resource.includes("*") || grant.action.includes("*"))
      return wildcardDelegable(issuer, grant);
    return allows(issuer, grant.resource, grant.action);
  });
}

function wildcardDelegable(issuer: readonly Grant[], grant: Grant): boolean {
  const covered = issuer.some(
    (held) =>
      held.effect === "allow" &&
      patternCovers(held.resource, grant.resource) &&
      patternCovers(held.action, grant.action),
  );
  const restricted = issuer.some(
    (held) =>
      held.effect === "deny" &&
      patternsMayOverlap(held.resource, grant.resource) &&
      patternsMayOverlap(held.action, grant.action),
  );
  return covered && !restricted;
}

// True only when every string the inner pattern matches is matched by the outer.
function patternCovers(outer: string, inner: string): boolean {
  if (outer === "*" || outer === inner) return true;
  const star = outer.indexOf("*");
  return star === outer.length - 1 && inner.startsWith(outer.slice(0, star));
}

// Two globs can be disjoint only when their literal prefixes or suffixes conflict.
function patternsMayOverlap(a: string, b: string): boolean {
  if (!a.includes("*") || !b.includes("*"))
    return matchPattern(a, b) || matchPattern(b, a);
  const prefix = (pattern: string) => pattern.slice(0, pattern.indexOf("*"));
  const suffix = (pattern: string) =>
    pattern.slice(pattern.lastIndexOf("*") + 1);
  const compatible = (
    x: string,
    y: string,
    same: (longer: string, shorter: string) => boolean,
  ) => (x.length >= y.length ? same(x, y) : same(y, x));
  return (
    compatible(prefix(a), prefix(b), (l, s) => l.startsWith(s)) &&
    compatible(suffix(a), suffix(b), (l, s) => l.endsWith(s))
  );
}
