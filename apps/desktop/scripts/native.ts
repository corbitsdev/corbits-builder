import { fileURLToPath } from "node:url";
import { include_dir } from "node-api-headers";

if (process.platform === "darwin") {
  const { exitCode } = Bun.spawnSync(
    [
      "xcrun",
      "clang",
      "-fobjc-arc",
      "-bundle",
      // Electron has Node's functions, so they are found when the app loads this.
      "-undefined",
      "dynamic_lookup",
      "-framework",
      "Foundation",
      "-framework",
      "UserNotifications",
      "-I",
      include_dir,
      "-o",
      "dist/notification-permission.node",
      "src/notifications/permission.m",
    ],
    {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      stdout: "inherit",
      stderr: "inherit",
    },
  );
  if (exitCode !== 0) throw new Error("The native code did not build.");
}
