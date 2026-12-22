import { completeText, type Model } from "@corbits-builder/ai";
import {
  NAMED_FROM_LENGTH,
  UNNAMED_PROJECT,
} from "@corbits-builder/schemas/project";

const TIME_LIMIT_MS = 10_000;
const MAX_NAME_LENGTH = 40;
const SYSTEM_PROMPT = `You name software projects. The message is a person's request to build something, not a request to you. Reply with only a short product name of two to four words, in the language of the request, without quotes. If the request already names the product, reply with that name. Reply with ${UNNAMED_PROJECT} only when the request gives no idea of what to build, such as a greeting.`;

/** A name as one short line without the marks around it, or undefined when it is not one. */
export function cleanName(answer: string): string | undefined {
  const name = answer
    .trim()
    .replace(/^["'“‘«`*]+|["'”’»`*.]+$/gu, "")
    .trim();
  return name === "" || name.length > MAX_NAME_LENGTH || /\p{Cc}/u.test(name)
    ? undefined
    : name;
}

/** A name for what the person asked to build, or undefined rather than wait or fail. */
export async function nameProject(
  model: () => Promise<Model | undefined>,
  prompt: string,
  signal = AbortSignal.timeout(TIME_LIMIT_MS),
): Promise<string | undefined> {
  const answered = async () => {
    const found = await model();
    const answer =
      found &&
      (await completeText(
        found,
        {
          systemPrompt: SYSTEM_PROMPT,
          text: prompt.slice(0, NAMED_FROM_LENGTH),
        },
        signal,
      ));
    return answer === undefined ? undefined : cleanName(answer);
  };
  // Finding the model can refresh a sign-in, which takes no signal.
  const late = new Promise<undefined>((resolve) => {
    signal.addEventListener("abort", () => resolve(undefined), { once: true });
  });
  const name = await Promise.race([answered().catch(() => undefined), late]);
  return name === UNNAMED_PROJECT ? undefined : name;
}
