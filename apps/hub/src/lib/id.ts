/**
 * A new row id, `<prefix>_<32 hex>`. It fits Core's id alphabet and a run label's value, so the
 * same id can name a tenant, a project and the labels of their runs.
 */
export const newId = (prefix: string): string =>
  `${prefix}_${crypto.randomUUID().replaceAll("-", "")}`;
