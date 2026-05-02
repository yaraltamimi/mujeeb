/**
 * Reads Mujeeb_FULL_DATA.sql and loads mosque, location, and route rows
 * (routes are imported without geometry — distances only).
 *
 * Usage:
 *   DATABASE_URL=postgres://... node import_mujeeb_dump.mjs path/to/Mujeeb_FULL_DATA.sql
 *
 * Prerequisites: run schema.sql then schema_navigation.sql
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";

const { Client } = pg;

function splitSqlTuple(inner) {
  const parts = [];
  let cur = "";
  let inQuote = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (inQuote) {
      if (ch === "'" && inner[i + 1] === "'") {
        cur += "'";
        i++;
        continue;
      }
      if (ch === "'") {
        parts.push(cur);
        cur = "";
        inQuote = false;
        continue;
      }
      cur += ch;
      continue;
    }
    if (ch === "'") {
      inQuote = true;
      continue;
    }
    if (ch === ",") {
      parts.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  parts.push(cur.trim());
  return parts;
}

function parseValuesTuple(line, table) {
  const needle = `INSERT INTO public.${table}`;
  if (!line.startsWith(needle)) return null;
  const v = line.indexOf("VALUES (");
  if (v < 0) return null;
  const tail = line.slice(v + "VALUES (".length);
  const close = tail.lastIndexOf(");");
  if (close < 0) return null;
  return splitSqlTuple(tail.slice(0, close));
}

function parseRouteLine(line) {
  if (!line.startsWith("INSERT INTO public.route")) return null;
  const m = /^INSERT INTO public\.route \(routeid, startlocationid, endlocationid, geom, distance, reverse_cost, mosqueid, floor\) VALUES \((\d+), (\d+), (\d+), '[0-9A-Fa-f]+', ([0-9.]+), ([0-9.]+), (\d+), (\d+)\);$/.exec(
    line.trim()
  );
  if (!m) {
    console.warn("Skip route line (unexpected format):", line.slice(0, 120));
    return null;
  }
  return {
    routeid: Number(m[1]),
    startlocationid: Number(m[2]),
    endlocationid: Number(m[3]),
    distance: Number(m[4]),
    reverse_cost: Number(m[5]),
    mosqueid: Number(m[6]),
    floor: Number(m[7]),
  };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dumpPath =
  process.argv[2] || path.resolve(__dirname, "..", "Mujeeb_FULL_DATA.sql");

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

async function main() {
  const text = fs.readFileSync(dumpPath, "utf8");
  const lines = text.split(/\n/);

  const mosques = [];
  const locs = [];
  const routes = [];

  for (const line of lines) {
    const t = line.trim();
    if (!t || t.startsWith("--")) continue;

    const mParts = parseValuesTuple(t, "mosque");
    if (mParts && mParts.length === 3) {
      mosques.push({
        mosqueid: Number(mParts[0]),
        city: mParts[1],
        name: mParts[2],
      });
      continue;
    }

    const lParts = parseValuesTuple(t, "location");
    if (lParts && lParts.length === 8) {
      locs.push({
        locationid: Number(lParts[0]),
        latitude: Number(lParts[1]),
        longitude: Number(lParts[2]),
        status: lParts[3],
        name: lParts[4],
        type: lParts[5],
        floor: Number(lParts[6]),
        mosqueid: Number(lParts[7]),
      });
      continue;
    }

    const r = parseRouteLine(t);
    if (r) routes.push(r);
  }

  console.log(`Parsed mosques=${mosques.length} locations=${locs.length} routes=${routes.length} from ${dumpPath}`);

  const wantsSsl =
    process.env.DATABASE_SSL === "true" ||
    process.env.DATABASE_SSL === "1" ||
    /sslmode=require|ssl=true|render\.com|neon\.tech|amazonaws\.com/i.test(url);
  const client = new Client({
    connectionString: url,
    ssl: wantsSsl ? { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === "true" } : false,
  });
  await client.connect();

  try {
    await client.query("BEGIN");
    await client.query("TRUNCATE route, location, mosque CASCADE");

    for (const mo of mosques) {
      await client.query(`INSERT INTO mosque (mosqueid, city, name) VALUES ($1, $2, $3)`, [
        mo.mosqueid,
        mo.city,
        mo.name,
      ]);
    }

    for (const loc of locs) {
      await client.query(
        `INSERT INTO location (locationid, latitude, longitude, status, name, type, floor, mosqueid)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [loc.locationid, loc.latitude, loc.longitude, loc.status, loc.name, loc.type, loc.floor, loc.mosqueid]
      );
    }

    for (const route of routes) {
      await client.query(
        `INSERT INTO route (routeid, startlocationid, endlocationid, distance, reverse_cost, mosqueid, floor)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          route.routeid,
          route.startlocationid,
          route.endlocationid,
          route.distance,
          route.reverse_cost,
          route.mosqueid,
          route.floor,
        ]
      );
    }

    await client.query("COMMIT");
    console.log("Import committed successfully.");
  } catch (e) {
    await client.query("ROLLBACK");
    console.error(e);
    process.exit(1);
  } finally {
    await client.end();
  }
}

main();
