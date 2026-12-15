import { ERROR_CODES, AppError, paginationSchema, parseInput } from "@coldfire/core";

// Read limit and cursor from the query string for list routes.
export function parseListParams(request) {
  const sp = new URL(request.url).searchParams;
  const input = {};
  if (sp.get("limit") !== null) input.limit = sp.get("limit");
  if (sp.get("cursor")) input.cursor = sp.get("cursor");
  const { data, fields } = parseInput(paginationSchema, input);
  if (fields) {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Check the list parameters.", { fields });
  }
  return data;
}
