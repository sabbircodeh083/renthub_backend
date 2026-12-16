import { createRemoteJWKSet, jwtVerify } from "jose";
import { env } from "../lib/env.js";
import { getCollections, ObjectId } from "../lib/db.js";

let jwks = null;

function getJwks() {
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`${env.clientUrl}/api/auth/jwks`));
  }

  return jwks;
}

export const ROLES = ["customer", "owner", "admin"];

export async function findUserById(authId) {
  if (typeof authId !== "string" || !authId) return null;

  const { users } = await getCollections();
  const candidates = [{ _id: authId }];

  if (ObjectId.isValid(authId)) {
    candidates.push({ _id: new ObjectId(authId) });
  }

  return users.findOne({ $or: candidates });
}

export function publicUser(user) {
  if (!user) return null;

  const { _id, ...rest } = user;
  const id = _id?.toString();

  return {
    ...rest,
    _id: id,
    id,
    role: rest.role || "customer",
    phone: rest.phone || "",
    address: rest.address || "",
    image: rest.image || null,
  };
}

async function readToken(req) {
  const authHeader = req.headers.authorization;

  if (!authHeader?.startsWith("Bearer ")) return null;

  return authHeader.slice(7).trim();
}

async function verifyRequestToken(req) {
  const token = await readToken(req);

  if (!token) {
    return { error: "missing" };
  }

  try {
    const { payload } = await jwtVerify(token, getJwks());
    const userId = payload.sub || payload.id;

    if (!userId) return { error: "invalid" };

    const user = await findUserById(String(userId));

    if (!user) return { error: "invalid" };

    return {
      payload,
      user,
      role: user.role || "customer",
    };
  } catch {
    return { error: "invalid" };
  }
}

/** Requires a valid Better Auth JWT and loads the fresh role from MongoDB. */
export async function verifyToken(req, res, next) {
  const result = await verifyRequestToken(req);

  if (result.error) {
    return res.status(401).json({ message: "Unauthorized." });
  }

  req.auth = result.payload;
  req.dbUser = result.user;
  req.user = publicUser(result.user);
  req.role = result.role;
  next();
}

/** Attaches the user when a valid token is present, otherwise continues as guest. */
export async function attachUser(req, res, next) {
  const token = await readToken(req);

  if (!token) return next();

  const result = await verifyRequestToken(req);

  if (!result.error) {
    req.auth = result.payload;
    req.dbUser = result.user;
    req.user = publicUser(result.user);
    req.role = result.role;
  }

  next();
}

export function requireRole(...roles) {
  return function roleGuard(req, res, next) {
    // Always verify the JWT and load the fresh role before checking access.
    // (attachUser may already have populated req.dbUser, but it is optional.)
    const token = String(req.headers.authorization ?? "");

    if (!token.startsWith("Bearer ")) {
      return res.status(401).json({ message: "Unauthorized." });
    }

    verifyToken(req, res, () => {
      if (!roles.includes(req.role)) {
        return res.status(403).json({
          message: `Forbidden: this action requires the ${roles.join(" or ")} role.`,
        });
      }

      next();
    });
  };
}

export const verifyRenter = requireRole("customer");
export const verifyOwner = requireRole("owner");
export const verifyAdmin = requireRole("admin");
