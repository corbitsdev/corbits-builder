import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEL,
  DOCUMENT_LINK,
  DocumentView,
  END,
  INS,
  Markdown,
} from "./markdown.tsx";

describe("Markdown", () => {
  test("renders standard markdown elements with semantic HTML", () => {
    const source = [
      "# Section",
      "",
      "## Subsection",
      "",
      "### Detail",
      "",
      "Paragraph with **bold**, *italic*, and `code`.",
      "",
      "- Item one",
      "- [x] Done task",
      "- [ ] Open task",
      "",
      "> A quote",
      "",
      "```ts",
      "const x = 1;",
      "```",
      "",
      "| Col A | Col B |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "---",
    ].join("\n");

    const html = renderToStaticMarkup(<Markdown source={source} />);

    expect(html).toContain('data-slot="prose"');
    expect(html).not.toContain("data-document=");
    expect(html).toContain("<h2>Section</h2>");
    expect(html).toContain("<h3>Subsection</h3>");
    expect(html).toContain("<h4>Detail</h4>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>italic</em>");
    expect(html).toContain("<code>code</code>");
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("<blockquote>");
    expect(html).toContain("<pre><code>const x = 1;");
    expect(html).toContain('data-slot="prose-table"');
    expect(html).toContain("<th>Col A</th>");
    expect(html).toContain("<td>2</td>");
    expect(html).toContain("<hr/>");
  });

  test("escapes raw HTML instead of injecting it", () => {
    const html = renderToStaticMarkup(
      <Markdown source={'Hello <script>alert("xss")</script> world'} />,
    );

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  test("completes incomplete markdown while streaming", () => {
    const boldHtml = renderToStaticMarkup(
      <Markdown source="Streaming **bold text" isAnimating />,
    );
    expect(boldHtml).toContain("<strong>bold text</strong>");

    const codeHtml = renderToStaticMarkup(
      <Markdown source="Run `bun test" isAnimating />,
    );
    expect(codeHtml).toContain("<code>bun test</code>");
  });

  test("renders document: links as document-mention spans when openDocument is provided", () => {
    const html = renderToStaticMarkup(
      <Markdown
        source={`See [Project Brief](${DOCUMENT_LINK}doc%2Fbrief-1) for details.`}
        openDocument={() => {}}
      />,
    );

    expect(html).toContain('data-slot="document-mention"');
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain(">Project Brief</span>");
    expect(html).not.toContain("<a ");
  });

  test("renders document: links as plain text when openDocument is omitted or encoding is invalid", () => {
    const withoutHandler = renderToStaticMarkup(
      <Markdown source={`See [Brief](${DOCUMENT_LINK}brief-1).`} />,
    );
    expect(withoutHandler).toContain("See Brief.");
    expect(withoutHandler).not.toContain("<a ");
    expect(withoutHandler).not.toContain('data-slot="document-mention"');

    const badEncoding = renderToStaticMarkup(
      <Markdown
        source={`See [Broken](${DOCUMENT_LINK}%E0%A4%A).`}
        openDocument={() => {}}
      />,
    );
    expect(badEncoding).toContain("See Broken.");
    expect(badEncoding).not.toContain('data-slot="document-mention"');
  });

  test("allows http(s) links and blocks unsafe protocols as plain text", () => {
    const source = [
      "[Safe HTTPS](https://example.com/docs)",
      "[Safe HTTP](http://example.com)",
      "[Evil JS](javascript:alert(1))",
      "[Evil Data](data:text/html,<script>alert(1)</script>)",
      "[Mail](mailto:test@example.com)",
    ].join(" ");

    const html = renderToStaticMarkup(<Markdown source={source} />);

    expect(html).toContain(
      '<a href="https://example.com/docs" target="_blank" rel="noopener noreferrer">Safe HTTPS</a>',
    );
    expect(html).toContain(
      '<a href="http://example.com" target="_blank" rel="noopener noreferrer">Safe HTTP</a>',
    );
    expect(html).toContain("Evil JS");
    expect(html).toContain("Evil Data");
    expect(html).toContain("Mail");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("data:text/html");
    expect(html).not.toContain("mailto:");
  });

  test("resolves images from map and data URLs, and falls back when missing", () => {
    const images = new Map([["manual/home.png", "data:image/png;base64,AAA"]]);
    const source = [
      "![Home screen](manual/home.png)",
      "",
      "![Inline](data:image/png;base64,BBB)",
      "",
      "![Missing shot](manual/missing.png)",
    ].join("\n");

    const html = renderToStaticMarkup(
      <Markdown source={source} images={images} />,
    );

    expect(html).toContain(
      '<img src="data:image/png;base64,AAA" alt="Home screen"/>',
    );
    expect(html).toContain("<figcaption>Home screen</figcaption>");
    expect(html).toContain(
      '<img src="data:image/png;base64,BBB" alt="Inline"/>',
    );
    expect(html).not.toContain('alt="Missing shot"');
    expect(html).toMatch(/<em>Missing shot\b[^<]*<\/em>/);
    // Standalone pictures are not nested inside <p>.
    expect(html).not.toContain("<p><figure");
  });

  test("renders static markdown without completing incomplete syntax when not animating", () => {
    const html = renderToStaticMarkup(
      <Markdown source="Static **unclosed bold" />,
    );
    expect(html).not.toContain("<strong>");
    expect(html).toContain("**unclosed bold");
  });

  test("renders GFM strikethrough without diff styling attribute", () => {
    const html = renderToStaticMarkup(
      <Markdown source="Use ~~deprecated~~ option" />,
    );
    expect(html).toContain("<del>deprecated</del>");
    expect(html).not.toContain("data-diff=");
  });

  test("allows in-page hash links in the same tab without target=_blank", () => {
    const html = renderToStaticMarkup(
      <Markdown source="Jump to [Goals](#section-goals)." />,
    );
    expect(html).toContain('<a href="#section-goals">Goals</a>');
    expect(html).not.toContain('target="_blank"');
  });

  test("renders tracked changes when DEL/INS/END markers are present", () => {
    const source = `Keep ${DEL}old${END}${INS}new${END} words and [Safe](https://example.com) and [Bad](javascript:alert(1)).`;
    const html = renderToStaticMarkup(<Markdown source={source} />);

    expect(html).toContain('data-diff=""');
    expect(html).toContain("<del>old</del>");
    expect(html).toContain("<ins>new</ins>");
    expect(html).toContain(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer">Safe</a>',
    );
    expect(html).toContain("Bad");
    expect(html).not.toContain("javascript:");
  });

  test("renders diffed screenshots outside paragraphs and preserves DEL and INS cues", () => {
    const images = new Map([
      ["manual/01-home-v1.png", "data:image/png;base64,AAA"],
      ["manual/01-home-v2.png", "data:image/png;base64,BBB"],
      ["manual/02-new.png", "data:image/png;base64,CCC"],
    ]);
    const source = [
      `${DEL}![Home](manual/01-home-v1.png)${END}`,
      `${INS}![Home](manual/01-home-v2.png)${END}`,
      "",
      `${INS}![New](manual/02-new.png)${END}`,
    ].join("\n");

    const html = renderToStaticMarkup(
      <Markdown source={source} images={images} />,
    );

    expect(html).toContain('data-diff=""');
    expect(html).not.toMatch(/<p\b[^>]*>(?:(?!<\/p>)[\s\S])*?<figure\b/);
    expect(html).toMatch(
      /<del><figure[^>]*><img src="data:image\/png;base64,AAA" alt="Home"\/>/,
    );
    expect(html).toMatch(
      /<ins><figure[^>]*><img src="data:image\/png;base64,BBB" alt="Home"\/>/,
    );
    expect(html).toMatch(
      /<ins><figure[^>]*><img src="data:image\/png;base64,CCC" alt="New"\/>/,
    );
  });
});

describe("DocumentView", () => {
  test("marks data-document and assigns deterministic section anchors", () => {
    const source = [
      "# Overview",
      "",
      "Intro text.",
      "",
      "## Goals",
      "",
      "## Goals",
    ].join("\n");

    const html = renderToStaticMarkup(<DocumentView source={source} />);

    expect(html).toContain('data-document=""');
    expect(html).toContain('<h2 id="section-overview">Overview</h2>');
    expect(html).toContain('<h3 id="section-goals">Goals</h3>');
    expect(html).toContain('<h3 id="section-goals-2">Goals</h3>');
  });
});
