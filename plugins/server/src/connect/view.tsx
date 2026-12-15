import type { SshCredentialDeclaration } from "@corbits-builder/plugin";
import type {
  Credentials,
  ScreenViewProps,
} from "@corbits-builder/plugin-ui/screen";
import {
  ScreenCard,
  ScreenGroup,
  ScreenSettled,
} from "@corbits-builder/plugin-ui/screen-card";
import { ServerKeyForm } from "@corbits-builder/plugin-ui/server-key-form";
import plugin from "../../plugin.ts";
import { text } from "./definition.ts";

type Props = ScreenViewProps<
  Record<string, never>,
  { saved: true },
  Record<string, never>,
  { credentials: Credentials }
>;

const NAME = "server";
const declaration: SshCredentialDeclaration = {
  ...plugin.credentials[NAME],
  sends: "ssh",
};

export function Connect(props: Props) {
  const {
    prepared: { resources },
    answer,
  } = props;
  if (answer !== undefined)
    return <ScreenSettled asked={text.title} answer={text.settled} />;
  return (
    <ScreenCard title={text.title}>
      <ScreenGroup data-slot="connect-server">
        <p>{text.about}</p>
        <p>{text.rebuild}</p>
      </ScreenGroup>
      <ServerKeyForm
        name={NAME}
        declaration={declaration}
        credentials={resources.credentials}
        onSaved={() => void props.submit({ saved: true })}
      />
    </ScreenCard>
  );
}

export default Connect;
