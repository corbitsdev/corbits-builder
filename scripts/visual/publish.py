"""Publish only validated report data; never extract or execute PR artifacts."""

import io
import json
import math
import os
import re
import subprocess
import unicodedata
from urllib.parse import quote
import zipfile

MARKER = "<!-- builder-visual-evidence -->"
WORKFLOW = ".github/workflows/visual.yml"
ARTIFACT = "ui-visual-evidence"
MANIFEST = "ui-visual-manifest"
REPORT_ARTIFACT = "report.html"
LIMIT = 100 * 1024 * 1024
# Other conclusions (cancelled, skipped, action_required and so on) captured nothing to say.
PUBLISHABLE = ("success", "failure", "timed_out")


def api(path, method="GET", body=None):
    args = ["gh", "api", path, "--method", method]
    if body is not None:
        args.extend(["--input", "-"])
    result = subprocess.run(
        args, input=None if body is None else json.dumps(body).encode(),
        stdout=subprocess.PIPE, check=True,
    )
    return json.loads(result.stdout)


def pages(path, field=None):
    result = []
    for page in range(1, 101):
        separator = "&" if "?" in path else "?"
        value = api(f"{path}{separator}per_page=100&page={page}")
        items = value[field] if field else value
        result.extend(items)
        if len(items) < 100:
            return result
    raise ValueError("Pagination limit exceeded")


def read_report(archive):
    with zipfile.ZipFile(io.BytesIO(archive)) as files:
        names = files.namelist()
        if names.count("report.json") != 1:
            raise ValueError("Expected exactly one report.json")
        info = files.getinfo("report.json")
        if info.file_size > 1024 * 1024:
            raise ValueError("Report too large")
        report = json.loads(files.read(info))
        if not isinstance(report, dict):
            raise ValueError("Report is not an object")
        return report


STORY_ID_ASCII = frozenset("abcdefghijklmnopqrstuvwxyz0123456789-")
STATUSES = {"changed", "subtle", "unchanged", "added", "removed"}
REVISIONS = {"before", "after"}
VARIANTS = {"desktop-light", "mobile-light"}
UNFOLLOWED_LIMIT = 50
LABELS = {"added": "story added", "removed": "story removed"}
# "Removed" is easy to read as "the screen is gone"; the pipeline only knows the story is.
DEFINITION = ('A story is an example file that shows one screen in one fixed state. "Story added" and '
              '"story removed" describe that story only, not its file.')


def story_id(value):
    """The capture's own rule. Storybook keeps accented and non-Latin characters in an ID; ASCII
    punctuation, spaces and control characters stay out, because an ID goes into the comment."""
    return (isinstance(value, str) and 0 < len(value) <= 200 and value[0] != "-"
            and all(char in STORY_ID_ASCII or (ord(char) > 127 and unicodedata.category(char)[0] not in "CZ")
                    for char in value))


def shown_name(file):
    """A file name for a code span: nothing that ends the span, starts a line or reorders text."""
    return "".join("?" if char == "`" or unicodedata.category(char) in ("Cc", "Cf", "Zl", "Zp") else char
                   for char in file)[:200]


def whole(value, limit):
    return type(value) is int and 0 <= value <= limit


def validate_selection(selection):
    if not isinstance(selection, dict):
        raise ValueError("Invalid selection")
    # File names come from git and may hold any character, so they are checked for size and type
    # only and made safe when shown (see shown_name).
    unfollowed = selection.get("unfollowed", [])
    if (not isinstance(unfollowed, list) or len(unfollowed) > UNFOLLOWED_LIMIT
            or not all(isinstance(file, str) and 1 <= len(file) <= 300 for file in unfollowed)):
        raise ValueError("Invalid selection")
    total = selection.get("unfollowedTotal", len(unfollowed))
    if not whole(total, 1_000_000) or total < len(unfollowed):
        raise ValueError("Invalid selection")
    left_out = selection.get("leftOut", [])
    if (not isinstance(left_out, list) or len(left_out) > 100_000
            or not all(story_id(story) for story in left_out)):
        raise ValueError("Invalid selection")
    if "playOmitted" in selection and not whole(selection["playOmitted"], 1_000_000):
        raise ValueError("Invalid selection")
    if "graphError" in selection and not (isinstance(selection["graphError"], str) and len(selection["graphError"]) <= 300):
        raise ValueError("Invalid selection")


