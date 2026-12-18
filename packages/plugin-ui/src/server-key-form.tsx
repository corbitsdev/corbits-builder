import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Check, Copy } from "lucide-react";
import { Button, Input, Textarea, useCopy } from "@corbits/react-ui";
import type { SshCredentialDeclaration } from "@corbits-builder/plugin";
import type { ServerKeyIssue } from "@corbits-builder/schemas/settings";
import type { Credentials } from "./screen.ts";
import { readServerAddress } from "./server-key.ts";
import form from "./form.module.css";
import { text as kit } from "./text.ts";
import styles from "./server-key-form.module.css";

const text = kit.serverKeyForm;

export type ServerKeyFormProps = {
  /** The credential's name as its plugin declares it. */
  name: string;
  declaration: SshCredentialDeclaration;
  /** The host's supply, which saves the key in the project. */
  credentials: Credentials;
  onSaved: () => void;
};

/** A server the project is connected to: its address as the person sees it, and the public key. */
export type ConnectedServer = { address: string; publicKey: string };

/** The public key, with a way to copy it. */
function PublicKey({
  id,
  value,
  hint,
  more,
  onFault,
}: {
  id: string;
  value: string | undefined;
  hint: string;
  /** A second note under the key, after how to use it. */
  more?: string;
  onFault: (fault: string) => void;
}) {
  const { copied, copy: copyText } = useCopy();
  const copy = async () => {
    if (value === undefined) return;
    const ok = await copyText(value);
    if (!ok) onFault(text.copyFailed);
  };
  return (
    <div className={form.group}>
      {/* Copy stands beside the key's name, so the key has no button stacked under it. */}
      <div className={styles.keyHead}>
        <label htmlFor={`${id}-public`} className={styles.label}>
          {text.publicKey}
        </label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={value === undefined}
          onClick={() => void copy()}
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copied ? text.copied : text.copy}
        </Button>
      </div>
      <Textarea
        id={`${id}-public`}
        className={styles.publicKey}
        readOnly
        rows={3}
        spellCheck={false}
        aria-describedby={`${id}-public-hint`}
        value={value ?? text.making}
        onFocus={(event) => event.target.select()}
      />
      <p id={`${id}-public-hint`} className={form.hint}>
        {hint}
      </p>
      {more === undefined ? null : <p className={form.hint}>{more}</p>}
    </div>
  );
}

/** What the form shows: reading the saved server, the server the project has a key for, or the key
 * and the address of a server to connect. */
export type ServerKeyStage =
  | { step: "reading" }
  | {
      step: "saved";
      saved: ConnectedServer;
      onUse: () => void;
      onAnother: () => void;
    }
  | {
      step: "new";
      /** Undefined while the server makes the key. */
      publicKey: string | undefined;
      address: string;
      onAddress: (address: string) => void;
      onConnect: () => void;
      onNewKey: () => void;
      saving: boolean;
    };

export type ServerKeyFormViewProps = {
  /** What the key is for, as its plugin declares it: the form's name. */
  about: string;
  stage: ServerKeyStage;
  fault: string | undefined;
  onFault: (fault: string) => void;
};

function SavedServerView({
  id,
  about,
  stage,
  faultLine,
  onFault,
}: {
  id: string;
  about: string;
  stage: Extract<ServerKeyStage, { step: "saved" }>;
  faultLine: ReactNode;
  onFault: (fault: string) => void;
}) {
  return (
    <section
      className={form.form}
      data-slot="server-key-form"
      aria-label={about}
    >
      <div className={form.group}>
        <p className={styles.label}>{text.savedServer}</p>
        <p className={styles.server}>{stage.saved.address}</p>
      </div>
      <PublicKey
        id={id}
        value={stage.saved.publicKey}
        hint={text.onServer}
        onFault={onFault}
      />
      <div className={form.group}>
        {faultLine}
        <div className={form.actions}>
          <Button size="sm" type="button" onClick={stage.onUse}>
            {text.useSaved}
          </Button>
          <Button
            size="sm"
            type="button"
            variant="outline"
            onClick={stage.onAnother}
          >
            {text.another}
          </Button>
        </div>
      </div>
    </section>
  );
}

