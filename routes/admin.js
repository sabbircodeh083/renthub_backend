import { Router } from "express";
import { getCollections } from "../lib/db.js";
import {
  asyncHandler,
  escapeRegex,
  getPagination,
  HttpError,
  paginated,
} from "../lib/http.js";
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

export default router;