def validate_entries(entries, label):
    if not isinstance(entries, list) or len(entries) > 2000:
        raise ValueError(f"Invalid {label} list")
    for entry in entries:
        if (not isinstance(entry, dict) or not isinstance(entry.get("id"), str)
                or not story_id(entry["id"]) or entry.get("revision") not in REVISIONS
                or entry.get("variant") not in VARIANTS):
            raise ValueError(f"Invalid {label} entry")


def validate_report(report, base, head):
    if report["base"] != base or report["head"] != head:
        raise ValueError("Report does not match current PR commits")
    seconds = report["seconds"]
    if type(seconds) not in (int, float) or not math.isfinite(seconds) or not 0 <= seconds <= 3600:
        raise ValueError("Invalid duration")
    failures, skipped = report.get("failures", []), report.get("skipped", [])
    validate_entries(failures, "failure")
    validate_entries(skipped, "skipped")
    validate_selection(report.get("selection"))
    pairs = report["pairs"]
    if not isinstance(pairs, list) or len(pairs) > 2000:
        raise ValueError("Invalid capture count")
    seen = set()
    for pair in pairs:
        story = pair["id"]
        if not story_id(story):
            raise ValueError("Invalid story ID")
        if pair.get("variant") not in VARIANTS:
            raise ValueError("Invalid variant")
        if pair["status"] not in STATUSES or not whole(pair["pixels"], 10**9):
            raise ValueError("Invalid status or pixel count")
        if (story, pair["variant"]) in seen:
            raise ValueError("Duplicate capture")
        seen.add((story, pair["variant"]))
    return pairs


def current_pr(run, pr, repository):
    return (
        pr["state"] == "open"
        and pr["base"]["repo"]["full_name"] == repository
        and pr["head"]["sha"] == run["head_sha"]
        and pr["head"]["repo"] is not None
        and pr["head"]["repo"]["id"] == run["head_repository"]["id"]
    )


