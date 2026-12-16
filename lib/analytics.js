const TIME_ZONE = "Asia/Dhaka";

export function lastMonthKeys(count = 6) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
  })
    .format(new Date())
    .split("-")
    .map(Number);

  const year = parts[0];
  const month = parts[1];
  const keys = [];

  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const date = new Date(Date.UTC(year, month - 1 - offset, 1));
    const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
    const label = `${new Intl.DateTimeFormat("en-US", { month: "short" }).format(date)} ${String(date.getUTCFullYear()).slice(2)}`;

    keys.push({ key, label });
  }

  return keys;
}

/**
 * Aggregates a collection into a dense 6-month series (zero-filled).
 * `sumField` switches from counting documents to summing that numeric field.
 */
export async function monthlySeries(
  collection,
  match,
  dateField = "createdAt",
  sumField = null,
  months = 6,
) {
  const keys = lastMonthKeys(months);
  const [year, month] = keys[0].key.split("-").map(Number);
  const since = new Date(Date.UTC(year, month - 1, 1));
  const valueExpression = sumField ? { $sum: `$${sumField}` } : { $sum: 1 };

  const rows = await collection
    .aggregate([
      { $match: { ...match, [dateField]: { $gte: since } } },
      {
        $group: {
          _id: {
            $dateToString: {
              format: "%Y-%m",
              date: `$${dateField}`,
              timezone: TIME_ZONE,
            },
          },
          value: valueExpression,
        },
      },
    ])
    .toArray();

  const byKey = new Map(rows.map((row) => [row._id, row.value]));

  return keys.map(({ key, label }) => ({
    key,
    month: label,
    value: Math.round((byKey.get(key) || 0) * 100) / 100,
  }));
}
