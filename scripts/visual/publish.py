"""Publish only validated report data; never extract or execute PR artifacts."""

import io
import json
import math
import os
import re
import subprocess
import zipfile

MARKER = "<!-- builder-visual-evidence -->"
WORKFLOW = ".github/workflows/visual.yml"
ARTIFACT = "ui-visual-evidence"
REPORT_ARTIFACT = "report.html"
LIMIT = 100 * 1024 * 1024
SKIP_REASONS = {
    "pinned-dark": "the story pins the dark theme, so its light variant repeats the dark image",
    "theme-pin-changed": "the story pins the dark theme in only one of the two versions, so the images are not comparable",
    "same-scene-twice": "two stories in this version show the same scene, so we cannot tell which one to compare",
}
VARIANTS = {"desktop-light", "desktop-dark", "mobile-light", "mobile-dark"}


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


def read_report_if_present(archive):
    """A failed run may hold only logs (a build failure); that is no report, not an error."""
    try:
        return read_report(archive)
    except ValueError as error:
        if str(error) == "Expected exactly one report.json":
            return None
        raise


def read_report(archive):
    with zipfile.ZipFile(io.BytesIO(archive)) as files:
        names = files.namelist()
        if names.count("report.json") != 1:
            raise ValueError("Expected exactly one report.json")
        info = files.getinfo("report.json")
        if info.file_size > 1024 * 1024:
            raise ValueError("Report too large")
        return json.loads(files.read(info))


STORY_ID = r"[a-z0-9][a-z0-9-]{0,199}"
SELECTION_REASONS = {"tagged", "changed", "component", "parent", "page"}


def valid_path(path):
    return (isinstance(path, str) and re.fullmatch(r"[A-Za-z0-9_./@ +()$\[\]-]{1,300}", path) is not None
            and ".." not in path.split("/"))


LABELS = {"added": "story added", "removed": "story removed"}
SCREEN_LABELS = {"present": "story removed, related component file found",
                 "possible": "story removed, possible match by file name",
                 "removed": "story removed, original component file missing",
                 "unknown": "story removed, component status unknown"}
# "Removed" is easy to read as "the screen is gone"; the pipeline only knows the story file is.
DEFINITION = ('A story is an example file that shows one screen in one fixed state. "Story added" and '
              '"story removed" describe that file only. The note after "story removed" is a check of file '
              'paths and names, not proof that the screen can or cannot be reached.')


def validate_selection(selection):
    if selection is None:
        return
    reasons = selection.get("reasons") if isinstance(selection, dict) else None
    left_out = selection.get("leftOut") if isinstance(selection, dict) else None
    if not isinstance(reasons, dict) or len(reasons) > 2000 or not isinstance(left_out, list) or len(left_out) > 2000:
        raise ValueError("Invalid selection")
    for story, reason in reasons.items():
        if not re.fullmatch(STORY_ID, story) or not isinstance(reason, str) or reason not in SELECTION_REASONS:
            raise ValueError("Invalid selection entry")
    because = selection.get("because", {})
    if not isinstance(because, dict) or len(because) > 2000:
        raise ValueError("Invalid selection")
    for story, path in because.items():
        if not re.fullmatch(STORY_ID, story) or not valid_path(path):
            raise ValueError("Invalid selection entry")
    no_scene = selection.get("noScene", [])
    if not isinstance(no_scene, list) or len(no_scene) > 40:
        raise ValueError("Invalid selection")
    for page in no_scene:
        if (not isinstance(page, dict) or not isinstance(page.get("page"), str)
                or not re.fullmatch(r"[A-Za-z][A-Za-z0-9]{0,60}", page["page"]) or not valid_path(page.get("because"))):
            raise ValueError("Invalid selection entry")
    for story in left_out:
        if not isinstance(story, str) or not re.fullmatch(STORY_ID, story):
            raise ValueError("Invalid selection entry")


def validate_scenes(scenes):
    if scenes is None:
        return
    if not isinstance(scenes, dict) or len(scenes) > 2000:
        raise ValueError("Invalid scenes")
    for story, scene in scenes.items():
        if not re.fullmatch(STORY_ID, story) or not isinstance(scene, str) or not re.fullmatch(r"S-\d{2,}|H-[0-9A-F]{6}", scene):
            raise ValueError("Invalid scene entry")