function NewServerForm({
  id,
  about,
  stage,
  faultLine,
  onFault,
}: {
  id: string;
  about: string;
  stage: Extract<ServerKeyStage, { step: "new" }>;
  faultLine: ReactNode;
  onFault: (fault: string) => void;
}) {
  return (
    <form
      className={form.form}
      data-slot="server-key-form"
      aria-busy={stage.saving}
      aria-label={about}
      noValidate
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        stage.onConnect();
      }}
    >
      <fieldset className={form.fields} disabled={stage.saving}>
        <PublicKey
          id={id}
          value={stage.publicKey}
          hint={text.publicKeyHint}
          more={text.keyKept}
          onFault={onFault}
        />
        <div className={form.group}>
          <label htmlFor={`${id}-address`} className={styles.label}>
            {text.address}
          </label>
          <Input
            id={`${id}-address`}
            value={stage.address}
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            aria-describedby={`${id}-address-hint`}
            onChange={(event) => stage.onAddress(event.target.value)}
          />
          <p id={`${id}-address-hint`} className={form.hint}>
            {text.addressHint}
          </p>
        </div>
      </fieldset>
      {/* A fault stands with the buttons it is about, directly above them. */}
      <div className={form.group}>
        {faultLine}
        <div className={form.actions}>
          {/* The button stays enabled while saving, to keep its color; the fieldset stops input. */}
          <Button
            size="sm"
            type="submit"
            disabled={
              stage.publicKey === undefined || stage.address.trim() === ""
            }
          >
            {stage.saving ? text.saving : text.save}
          </Button>
          <Button
            size="sm"
            type="button"
            variant="outline"
            disabled={stage.saving}
            onClick={stage.onNewKey}
          >
            {text.newKey}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** How the form looks in each stage, drawn from its props alone. */
export function ServerKeyFormView({
  about,
  stage,
  fault,
  onFault,
}: ServerKeyFormViewProps) {
  const id = useId();
  const faultLine =
    fault === undefined ? null : (
      <p className={form.fault} role="alert">
        {fault}
      </p>
    );
  if (stage.step === "reading")
    return (
      <div className={form.group} data-slot="server-key-form">
        <p className={form.hint} role="status">
          {text.reading}
        </p>
        {faultLine}
      </div>
    );
  if (stage.step === "saved")
    return (
      <SavedServerView
        id={id}
        about={about}
        stage={stage}
        faultLine={faultLine}
        onFault={onFault}
      />
    );
  return (
    <NewServerForm
      id={id}
      about={about}
      stage={stage}
      faultLine={faultLine}
      onFault={onFault}
    />
  );
}

function useHeldServerKey(name: string, serverKey: Credentials["serverKey"]) {
  const [saved, setSaved] = useState<ConnectedServer | null>();
  const [publicKey, setPublicKey] = useState<string>();
  const [fault, setFault] = useState<string>();
  const current = useRef(true);
  useEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
    };
  }, []);

  const issue = useCallback(
    async (
      ask: ServerKeyIssue,
      isCancelled: () => boolean = () => !current.current,
    ) => {
      setPublicKey(undefined);
      setFault(undefined);
      try {
        const issued = await serverKey.issue(name, ask);
        if (isCancelled()) return;
        setSaved(null);
        setPublicKey(issued.publicKey);
      } catch (cause: unknown) {
        if (!(cause instanceof Error)) throw cause;
        if (!isCancelled()) setFault(text.keyFailed);
      }
    },
    [serverKey, name],
  );

  // Opens on the connected server. Otherwise it shows the key to connect one with, and asks for a
  // new key only when none is waiting.
  useEffect(() => {
    let cancelled = false;
    const isCancelled = () => cancelled;
    const load = async () => {
      try {
        const held = await serverKey.held(name);
        if (cancelled) return;
        if (held?.state === "bound")
          setSaved({ address: held.address!, publicKey: held.publicKey });
        else if (held?.state === "issued") {
          setSaved(null);
          setPublicKey(held.publicKey);
        } else {
          setSaved(null);
          void issue({}, isCancelled);
        }
      } catch (cause: unknown) {
        if (!(cause instanceof Error)) throw cause;
        if (cancelled) return;
        // If the read fails, the form can only offer to connect a new server.
        setSaved(null);
        void issue({}, isCancelled);
        setFault(text.readFailed);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [serverKey, name, issue]);

  return { saved, publicKey, fault, setFault, current, issue };
}

export function ServerKeyForm({
  name,
  declaration,
  credentials,
  onSaved,
}: ServerKeyFormProps) {
  const { serverKey } = credentials;
  const { saved, publicKey, fault, setFault, current, issue } =
    useHeldServerKey(name, serverKey);
  const [address, setAddress] = useState("");
  const [saving, setSaving] = useState(false);

  const connect = async () => {
    if (saving || publicKey === undefined) return;
    const server = readServerAddress(address);
    if (server === undefined) {
      setFault(text.refused("invalid_address"));
      return;
    }
    setSaving(true);
    setFault(undefined);
    try {
      await serverKey.connect(name, server);
      onSaved();
    } catch (cause) {
      if (!(cause instanceof Error)) throw cause;
      if (current.current) setFault(text.refused(cause.message));
    } finally {
      if (current.current) setSaving(false);
    }
  };

  const stage: ServerKeyStage =
    saved === undefined
      ? { step: "reading" }
      : saved !== null
        ? {
            step: "saved",
            saved,
            onUse: onSaved,
            onAnother: () => void issue({}),
          }
        : {
            step: "new",
            publicKey,
            address,
            onAddress: setAddress,
            onConnect: () => void connect(),
            onNewKey: () => void issue({ fresh: true }),
            saving,
          };
  return (
    <ServerKeyFormView
      about={declaration.about}
      stage={stage}
      fault={fault}
      onFault={setFault}
    />
  );
}
