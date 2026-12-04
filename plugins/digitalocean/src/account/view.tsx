/**
 * The person picks a size for the server Builder makes at DigitalOcean, each size with its monthly
 * price, and a region, then signs in and picks the team that pays. Signing in answers the screen
 * with the choice and the sign-in's team. Once a server exists and costs money, the screen only
 * signs them in again, with a warning that disconnecting does not stop the server.
 */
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
  ScreenLead,
  ScreenSettled,
} from "@corbits-builder/plugin-ui/screen-card";
import { SignInForm } from "@corbits-builder/plugin-ui/sign-in-form";
import manifest from "../../package.json";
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
  ...manifest.builder.credentials[CREDENTIAL],
  sends: "bearer",
};

// The team the project's sign-in bills, as the hub stored it from DigitalOcean's answer.
async function signedInTeam(credentials: Credentials) {
  const saved = await credentials.signIn.saved(CREDENTIAL);
  const id = saved?.accountId;
  const name = saved?.account;
  if (id === undefined || id === "") return undefined;
  return name !== undefined && name !== "" ? { id, name } : { id };
}

export function AccountScreen({
  prepared: { data, resources },
  submit,
  submitting,
  answer,
}: Props) {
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
      <ScreenCard title={text.title}>
        <ScreenLead>{text.signedOut}</ScreenLead>
        <SignInForm
          name={CREDENTIAL}
          declaration={declaration}
          credentials={credentials}
          warning={text.warning(data.costs)}
          onSaved={() => void submit({ signedIn: true })}
        />
      </ScreenCard>
    );
  const sizes = data.sizes;
  const chosen = sizes.find((offer) => offer.slug === size) ?? sizes[0]!;
  const place = REGIONS.find((each) => each.slug === region) ?? REGIONS[0];
  const signedIn = async () => {
    setFault(undefined);
    const team = await signedInTeam(credentials).catch((cause: unknown) => {
      if (!(cause instanceof Error)) throw cause;
      return undefined;
    });
    if (team === undefined) {
      setFault(text.noTeam);
      return;
    }
    await submit({
      size: chosen.slug,
      region: place.slug,
      monthly: chosen.monthly,
      team,
    });
  };
  return (
    <ScreenCard title={text.title}>
      {/* What Builder does there and what it costs is what the person reads to decide, so both are
          set as the card's body text. */}
      <ScreenGroup>
        <p>{text.lead}</p>
        <p>{text.bills}</p>
      </ScreenGroup>
      <ScreenGroup>
        <h3 className={styles.heading}>{text.size}</h3>
        <ChoiceRows
          label={text.size}
          options={sizes.map((offer) => ({
            id: offer.slug,
            label: text.sizeLabel(offer),
          }))}
          choice={chosen.slug}
          onChoose={setSize}
          disabled={submitting}
        />
        <ScreenHelp>{text.smallest}</ScreenHelp>
      </ScreenGroup>
      <ScreenGroup>
        <label htmlFor={`${id}-region`} className={styles.heading}>
          {text.region}
        </label>
        {/* Seven cities would wrap as segments, so they take one select at its own width. */}
        <div className={styles.region}>
          <Select
            id={`${id}-region`}
            value={place.slug}
            aria-describedby={`${id}-region-help`}
            disabled={submitting}
            onChange={(event) => setRegion(event.target.value)}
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
