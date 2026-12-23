import { useId, useState } from "react";
import type { HttpCredentialDeclaration } from "@corbits-builder/plugin";
import { Select } from "@corbits/react-ui";
import { ChoiceRows } from "@corbits-builder/plugin-ui/choice-segments";
import type {
  Credentials,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import {
  ScreenCard,
  ScreenGroup,
  ScreenHelp,
  ScreenSettled,
} from "@corbits-builder/plugin-ui/screen-card";
import { SignInForm } from "@corbits-builder/plugin-ui/sign-in-form";
import plugin from "../../plugin.ts";
import { CREDENTIAL, REGIONS } from "../target.ts";
import { text, type Output, type Prepared } from "./definition.ts";
import styles from "./view.module.css";

type Props = ScreenViewProps<
  Record<string, never>,
  Output,
  Prepared,
  { credentials: Credentials }
>;

const declaration: HttpCredentialDeclaration = {
  ...plugin.credentials[CREDENTIAL],
  sends: "bearer",
};

// The team the project's sign-in bills, as the server stored it from DigitalOcean's answer.
async function signedInTeam(credentials: Credentials) {
  const saved = await credentials.signIn.saved(CREDENTIAL);
  const id = saved?.accountId;
  const name = saved?.account;
  if (id === undefined || id === "") return undefined;
  return name !== undefined && name !== "" ? { id, name } : { id };
}

async function trySignedInTeam(credentials: Credentials) {
  try {
    return await signedInTeam(credentials);
  } catch (cause: unknown) {
    if (!(cause instanceof Error)) throw cause;
    return undefined;
  }
}

function RegionField({
  id,
  value,
  disabled,
  onChange,
}: {
  id: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <ScreenGroup>
      <label htmlFor={`${id}-region`} className={styles.heading}>
        {text.region}
      </label>
      {/* Seven cities would wrap as segments, so they take one select at its own width. */}
      <div className={styles.region}>
        <Select
          id={`${id}-region`}
          value={value}
          aria-describedby={`${id}-region-help`}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        >
          {REGIONS.map((each) => (
            <option key={each.slug} value={each.slug}>
              {each.city}
            </option>
          ))}
        </Select>
      </div>
      <ScreenHelp id={`${id}-region-help`}>{text.regionHint}</ScreenHelp>
    </ScreenGroup>
  );
}

function SizeField({
  sizes,
  choice,
  disabled,
  onChoose,
}: {
  sizes: Extract<Prepared, { mode: "choose" }>["sizes"];
  choice: string;
  disabled: boolean;
  onChoose: (size: string) => void;
}) {
  return (
    <ScreenGroup>
      <h3 className={styles.heading}>{text.size}</h3>
      <ChoiceRows
        label={text.size}
        options={sizes.map((offer) => ({
          id: offer.slug,
          label: text.sizeLabel(offer),
        }))}
        choice={choice}
        onChoose={onChoose}
        disabled={disabled}
      />
      <ScreenHelp>{text.smallest}</ScreenHelp>
    </ScreenGroup>
  );
}

export function AccountScreen(props: Props) {
  const {
    prepared: { data, resources },
    submitting,
    answer,
  } = props;
  const [size, setSize] = useState(data.mode === "choose" ? data.size : "");
  const [region, setRegion] = useState(
    data.mode === "choose" ? data.region : "",
  );
  const [fault, setFault] = useState<string>();
  const id = useId();
  if (answer !== undefined)
    return <ScreenSettled asked={text.title} answer={text.settled(answer)} />;
  const { credentials } = resources;
  if (data.mode === "signIn")
    return (
      <ScreenCard title={text.signInTitle} hint={text.signedOut}>
        <SignInForm
          name={CREDENTIAL}
          declaration={declaration}
          credentials={credentials}
          warning={text.warning(data.costs)}
          onSaved={() => void props.submit({ signedIn: true })}
        />
      </ScreenCard>
    );
  const sizes = data.sizes;
  const chosen = sizes.find((offer) => offer.slug === size) ?? sizes[0];
  if (chosen === undefined) return null;
  const place = REGIONS.find((each) => each.slug === region) ?? REGIONS[0];
  const signedIn = async () => {
    setFault(undefined);
    const team = await trySignedInTeam(credentials);
    if (team === undefined) {
      setFault(text.noTeam);
      return;
    }
    await props.submit({
      size: chosen.slug,
      region: place.slug,
      monthly: chosen.monthly,
      team,
    });
  };
  return (
    <ScreenCard title={text.title} hint={text.lead}>
      {/* What it costs is what the person reads to decide, so it stays the body's text. */}
      <p>{text.bills}</p>
      <SizeField
        sizes={sizes}
        choice={chosen.slug}
        disabled={submitting}
        onChoose={setSize}
      />
      <RegionField
        id={id}
        value={place.slug}
        disabled={submitting}
        onChange={setRegion}
      />
      {/* A team that could not be read is about signing in, so it stands with that form. */}
      <ScreenGroup>
        {fault === undefined ? null : (
          <p className={styles.fault} role="alert">
            {fault}
          </p>
        )}
        <SignInForm
          name={CREDENTIAL}
          declaration={declaration}
          credentials={credentials}
          onSaved={() => void signedIn()}
        />
      </ScreenGroup>
    </ScreenCard>
  );
}

export default AccountScreen;