def comment_body(run, pr, artifact, report, repository, report_page=None, unreadable=False):
    url = f"https://github.com/{repository}/actions/runs/{run['id']}"
    # Only a report knows the merge base. Without one, all there is to name is the base branch tip.
    base = f"Base (merge base): `{report['base']}`" if report else f"Base branch tip: `{pr['base']['sha']}`"
    lines = [MARKER, f"<!-- visual-run:{run['id']}:{run['run_attempt']} -->", "## UI visual evidence", "",
             base, f"Proposed: `{pr['head']['sha']}`", "",
             f"[Capture run]({url}) · Result: **{run['conclusion']}**", ""]
    # The page is the capture's own file, so it is linked only when its manifest passed validation.
    if report_page and report is not None:
        lines.extend([f"[Open the report]({url}/artifacts/{report_page['id']}) (GitHub sign-in required, retained for 30 days). "
                      "The page is written by the pull request's own capture run.", ""])
    if artifact and report is not None:
        lines.extend([f"[Download captures and logs]({url}/artifacts/{artifact['id']}) (retained for 30 days).", ""])
    elif artifact:
        lines.extend([f"[Download logs and any captures that finished]({url}/artifacts/{artifact['id']}) (retained for 30 days).",
                      "There is no report to open: the capture did not write a readable one.", ""])
    if report is None:
        if unreadable or (run["conclusion"] == "success" and (artifact or report_page)):
            lines.append("The capture uploaded no readable report; no visual result is claimed.")
        elif run["conclusion"] == "success":
            lines.append("No capture artifact was produced; no relevant UI changes were selected.")
        else:
            lines.append("Capture did not complete. Check the run and available build/capture logs; no visual result is claimed.")
        return "\n".join(lines)
    if empty_report(report):
        lines.append("No story imports a changed file, so there is nothing to compare.")
        return "\n".join(lines)
    pairs, selection = report["pairs"], report["selection"]
    counts = {status: sum(pair["status"] == status for pair in pairs) for status in ("changed", "subtle", "added", "removed", "unchanged")}
    lines.extend([", ".join(f"{count} {LABELS.get(status, status)}" for status, count in counts.items()) + " captures.",
                  f"Capture and comparison: {report['seconds']:.1f} seconds. Full job timing is on the run.", "",
                  DEFINITION, '"Subtle" means pixels differ, but none strongly enough to count as changed.',
                  "Pixel changes are evidence for human review, not an approval gate.", ""])
    failures = report.get("failures", [])
    if failures:
        heading = "1 capture failed and is" if len(failures) == 1 else f"{len(failures)} captures failed and are"
        lines.extend([f"**{heading} not compared:**"] +
                     [f"- `{failure['id']}` / {failure['variant']} ({failure['revision']})" for failure in failures[:50]] + [""])
    skipped = report.get("skipped", [])
    if skipped:
        heading = "1 capture was" if len(skipped) == 1 else f"{len(skipped)} captures were"
        lines.extend([f"{heading} skipped, not failed: a story that pins the dark theme has no light capture to compare.", ""])
    # How far to trust "0 changed": what the selection could not reach.
    left_out = selection.get("leftOut", [])
    if left_out:
        lines.extend([f"{len(left_out)} more affected stories were not captured: a run is limited to the ones closest "
                      "to the change. The report lists some of them.", ""])
    if selection.get("playOmitted"):
        lines.extend([f"{selection['playOmitted']} affected stories with a play function (an interaction test) "
                      "were not captured, because they can fail to finish in an automated run.", ""])
    if selection.get("graphError"):
        lines.extend(["The import graph could not be read, so no stories were selected.", ""])
    unfollowed = selection.get("unfollowed", [])
    total = selection.get("unfollowedTotal", len(unfollowed))
    if total:
        many, shown = total != 1, ", ".join(f"`{shown_name(file)}`" for file in unfollowed[:10])
        more = f", and {total - 10} more" if total > 10 else ""
        lines.extend([f"{total} changed image or font {'files are' if many else 'file is'} not followed by "
                      f"story selection, so a story that uses {'them' if many else 'it'} is captured only if "
                      f"something else in the change reaches it: {shown}{more}.", ""])
    # Subtle pairs go last, so they never push a stronger change off the list.
    changed = sorted((pair for pair in pairs if pair["status"] != "unchanged"), key=lambda pair: pair["status"] == "subtle")
    for pair in changed[:20]:
        lines.append(f"- `{pair['id']}` ({pair['variant']}): **{LABELS.get(pair['status'], pair['status'])}**")
    if len(changed) > 20:
        lines.append("Additional changed captures are in the complete report.")
    return "\n".join(lines)


def originating_pr(run, event_run, pr):
    """Whether GitHub ties this run to this pull request. Several open pull requests can share a
    head commit, and one branch can be open against two bases. A same-repository run names its
    pull requests in the event. A fork run names none, so the source branch has to match. Both are
    GitHub's own data, never the run's name or artifact. This only narrows candidates."""
    named = {item["number"] for item in event_run.get("pull_requests") or []}
    if named:
        return pr["number"] in named
    return pr["head"]["ref"] == run["head_branch"]


def branch_pulls(prefix, run, state):
    """Pull requests opened from the run's source branch. Unlike commits/{sha}/pulls, this
    lists the ones from forks. Callers still check the repository and commit."""
    head = quote(f"{run['head_repository']['owner']['login']}:{run['head_branch']}", safe=":")
    return pages(f"{prefix}/pulls?state={state}&head={head}")


