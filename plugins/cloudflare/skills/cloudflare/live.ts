const [api, account, script, version, url] = Bun.argv.slice(2);
if (!api || !account || !script || !version) {
  console.error(
    "usage: bun live.ts <cloudflare address> <account id> <app name> <saved version> [app address]",
  );
  process.exit(2);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function formatErrors(raw: unknown): string {
  if (!Array.isArray(raw)) return "";
  return raw
    .filter(isRecord)
    .map((entry) => {
      const code =
        typeof entry["code"] === "number" || typeof entry["code"] === "string"
          ? String(entry["code"])
          : "";
      const message =
        typeof entry["message"] === "string" ? entry["message"] : "";
      return `${code} ${message}`.trim();
    })
    .filter((line) => line !== "")
    .join("; ");
}

async function get(path: string): Promise<unknown> {
  const response = await fetch(
    `${api}/client/v4/accounts/${account}/workers/scripts/${script}${path}`,
  );
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    const preview = text.trim().slice(0, 200);
    console.log(
      `NOT CHECKED: Cloudflare answered ${String(response.status)} to ${path} with non-JSON body${preview ? `: ${preview}` : ""}`,
    );
    process.exit(1);
  }
  if (!isRecord(body) || body["success"] !== true) {
    const errors = isRecord(body) ? formatErrors(body["errors"]) : "";
    console.log(
      `NOT CHECKED: Cloudflare answered ${String(response.status)} to ${path}${errors ? `: ${errors}` : ""}`,
    );
    process.exit(1);
  }
  return body["result"];
}

// The first deployment is the one serving now; it may split traffic between versions.
const deploymentsResult = await get("/deployments");
const deployments =
  isRecord(deploymentsResult) && Array.isArray(deploymentsResult["deployments"])
    ? deploymentsResult["deployments"]
    : undefined;
if (deployments === undefined) {
  console.log(
    `NOT CHECKED: Cloudflare returned an unexpected /deployments payload for ${script}`,
  );
  process.exit(1);
}
const firstDeployment = isRecord(deployments[0]) ? deployments[0] : undefined;
const rawVersions =
  firstDeployment && Array.isArray(firstDeployment["versions"])
    ? firstDeployment["versions"]
    : [];
const serving = rawVersions.filter(
  (item): item is { version_id: string; percentage: number } =>
    isRecord(item) &&
    typeof item["version_id"] === "string" &&
    typeof item["percentage"] === "number",
);
if (serving.length === 0) {
  console.log(`NOT LIVE: ${script} has no deployment on Cloudflare`);
  process.exit(1);
}
const served: string[] = [];
for (const { version_id, percentage } of serving) {
  const found = await get(`/versions/${version_id}`);
  const resources =
    isRecord(found) && isRecord(found["resources"])
      ? found["resources"]
      : undefined;
  const bindings =
    resources && Array.isArray(resources["bindings"])
      ? resources["bindings"]
      : [];
  const binding = bindings.find(
    (item): item is Record<string, unknown> =>
      isRecord(item) && item["name"] === "BUILDER_VERSION",
  );
  const marker =
    typeof binding?.["text"] === "string" ? binding["text"] : "none";
  served.push(marker);
  console.log(`serving ${String(percentage)}%: version ${marker}`);
}

let liveCheckFailed = false;
if (served.some((marker) => marker !== version)) {
  console.log(
    `NOT LIVE: Cloudflare serves ${served.join(", ")}, not the saved version ${version}`,
  );
  liveCheckFailed = true;
}

if (url) {
  const result = await fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  }).then(
    (response) => {
      const status = response.status;
      // A page that answers with the wrong media type, as a file uploaded as application/octet-stream
      // does, downloads instead of opening. Only the type before its parameters counts, so
      // text/html;charset=utf-8 passes and text/htmlx does not.
      const mediaType = (response.headers.get("content-type") ?? "")
        .split(";")[0]
        ?.trim()
        .toLowerCase();
      const wrongType =
        status >= 200 && status < 300 && mediaType !== "text/html";
      return {
        ok: status >= 200 && status < 400 && !wrongType,
        detail: wrongType
          ? `${String(status)} as ${mediaType === "" ? "no media type" : mediaType}, not text/html`
          : String(status),
      };
    },
    (error: Error) => ({ ok: false, detail: `nothing (${error.name})` }),
  );
  if (result.ok) {
    console.log(`${url} answers ${result.detail}`);
  } else {
    console.log(`NOT LIVE: ${url} answers ${result.detail}`);
    liveCheckFailed = true;
  }
}

if (liveCheckFailed) {
  process.exit(1);
}
console.log(`LIVE: Cloudflare serves the saved version ${version}`);
