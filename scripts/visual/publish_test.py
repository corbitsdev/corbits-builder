import copy
import io
import unittest
import zipfile
from unittest.mock import patch, mock_open

import publish


class PublishingTests(unittest.TestCase):
    def setUp(self):
        self.run = {"id": 10, "run_attempt": 1, "head_sha": "b" * 40,
                    "head_repository": {"id": 2}, "conclusion": "success"}
        self.pr = {"number": 3, "state": "open", "base": {"sha": "a" * 40, "repo": {"full_name": "owner/repo"}},
                   "head": {"sha": "b" * 40, "repo": {"id": 2}}}
        self.report = {"base": "a" * 40, "head": "b" * 40, "seconds": 12, "pairs": [
            {"id": "story--one", "variant": variant, "status": "unchanged", "pixels": 0,
             "before": f"before/story--one-{variant}.png", "after": f"after/story--one-{variant}.png", "diff": None}
            for variant in sorted(publish.VARIANTS)]}

    def test_same_repository_and_fork_origins_are_bound_to_head_repository(self):
        self.assertTrue(publish.current_pr(self.run, self.pr, "owner/repo"))
        self.pr["head"]["repo"]["id"] = 1
        self.assertFalse(publish.current_pr(self.run, self.pr, "owner/repo"))
        self.run["head_repository"]["id"] = 1
        self.assertTrue(publish.current_pr(self.run, self.pr, "owner/repo"))
        self.pr["head"]["sha"] = "c" * 40
        self.assertFalse(publish.current_pr(self.run, self.pr, "owner/repo"))

    def test_report_rejects_other_commits_paths_mentions_and_missing_variants(self):
        publish.validate_report(self.report, self.pr["base"]["sha"], self.pr["head"]["sha"])
        for field, value in [("id", "@everyone"), ("before", "../../secret"), ("status", "unknown"), ("pixels", -1)]:
            report = copy.deepcopy(self.report)
            report["pairs"][0][field] = value
            with self.assertRaises(ValueError):
                publish.validate_report(report, self.pr["base"]["sha"], self.pr["head"]["sha"])
        with self.assertRaises(ValueError):
            publish.validate_report(self.report, "c" * 40, self.pr["head"]["sha"])

    def test_renamed_and_aliased_pairs_validate_against_the_ids_they_were_captured_under(self):
        base, head = self.pr["base"]["sha"], self.pr["head"]["sha"]
        renamed = {"id": "old--name", "variant": "desktop-light", "status": "unchanged", "pixels": 0,
                   "before": "before/old--name-desktop-light.png", "after": "after/new--name-desktop-light.png",
                   "diff": None, "renamed": {"before": "old--name", "after": "new--name"}}
        removed = {"id": "scene--story", "variant": "desktop-light", "status": "removed", "pixels": 0,
                   "before": "before/old--story-desktop-light.png", "after": None, "diff": None, "source": "old--story"}
        added = {"id": "scene--story", "variant": "desktop-dark", "status": "added", "pixels": 0,
                 "before": None, "after": "after/new--story-desktop-dark.png", "diff": None, "source": "new--story"}
        self.report["pairs"] = [renamed, removed, added]
        publish.validate_report(self.report, base, head)
        for index, field, value in [(0, "renamed", {"before": "old--name"}), (0, "renamed", {"before": "../x", "after": "y"}),
                                    (1, "source", "@everyone"), (1, "source", "wrong--story"), (0, "source", "old--name"),
                                    (1, "renamed", {"before": "a", "after": "b"})]:
            report = copy.deepcopy(self.report)
            report["pairs"][index][field] = value
            with self.assertRaises(ValueError):
                publish.validate_report(report, base, head)

    def test_removed_stories_carry_whether_their_screen_remains(self):
        base, head = self.pr["base"]["sha"], self.pr["head"]["sha"]

        def removed(story, screen=None, at=None):
            pair = {"id": story, "variant": "desktop-light", "status": "removed", "pixels": 0,
                    "before": f"before/{story}-desktop-light.png", "after": None, "diff": None}
            if screen:
                pair["screen"] = screen
            if at:
                pair["screenAt"] = at
            return pair

        self.report["pairs"] = [removed("one", "present", "apps/web/src/model-setup.tsx"), removed("two", "removed"),
                                removed("three", "unknown"), removed("four"),
                                removed("six", "possible", "apps/web/src/other/model-setup.tsx")]
        publish.validate_report(self.report, base, head)
        body = publish.comment_body(self.run, self.pr, None, self.report, "owner/repo")
        self.assertIn("`one` / desktop-light: **story removed, related component file found** "
                      "(`apps/web/src/model-setup.tsx`)", body)
        self.assertIn("`two` / desktop-light: **story removed, original component file missing**", body)
        self.assertIn("`six` / desktop-light: **story removed, possible match by file name** "
                      "(`apps/web/src/other/model-setup.tsx`)", body)
        self.assertNotIn("still in the app", body)
        self.assertIn("`four` / desktop-light: **story removed**", body)
        self.assertIn("Of 4 story removed captures: 1 related component file found, "
                      "1 possible match by file name, 1 original component file missing, "
                      "1 component status unknown.", body)
        for index, field, value in [(0, "screen", "gone"), (1, "screenAt", "a.tsx"), (0, "screenAt", "../../x"),
                                    (0, "screenAt", "@everyone <b>")]:
            report = copy.deepcopy(self.report)
            report["pairs"][index][field] = value
            with self.assertRaises(ValueError):
                publish.validate_report(report, base, head)
        added = {"id": "five", "variant": "desktop-light", "status": "added", "pixels": 0, "before": None,
                 "after": "after/five-desktop-light.png", "diff": None, "screen": "present"}
        self.report["pairs"] = [added]
        with self.assertRaises(ValueError):
            publish.validate_report(self.report, base, head)

    def test_pinned_stories_may_lack_variants_and_failures_are_validated(self):
        self.report["pairs"].pop()
        publish.validate_report(self.report, self.pr["base"]["sha"], self.pr["head"]["sha"])
        self.report["failures"] = [{"revision": "after", "id": "story--one", "variant": "desktop-light", "message": "ignored"}]
        publish.validate_report(self.report, self.pr["base"]["sha"], self.pr["head"]["sha"])
        body = publish.comment_body(self.run, self.pr, {"id": 42}, self.report, "owner/repo")
        self.assertIn("1 captures failed", body)
        self.assertIn("`story--one` / desktop-light (after)", body)
        self.assertNotIn("ignored", body)
        for failure in [{"revision": "after", "id": "@everyone", "variant": "desktop-light"},
                        {"revision": "later", "id": "story--one", "variant": "desktop-light"},
                        {"revision": "after", "id": "story--one", "variant": "tablet"}]:
            report = copy.deepcopy(self.report)
            report["failures"] = [failure]
            with self.assertRaises(ValueError):
                publish.validate_report(report, self.pr["base"]["sha"], self.pr["head"]["sha"])
        self.report["pairs"] = []
        publish.validate_report(self.report, self.pr["base"]["sha"], self.pr["head"]["sha"])
        self.report["failures"] = []
        with self.assertRaises(ValueError):
            publish.validate_report(self.report, self.pr["base"]["sha"], self.pr["head"]["sha"])

    def test_skipped_captures_are_validated_and_listed(self):
        base, head = self.pr["base"]["sha"], self.pr["head"]["sha"]
        self.report["skipped"] = [{"revision": "after", "id": "dark--only", "variant": "desktop-light",
                                   "reason": "pinned-dark"}]
        publish.validate_report(self.report, base, head)
        body = publish.comment_body(self.run, self.pr, None, self.report, "owner/repo")
        self.assertIn("1 captures were not compared, and nothing failed", body)
        self.assertIn("`dark--only` / desktop-light (after)", body)
        self.assertNotIn("not compared", publish.comment_body(self.run, self.pr, None, {**self.report, "skipped": []}, "owner/repo"))
        for skip in [{"revision": "after", "id": "@everyone", "variant": "desktop-light", "reason": "pinned-dark"},
                     {"revision": "later", "id": "dark--only", "variant": "desktop-light", "reason": "pinned-dark"},
                     {"revision": "after", "id": "dark--only", "variant": "tablet", "reason": "pinned-dark"},
                     {"revision": "after", "id": "dark--only", "variant": "desktop-light", "reason": "[x](http://evil)"}]:
            report = copy.deepcopy(self.report)
            report["skipped"] = [skip]
            with self.assertRaises(ValueError):
                publish.validate_report(report, base, head)
        for reason in ("theme-pin-changed", "same-scene-twice"):
            report = copy.deepcopy(self.report)
            report["skipped"][0]["reason"] = reason
            publish.validate_report(report, base, head)
            self.assertIn("nothing failed", publish.comment_body(self.run, self.pr, None, report, "owner/repo"))
        report = copy.deepcopy(self.report)
        report["skipped"] = "nope"
        with self.assertRaises(ValueError):
            publish.validate_report(report, base, head)

    def test_selection_is_validated_and_summarised(self):
        def with_selection(selection):
            return {**self.report, "selection": selection}
        good = with_selection({"reasons": {"a--one": "tagged", "b--two": "changed"}, "leftOut": ["c--three"]})
        publish.validate_report(good, good["base"], good["head"])
        body = publish.comment_body(self.run, self.pr, None, good, "owner/repo")
        self.assertIn("1 stories are included because this PR changed them.", body)
        self.assertIn("1 more affected stories were not captured", body)
        for bad in ({"reasons": {"A B": "tagged"}, "leftOut": []}, {"reasons": {"a--one": "other"}, "leftOut": []},
                    {"reasons": {}, "leftOut": ["../x"]}, {"reasons": [], "leftOut": []}):
            report = with_selection(bad)
            with self.assertRaises(ValueError):
                publish.validate_report(report, report["base"], report["head"])

    def test_component_parent_and_page_reasons_are_validated_and_summarised(self):
        selection = {"reasons": {"a--one": "component", "b--two": "parent", "c--three": "page", "d--four": "page"},
                     "because": {"a--one": "apps/web/src/a.tsx", "c--three": "apps/web/src/a.tsx"},
                     "noScene": [{"page": "library", "because": "apps/web/src/card.tsx"}], "leftOut": []}
        report = {**self.report, "selection": selection}
        publish.validate_report(report, report["base"], report["head"])
        body = publish.comment_body(self.run, self.pr, None, report, "owner/repo")
        self.assertIn("1 stories are included because they show a changed component.", body)
        self.assertIn("1 stories are included because they show the parent of a changed component.", body)
        self.assertIn("2 stories are included because they show a page that holds a changed component.", body)
        self.assertIn("A change reaches a page with no whole-page story, so nothing shows it: library (`apps/web/src/card.tsx`).", body)
        for bad in ({**selection, "because": {"a--one": "../secret"}}, {**selection, "because": {"A B": "x.tsx"}},
                    {**selection, "noScene": [{"page": "li brary", "because": "x.tsx"}]},
                    {**selection, "noScene": "library"}, {**selection, "reasons": {"a--one": "stand-in"}}):
            with self.assertRaises(ValueError):
                publish.validate_report({**self.report, "selection": bad}, report["base"], report["head"])

    def test_selection_entries_with_odd_types_or_too_many_pages_are_rejected(self):
        base = {"reasons": {"a--one": "page"}, "leftOut": [], "noScene": []}
        for bad in ({**base, "reasons": {"a--one": ["page"]}},
                    {**base, "noScene": [{"page": "p", "because": "x.tsx"}] * 41},
                    {**base, "because": {"a--one": "routes/`x`.tsx"}}):
            with self.assertRaises(ValueError):
                publish.validate_report({**self.report, "selection": bad}, self.report["base"], self.report["head"])
        ok = {**base, "because": {"a--one": "apps/web/src/routes/[id].tsx"}}
        publish.validate_report({**self.report, "selection": ok}, self.report["base"], self.report["head"])

    def test_added_screens_are_called_net_new_in_the_comment(self):
        report = {**self.report, "pairs": [{"id": "story--one", "variant": "desktop-light", "status": "added", "pixels": 0,
                                            "before": None, "after": "after/story--one-desktop-light.png", "diff": None}]}
        body = publish.comment_body(self.run, self.pr, None, report, "owner/repo")
        self.assertIn("1 story added", body)
        self.assertIn("**story added**", body)
        self.assertNotIn("net new", body)
        self.assertIn("not proof that the screen can or cannot be reached", body)

    def test_scene_ids_are_validated_and_shown(self):
        pair = {"id": "story--one", "variant": "desktop-light", "status": "changed", "pixels": 3,
                "before": "before/story--one-desktop-light.png", "after": "after/story--one-desktop-light.png",
                "diff": "diff/story--one-desktop-light.png"}
        good = {**self.report, "pairs": [pair], "scenes": {"story--one": "S-07"}}
        publish.validate_report(good, good["base"], good["head"])
        self.assertIn("**S-07** `story--one` / desktop-light: **changed**",
                      publish.comment_body(self.run, self.pr, None, good, "owner/repo"))
        for bad in ({"story--one": "7"}, {"Bad Story": "S-07"}, {"story--one": "H-xyz"}, ["S-07"]):
            report = {**good, "scenes": bad}
            with self.assertRaises(ValueError):
                publish.validate_report(report, report["base"], report["head"])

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

    def test_summary_links_artifacts_without_unchanged_images(self):
        body = publish.comment_body(self.run, self.pr, {"id": 42}, self.report, "owner/repo")
        self.assertIn("/actions/runs/10/artifacts/42", body)
        self.assertIn("4 unchanged", body)
        self.assertNotIn("![", body)
        self.assertNotIn("story--one", body)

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

    def test_comment_links_the_single_file_report_when_present(self):
        page = {"id": 77}
        body = publish.comment_body(self.run, self.pr, {"id": 42}, self.report, "owner/repo", page)
        self.assertIn("[Open the report](https://github.com/owner/repo/actions/runs/10/artifacts/77)", body)
        self.assertIn("/artifacts/42", body)
        self.assertNotIn("Open the report", publish.comment_body(self.run, self.pr, {"id": 42}, self.report, "owner/repo"))

    def test_a_failed_run_with_only_logs_has_no_report(self):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            archive.writestr("base-build.log", "boom")
        self.assertIsNone(publish.read_report_if_present(stream.getvalue()))
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            archive.writestr("report.json", "x" * (1024 * 1024 + 1))
        with self.assertRaises(ValueError):
            publish.read_report_if_present(stream.getvalue())

    def test_publisher_upserts_across_pushes_and_skips_superseded_heads(self):
        import json
        self.run.update(repository={"full_name": "owner/repo"}, workflow_id=7,
                        path=publish.WORKFLOW, event="pull_request", status="completed")
        artifact = {"id": 42, "name": publish.ARTIFACT, "expired": False,
                    "size_in_bytes": 100, "workflow_run": {"id": 10, "head_sha": "b" * 40}}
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
                return [self.pr]
            if "/actions/workflows/" in path:
                return [self.run]
            if path.endswith("/artifacts"):
                return [artifact]
            if path.endswith("/comments"):
                return comments
            raise AssertionError(path)

        def invoke():
            event = json.dumps({"workflow_run": {"id": self.run["id"], "run_attempt": 1}})
            with patch.dict("os.environ", {"GITHUB_REPOSITORY": "owner/repo", "GITHUB_EVENT_PATH": "event.json"}), patch("builtins.open", mock_open(read_data=event)), patch.object(publish, "api", side_effect=fake_api), patch.object(publish, "pages", side_effect=fake_pages), patch.object(publish.subprocess, "run") as download, patch.object(publish, "read_report", return_value=self.report):
                download.return_value.stdout = b"archive"
                publish.main()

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
        self.run["path"] = ".github/workflows/unrelated.yml"
        with self.assertRaises(ValueError):
            invoke()
        self.assertEqual(len(writes), 3)


if __name__ == "__main__":
    unittest.main()