def validate_report(report, base, head):
    if report["base"] != base or report["head"] != head:
        raise ValueError("Report does not match current PR commits")
    seconds = report["seconds"]
    if type(seconds) not in (int, float) or not math.isfinite(seconds) or not 0 <= seconds <= 3600:
        raise ValueError("Invalid duration")
    pairs = report["pairs"]
    failures = report.get("failures", [])
    if not isinstance(failures, list) or len(failures) > 2000:
        raise ValueError("Invalid failure list")
    for failure in failures:
        if (not isinstance(failure.get("id"), str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,199}", failure["id"])
                or failure.get("variant") not in VARIANTS or failure.get("revision") not in {"before", "after"}):
            raise ValueError("Invalid failure entry")
    skipped = report.get("skipped", [])
    if not isinstance(skipped, list) or len(skipped) > 2000:
        raise ValueError("Invalid skipped list")
    for skip in skipped:
        if (not isinstance(skip.get("id"), str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,199}", skip["id"])
                or skip.get("variant") not in VARIANTS or skip.get("revision") not in {"before", "after"}
                or skip.get("reason") not in SKIP_REASONS):
            raise ValueError("Invalid skipped entry")
    validate_selection(report.get("selection"))
    validate_scenes(report.get("scenes"))
    if not isinstance(pairs, list) or not (1 if not failures and not skipped else 0) <= len(pairs) <= 2000:
        raise ValueError("Invalid capture count")
    seen = set()
    for pair in pairs:
        story, variant, status = pair["id"], pair["variant"], pair["status"]
        if not isinstance(story, str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,199}", story):
            raise ValueError("Invalid story ID")
        if variant not in VARIANTS or status not in {"changed", "unchanged", "added", "removed"}:
            raise ValueError("Invalid variant or status")
        if (story, variant) in seen:
            raise ValueError("Duplicate capture")
        seen.add((story, variant))
        if type(pair["pixels"]) is not int or pair["pixels"] < 0:
            raise ValueError("Invalid pixel count")
        renamed = pair.get("renamed")
        source = pair.get("source")
        if renamed is not None and (not isinstance(renamed, dict) or set(renamed) != {"before", "after"}):
            raise ValueError("Invalid renamed entry")
        for name in [*(renamed or {}).values(), *([source] if source is not None else [])]:
            if not isinstance(name, str) or not re.fullmatch(STORY_ID, name):
                raise ValueError("Invalid story ID")
        if renamed is not None and status not in {"changed", "unchanged"}:
            raise ValueError("Invalid renamed entry")
        if source is not None and status not in {"added", "removed"}:
            raise ValueError("Invalid source entry")
        screen, screen_at = pair.get("screen"), pair.get("screenAt")
        if screen is not None and (status != "removed" or screen not in SCREEN_LABELS):
            raise ValueError("Invalid screen entry")
        if screen_at is not None and (screen not in {"present", "possible"} or not isinstance(screen_at, str)
                                      or not re.fullmatch(r"[A-Za-z0-9_./@ +-]{1,300}", screen_at) or ".." in screen_at.split("/")):
            raise ValueError("Invalid screen path")
        # Image files are named after the story ID each side was captured under, which differs
        # from the pair's ID when an alias or a rename folded two stories into one pair.
        stems = {"before": story, "after": story, "diff": story}
        if renamed is not None:
            stems["before"], stems["after"] = renamed["before"], renamed["after"]
        elif source is not None:
            stems["before" if status == "removed" else "after"] = source
        for side in ("before", "after", "diff"):
            expected = f"{side}/{stems[side]}-{variant}.png"
            required = side == "before" and status != "added" or side == "after" and status != "removed" or side == "diff" and status == "changed"
            if pair[side] != (expected if required else None):
                raise ValueError("Invalid capture path")
    return pairs


def current_pr(run, pr, repository):
    return (
        pr["state"] == "open"
        and pr["base"]["repo"]["full_name"] == repository
        and pr["head"]["sha"] == run["head_sha"]
        and pr["head"]["repo"] is not None
        and pr["head"]["repo"]["id"] == run["head_repository"]["id"]
    )


