import type { ServerError } from "@corbits-builder/schemas/diagnostics";

const KEPT = 20;
const MESSAGE_CHARS = 2000;
const TENANT_PATH = /^\/api\/tenants\/([^/]+)/;

type Kept = ServerError & { readonly tenantId?: string };

/**
 * The server's last few failures, newest last: requests it answered with a 5xx and errors it threw.
 * The server has no log store, so these live in memory and a restart starts them over.
 */
export class ServerErrors {
  private readonly kept: Kept[] = [];

  constructor(private readonly capacity = KEPT) {}

  /** Keeps one failure, dropping the oldest once full. The workspace is read from the request path. */
  record(error: ServerError): void {
    const tenant =
      error.path === undefined ? undefined : TENANT_PATH.exec(error.path)?.[1];
    this.kept.push({
      ...error,
      message: error.message.slice(0, MESSAGE_CHARS),
      ...(tenant === undefined ? {} : { tenantId: decodeURIComponent(tenant) }),
    });
    if (this.kept.length > this.capacity)
      this.kept.splice(0, this.kept.length - this.capacity);
  }

  /**
   * The failures a workspace may read: on a server shared by many workspaces only its own requests'
   * failures, since another's could name its projects; on a one-person server every failure.
   */
  for(tenantId: string, everything: boolean): ServerError[] {
    return this.kept
      .filter((error) => everything || error.tenantId === tenantId)
      .map(({ tenantId: _tenant, ...error }) => error);
  }
}

/** The running server's failures, which the request handler feeds and the diagnostics routes read. */
export const serverErrors = new ServerErrors();
