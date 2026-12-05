/**
 * Offers two ways to publish to Cloudflare, chosen at the top of the card: a temporary account once
 * the person accepts Cloudflare's terms, or their own through a token they save. Only the chosen
 * way shows. The temporary account is chosen first, unless the app is in a temporary account
 * Builder made that the person can still keep. Then changes go out by keeping it and adding their
 * token, so their own account is chosen first. Publishing without an account is the card's action,
 * so it never scrolls out of reach; saving a token answers from the token form. Once the person
 * agreed to take the app down, the screen asks only for a token for the account the app is in.
 */
import { useId, useState, type ReactNode } from "react";
import { Button, Checkbox } from "@corbits/react-ui";
import type { HttpCredentialDeclaration } from "@corbits-builder/plugin";
import { ChoiceRows } from "@corbits-builder/plugin-ui/choice-segments";
import { CredentialForm } from "@corbits-builder/plugin-ui/credential-form";
import type {
  Credentials,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import { ScreenActions } from "@corbits-builder/plugin-ui/screen-actions";
import {
  ScreenCard,
  ScreenLead,
  ScreenSettled,
} from "@corbits-builder/plugin-ui/screen-card";
import manifest from "../../package.json";
import { CREDENTIAL } from "../target.ts";
import { text, type Output, type Prepared } from "./definition.ts";
import styles from "./view.module.css";

type Props = ScreenViewProps<
  Record<string, never>,
  typeof Output.infer,
  Prepared,
  { credentials: Credentials }
>;

type Way = "temporary" | "own";

const WAYS: readonly { id: Way; label: string }[] = [
  { id: "temporary", label: text.ways.temporary },
  { id: "own", label: text.ways.own },
];

const declaration: HttpCredentialDeclaration = {
  ...manifest.builder.credentials[CREDENTIAL],
  sends: "bearer",
};

export function AccountScreen({
  prepared: { data, resources },
  submit,
  submitting,
  answer,
}: Props) {
  const id = useId();
  const [accepted, setAccepted] = useState(false);
  const [way, setWay] = useState<Way>(
    data.mode === "publish" && data.temporary === "keepable"
      ? "own"
      : "temporary",
  );
  if (answer !== undefined)
    return (
      <ScreenSettled
        asked={
          answer.account === "own" && answer.takeDown === true
            ? text.takeDown.title
            : text.title
        }
        answer={text.settled[answer.account]}
      />
    );
  const takingDown = data.mode === "takeDown";
  const title = takingDown ? text.takeDown.title : text.title;
  const tokenForm = (
    <CredentialForm
      name={CREDENTIAL}
      declaration={declaration}
      credentials={resources.credentials}
      label={text.own.label}
      help={text.own.help}
      onSaved={() =>
        void submit(
          takingDown
            ? { account: "own", saved: true, takeDown: true }
            : { account: "own", saved: true },
        )
      }
    />
  );
  if (takingDown)
    return (
      <ScreenCard title={title}>
        <ScreenLead
          help={
            data.unkept === undefined
              ? undefined
              : data.unkept.passed
                ? text.takeDown.passedHelp(data.unkept.until)
                : text.takeDown.pendingHelp(data.unkept.until)
          }
        >
          {data.unkept === undefined
            ? text.takeDown.about
            : data.unkept.passed
              ? text.takeDown.passed
              : text.takeDown.pending}
        </ScreenLead>
        {tokenForm}
      </ScreenCard>
    );
  const temporary = (
    <>
      <ScreenLead help={text.temporary.help}>{text.temporary.about}</ScreenLead>
      <div className={styles.consent}>
        <Checkbox
          id={id}
          checked={accepted}
          onCheckedChange={(checked) => setAccepted(checked === true)}
        />
        <label htmlFor={id} className={styles.label}>
          {text.temporary.acceptBefore}
          <Document href={text.terms.href}>{text.temporary.terms}</Document>
          {text.temporary.and}
          <Document href={text.privacy.href}>{text.temporary.privacy}</Document>
        </label>
      </div>
    </>
  );
  return (
    <ScreenCard
      title={title}
      // The body can scroll past the card's height; this action stays visible below it.
      actions={
        way === "temporary" ? (
          <ScreenActions>
            <Button
              type="button"
              size="sm"
              disabled={!accepted || submitting}
              onClick={() =>
                void submit({ account: "temporary", accepted: true })
              }
            >
              {text.temporary.go}
            </Button>
          </ScreenActions>
        ) : undefined
      }
    >
      {data.temporary === "none" ? null : (
        <ScreenLead help={text.alreadyHelp[data.temporary]}>
          {text.already[data.temporary]}
        </ScreenLead>
      )}
      {/* Rows, so both ways stay in sight: side by side they do not fit a phone. */}
      <ChoiceRows
        label={text.ways.label}
        options={WAYS}
        choice={way}
        onChoose={(picked) => setWay(picked === "own" ? "own" : "temporary")}
      />
      {way === "temporary" ? temporary : tokenForm}
    </ScreenCard>
  );
}

function Document({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      className={styles.link}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  );
}

export default AccountScreen;
