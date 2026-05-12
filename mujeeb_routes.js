import { shortestPath } from "./graph_path.js";

/**
 * @param {import('express').Router} router
 * @param {import('pg').Pool} pool
 * @param {import('express').RequestHandler} authMiddleware
 */
export function registerMujeebRoutes(router, pool, authMiddleware) {
  async function requireAdmin(req, res, next) {
    try {
      const { rows } = await pool.query(`SELECT is_admin FROM users WHERE id = $1`, [req.userId]);
      if (!rows[0]?.is_admin) {
        return res.status(403).json({ error: "Admin access required" });
      }
      next();
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Server error" });
    }
  }

  router.get("/mosques", async (_req, res) => {
    try {
      const { rows } = await pool.query(`SELECT mosqueid, city, name FROM mosque ORDER BY mosqueid`);
      res.json({ mosques: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Server error" });
    }
  });

  router.get("/locations", async (req, res) => {
    try {
      const mosqueId = Number(req.query.mosqueId);
      if (!Number.isInteger(mosqueId) || mosqueId < 1) {
        return res.status(400).json({ error: "mosqueId is required" });
      }
      const type = String(req.query.type || "").trim();
      const q = String(req.query.q || "").trim().toLowerCase();
      const params = [mosqueId];
      let sql = `
        SELECT locationid, latitude, longitude, status, name, type, floor, mosqueid
        FROM location
        WHERE mosqueid = $1 AND status = 'available'`;
      if (type) {
        params.push(type);
        sql += ` AND type = $${params.length}`;
      }
      if (q) {
        params.push(`%${q}%`);
        sql += ` AND LOWER(name) LIKE $${params.length}`;
      }
      sql += ` ORDER BY type, name`;
      const { rows } = await pool.query(sql, params);
      res.json({ locations: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Server error" });
    }
  });

  router.post("/navigation/path", async (req, res) => {
    try {
      const mosqueId = Number(req.body?.mosqueId);
      const fromId = Number(req.body?.fromLocationId);
      const toId = Number(req.body?.toLocationId);
      if (!Number.isInteger(mosqueId) || !Number.isInteger(fromId) || !Number.isInteger(toId)) {
        return res.status(400).json({ error: "mosqueId, fromLocationId, toLocationId required" });
      }
      const { rows: locCheck } = await pool.query(
        `SELECT locationid FROM location WHERE mosqueid = $1 AND locationid = ANY($2::int[]) AND status = 'available'`,
        [mosqueId, [fromId, toId]]
      );
      if (locCheck.length !== 2) {
        return res.status(400).json({ error: "Invalid location ids for this mosque" });
      }

      const { rows: routes } = await pool.query(
        `SELECT startlocationid, endlocationid, distance, reverse_cost FROM route WHERE mosqueid = $1`,
        [mosqueId]
      );

      /** @type {Array<{from:number,to:number,weight:number}>} */
      const edges = [];
      for (const r of routes) {
        edges.push({
          from: r.startlocationid,
          to: r.endlocationid,
          weight: Number(r.distance),
        });
        edges.push({
          from: r.endlocationid,
          to: r.startlocationid,
          weight: Number(r.reverse_cost),
        });
      }

      const result = shortestPath(edges, fromId, toId);
      if (!result) {
        return res.status(404).json({ error: "No path found between these points" });
      }

      const { rows: nodes } = await pool.query(
        `SELECT locationid, latitude, longitude, status, name, type, floor, mosqueid
         FROM location WHERE locationid = ANY($1::int[])`,
        [result.path]
      );
      const byId = new Map(nodes.map((n) => [n.locationid, n]));
      /** @type {typeof nodes} */
      const ordered = [];
      for (const id of result.path) {
        const row = byId.get(id);
        if (row) ordered.push(row);
      }

      const lineCoordinates = ordered.map((n) => [Number(n.longitude), Number(n.latitude)]);

      res.json({
        distanceMeters: result.distance,
        locations: ordered,
        geojsonLine: {
          type: "LineString",
          coordinates: lineCoordinates,
        },
      });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Server error" });
    }
  });

  router.get("/announcements", async (req, res) => {
    try {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
      const { rows } = await pool.query(
        `SELECT id, body, created_at AS "createdAt" FROM announcements ORDER BY created_at DESC LIMIT $1`,
        [limit]
      );
      res.json({ announcements: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Server error" });
    }
  });

  router.get("/admin/users", authMiddleware, requireAdmin, async (req, res) => {
    try {
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const { rows } = await pool.query(
        `SELECT id, email, display_name AS "displayName", email_verified AS "emailVerified", is_admin AS "isAdmin", created_at AS "createdAt"
         FROM users ORDER BY created_at DESC LIMIT $1 OFFSET $2`,
        [limit, offset]
      );
      res.json({ users: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Server error" });
    }
  });

  router.patch("/admin/users/:id", authMiddleware, requireAdmin, async (req, res) => {
    try {
      const id = req.params.id;
      const isAdmin = req.body?.isAdmin;
      const emailVerified = req.body?.emailVerified;

      const sets = [];
      const vals = [];
      let i = 1;
      if (typeof isAdmin === "boolean") {
        sets.push(`is_admin = $${i++}`);
        vals.push(isAdmin);
      }
      if (typeof emailVerified === "boolean") {
        sets.push(`email_verified = $${i++}`);
        vals.push(emailVerified);
      }
      if (!sets.length) {
        return res.status(400).json({ error: "No updates" });
      }
      vals.push(id);
      const { rows } = await pool.query(
        `UPDATE users SET ${sets.join(", ")} WHERE id = $${i}
         RETURNING id, email, display_name AS "displayName", email_verified AS "emailVerified", is_admin AS "isAdmin"`,
        vals
      );
      if (!rows[0]) return res.status(404).json({ error: "Not found" });
      res.json({ user: rows[0] });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Server error" });
    }
  });

  router.get("/admin/locations", authMiddleware, requireAdmin, async (req, res) => {
    try {
      const mosqueId = Number(req.query.mosqueId);
      if (!Number.isInteger(mosqueId) || mosqueId < 1) {
        return res.status(400).json({ error: "mosqueId is required" });
      }
      const type = String(req.query.type || "").trim();
      const q = String(req.query.q || "").trim().toLowerCase();
      const params = [mosqueId];
      let sql = `SELECT locationid, latitude, longitude, status, name, type, floor, mosqueid FROM location WHERE mosqueid = $1`;
      if (type) {
        params.push(type);
        sql += ` AND type = $${params.length}`;
      }
      if (q) {
        params.push(`%${q}%`);
        sql += ` AND LOWER(name) LIKE $${params.length}`;
      }
      sql += ` ORDER BY locationid DESC LIMIT 2000`;
      const { rows } = await pool.query(sql, params);
      res.json({ locations: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Server error" });
    }
  });

  router.post("/admin/locations", authMiddleware, requireAdmin, async (req, res) => {
    try {
      const mosqueId = Number(req.body?.mosqueId);
      const latitude = Number(req.body?.latitude);
      const longitude = Number(req.body?.longitude);
      const name = String(req.body?.name || "").trim();
      const type = String(req.body?.type || "").trim();
      const floor = Number(req.body?.floor ?? 1);
      const status = String(req.body?.status || "available").trim() || "available";
      if (!Number.isInteger(mosqueId) || !name || !type || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        return res.status(400).json({ error: "mosqueId, name, type, latitude, longitude required" });
      }
      const { rows } = await pool.query(`SELECT COALESCE(MAX(locationid), 0) + 1 AS next_id FROM location`);
      const nextId = Number(rows[0].next_id);
      const ins = await pool.query(
        `INSERT INTO location (locationid, latitude, longitude, status, name, type, floor, mosqueid)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING locationid, latitude, longitude, status, name, type, floor, mosqueid`,
        [nextId, latitude, longitude, status, name, type, floor, mosqueId]
      );
      res.status(201).json({ location: ins.rows[0] });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Server error" });
    }
  });

  router.patch("/admin/locations/:id", authMiddleware, requireAdmin, async (req, res) => {
    try {
      const locationid = Number(req.params.id);
      if (!Number.isInteger(locationid)) return res.status(400).json({ error: "Invalid id" });

      const fields = ["latitude", "longitude", "name", "type", "floor", "status"];
      const sets = [];
      const vals = [];
      let i = 1;
      for (const f of fields) {
        if (req.body[f] === undefined) continue;
        if (f === "floor") {
          sets.push(`floor = $${i++}`);
          vals.push(Number(req.body.floor));
        } else if (f === "latitude" || f === "longitude") {
          sets.push(`${f} = $${i++}`);
          vals.push(Number(req.body[f]));
        } else {
          sets.push(`${f} = $${i++}`);
          vals.push(String(req.body[f]).trim());
        }
      }
      if (!sets.length) return res.status(400).json({ error: "No updates" });
      vals.push(locationid);
      const { rows } = await pool.query(
        `UPDATE location SET ${sets.join(", ")} WHERE locationid = $${i}
         RETURNING locationid, latitude, longitude, status, name, type, floor, mosqueid`,
        vals
      );
      if (!rows[0]) return res.status(404).json({ error: "Not found" });
      res.json({ location: rows[0] });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Server error" });
    }
  });

  router.delete("/admin/locations/:id", authMiddleware, requireAdmin, async (req, res) => {
    try {
      const locationid = Number(req.params.id);
      if (!Number.isInteger(locationid)) return res.status(400).json({ error: "Invalid id" });
      await pool.query(`DELETE FROM route WHERE startlocationid = $1 OR endlocationid = $1`, [locationid]);
      const { rowCount } = await pool.query(`DELETE FROM location WHERE locationid = $1`, [locationid]);
      if (!rowCount) return res.status(404).json({ error: "Not found" });
      res.json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Server error" });
    }
  });

  router.post("/admin/announcements", authMiddleware, requireAdmin, async (req, res) => {
    try {
      const body = String(req.body?.body || "").trim();
      if (!body) return res.status(400).json({ error: "body required" });
      const { rows } = await pool.query(
        `INSERT INTO announcements (body, author_id) VALUES ($1, $2)
         RETURNING id, body, created_at AS "createdAt"`,
        [body, req.userId]
      );
      res.status(201).json({ announcement: rows[0] });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Server error" });
    }
  });

  router.get("/favorites", authMiddleware, async (req, res) => {
    try {
      const { rows } = await pool.query(
        `SELECT l.locationid, l.latitude, l.longitude, l.status, l.name, l.type, l.floor, l.mosqueid
         FROM user_favorite uf
         INNER JOIN location l ON l.locationid = uf.location_id
         WHERE uf.user_id = $1
         ORDER BY uf.created_at DESC`,
        [req.userId]
      );
      res.json({ favorites: rows });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Server error" });
    }
  });

  router.post("/favorites", authMiddleware, async (req, res) => {
    const locationId = Number(req.body?.locationId);
    if (!Number.isInteger(locationId) || locationId < 1) {
      return res.status(400).json({ error: "locationId required" });
    }
    try {
      const { rowCount } = await pool.query(
        `INSERT INTO user_favorite (user_id, location_id) VALUES ($1, $2)
         ON CONFLICT (user_id, location_id) DO NOTHING`,
        [req.userId, locationId]
      );
      res.status(rowCount ? 201 : 200).json({ ok: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Server error" });
    }
  });

  router.delete("/favorites/:locationId", authMiddleware, async (req, res) => {
    const locationId = Number(req.params.locationId);
    if (!Number.isInteger(locationId) || locationId < 1) {
      return res.status(400).json({ error: "Invalid locationId" });
    }
    try {
      await pool.query(`DELETE FROM user_favorite WHERE user_id = $1 AND location_id = $2`, [
        req.userId,
        locationId,
      ]);
      res.sendStatus(204);
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Server error" });
    }
  });
}
