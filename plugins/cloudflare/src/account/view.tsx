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
import plugin from "../../plugin.ts";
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
  ...plugin.credentials[CREDENTIAL],
  sends: "bearer",
};

function TakeDownCard({
  data,
  tokenForm,
}: {
  data: Extract<Prepared, { mode: "takeDown" }>;
  tokenForm: ReactNode;
}) {
  const help =
    data.unkept === undefined
      ? undefined
      : data.unkept.passed
        ? text.takeDown.passedHelp(data.unkept.until)
        : text.takeDown.pendingHelp(data.unkept.until);
  const body =
    data.unkept === undefined
      ? text.takeDown.about
      : data.unkept.passed
        ? text.takeDown.passed
        : text.takeDown.pending;
  return (
    <ScreenCard title={text.takeDown.title}>
      <ScreenLead help={help}>{body}</ScreenLead>
      {tokenForm}
    </ScreenCard>
  );
}

function TemporaryConsent({
  id,
  accepted,
  onAcceptedChange,
}: {
  id: string;
  accepted: boolean;
  onAcceptedChange: (accepted: boolean) => void;
}) {
  return (
    <>
      <ScreenLead help={text.temporary.help}>{text.temporary.about}</ScreenLead>
      <div className={styles.consent}>
        <Checkbox
          id={id}
          checked={accepted}
          onCheckedChange={(checked) => onAcceptedChange(checked === true)}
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
}

function TemporaryAction({
  disabled,
  onSubmit,
}: {
  disabled: boolean;
  onSubmit: () => void;
}) {
  return (
    <ScreenActions>
      <Button type="button" size="sm" disabled={disabled} onClick={onSubmit}>
        {text.temporary.go}
      </Button>
    </ScreenActions>
  );
}

export function AccountScreen(props: Props) {
  const {
    prepared: { data, resources },
    submitting,
    answer,
  } = props;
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
  const tokenForm = (
    <CredentialForm
      name={CREDENTIAL}
      declaration={declaration}
      credentials={resources.credentials}
      label={text.own.label}
      help={text.own.help}
      onSaved={() =>
        void props.submit(
          takingDown
            ? { account: "own", saved: true, takeDown: true }
            : { account: "own", saved: true },
        )
      }
    />
  );
  if (takingDown) return <TakeDownCard data={data} tokenForm={tokenForm} />;
  return (
    <ScreenCard
      title={text.title}
      // The body can scroll past the card's height; this action stays visible below it.
      actions={
        way === "temporary" ? (
          <TemporaryAction
            disabled={!accepted || submitting}
            onSubmit={() =>
              void props.submit({ account: "temporary", accepted: true })
            }
          />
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
      {way === "temporary" ? (
        <TemporaryConsent
          id={id}
          accepted={accepted}
          onAcceptedChange={setAccepted}
        />
      ) : (
        tokenForm
      )}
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
