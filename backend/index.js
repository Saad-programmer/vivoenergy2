require('dotenv').config();
const express = require("express");
const mysql = require("mysql2/promise"); // Use promise-based API
const cors = require("cors");
const bcrypt = require('bcrypt');
const app = express();

// Middleware
app.use(cors());
app.use(express.json());

// Database connection pool (better for production)
const dbPool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: process.env.DB_PORT || 3306,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

// Helper: Format resolution time
function formatResolutionTime(createdAt, resolvedAt) {
  if (!resolvedAt) return "-";
  const diffMs = new Date(resolvedAt) - new Date(createdAt);
  const hours = Math.floor(diffMs / (1000 * 60 * 60));
  const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
  const seconds = Math.floor((diffMs % (1000 * 60)) / 1000);
  return `${hours}h ${minutes}m ${seconds}s`;
}

// Helper: Database query wrapper
async function query(sql, params) {
  const [rows] = await dbPool.query(sql, params);
  return rows;
}

// Routes
app.get("/tickets/next-id/:type", async (req, res) => {
  try {
    const type = (req.params.type || "").toUpperCase();
    if (!["DMD", "INC"].includes(type)) {
      return res.status(400).json({ error: "Type invalide" });
    }
    const results = await query(
      "SELECT TicketID FROM tickets WHERE TicketID LIKE ? ORDER BY TicketID DESC LIMIT 1",
      [`${type}%`]
    );
    let nextNumber = 1;
    if (results.length > 0) {
      const numericPart = parseInt(results[0].TicketID.replace(type, ""), 10);
      if (!isNaN(numericPart)) nextNumber = numericPart + 1;
    }
    const nextId = `${type}${String(nextNumber).padStart(3, "0")}`;
    res.json({ nextId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/categories", async (req, res) => {
  try {
    const results = await query("SELECT * FROM categories ORDER BY CategoryName");
    res.json(results);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/tickets", async (req, res) => {
  try {
    const { TicketID, nameUser, Description, Priority, team, CategoryName } = req.body;
    await query(
      `INSERT INTO tickets (TicketID, nameUser, Description, Priority, team, CategoryName, Status, CreatedAt)
       VALUES (?, ?, ?, ?, ?, ?, 'Ouvert', NOW())`,
      [TicketID, nameUser, Description, Priority, team, CategoryName]
    );
    res.status(201).json({ message: "Ticket ajouté", ticketID: TicketID });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/tickets", async (req, res) => {
  try {
    const results = await query("SELECT * FROM tickets ORDER BY CreatedAt ASC");
    const tickets = results.map(t => ({
      ...t,
      ResolutionTime: t.ResolvedAt ? formatResolutionTime(t.CreatedAt, t.ResolvedAt) : "-"
    }));
    res.json(tickets);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/tickets/:id", async (req, res) => {
  try {
    const ticketId = req.params.id;
    const updates = req.body || {};
    const allowed = ["Description", "Priority", "team", "CategoryName", "nameUser"];
    const fields = [];
    const values = [];
    allowed.forEach(k => {
      if (updates[k] !== undefined) {
        fields.push(`${k} = ?`);
        values.push(updates[k]);
      }
    });
    if (!fields.length) return res.status(400).json({ error: "Aucun champ valide à mettre à jour" });
    values.push(ticketId);
    await query(`UPDATE tickets SET ${fields.join(", ")} WHERE TicketID = ?`, values);
    const [updatedTicket] = await query("SELECT * FROM tickets WHERE TicketID = ?", [ticketId]);
    if (!updatedTicket) return res.json({ message: "Ticket mis à jour." });
    updatedTicket.ResolutionTime = updatedTicket.ResolvedAt ? formatResolutionTime(updatedTicket.CreatedAt, updatedTicket.ResolvedAt) : "-";
    res.json({ message: "Ticket mis à jour.", ticket: updatedTicket });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put("/tickets/:id/resolve", async (req, res) => {
  try {
    const ticketId = req.params.id;
    const { note, resolvedBy, Description, Priority, CategoryName } = req.body;
    await query(
      `UPDATE tickets
       SET Status='Fermé',
           ResolutionNote=COALESCE(?, ResolutionNote),
           ResolvedBy=COALESCE(?, ResolvedBy),
           ResolvedAt=NOW(),
           Description=COALESCE(?, Description),
           Priority=COALESCE(?, Priority),
           CategoryName=COALESCE(?, CategoryName)
       WHERE TicketID=?`,
      [note || "", resolvedBy || "", Description, Priority, CategoryName, ticketId]
    );
    const [updatedTicket] = await query("SELECT * FROM tickets WHERE TicketID = ?", [ticketId]);
    if (!updatedTicket) return res.status(500).json({ error: "Ticket introuvable" });
    updatedTicket.ResolutionTime = updatedTicket.ResolvedAt ? formatResolutionTime(updatedTicket.CreatedAt, updatedTicket.ResolvedAt) : "-";
    res.json({ message: "Ticket résolu", ticket: updatedTicket });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete("/tickets/delete-closed", async (req, res) => {
  try {
    const result = await query("DELETE FROM tickets WHERE Status='Fermé'");
    res.json({ success: true, deleted: result.affectedRows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Auth (example: use bcrypt in production)
app.post("/login", async (req, res) => {
  try {
    const { username, password } = req.body;
    // In production, fetch user from DB and compare hashed passwords
    // Example:
    // const [users] = await query("SELECT * FROM users WHERE username = ?", [username]);
    // if (users.length && await bcrypt.compare(password, users[0].password)) { ... }
    res.status(401).json({ success: false, message: "Auth not implemented (use DB + bcrypt)" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Start server
const port = process.env.PORT || 5000;
app.listen(port, () => {
  console.log(`🚀 Serveur backend lancé sur le port ${port}`);
});
