import copy
import io
import unittest
import zipfile
from unittest.mock import patch, mock_open

import publish

BASE, HEAD = "a" * 40, "b" * 40


def pair(story, status="unchanged", pixels=0, variant="desktop-light"):
    return {"id": story, "variant": variant, "status": status, "pixels": pixels,
            "before": None if status == "added" else f"before/{story}-{variant}.png",
            "after": None if status == "removed" else f"after/{story}-{variant}.png",
            "diff": f"diff/{story}-{variant}.png" if status == "changed" else None}


class PublishingTests(unittest.TestCase):
    def setUp(self):
        self.run = {"id": 10, "run_attempt": 1, "head_sha": HEAD, "head_branch": "feature",
                    "head_repository": {"id": 2, "owner": {"login": "owner"}}, "conclusion": "success",
                    "created_at": "2026-01-02T00:00:00Z"}
        self.pr = {"number": 3, "state": "open", "created_at": "2026-01-01T00:00:00Z", "closed_at": None, "base": {"sha": BASE, "repo": {"full_name": "owner/repo"}},
                   "head": {"sha": HEAD, "ref": "feature", "repo": {"id": 2}}}
        self.report = {"base": BASE, "head": HEAD, "seconds": 12,
                       "pairs": [pair("story--one"), pair("story--two"), pair("story--three")],
                       "failures": [], "skipped": [], "warnings": [],
                       "selection": {"unfollowed": [], "unfollowedTotal": 0}}

    def invalid(self, mutate):
        report = copy.deepcopy(self.report)
        mutate(report)
        with self.assertRaises(ValueError):
            publish.validate_report(report, BASE, HEAD)

    def test_same_repository_and_fork_origins_are_bound_to_head_repository(self):
        self.assertTrue(publish.current_pr(self.run, self.pr, "owner/repo"))
        self.pr["head"]["repo"]["id"] = 1
        self.assertFalse(publish.current_pr(self.run, self.pr, "owner/repo"))
        self.run["head_repository"]["id"] = 1
        self.assertTrue(publish.current_pr(self.run, self.pr, "owner/repo"))
        self.pr["head"]["sha"] = "c" * 40
        self.assertFalse(publish.current_pr(self.run, self.pr, "owner/repo"))

    def test_two_pull_requests_on_one_commit_are_told_apart(self):
        other = {**self.pr, "number": 4, "head": {**self.pr["head"], "ref": "other"}}
        # A same-repository run names its pull request in the event.
        named = {"pull_requests": [{"number": 4}]}
        self.assertFalse(publish.originating_pr(self.run, named, self.pr))
        self.assertTrue(publish.originating_pr(self.run, named, other))
        # A fork run names none, so the source branch decides.
        for event in ({}, {"pull_requests": []}):
            self.assertTrue(publish.originating_pr(self.run, event, self.pr))
            self.assertFalse(publish.originating_pr(self.run, event, other))

    def test_report_rejects_other_commits_mentions_and_odd_values(self):
        publish.validate_report(self.report, BASE, HEAD)
        with self.assertRaises(ValueError):
            publish.validate_report(self.report, "c" * 40, HEAD)
        for field, value in [("id", "@everyone"), ("status", "unknown"), ("pixels", -1), ("pixels", True)]:
            self.invalid(lambda report: report["pairs"][0].update({field: value}))
        self.invalid(lambda report: report["pairs"].append(pair("story--one")))
        self.invalid(lambda report: report["pairs"][0].update(variant="tablet-light"))
        self.invalid(lambda report: report["pairs"][0].pop("variant"))
        # The same story at another width is a different capture.
        self.report["pairs"].append(pair("story--one", variant="mobile-light"))
        publish.validate_report(self.report, BASE, HEAD)
        self.invalid(lambda report: report.update(seconds=float("nan")))
        self.invalid(lambda report: report.pop("selection"))

    def test_failures_and_skips_are_validated_and_listed_by_id(self):
        self.report["pairs"] = []
        self.report["failures"] = [{"revision": "after", "id": "story--one", "variant": "mobile-light", "message": "ignored <b>"}]
        self.report["skipped"] = [{"revision": "before", "id": "dark--only", "variant": "desktop-light"}]
        publish.validate_report(self.report, BASE, HEAD)
        body = publish.comment_body(self.run, self.pr, {"id": 42}, self.report, "owner/repo")
        self.assertIn("- `story--one` / mobile-light (after)", body)
        self.assertNotIn("ignored", body)
        for bad in [{"revision": "after", "id": "@everyone", "variant": "desktop-light"},
                    {"revision": "later", "id": "story--one", "variant": "desktop-light"},
                    {"revision": "after", "id": "story--one", "variant": "tablet-light"},
                    {"revision": "after", "id": "story--one"}, {"id": "story--one"}]:
            self.invalid(lambda report: report.update(failures=[bad]))
            self.invalid(lambda report: report.update(skipped=[bad]))

    def test_story_ids_keep_accents_and_refuse_markup(self):
        for story in ["screens-café--default", "画面--一覧"]:
            self.assertTrue(publish.story_id(story), story)
        for story in ["", "-a", "a/b", "a.b", "a`b", "@everyone", "a b", "a\nb", "a\u202eb", "a\u00a0b", "a" * 201, 3]:
            self.assertFalse(publish.story_id(story), repr(story))

    def test_the_comment_counts_and_names_the_base_correctly(self):
        self.report["pairs"] = []
        self.report["failures"] = [{"revision": "after", "id": "story--one", "variant": "mobile-light"}]
        self.report["skipped"] = [{"revision": "before", "id": "dark--only", "variant": "desktop-light"}]
        body = publish.comment_body(self.run, self.pr, {"id": 42}, self.report, "owner/repo")
        self.assertIn("**1 capture failed and is not compared:**", body)
        self.assertIn("1 capture was skipped, not failed", body)
        self.assertNotIn("nothing failed", body)
        self.assertIn("Base (merge base):", body)
        failed = {**self.run, "conclusion": "failure"}
        body = publish.comment_body(failed, self.pr, None, None, "owner/repo")
        self.assertIn("Base branch tip:", body)
        self.assertNotIn("merge base", body)

    def test_the_selection_is_validated(self):
        good = {"unfollowed": ["apps/web/src/a.png"], "unfollowedTotal": 7,
                "graphError": "boom", "playOmitted": 2}
        self.report["selection"] = good
        publish.validate_report(self.report, BASE, HEAD)
        for key, value in [("unfollowed", ["a"] * 51), ("unfollowed", [""]),
                           ("unfollowedTotal", 0), ("graphError", "x" * 301), ("graphError", 5),
                           ("playOmitted", -1), ("playOmitted", "2")]:
            self.invalid(lambda report: report["selection"].update({key: value}))
            self.report["selection"] = copy.deepcopy(good)

    def test_the_comment_names_what_the_selection_could_not_reach(self):
        self.report["selection"] = {"playOmitted": 2, "unfollowed": ["apps/web/src/a.png"],
                                    "unfollowedTotal": 1}
        body = publish.comment_body(self.run, self.pr, {"id": 42}, self.report, "owner/repo")
        for expected in ("2 affected stories with a play function", "`apps/web/src/a.png`"):
            self.assertIn(expected, body)
        self.report["selection"]["graphError"] = "<b>boom</b>"
        graph = publish.comment_body(self.run, self.pr, None, self.report, "owner/repo")
        self.assertIn("could not be read", graph)
        self.assertNotIn("boom", graph)

    def test_a_report_that_reaches_nothing_is_empty_unless_it_has_something_to_say(self):
        self.report["pairs"] = []
        self.assertTrue(publish.empty_report(self.report))
        for key, value in [("playOmitted", 1), ("graphError", "x")]:
            report = copy.deepcopy(self.report)
            report["selection"][key] = value
            self.assertFalse(publish.empty_report(report))
        # Changed media no import leads to stays in the artifact; it alone does not earn a comment.
        report = copy.deepcopy(self.report)
        report["selection"].update(unfollowed=["a.png"], unfollowedTotal=1)
        self.assertTrue(publish.empty_report(report))
        self.report["failures"] = [{"revision": "after", "id": "story--one", "variant": "desktop-light"}]
        self.assertFalse(publish.empty_report(self.report))

    def test_stories_left_out_by_the_limit_are_counted_and_never_named(self):
        self.report["selection"]["leftOut"] = ["story--four", "story--five"]
        publish.validate_report(self.report, BASE, HEAD)
        body = publish.comment_body(self.run, self.pr, None, self.report, "owner/repo")
        self.assertIn("2 more affected stories were not captured", body)
        self.assertNotIn("story--four", body)
        for value in (["<b>"], "story--four", [1]):
            self.invalid(lambda report: report["selection"].update(leftOut=value))

    def test_changed_added_and_removed_stories_are_listed_a_few_at_a_time(self):
        self.report["pairs"] = [pair("one--a", "changed", 5), pair("two--b", "added"), pair("three--c", "removed"),
                                *[pair(f"s--{i}", "changed", 1) for i in range(30)]]
        body = publish.comment_body(self.run, self.pr, None, self.report, "owner/repo")
        self.assertIn("31 changed, 0 subtle, 1 story added, 1 story removed, 0 unchanged captures.", body)
        self.assertIn("- `one--a` (desktop-light): **changed**", body)
        self.assertIn("- `two--b` (desktop-light): **story added**", body)
        self.assertEqual(body.count("\n- `"), 20)
        self.assertIn("Additional changed captures are in the complete report.", body)

    def test_subtle_pairs_are_accepted_counted_and_listed_last(self):
        self.report["pairs"] = [*[pair(f"faint--{i}", "subtle") for i in range(30)], pair("one--a", "changed", 5)]
        body = publish.comment_body(self.run, self.pr, None, self.report, "owner/repo")
        self.assertIn("1 changed, 30 subtle, 0 story added, 0 story removed, 0 unchanged captures.", body)
        self.assertLess(body.index("`one--a`"), body.index("`faint--0`"))
        self.assertIn("(desktop-light): **subtle**", body)

    def test_unusual_file_names_are_shown_safely_and_never_reject_the_report(self):
        names = ["apps/web/a`b.png", "apps/web/line\nbreak.png", "apps/web/bidi\u202egnp.png", "apps/web/caf\u00e9.png"]
        self.report["selection"].update(unfollowed=names, unfollowedTotal=204)
        publish.validate_report(self.report, BASE, HEAD)
        body = publish.comment_body(self.run, self.pr, None, self.report, "owner/repo")
        for shown in ("`apps/web/a?b.png`", "`apps/web/line?break.png`", "`apps/web/bidi?gnp.png`", "`apps/web/caf\u00e9.png`"):
            self.assertIn(shown, body)
        self.assertNotIn("\u202e", body)
        self.assertIn("204 changed image or font files", body)
        self.assertIn(", and 194 more", body)

    def test_a_run_with_logs_but_no_report_does_not_point_at_a_report(self):
        failed = {**self.run, "conclusion": "failure"}
        body = publish.comment_body(failed, self.pr, {"id": 42}, None, "owner/repo")
        self.assertIn("Capture did not complete", body)
        self.assertIn("Download logs and any captures that finished", body)
        self.assertIn("There is no report to open", body)

    def test_comment_links_the_single_file_report_and_the_captures(self):
        body = publish.comment_body(self.run, self.pr, {"id": 42}, self.report, "owner/repo", {"id": 77})
        self.assertIn("[Open the report](https://github.com/owner/repo/actions/runs/10/artifacts/77)", body)
        self.assertIn("written by the pull request's own capture run", body)
        self.assertIn("[Download captures and logs](https://github.com/owner/repo/actions/runs/10/artifacts/42)", body)
        self.assertNotIn("Open the report", publish.comment_body(self.run, self.pr, {"id": 42}, self.report, "owner/repo"))
        self.assertNotIn("![", body)

    def test_one_marked_bot_comment_is_updated_and_stale_runs_are_rejected(self):
        comment = {"id": 5, "user": {"login": "github-actions[bot]", "type": "Bot"},
                   "body": publish.MARKER + "\n<!-- visual-run:10:1 -->"}
        self.assertIsNone(publish.existing_comment([], self.run))
        self.assertEqual(publish.existing_comment([comment], self.run)["id"], 5)
        self.run["run_attempt"] = 2
        self.assertEqual(publish.existing_comment([comment], self.run)["id"], 5)
        self.run["id"] = 9
        with self.assertRaises(ValueError):
            publish.existing_comment([comment], self.run)
        comment["user"]["login"] = "contributor"
        self.assertIsNone(publish.existing_comment([comment], self.run))

    def test_zip_reads_only_bounded_json_without_extracting_files(self):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            archive.writestr("report.json", '{"hello": "world"}')
            archive.writestr("../../publish.py", "raise RuntimeError('untrusted')")
        with patch("zipfile.ZipFile.extractall", side_effect=AssertionError("must not extract")):
            self.assertEqual(publish.read_report(stream.getvalue()), {"hello": "world"})
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            archive.writestr("report.json", "x" * (1024 * 1024 + 1))
        with self.assertRaises(ValueError):
            publish.read_report(stream.getvalue())

    def test_a_failed_run_with_only_logs_has_no_report(self):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            archive.writestr("base-build.log", "boom")
        with self.assertRaises(ValueError):
            publish.read_report(stream.getvalue())
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            archive.writestr("report.json", "x" * (1024 * 1024 + 1))
        with self.assertRaises(ValueError):
            publish.read_report(stream.getvalue())

    def test_a_pull_request_with_no_ui_change_gets_no_comment_unless_it_already_has_one(self):
        import json
        self.run.update(repository={"full_name": "owner/repo"}, workflow_id=7, run_started_at="2026-01-02T00:00:00Z",
                        path=publish.WORKFLOW, event="pull_request", status="completed")
        comments = []
        writes = []

        def fake_api(path, method="GET", body=None):
            if method != "GET":
                writes.append(method)
                return {}
            if path == "repos/owner/repo/actions/workflows/visual.yml":
                return {"id": 7}
            if path == f"repos/owner/repo/actions/runs/{self.run['id']}":
                return self.run
            if path == "repos/owner/repo/pulls/3":
                return self.pr
            raise AssertionError(path)

        def fake_pages(path, field=None):
            if "/commits/" in path:
                return []  # GitHub lists no fork pull requests here.
            if "/pulls?state=" in path:
                return [self.pr]
            if "/actions/workflows/" in path:
                return [self.run]
            if path.endswith("/artifacts"):
                return []
            if path.endswith("/comments"):
                return comments
            raise AssertionError(path)

        def invoke():
            event = json.dumps({"workflow_run": {"id": self.run["id"], "run_attempt": 1}})
            with patch.dict("os.environ", {"GITHUB_REPOSITORY": "owner/repo", "GITHUB_EVENT_PATH": "event.json"}), patch("builtins.open", mock_open(read_data=event)), patch.object(publish, "api", side_effect=fake_api), patch.object(publish, "pages", side_effect=fake_pages):
                publish.main()

        invoke()
        self.assertEqual(writes, [])
        # An earlier push produced a result: it is replaced rather than left standing.
        comments.append({"id": 99, "body": publish.MARKER + "\n<!-- visual-run:9:1 -->\nold result",
                         "user": {"login": "github-actions[bot]", "type": "Bot"}})
        invoke()
        self.assertEqual(writes, ["PATCH"])
        # A failed run with nothing captured still gets a comment.
        comments.clear()
        writes.clear()
        self.run["conclusion"] = "failure"
        invoke()
        self.assertEqual(writes, ["POST"])

    def test_one_branch_open_against_two_bases_writes_only_where_the_report_belongs(self):
        import json
        self.run.update(repository={"full_name": "owner/repo"}, workflow_id=7, run_started_at="2026-01-02T00:00:00Z",
                        path=publish.WORKFLOW, event="pull_request", status="completed")
        release = {**self.pr, "number": 4, "base": {**self.pr["base"], "sha": "d" * 40}}
        artifact = {"id": 42, "name": publish.ARTIFACT, "expired": False,
                    "size_in_bytes": 100, "created_at": "2026-01-02T00:00:00Z", "workflow_run": {"id": 10, "head_sha": HEAD}}
        merge_bases = {BASE: BASE, "d" * 40: "e" * 40}
        writes = []

        def fake_api(path, method="GET", body=None):
            if method != "GET":
                writes.append(path)
                return {}
            if path == "repos/owner/repo/actions/workflows/visual.yml":
                return {"id": 7}
            if path == f"repos/owner/repo/actions/runs/{self.run['id']}":
                return self.run
            if path.startswith("repos/owner/repo/pulls/"):
                return {"3": self.pr, "4": release}[path.rsplit("/", 1)[1]]
            if path.startswith("repos/owner/repo/compare/"):
                return {"merge_base_commit": {"sha": merge_bases[path.split("/")[-1].split("...")[0]]}}
            raise AssertionError(path)

        def fake_pages(path, field=None):
            if "/commits/" in path:
                return []  # GitHub lists no fork pull requests here.
            if "/pulls?state=" in path:
                return [self.pr, release]
            if "/actions/workflows/" in path:
                return [self.run]
            if path.endswith("/artifacts"):
                return [artifact, {**artifact, "id": 43, "name": publish.MANIFEST, "size_in_bytes": 100}]
            if path.endswith("/comments"):
                return []
            raise AssertionError(path)

        def invoke(named):
            event = json.dumps({"workflow_run": {"id": 10, "run_attempt": 1, "pull_requests": named}})
            with patch.dict("os.environ", {"GITHUB_REPOSITORY": "owner/repo", "GITHUB_EVENT_PATH": "event.json"}), patch("builtins.open", mock_open(read_data=event)), patch.object(publish, "api", side_effect=fake_api), patch.object(publish, "pages", side_effect=fake_pages), patch.object(publish.subprocess, "run") as download, patch.object(publish, "read_report", return_value=self.report):
                download.return_value.stdout = b"archive"
                publish.main()

        # Same-repository and fork-style events both list the two pull requests as candidates.
        # The report compares the first one's merge base, so only that one is written.
        for named in ([{"number": 3}, {"number": 4}], []):
            writes.clear()
            invoke(named)
            self.assertEqual(writes, ["repos/owner/repo/issues/3/comments"])
        # An archive over the limit is only linked: the publisher reads the small manifest.
        artifact["size_in_bytes"] = publish.LIMIT + 1
        writes.clear()
        invoke([])
        self.assertEqual(writes, ["repos/owner/repo/issues/3/comments"])
        artifact["size_in_bytes"] = 100
        # When both pull requests share a merge base the evidence is the same, so both get it.
        merge_bases["d" * 40] = BASE
        writes.clear()
        invoke([])
        self.assertEqual(sorted(writes), ["repos/owner/repo/issues/3/comments", "repos/owner/repo/issues/4/comments"])
        # A report that belongs to neither is an error.
        self.report["base"] = "f" * 40
        with self.assertRaises(ValueError):
            invoke([])

    def test_the_report_page_is_linked_only_with_a_validated_manifest(self):
        body = publish.comment_body(self.run, self.pr, None, None, "owner/repo", {"id": 77})
        self.assertNotIn("Open the report", body)

    def test_nothing_to_show_only_for_a_successful_run_with_no_artifacts(self):
        self.assertTrue(publish.nothing_to_show(self.run, None, None))
        self.assertFalse(publish.nothing_to_show(self.run, {"id": 1}, None))
        self.assertFalse(publish.nothing_to_show(self.run, None, {"id": 2}))
        self.run["conclusion"] = "failure"
        self.assertFalse(publish.nothing_to_show(self.run, None, None))

    def replay(self, prs, artifacts, manifest=None, others=(), raw=None, comments=()):
        """Runs main() for attempt 2 of run 10 and returns (pull request number, comment) per write."""
        import json
        self.run.update(run_attempt=2, run_started_at="2026-01-02T00:00:00Z", repository={"full_name": "owner/repo"},
                        workflow_id=7, path=publish.WORKFLOW, event="pull_request", status="completed")
        writes = []
        self.queries = []

        def fake_api(path, method="GET", body=None):
            if method != "GET":
                writes.append((int(path.split("/issues/")[1].split("/")[0]), body["body"]))
                return {}
            if path.endswith("/visual.yml"):
                return {"id": 7}
            if "/actions/runs/" in path:
                return self.run
            if "/pulls/" in path:
                return next(pr for pr in prs if pr["number"] == int(path.rsplit("/", 1)[1]))
            return {"merge_base_commit": {"sha": BASE}}

        def fake_pages(path, field=None):
            if "/commits/" in path:
                return []  # GitHub lists no fork pull requests here.
            if "/pulls?state=" in path:
                self.queries.append(path)
                return [pr for pr in prs if "state=all" in path or pr["state"] == "open"]
            if "/actions/workflows/" in path:
                return [self.run, *others]
            return artifacts if path.endswith("/artifacts") else list(comments)

        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as files:
            files.writestr("report.json", json.dumps(manifest) if raw is None else raw)
        event = json.dumps({"workflow_run": {"id": 10, "run_attempt": 2}})
        environment = {"GITHUB_REPOSITORY": "owner/repo", "GITHUB_EVENT_PATH": "event.json"}
        with patch.dict("os.environ", environment), patch("builtins.open", mock_open(read_data=event)), \
                patch.object(publish, "api", side_effect=fake_api), patch.object(publish, "pages", side_effect=fake_pages), \
                patch.object(publish.subprocess, "run") as download:
            download.return_value.stdout = archive.getvalue()
            publish.main()
        return writes

    def artifacts(self, first_id, created_at):
        return [{"id": first_id + offset, "name": name, "expired": False, "size_in_bytes": 100, "created_at": created_at,
                 "workflow_run": {"id": 10, "head_sha": HEAD}}
                for offset, name in enumerate((publish.ARTIFACT, publish.MANIFEST))]

    def test_a_fork_pull_request_is_found_by_its_source_branch(self):
        self.run["head_branch"] = self.pr["head"]["ref"] = "fix/a&b#1+c"
        self.run["head_repository"]["owner"]["login"] = "contributor"
        current = self.artifacts(50, "2026-01-02T00:05:00Z")
        self.assertEqual([number for number, _ in self.replay([self.pr], current, self.report)], [3])
        self.assertEqual(self.queries, ["repos/owner/repo/pulls?state=open&head=contributor:fix%2Fa%26b%231%2Bc"])
        # A deleted fork leaves the run with no source repository to match.
        self.run["head_repository"] = None
        self.assertEqual(self.replay([self.pr], current, self.report), [])

    def test_a_rerun_uses_only_the_current_attempts_artifacts(self):
        earlier = self.artifacts(40, "2026-01-01T00:00:00Z")
        current = self.artifacts(50, "2026-01-02T00:05:00Z")
        [(_, body)] = self.replay([self.pr], earlier + current, self.report)
        self.assertIn("/artifacts/50)", body)
        self.assertNotIn("/artifacts/40)", body)
        # A rerun that failed before uploading must not post the first attempt's results.
        self.run["conclusion"] = "failure"
        [(_, body)] = self.replay([self.pr], earlier, self.report)
        self.assertIn("Capture did not complete", body)
        self.assertNotIn("/artifacts/40)", body)

    def test_a_failure_that_fits_several_pull_requests_is_not_posted(self):
        other = {**self.pr, "number": 4, "base": {**self.pr["base"], "sha": "c" * 40}}
        self.run["conclusion"] = "failure"
        self.assertEqual(self.replay([self.pr, other], []), [])

    def test_a_newer_cancelled_run_does_not_suppress_a_completed_one(self):
        cancelled = {"id": 11, "head_repository": {"id": 2}, "head_branch": "feature", "conclusion": "cancelled",
                     "pull_requests": [{"number": 3}]}
        current = self.artifacts(50, "2026-01-02T00:05:00Z")
        self.assertEqual([number for number, _ in self.replay([self.pr], current, self.report, [cancelled])], [3])

    def test_a_manifest_that_is_not_a_report_is_not_called_no_ui_changes(self):
        current = self.artifacts(50, "2026-01-02T00:05:00Z")
        for manifest in (None, [], "report"):
            [(_, body)] = self.replay([self.pr], current, manifest)
            self.assertIn("no readable report", body)
            self.assertNotIn("no relevant UI changes", body)

    def test_a_failure_is_not_moved_to_the_pull_request_left_open(self):
        self.run["conclusion"] = "failure"
        closed = {**self.pr, "number": 4, "state": "closed", "closed_at": "2026-01-03T00:00:00Z"}
        self.assertEqual(self.replay([self.pr, closed], []), [])
        # One closed before the run started, or opened after it, cannot own it.
        for other in ({**closed, "closed_at": "2026-01-01T12:00:00Z"},
                      {**self.pr, "number": 4, "created_at": "2026-01-03T00:00:00Z"}):
            self.assertEqual([number for number, _ in self.replay([self.pr, other], [])], [3])

    def test_only_a_published_newer_result_stops_an_older_run(self):
        current = self.artifacts(50, "2026-01-02T00:05:00Z")
        newer = {"id": 11, "head_repository": {"id": 2}, "head_branch": "feature", "pull_requests": [],
                 "status": "completed", "conclusion": "failure"}
        # A newer run that published nothing, such as one for a sibling pull request, suppresses nothing.
        self.assertEqual(len(self.replay([self.pr], current, self.report, [newer])), 1)

        def published(run_id):
            return {"id": 99, "body": f"{publish.MARKER}\n<!-- visual-run:{run_id}:1 -->",
                    "user": {"login": "github-actions[bot]", "type": "Bot"}}

        self.assertEqual(self.replay([self.pr], current, self.report, comments=[published(11)]), [])

    def test_a_run_that_captured_nothing_is_not_reported_as_a_failure(self):
        for conclusion in ("skipped", "action_required", "cancelled"):
            self.run["conclusion"] = conclusion
            self.assertEqual(self.replay([self.pr], []), [], conclusion)

    def test_any_broken_manifest_is_shown_as_unreadable(self):
        manifest_only = self.artifacts(50, "2026-01-02T00:05:00Z")[1:]
        for raw in ("null", '{"base":', "{}", b"\xff\xfe\xfd", " " * (1024 * 1024 + 1), "[" * 100000):
            [(_, body)] = self.replay([self.pr], manifest_only, raw=raw)
            self.assertIn("no readable report", body, raw[:10])
            self.assertNotIn("no relevant UI changes", body)

    def test_publisher_upserts_across_pushes_and_skips_superseded_heads(self):
        import json
        self.run.update(repository={"full_name": "owner/repo"}, workflow_id=7, run_started_at="2026-01-02T00:00:00Z",
                        path=publish.WORKFLOW, event="pull_request", status="completed")
        artifact = {"id": 42, "name": publish.ARTIFACT, "expired": False,
                    "size_in_bytes": 100, "created_at": "2026-01-02T00:00:00Z", "workflow_run": {"id": 10, "head_sha": "b" * 40}}
        comments = []
        writes = []
        merge_base = ["a" * 40]

        def fake_api(path, method="GET", body=None):
            if method != "GET":
                writes.append((path, method))
                comment = {"id": 99, "body": body["body"], "user": {"login": "github-actions[bot]", "type": "Bot"}}
                comments[:] = [comment]
                return comment
            if path == "repos/owner/repo/actions/workflows/visual.yml":
                return {"id": 7}
            if path == f"repos/owner/repo/actions/runs/{self.run['id']}":
                return self.run
            if path == "repos/owner/repo/pulls/3":
                return self.pr
            if path.startswith("repos/owner/repo/compare/"):
                return {"merge_base_commit": {"sha": merge_base[0]}}
            raise AssertionError(path)

        def fake_pages(path, field=None):
            if "/commits/" in path:
                return []  # GitHub lists no fork pull requests here.
            if "/pulls?state=" in path:
                return [self.pr]
            if "/actions/workflows/" in path:
                return [self.run]
            if path.endswith("/artifacts"):
                return [artifact, {**artifact, "id": 43, "name": publish.MANIFEST, "size_in_bytes": 100}]
            if path.endswith("/comments"):
                return comments
            raise AssertionError(path)

        def invoke():
            event = json.dumps({"workflow_run": {"id": self.run["id"], "run_attempt": 1}})
            with patch.dict("os.environ", {"GITHUB_REPOSITORY": "owner/repo", "GITHUB_EVENT_PATH": "event.json"}), patch("builtins.open", mock_open(read_data=event)), patch.object(publish, "api", side_effect=fake_api), patch.object(publish, "pages", side_effect=fake_pages), patch.object(publish.subprocess, "run") as download, patch.object(publish, "read_report", return_value=self.report):
                download.return_value.stdout = b"archive"
                publish.main()

        # A report that reaches no story is not worth a comment.
        pairs = self.report["pairs"]
        self.report["pairs"] = []
        invoke()
        self.assertEqual(writes, [])
        self.report["pairs"] = pairs
        invoke()
        self.assertEqual(writes[-1], ("repos/owner/repo/issues/3/comments", "POST"))
        self.run["id"] = 11
        artifact["workflow_run"]["id"] = 11
        invoke()
        self.assertEqual(writes[-1], ("repos/owner/repo/issues/comments/99", "PATCH"))
        self.assertEqual(len(comments), 1)
        self.pr["head"]["sha"] = "c" * 40
        invoke()
        self.assertEqual(len(writes), 2)
        self.pr["head"]["sha"] = "b" * 40
        # The base branch moved on; the report compares the merge base, which has not changed.
        self.pr["base"]["sha"] = "d" * 40
        invoke()
        self.assertEqual(len(writes), 3)
        # A report whose base is not the merge base is rejected.
        merge_base[0] = "e" * 40
        with self.assertRaises(ValueError):
            invoke()
        self.assertEqual(len(writes), 3)
        merge_base[0] = "a" * 40
        self.pr["base"]["sha"] = "a" * 40
        self.pr["head"]["sha"] = "b" * 40
        # A cancelled run never writes, not even a failure comment.
        self.run["conclusion"] = "cancelled"
        invoke()
        self.assertEqual(len(writes), 3)
        self.run["conclusion"] = "success"
        self.run["path"] = ".github/workflows/unrelated.yml"
        with self.assertRaises(ValueError):
            invoke()
        self.assertEqual(len(writes), 3)


if __name__ == "__main__":
    unittest.main()