def owner(prefix, run, event_run, candidates):
    """The one candidate that must own a run with no report to say so, or None. A report names its
    commits. Without one, every pull request from the branch that was open when the run started
    could own it, including one closed since. Times are ISO 8601 UTC."""
    possible = [pr for pr in branch_pulls(prefix, run, "all")
                if pr["head"]["repo"] is not None and pr["head"]["repo"]["id"] == run["head_repository"]["id"]
                and pr["created_at"] <= run["created_at"]
                and (pr["closed_at"] is None or pr["closed_at"] >= run["created_at"])
                and originating_pr(run, event_run, pr)]
    if len(possible) != 1:
        return None
    return next((pr for pr in candidates if pr["number"] == possible[0]["number"]), None)


def nothing_to_show(run, artifact, report_page):
    """A run that succeeded without capturing anything: no UI changed, so there is no result to post."""
    return run["conclusion"] == "success" and artifact is None and report_page is None


def empty_report(report):
    """A report for a change that reaches no story and has nothing to report. Changed media that no
    import leads to is kept in the artifact only, so a change to an image alone gets no comment."""
    selection = report["selection"]
    return not (report["pairs"] or report.get("failures") or report.get("skipped")
                or selection.get("playOmitted") or selection.get("graphError"))


class Stale(ValueError):
    pass


def existing_comment(comments, run):
    """The comment to update. The run number it carries is the only staleness check between runs:
    it records what actually published, where a newer run that merely exists may publish nothing."""
    matches = [comment for comment in comments if comment["user"]["login"] == "github-actions[bot]" and comment["user"]["type"] == "Bot" and comment["body"].startswith(MARKER)]
    if len(matches) > 1:
        raise ValueError("Multiple visual comments; refusing an ambiguous update")
    if not matches:
        return None
    comment = matches[0]
    previous = re.search(r"<!-- visual-run:(\d+):(\d+) -->", comment["body"])
    if previous and tuple(map(int, previous.groups())) > (run["id"], run["run_attempt"]):
        raise Stale("A newer run has already published")
    return comment