def pair_label(pair):
    if pair["status"] == "removed" and pair.get("screen"):
        return SCREEN_LABELS[pair["screen"]]
    return LABELS.get(pair["status"], pair["status"])


def screen_summary(pairs):
    removed = [pair for pair in pairs if pair["status"] == "removed" and pair.get("screen")]
    if not removed:
        return None
    count = lambda screen: sum(pair["screen"] == screen for pair in removed)
    parts = [f"{count(screen)} {SCREEN_LABELS[screen].removeprefix('story removed, ')}"
             for screen in ("present", "possible", "removed", "unknown")]
    return f"Of {len(removed)} story removed captures: {', '.join(parts)}."


def comment_body(run, pr, artifact, report, repository, report_page=None):
    url = f"https://github.com/{repository}/actions/runs/{run['id']}"
    lines = [MARKER, f"<!-- visual-run:{run['id']}:{run['run_attempt']} -->", "## UI visual evidence", "",
             f"Base (merge base): `{report['base'] if report else pr['base']['sha']}`", f"Proposed: `{pr['head']['sha']}`", "",
             f"[Capture run]({url}) · Result: **{run['conclusion']}**", ""]
    if report_page:
        lines.extend([f"[Open the report]({url}/artifacts/{report_page['id']}) (GitHub sign-in required, retained for 30 days).", ""])
    if artifact:
        lines.extend([f"[Download report and captures]({url}/artifacts/{artifact['id']}) (retained for 30 days).",
                      "Extract the ZIP and open `index.html` for before/after pairs and highlighted differences.", ""])
    if report is None:
        if run["conclusion"] == "success":
            lines.append("No capture artifact was produced; no relevant UI changes were selected.")
        else:
            lines.append("Capture did not complete. Check the run and available build/capture logs; no visual result is claimed.")
    else:
        pairs = report["pairs"]
        counts = {status: sum(pair["status"] == status for pair in pairs) for status in ("changed", "added", "removed", "unchanged")}
        lines.extend([", ".join(f"{count} {LABELS.get(status, status)}" for status, count in counts.items()) + " captures.",
                      f"Capture and comparison: {report['seconds']:.1f} seconds. Full job timing is on the run.", "",
                      DEFINITION, "",
                      *([summary, ""] if (summary := screen_summary(pairs)) else []),
                      "Pixel changes are evidence for human review, not an approval gate.", ""])
        failures = report.get("failures", [])
        if failures:
            lines.extend([f"**{len(failures)} captures failed and are not compared:**"] +
                         [f"- `{failure['id']}` / {failure['variant']} ({failure['revision']})" for failure in failures[:50]] + [""])
        skipped = report.get("skipped", [])
        if skipped:
            lines.extend([f"{len(skipped)} captures were not compared, and nothing failed:"] +
                         [f"- `{skip['id']}` / {skip['variant']} ({skip['revision']}): {SKIP_REASONS[skip['reason']]}"
                          for skip in skipped[:50]] + [""])
        selection = report.get("selection") or {"reasons": {}, "leftOut": []}
        scenes = report.get("scenes") or {}
        extra = sum(reason == "changed" and not str(scenes.get(story, "")).startswith("S-")
                    for story, reason in selection["reasons"].items())
        if extra:
            lines.extend([f"{extra} stories are included because this PR changed them.", ""])
        roles = {"component": "show a changed component", "parent": "show the parent of a changed component",
                 "page": "show a page that holds a changed component"}
        for reason, words in roles.items():
            count = sum(found == reason and not str(scenes.get(story, "")).startswith("S-")
                        for story, found in selection["reasons"].items())
            if count:
                lines.extend([f"{count} stories are included because they {words}.", ""])
        no_scene = selection.get("noScene", [])
        if no_scene:
            names = ", ".join(f"{page['page']} (`{page['because']}`)" for page in no_scene)
            lines.extend([f"A change reaches {'a page' if len(no_scene) == 1 else 'pages'} with no whole-page story, "
                          f"so nothing shows {'it' if len(no_scene) == 1 else 'them'}: {names}.", ""])
        if selection["leftOut"]:
            lines.extend([f"{len(selection['leftOut'])} more affected stories were not captured (limit reached).", ""])
        changed = [pair for pair in pairs if pair["status"] != "unchanged"]
        for pair in changed[:100]:
            scene = (report.get("scenes") or {}).get(pair["id"])
            prefix = f"**{scene}** " if scene else ""
            where = f" (`{pair['screenAt']}`)" if pair.get("screenAt") else ""
            lines.append(f"- {prefix}`{pair['id']}` / {pair['variant']}: **{pair_label(pair)}**{where}")
        if len(changed) > 100:
            lines.append("Additional changed captures are in the complete report.")
    return "\n".join(lines)


