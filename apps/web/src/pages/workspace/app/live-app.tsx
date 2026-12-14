import { useLiveApp } from "./live-app.model.ts";
import { LiveAppView } from "./live-app.view.tsx";

export function LiveApp({ projectId }: { projectId: string }) {
  return <LiveAppView {...useLiveApp(projectId)} />;
}
