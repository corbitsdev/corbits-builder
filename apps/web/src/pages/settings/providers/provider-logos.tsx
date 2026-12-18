import { Cpu, Plug, Server, Terminal } from "lucide-react";
import styles from "./provider-logos.module.css";

const OPENAI =
  "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z";

const XAI =
  "M6.469 8.776L16.512 23h-4.464L2.005 8.776H6.47zm-.004 7.9l2.233 3.164L6.467 23H2l4.465-6.324zM22 2.582V23h-3.659V7.764L22 2.582zM22 1l-9.952 14.095-2.233-3.163L17.533 1H22z";

const OPENROUTER =
  "M2 11h5.2c1.2 0 2.3-.6 3-1.6l2.3-3.4c.7-1 1.8-1.6 3-1.6H17V2l5 3.5L17 9V6.6h-1.5c-.5 0-1 .3-1.3.7l-2.3 3.4c-.3.5-.8.9-1.3 1.3.5.4 1 .8 1.3 1.3l2.3 3.4c.3.4.8.7 1.3.7H17V15l5 3.5-5 3.5v-2.4h-1.5c-1.2 0-2.3-.6-3-1.6l-2.3-3.4c-.7-1-1.8-1.6-3-1.6H2v-2z";

const HUGGINGFACE =
  "M12 2.5A9.5 9.5 0 1 1 12 21.5A9.5 9.5 0 1 1 12 2.5ZM8.8 8.5A1.3 1.3 0 1 0 8.8 11.1A1.3 1.3 0 1 0 8.8 8.5ZM15.2 8.5A1.3 1.3 0 1 0 15.2 11.1A1.3 1.3 0 1 0 15.2 8.5ZM7.8 13.5C8.5 16.1 10.1 17.5 12 17.5C13.9 17.5 15.5 16.1 16.2 13.5H14.4C13.9 15 13 15.8 12 15.8C11 15.8 10.1 15 9.6 13.5ZM4.6 15.6A2.2 2.2 0 1 1 6.8 19.6A2.2 2.2 0 1 1 4.6 15.6ZM19.4 15.6A2.2 2.2 0 1 1 17.2 19.6A2.2 2.2 0 1 1 19.4 15.6Z";

const FIREWORKS =
  "M12 1.5l1.6 6.8 5.2-4.6-3.1 6.2 6.8 2.1-6.8 2.1 3.1 6.2-5.2-4.6L12 22.5l-1.6-6.8-5.2 4.6 3.1-6.2-6.8-2.1 6.8-2.1-3.1-6.2 5.2 4.6L12 1.5z";

const OPENCODE_GO =
  "M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm1 2v14h14V5H5zm4.5 3l6.5 4-6.5 4V8z";

const OPENCODE_ZEN =
  "M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm1 2v14h14V5H5zm7 3.2a3.8 3.8 0 1 1 0 7.6 3.8 3.8 0 0 1 0-7.6z";

const MARKS: Readonly<Record<string, string>> = {
  openai: OPENAI,
  chatgpt: OPENAI,
  // A custom endpoint's API type, shown with the mark of the API it speaks.
  "openai-compatible": OPENAI,
  "openai-responses": OPENAI,
  anthropic:
    "M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z",
  google:
    "M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z",
  xai: XAI,
  "xai-api": XAI,
  openrouter: OPENROUTER,
  "preset-openrouter": OPENROUTER,
  huggingface: HUGGINGFACE,
  "preset-huggingface": HUGGINGFACE,
  fireworks: FIREWORKS,
  "preset-fireworks": FIREWORKS,
  "opencode-go": OPENCODE_GO,
  "preset-opencode-go": OPENCODE_GO,
  "opencode-zen": OPENCODE_ZEN,
  "preset-opencode-zen": OPENCODE_ZEN,
};

const GATEWAY_ICONS: Readonly<Record<string, typeof Plug>> = {
  "preset-deepseek": Cpu,
  "preset-nebius": Server,
  "preset-ollama": Terminal,
};

export function ProviderLogo({ providerId }: { providerId: string }) {
  const mark = MARKS[providerId];
  if (!mark) {
    const Icon = GATEWAY_ICONS[providerId] ?? Plug;
    return <Icon data-slot="provider-logo" aria-hidden />;
  }
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      data-slot="provider-logo"
      aria-hidden
    >
      <path d={mark} />
    </svg>
  );
}

/** A provider's mark in its square beside its name, with no frame around it. */
export function ProviderMark({ providerId }: { providerId: string }) {
  return (
    <span className={styles.mark} aria-hidden="true">
      <ProviderLogo providerId={providerId} />
    </span>
  );
}
