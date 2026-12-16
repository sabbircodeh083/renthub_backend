import { Router } from "express";
import { getCollections } from "../lib/db.js";
import {
  asyncHandler,
  escapeRegex,
  getPagination,
  HttpError,
  paginated,
  serialize,
  serializeList,
  toObjectId,
} from "../lib/http.js";
import { monthlySeries } from "../lib/analytics.js";
import {
  BOOKING_STATUSES,
  EQUIPMENT_STATUSES,
  validateEquipmentPayload,
} from "../lib/validate.js";
import {
  findUserById,
  publicUser,
  ROLES,
  verifyAdmin,
} from "../middleware/auth.js";

const router = Router();

// GET /admin/users — paginated user directory with search and role filter.
router.get(
  "/admin/users",
  verifyAdmin,
  asyncHandler(async (req, res) => {
    const { users } = await getCollections();
    const { page, limit, skip } = getPagination(req.query, 10, 100);
    const filter = {};
    const search = String(req.query.search ?? "").trim().slice(0, 120);

    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ name: pattern }, { email: pattern }];
    }

    const role = String(req.query.role ?? "").trim();
    if (role && ROLES.includes(role)) {
      filter.role = role;
    }

    const [rows, total] = await Promise.all([
      users
        .find(filter, {
          projection: {
            name: 1,
            email: 1,
            role: 1,
            image: 1,
            phone: 1,
            address: 1,
            createdAt: 1,
          },
        })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
      users.countDocuments(filter),
    ]);

    res
      .status(200)
      .json(paginated(rows.map(publicUser), total, page, limit));
  }),
);

// PATCH /admin/users/:id/role — promote/demote a user between the three roles.
router.patch(
  "/admin/users/:id/role",
  verifyAdmin,
  asyncHandler(async (req, res) => {
    const { users } = await getCollections();
    const role = String(req.body?.role ?? "").trim();

    if (!ROLES.includes(role)) {
      throw new HttpError(400, `Role must be one of: ${ROLES.join(", ")}.`);
    }

    const target = await findUserById(req.params.id);

    if (!target) {
      throw new HttpError(404, "User not found.");
    }

    if (target._id.toString() === req.user.id) {
      throw new HttpError(400, "You cannot change your own admin role.");
    }

    if (target.role === "admin" && role !== "admin") {
      const adminCount = await users.countDocuments({ role: "admin" });

      if (adminCount <= 1) {
        throw new HttpError(400, "The platform must keep at least one admin.");
      }
    }

    await users.updateOne(
      { _id: target._id },
      { $set: { role, updatedAt: new Date() } },
    );

    res.status(200).json({
      message: `${target.name} is now ${role}.`,
      user: publicUser({ ...target, role }),
    });
  }),
);

// DELETE /admin/users/:id — remove a user and their auth/favorite records.
router.delete(
  "/admin/users/:id",
  verifyAdmin,
  asyncHandler(async (req, res) => {
    const { users, sessions, accounts, favorites } = await getCollections();
    const target = await findUserById(req.params.id);

    if (!target) {
      throw new HttpError(404, "User not found.");
    }

    if (target._id.toString() === req.user.id) {
      throw new HttpError(400, "You cannot delete your own account.");
    }

    if (target.role === "admin") {
      const adminCount = await users.countDocuments({ role: "admin" });

      if (adminCount <= 1) {
        throw new HttpError(400, "The platform must keep at least one admin.");
      }
    }

    const idString = target._id.toString();
    const userMatch = { $or: [{ userId: idString }, { userId: target._id }] };

    await Promise.all([
      users.deleteOne({ _id: target._id }),
      sessions.deleteMany(userMatch),
      accounts.deleteMany(userMatch),
      favorites.deleteMany({ userId: idString }),
    ]);

    res.status(200).json({ message: "User deleted successfully." });
  }),
);

// GET /admin/equipment — every listing with optional search/status/category filters.
router.get(
  "/admin/equipment",
  verifyAdmin,
  asyncHandler(async (req, res) => {
    const { equipment } = await getCollections();
    const { page, limit, skip } = getPagination(req.query, 10, 100);
    const filter = {};
    const search = String(req.query.search ?? "").trim().slice(0, 120);

    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      filter.$or = [
        { name: pattern },
        { location: pattern },
        { ownerName: pattern },
      ];
    }

    const status = String(req.query.status ?? "").trim();
    if (EQUIPMENT_STATUSES.includes(status)) {
      filter.status = status;
    }

    const category = String(req.query.category ?? "").trim();
    if (category && category !== "all") {
      filter.category = category;
    }

    const [items, total] = await Promise.all([
      equipment.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      equipment.countDocuments(filter),
    ]);

    res.status(200).json(paginated(serializeList(items), total, page, limit));
  }),
);

// PATCH /admin/equipment/:id/status — approve or reject a listing.
router.patch(
  "/admin/equipment/:id/status",
  verifyAdmin,
  asyncHandler(async (req, res) => {
    const { equipment } = await getCollections();
    const id = toObjectId(req.params.id, "equipment id");
    const status = String(req.body?.status ?? "").trim();

    if (!EQUIPMENT_STATUSES.includes(status)) {
      throw new HttpError(
        400,
        `Status must be one of: ${EQUIPMENT_STATUSES.join(", ")}.`,
      );
    }

    const existing = await equipment.findOne({ _id: id });

    if (!existing) {
      throw new HttpError(404, "Equipment not found.");
    }

    const updated = { status, updatedAt: new Date() };

    await equipment.updateOne({ _id: id }, { $set: updated });

    res.status(200).json({
      message: `Equipment ${status}.`,
      equipment: serialize({ ...existing, ...updated }),
    });
  }),
);

