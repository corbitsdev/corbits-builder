import {
  useCollaborators,
  type CollaboratorsProps,
} from "./collaborators.model.ts";
import { CollaboratorsView } from "./collaborators.view.tsx";

export function Collaborators(props: CollaboratorsProps) {
  return <CollaboratorsView {...useCollaborators(props)} />;
}