def main():
    repository = os.environ["GITHUB_REPOSITORY"]
    with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as file:
        event = json.load(file)
    prefix = f"repos/{repository}"
    run = api(f"{prefix}/actions/runs/{int(event['workflow_run']['id'])}")
    workflow = api(f"{prefix}/actions/workflows/visual.yml")
    if run["repository"]["full_name"] != repository or run["workflow_id"] != workflow["id"] or run["path"] != WORKFLOW or run["event"] != "pull_request" or run["status"] != "completed":
        raise ValueError("Unexpected originating workflow")
    if run["run_attempt"] != event["workflow_run"]["run_attempt"]:
        print("Superseded attempt; skipping")
        return
    if run["conclusion"] not in PUBLISHABLE:
        # A cancelled run's replacement will publish; a skipped or unapproved run captured nothing.
        print(f"Run concluded {run['conclusion']}; skipping")
        return
    if not re.fullmatch(r"[a-f0-9]{40}", run["head_sha"]):
        raise ValueError("Invalid originating SHA")
    if run["head_repository"] is None:
        print("The source repository was deleted; skipping")
        return
    # The candidates come from GitHub, never from a PR-supplied artifact or name.
    candidates = [pr for pr in branch_pulls(prefix, run, "open")
                  if current_pr(run, pr, repository) and originating_pr(run, event["workflow_run"], pr)]
    if not candidates:
        print("No current open PR for this run; skipping")
        return
    artifacts = pages(f"{prefix}/actions/runs/{run['id']}/artifacts", "artifacts")
    # A rerun keeps the earlier attempts' artifacts under the same run ID. Timestamps are ISO 8601 UTC.
    live = [item for item in artifacts if not item["expired"] and item["created_at"] >= run["run_started_at"]]
    artifacts = [item for item in live if item["name"] == ARTIFACT]
    manifests = [item for item in live if item["name"] == MANIFEST]
    report_pages = [item for item in live if item["name"] == REPORT_ARTIFACT]
    if len(artifacts) > 1 or len(manifests) > 1 or len(report_pages) > 1:
        raise ValueError("Ambiguous capture artifact")
    report_page = report_pages[0] if report_pages else None
    if report_page and (report_page["workflow_run"]["id"] != run["id"] or report_page["workflow_run"]["head_sha"] != run["head_sha"]):
        raise ValueError("Unexpected report provenance")
    artifact = artifacts[0] if artifacts else None
    # The captures can be large, so the publisher never downloads them. It reads a small manifest
    # uploaded on its own and only links the captures.
    if artifact and (artifact["workflow_run"]["id"] != run["id"] or artifact["workflow_run"]["head_sha"] != run["head_sha"]):
        raise ValueError("Unexpected artifact provenance")
    report, unreadable = None, False
    if manifests:
        manifest = manifests[0]
        if manifest["workflow_run"]["id"] != run["id"] or manifest["workflow_run"]["head_sha"] != run["head_sha"]:
            raise ValueError("Unexpected manifest provenance")
        archive = None
        if manifest["size_in_bytes"] <= LIMIT:
            # gh follows GitHub's signed download redirect; no ZIP content is executed.
            archive = subprocess.run(["gh", "api", f"{prefix}/actions/artifacts/{manifest['id']}/zip"], stdout=subprocess.PIPE, check=True).stdout
        # The pull request's code wrote the manifest, so any way it can be broken is a result to
        # show, not a reason to leave an older comment up. Its own commits are checked below.
        try:
            if archive is None or len(archive) > LIMIT:
                raise ValueError("Archive too large")
            report = read_report(archive)
            validate_report(report, report["base"], report["head"])
        except (ValueError, KeyError, TypeError, AttributeError, RecursionError, zipfile.BadZipFile) as error:
            print(f"Unreadable report: {type(error).__name__}")
            report, unreadable = None, True
    if report is None:
        pr = owner(prefix, run, event["workflow_run"], candidates)
        if pr is None:
            print("No report says which pull request this run belongs to; skipping")
            return
        candidates = [pr]
    # A report belongs to a pull request only if it compares that pull request's own merge base
    # and head, as GitHub computes them. That decides which of several pull requests it is for.
    errors = []
    for pr in candidates:
        try:
            if report is not None:
                merge_base = api(f"{prefix}/compare/{pr['base']['sha']}...{pr['head']['sha']}")["merge_base_commit"]["sha"]
                validate_report(report, merge_base, pr["head"]["sha"])
            publish_to(prefix, repository, run, pr, artifact, report, report_page, unreadable)
        except Stale as error:
            print(f"PR #{pr['number']}: {error}; skipping")
        except ValueError as error:
            errors.append(error)
            print(f"PR #{pr['number']}: {error}; skipping")
    if errors and len(errors) == len(candidates):
        raise errors[0]


def publish_to(prefix, repository, run, pr, artifact, report, report_page, unreadable):
    comments = pages(f"{prefix}/issues/{pr['number']}/comments")
    comment = existing_comment(comments, run)
    fresh = api(f"{prefix}/pulls/{pr['number']}")
    if not current_pr(run, fresh, repository) or fresh["base"]["sha"] != pr["base"]["sha"]:
        print("PR changed while preparing report; skipping")
        return False
    # A pull request that changes no UI gets no comment. One that had a result earlier is still
    # updated, so the old result does not stay up as if it were current.
    if comment is None and ((not unreadable and nothing_to_show(run, artifact, report_page)) or (report is not None and empty_report(report))):
        print("No UI changes were selected and there is no earlier comment; not commenting")
        return False
    body = {"body": comment_body(run, pr, artifact, report, repository, report_page, unreadable)}
    if comment:
        api(f"{prefix}/issues/comments/{comment['id']}", "PATCH", body)
    else:
        api(f"{prefix}/issues/{pr['number']}/comments", "POST", body)
    return True


if __name__ == "__main__":
    main()
