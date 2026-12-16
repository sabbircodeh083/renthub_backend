import { ObjectId } from "./db.js";

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function asyncHandler(handler) {
  return function wrapped(req, res, next) {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

export function toObjectId(value, label = "id") {
  if (typeof value !== "string" || !ObjectId.isValid(value)) {
    throw new HttpError(400, `Invalid ${label}.`);
  }

  return new ObjectId(value);
}

/** Converts a Mongo document's `_id` into the `_id` + `id` strings the UI expects. */
export function serialize(doc) {
  if (!doc) return doc;

  const { _id, ...rest } = doc;
  const id = _id?.toString();

  return { ...rest, _id: id, id };
}

export function serializeList(docs) {
  return docs.map(serialize);
}

export function todayString() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
  }).format(new Date());
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateString(value) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) return false;

  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function getPagination(query, defaultLimit = 9, maxLimit = 50) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const requested = Number.parseInt(query.limit, 10) || defaultLimit;
  const limit = Math.min(Math.max(1, requested), maxLimit);

  return { page, limit, skip: (page - 1) * limit };
}

export function paginated(items, total, page, limit) {
  return {
    items,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

export function cleanString(value, maxLength = 5000) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

export function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}
