import { Router } from "express";
import { getCollections } from "../lib/db.js";
import {
  asyncHandler,
  escapeRegex,
  HttpError,
  paginated,
  getPagination,
  serialize,
  serializeList,
  toObjectId,
} from "../lib/http.js";
import { verifyToken } from "../middleware/auth.js";

const router = Router();

const SORT_OPTIONS = {
  price_asc: { rentalPrice: 1, createdAt: -1 },
  price_desc: { rentalPrice: -1, createdAt: -1 },
  newest: { createdAt: -1 },
};

// GET /equipment — approved equipment with server-side search, filters and sort.
router.get(
  "/equipment",
  asyncHandler(async (req, res) => {
    const { equipment } = await getCollections();
    const { page, limit, skip } = getPagination(req.query, 9);
    const filter = { status: "approved" };

    const search = String(req.query.search ?? "").trim().slice(0, 120);
    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      filter.$or = [
        { name: pattern },
        { location: pattern },
        { category: pattern },
        { brand: pattern },
      ];
    }

    const category = String(req.query.category ?? "").trim();
    if (category && category !== "all") {
      filter.category = category;
    }

    const rentalType = String(req.query.rentalType ?? "").trim();
    if (rentalType && rentalType !== "all") {
      filter.rentalType = rentalType;
    }

    const minPrice = Number(req.query.minPrice);
    const maxPrice = Number(req.query.maxPrice);
    const hasMin = Number.isFinite(minPrice) && String(req.query.minPrice ?? "") !== "";
    const hasMax = Number.isFinite(maxPrice) && String(req.query.maxPrice ?? "") !== "";

    if (hasMin || hasMax) {
      filter.rentalPrice = {};
      if (hasMin) filter.rentalPrice.$gte = Math.max(0, minPrice);
      if (hasMax) filter.rentalPrice.$lte = Math.max(0, maxPrice);
    }

    if (req.query.availability === "available") {
      filter.availableQuantity = { $gt: 0 };
    } else if (req.query.availability === "unavailable") {
      filter.availableQuantity = { $lte: 0 };
    }

    const sortKey = String(req.query.sort ?? "newest");
    const sort = SORT_OPTIONS[sortKey] || SORT_OPTIONS.newest;

    const [items, total] = await Promise.all([
      equipment.find(filter).sort(sort).skip(skip).limit(limit).toArray(),
      equipment.countDocuments(filter),
    ]);

    res.status(200).json(paginated(serializeList(items), total, page, limit));
  }),
);

// GET /equipment/featured — 6 newest approved items for the home page.
router.get(
  "/equipment/featured",
  asyncHandler(async (req, res) => {
    const { equipment } = await getCollections();
    const limit = Math.min(Math.max(Number(req.query.limit) || 6, 1), 12);

    const items = await equipment
      .find({ status: "approved" })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();

    res.status(200).json(serializeList(items));
  }),
);

// GET /equipment/:id — private details for signed-in users. Unapproved items
// are only visible to their owner/admin.
router.get(
  "/equipment/:id",
  verifyToken,
  asyncHandler(async (req, res) => {
    const { equipment } = await getCollections();
    const id = toObjectId(req.params.id, "equipment id");
    const item = await equipment.findOne({ _id: id });

    if (!item) {
      throw new HttpError(404, "Equipment not found.");
    }

    if (item.status !== "approved") {
      const isOwner = req.dbUser && item.ownerId === req.user?.id;
      const isAdmin = req.role === "admin";

      if (!isOwner && !isAdmin) {
        throw new HttpError(404, "Equipment not found.");
      }
    }

    res.status(200).json(serialize(item));
  }),
);

export default router;
