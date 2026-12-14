import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import type { AccessEnv } from "./access/index.ts";
import type { ProductConfig } from "./config/index.ts";
import { security } from "./http/route-parts.ts";

export function createProductRoutes(config: ProductConfig) {
  const product = new Hono<AccessEnv>();
  product.get(
    "/hello",
    describeRoute({
      tags: ["Product"],
      operationId: "productHello",
      security,
      parameters: [
        {
          name: "tenantId",
          in: "path",
          required: true,
          schema: { type: "string" },
        },
      ],
      responses: {
        200: {
          description: "Authenticated greeting",
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: [
                  "productName",
                  "message",
                  "configuredNaming",
                  "membershipId",
                  "tenantId",
                  "authenticated",
                ],
                properties: {
                  productName: { type: "string" },
                  message: { type: "string" },
                  configuredNaming: { type: "boolean" },
                  membershipId: { type: "string" },
                  tenantId: { type: "string" },
                  authenticated: { type: "boolean", const: true },
                },
              },
            },
          },
        },
        401: { description: "Authentication required" },
        403: { description: "Active membership required" },
        404: { description: "Tenant not found" },
      },
    }),
    (c) =>
      c.json({
        productName: config.naming.productName,
        message: config.wording.hello,
        configuredNaming: config.features.configuredNaming,
        membershipId: c.get("membership").id,
        tenantId: c.get("tenant").id,
        authenticated: true,
      }),
  );
  return product;
}