def existing_comment(comments, run):
    matches = [comment for comment in comments if comment["user"]["login"] == "github-actions[bot]" and comment["user"]["type"] == "Bot" and comment["body"].startswith(MARKER)]
    if len(matches) > 1:
        raise ValueError("Multiple visual comments; refusing an ambiguous update")
    if not matches:
        return None
    comment = matches[0]
    previous = re.search(r"<!-- visual-run:(\d+):(\d+) -->", comment["body"])
    if previous and tuple(map(int, previous.groups())) > (run["id"], run["run_attempt"]):
        raise ValueError("A newer run has already published")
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
    if not re.fullmatch(r"[a-f0-9]{40}", run["head_sha"]):
        raise ValueError("Invalid originating SHA")
    # Fork workflow_run payloads can omit pull_requests; the commit association
    # comes from GitHub, never from a PR-supplied artifact or branch name.
    candidates = pages(f"{prefix}/commits/{run['head_sha']}/pulls")
    candidates = [pr for pr in candidates if current_pr(run, pr, repository)]
    if len(candidates) != 1:
        print("No unique current open PR; skipping")
        return
    pr = candidates[0]
    runs = pages(f"{prefix}/actions/workflows/{workflow['id']}/runs?event=pull_request&head_sha={run['head_sha']}", "workflow_runs")
    if any(other["id"] > run["id"] and other["head_repository"]["id"] == run["head_repository"]["id"] for other in runs):
        print("Newer capture run exists; skipping")
        return
    artifacts = pages(f"{prefix}/actions/runs/{run['id']}/artifacts", "artifacts")
    live = [item for item in artifacts if not item["expired"]]
    artifacts = [item for item in live if item["name"] == ARTIFACT]
    report_pages = [item for item in live if item["name"] == REPORT_ARTIFACT]
    if len(artifacts) > 1 or len(report_pages) > 1:
        raise ValueError("Ambiguous capture artifact")
    report_page = report_pages[0] if report_pages else None
    if report_page and (report_page["workflow_run"]["id"] != run["id"] or report_page["workflow_run"]["head_sha"] != run["head_sha"]):
        raise ValueError("Unexpected report provenance")
    artifact = artifacts[0] if artifacts else None
    report = None
    if artifact:
        if artifact["workflow_run"]["id"] != run["id"] or artifact["workflow_run"]["head_sha"] != run["head_sha"] or artifact["size_in_bytes"] > LIMIT:
            raise ValueError("Unexpected artifact provenance or size")
        if run["conclusion"] in ("success", "failure"):
            # gh follows GitHub's signed download redirect; no ZIP content is executed.
            archive = subprocess.run(["gh", "api", f"{prefix}/actions/artifacts/{artifact['id']}/zip"], stdout=subprocess.PIPE, check=True).stdout
            if len(archive) > LIMIT:
                raise ValueError("Archive too large")
            report = read_report_if_present(archive)
            if report is not None:
                # The capture compares against the merge base, not the base branch tip.
                merge_base = api(f"{prefix}/compare/{pr['base']['sha']}...{pr['head']['sha']}")["merge_base_commit"]["sha"]
                validate_report(report, merge_base, pr["head"]["sha"])
    comments = pages(f"{prefix}/issues/{pr['number']}/comments")
    comment = existing_comment(comments, run)
    fresh = api(f"{prefix}/pulls/{pr['number']}")
    if not current_pr(run, fresh, repository) or fresh["base"]["sha"] != pr["base"]["sha"]:
        print("PR changed while preparing report; skipping")
        return
    body = {"body": comment_body(run, pr, artifact, report, repository, report_page)}
    if comment:
        api(f"{prefix}/issues/comments/{comment['id']}", "PATCH", body)
    else:
        api(f"{prefix}/issues/{pr['number']}/comments", "POST", body)


if __name__ == "__main__":
    main()