// PATCH /admin/equipment/:id — admin can edit any listing's content.
router.patch(
  "/admin/equipment/:id",
  verifyAdmin,
  asyncHandler(async (req, res) => {
    const { equipment } = await getCollections();
    const id = toObjectId(req.params.id, "equipment id");
    const existing = await equipment.findOne({ _id: id });

    if (!existing) {
      throw new HttpError(404, "Equipment not found.");
    }

    const updates = validateEquipmentPayload(req.body ?? {}, { partial: true });
    const updated = { ...updates, updatedAt: new Date() };

    await equipment.updateOne({ _id: id }, { $set: updated });

    res.status(200).json({
      message: "Equipment updated successfully.",
      equipment: serialize({ ...existing, ...updated }),
    });
  }),
);

// DELETE /admin/equipment/:id — remove any listing and its favorites.
router.delete(
  "/admin/equipment/:id",
  verifyAdmin,
  asyncHandler(async (req, res) => {
    const { equipment, favorites } = await getCollections();
    const id = toObjectId(req.params.id, "equipment id");
    const existing = await equipment.findOne({ _id: id });

    if (!existing) {
      throw new HttpError(404, "Equipment not found.");
    }

    await Promise.all([
      equipment.deleteOne({ _id: id }),
      favorites.deleteMany({ equipmentId: id.toString() }),
    ]);

    res.status(200).json({ message: "Equipment deleted successfully." });
  }),
);

// GET /admin/bookings — all rental records across the platform.
router.get(
  "/admin/bookings",
  verifyAdmin,
  asyncHandler(async (req, res) => {
    const { bookings } = await getCollections();
    const { page, limit, skip } = getPagination(req.query, 10, 100);
    const filter = {};
    const search = String(req.query.search ?? "").trim().slice(0, 120);

    if (search) {
      const pattern = new RegExp(escapeRegex(search), "i");
      filter.$or = [
        { customerName: pattern },
        { customerEmail: pattern },
        { ownerName: pattern },
        { equipmentName: pattern },
      ];
    }

    const bookingStatus = String(req.query.bookingStatus ?? "").trim();
    if (BOOKING_STATUSES.includes(bookingStatus)) {
      filter.bookingStatus = bookingStatus;
    }

    const paymentStatus = String(req.query.paymentStatus ?? "").trim();
    if (["paid", "unpaid", "refunded"].includes(paymentStatus)) {
      filter.paymentStatus = paymentStatus;
    }

    const [items, total] = await Promise.all([
      bookings.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
      bookings.countDocuments(filter),
    ]);

    res.status(200).json(paginated(serializeList(items), total, page, limit));
  }),
);

// PATCH /admin/bookings/:id — admin can update a booking's status.
router.patch(
  "/admin/bookings/:id",
  verifyAdmin,
  asyncHandler(async (req, res) => {
    const { bookings } = await getCollections();
    const id = toObjectId(req.params.id, "booking id");
    const bookingStatus = String(req.body?.bookingStatus ?? "").trim();

    if (!BOOKING_STATUSES.includes(bookingStatus)) {
      throw new HttpError(
        400,
        `Booking status must be one of: ${BOOKING_STATUSES.join(", ")}.`,
      );
    }

    const existing = await bookings.findOne({ _id: id });

    if (!existing) {
      throw new HttpError(404, "Booking not found.");
    }

    const updated = { bookingStatus, updatedAt: new Date() };

    await bookings.updateOne({ _id: id }, { $set: updated });

    res.status(200).json({
      message: `Booking marked as ${bookingStatus}.`,
      booking: serialize({ ...existing, ...updated }),
    });
  }),
);

// GET /admin/analytics — platform-wide metrics and 6-month charts.
router.get(
  "/admin/analytics",
  verifyAdmin,
  asyncHandler(async (req, res) => {
    const { users, equipment, bookings, payments } = await getCollections();

    const [
      totalUsers,
      totalCustomers,
      totalOwners,
      totalAdmins,
      totalEquipment,
      approvedEquipment,
      pendingEquipment,
      totalBookings,
      completedRentals,
      revenueRows,
      monthlyBookings,
      monthlyRevenue,
      recentBookings,
    ] = await Promise.all([
      users.countDocuments(),
      users.countDocuments({ role: "customer" }),
      users.countDocuments({ role: "owner" }),
      users.countDocuments({ role: "admin" }),
      equipment.countDocuments(),
      equipment.countDocuments({ status: "approved" }),
      equipment.countDocuments({ status: "pending" }),
      bookings.countDocuments(),
      bookings.countDocuments({ bookingStatus: "completed" }),
      payments
        .aggregate([
          { $match: { status: "succeeded" } },
          { $group: { _id: null, total: { $sum: "$amount" } } },
        ])
        .toArray(),
      monthlySeries(bookings, {}, "createdAt", null),
      monthlySeries(payments, { status: "succeeded" }, "createdAt", "amount"),
      bookings.find({}).sort({ createdAt: -1 }).limit(5).toArray(),
    ]);

    res.status(200).json({
      totalUsers,
      totalCustomers,
      totalOwners,
      totalAdmins,
      totalEquipment,
      approvedEquipment,
      pendingEquipment,
      pendingApprovals: pendingEquipment,
      totalBookings,
      completedRentals,
      totalRevenue: Math.round((revenueRows[0]?.total || 0) * 100) / 100,
      monthlyBookings,
      monthlyRevenue,
      recentBookings: serializeList(recentBookings),
    });
  }),
);

export default router;
