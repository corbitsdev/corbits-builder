import { createServer } from "node:http";

export type LoopbackCallback = {
  port: number;
  waitForCode: (signal: AbortSignal) => Promise<string>;
  close: () => void;
};

/** Its message is always one of ours, so a log may show it. */
export class CallbackError extends Error {
  override readonly name = "CallbackError";
}

/** Waits on this machine for the one browser callback that carries `state`. */
export async function startLoopbackCallback(expected: {
  port: number;
  path: string;
  state: string;
  label: string;
}): Promise<LoopbackCallback> {
  const outcome = Promise.withResolvers<string>();
  // A callback can fail before anyone waits for it, which must not count as an unhandled rejection.
  void Promise.allSettled([outcome.promise]);

  const server = createServer((request, response) => {
    const answer = (status: number, text: string) => {
      // The callback address carries the code, so it stays out of caches and the next page's referrer.
      response.writeHead(status, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        connection: "close",
      });
      response.end(
        `<!doctype html><meta charset=utf-8><title>Sign-in</title><p>${text}`,
      );
    };
    const url = URL.parse(request.url ?? "", "http://127.0.0.1");
    if (url?.pathname !== expected.path) {
      answer(404, "Not found.");
      return;
    }
    const query = url.searchParams;
    // Anything on this machine can call this port, so a wrong state never ends the wait.
    if (query.get("state") !== expected.state) {
      answer(400, "The sign-in failed (state_mismatch).");
      return;
    }
    const code = query.get("code");
    if (query.has("error") || !code) {
      const failure = query.has("error") ? "provider_error" : "no_code";
      answer(400, `The sign-in failed (${failure}).`);
      outcome.reject(new CallbackError(failure));
      return;
    }
    answer(200, `Signed in to ${expected.label}. You can close this tab.`);
    outcome.resolve(code);
  });

  await new Promise<void>((resolve, reject) => {
    server.on("error", reject);
    server.listen(expected.port, "127.0.0.1", resolve);
  });
  const bound = server.address();
  if (bound === null || typeof bound === "string")
    throw new Error("The sign-in callback has no port.");

  return {
    port: bound.port,
    waitForCode: (signal) => {
      const abort = () => outcome.reject(signal.reason);
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort);
      return outcome.promise;
    },
    close: () => {
      outcome.reject(new CallbackError("closed"));
      server.close();
    },
  };
}
