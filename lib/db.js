import { MongoClient, ObjectId } from "mongodb";
import { env } from "./env.js";

let clientPromise = null;

function getClient() {
  if (!clientPromise) {
    const client = new MongoClient(env.mongoUri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 8000,
    });

    clientPromise = client.connect().catch((error) => {
      clientPromise = null;
      throw error;
    });
  }

  return clientPromise;
}

export async function getDb() {
  const client = await getClient();
  return client.db(env.dbName);
}

export async function getCollections() {
  const db = await getDb();

  return {
    users: db.collection("user"),
    sessions: db.collection("session"),
    accounts: db.collection("account"),
    equipment: db.collection("equipment"),
    favorites: db.collection("favorites"),
    bookings: db.collection("bookings"),
    payments: db.collection("payments"),
    uploads: db.collection("uploads"),
  };
}

let indexesPromise = null;

async function createIndexes() {
  const db = await getDb();

  await Promise.all([
    db.collection("favorites").createIndex(
      { userId: 1, equipmentId: 1 },
      { unique: true },
    ),
    db
      .collection("equipment")
      .createIndex({ status: 1, category: 1, rentalType: 1, rentalPrice: 1 }),
    db.collection("equipment").createIndex({ createdAt: -1 }),
    db.collection("equipment").createIndex({ ownerId: 1, createdAt: -1 }),
    db
      .collection("bookings")
      .createIndex({ customerId: 1, createdAt: -1 }),
    db.collection("bookings").createIndex({ ownerId: 1, createdAt: -1 }),
    db
      .collection("bookings")
      .createIndex({ equipmentId: 1, startDate: 1, endDate: 1 }),
    db
      .collection("payments")
      .createIndex({ stripeSessionId: 1 }, { unique: true }),
    db.collection("payments").createIndex({ ownerId: 1, createdAt: -1 }),
    db.collection("payments").createIndex({ customerId: 1, createdAt: -1 }),
  ]);
}

export function ensureIndexes() {
  if (!indexesPromise) {
    indexesPromise = createIndexes().catch((error) => {
      indexesPromise = null;
      throw error;
    });
  }

  return indexesPromise;
}

export { ObjectId };
