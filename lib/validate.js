import { HttpError, cleanString, isValidDateString, todayString } from "./http.js";

export const EQUIPMENT_CATEGORIES = [
  "Construction Equipment",
  "Photography Equipment",
  "Vehicles & Transportation",
  "Agriculture Equipment",
  "Electronics",
  "Event Equipment",
];

export const RENTAL_TYPES = ["Daily", "Weekly", "Monthly"];

export const EQUIPMENT_CONDITIONS = ["New", "Excellent", "Good", "Fair"];

export const EQUIPMENT_STATUSES = ["pending", "approved", "rejected"];

export const BOOKING_STATUSES = [
  "pending",
  "confirmed",
  "active",
  "completed",
  "cancelled",
];

const DEFAULT_TERMS =
  "By booking this equipment you agree to return it in the same condition and on the agreed end date.";

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function textField(body, key, label, { min = 1, max = 2000, required = true } = {}) {
  const raw = body[key];

  if (raw === undefined || raw === null) {
    if (required) throw new HttpError(400, `${label} is required.`);
    return undefined;
  }

  const value = cleanString(String(raw), max);

  if (required && value.length < min) {
    throw new HttpError(
      400,
      `${label} must be at least ${min} character${min === 1 ? "" : "s"}.`,
    );
  }

  return value;
}

function numberField(
  body,
  key,
  label,
  { integer = false, min = 0, required = true } = {},
) {
  const raw = body[key];

  if (raw === undefined || raw === null || raw === "") {
    if (required) throw new HttpError(400, `${label} is required.`);
    return undefined;
  }

  const value = Number(raw);

  if (!Number.isFinite(value)) {
    throw new HttpError(400, `${label} must be a number.`);
  }

  if (integer && !Number.isInteger(value)) {
    throw new HttpError(400, `${label} must be a whole number.`);
  }

  if (value < min) {
    throw new HttpError(400, `${label} must be at least ${min}.`);
  }

  return value;
}

function enumField(body, key, label, allowed, required = true) {
  const value = textField(body, key, label, { required });

  if (value === undefined) return undefined;

  if (!allowed.includes(value)) {
    throw new HttpError(400, `${label} must be one of: ${allowed.join(", ")}.`);
  }

  return value;
}

export function validateEquipmentPayload(body, { partial = false } = {}) {
  const values = {};
  const has = (key) => body[key] !== undefined && body[key] !== null;

  if (!partial || has("name")) {
    values.name = textField(body, "name", "Equipment name", { min: 3, max: 120 });
  }

  if (!partial || has("description")) {
    values.description = textField(body, "description", "Description", {
      min: 10,
      max: 5000,
    });
  }

  if (!partial || has("category")) {
    values.category = enumField(
      body,
      "category",
      "Category",
      EQUIPMENT_CATEGORIES,
    );
  }

  if (!partial || has("location")) {
    values.location = textField(body, "location", "Location", {
      min: 2,
      max: 160,
    });
  }

  if (!partial || has("rentalPrice")) {
    values.rentalPrice = numberField(body, "rentalPrice", "Rental price", {
      min: 0.01,
    });
  }

  if (!partial || has("rentalType")) {
    values.rentalType = enumField(
      body,
      "rentalType",
      "Rental type",
      RENTAL_TYPES,
    );
  }

  if (!partial || has("availableQuantity")) {
    values.availableQuantity = numberField(
      body,
      "availableQuantity",
      "Available quantity",
      { integer: true, min: 1 },
    );
  }

  if (!partial || has("condition")) {
    values.condition = enumField(
      body,
      "condition",
      "Equipment condition",
      EQUIPMENT_CONDITIONS,
    );
  }

  if (!partial || has("brand")) {
    values.brand = textField(body, "brand", "Brand", {
      required: false,
      max: 80,
    }) || "";
  }

  if (!partial || has("model")) {
    values.model = textField(body, "model", "Model", {
      required: false,
      max: 80,
    }) || "";
  }

  if (!partial || has("imageUrl")) {
    values.imageUrl = textField(body, "imageUrl", "Equipment image", {
      min: 8,
      max: 600,
    });

    if (!isHttpUrl(values.imageUrl)) {
      throw new HttpError(
        400,
        "Equipment image must be a valid http:// or https:// URL.",
      );
    }
  }

  if (!partial || has("terms")) {
    values.terms =
      textField(body, "terms", "Rental terms and conditions", {
        required: false,
        max: 3000,
      }) || DEFAULT_TERMS;
  }

  if (Object.keys(values).length === 0) {
    throw new HttpError(400, "No equipment fields to update.");
  }

  return values;
}

export function validateBookingPayload(body) {
  const equipmentId = cleanString(String(body.equipmentId ?? ""));
  const startDate = cleanString(String(body.startDate ?? ""));
  const endDate = cleanString(String(body.endDate ?? ""));

  if (!equipmentId) throw new HttpError(400, "Equipment id is required.");

  if (!isValidDateString(startDate)) {
    throw new HttpError(400, "Select a valid rental start date.");
  }

  if (!isValidDateString(endDate)) {
    throw new HttpError(400, "Select a valid rental end date.");
  }

  const today = todayString();

  if (startDate < today) {
    throw new HttpError(400, "Rental start date cannot be in the past.");
  }

  if (endDate < startDate) {
    throw new HttpError(400, "Rental end date must be on or after the start date.");
  }

  const quantity = numberField(body, "quantity", "Required quantity", {
    integer: true,
    min: 1,
  });

  const contactNumber = textField(body, "contactNumber", "Contact number", {
    min: 6,
    max: 30,
  });

  const deliveryAddress = textField(body, "deliveryAddress", "Delivery address", {
    min: 5,
    max: 300,
  });

  const notes = textField(body, "notes", "Additional notes", {
    required: false,
    max: 1000,
  });

  return {
    equipmentId,
    startDate,
    endDate,
    quantity,
    contactNumber,
    deliveryAddress,
    notes: notes || "",
  };
}

export function validateProfilePayload(body) {
  const values = {};

  if (body.name !== undefined) {
    values.name = textField(body, "name", "Name", { min: 2, max: 100 });
  }

  if (body.phone !== undefined) {
    values.phone = textField(body, "phone", "Phone number", {
      required: false,
      max: 30,
    }) || "";
  }

  if (body.address !== undefined) {
    values.address = textField(body, "address", "Address", {
      required: false,
      max: 300,
    }) || "";
  }

  if (body.image !== undefined) {
    const image = cleanString(String(body.image ?? ""), 600);

    if (image && !isHttpUrl(image)) {
      throw new HttpError(400, "Profile image must be a valid http:// or https:// URL.");
    }

    values.image = image || null;
  }

  if (Object.keys(values).length === 0) {
    throw new HttpError(400, "No profile fields to update.");
  }

  return values;
}
