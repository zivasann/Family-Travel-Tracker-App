import express from "express";
import bodyParser from "body-parser";
import pg from "pg";
import env from "dotenv";

// Load environment variables
env.config();

const app = express();
const port = process.env.PORT || 3000;

// Database client
const db = new pg.Client({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: process.env.DB_PORT,
});

db.connect();

// Middleware
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static("public"));
app.set("view engine", "ejs");

// App state
let currentUserId = 1;

// ---------- DB helpers ----------
async function getUsers() {
  const result = await db.query("SELECT * FROM users ORDER BY id ASC;");
  return result.rows;
}

async function getUserById(userId) {
  const result = await db.query("SELECT * FROM users WHERE id = $1;", [userId]);
  return result.rows[0] || null;
}

async function getVisitedCountryCodesByUser(userId) {
  const result = await db.query(
    "SELECT country_code FROM visited_countries WHERE user_id = $1 ORDER BY id ASC;",
    [userId]
  );
  return result.rows.map((row) => (row.country_code || "").trim());
}

async function getVisitedData(userId) {
  const users = await getUsers();

  if (!userId) {
    return {
      users,
      countries: [],
      total: 0,
      currentUserId: null,
      color: "teal",
      currentUser: null,
    };
  }

  const currentUser = await getUserById(userId);
  const countries = await getVisitedCountryCodesByUser(userId);

  return {
    users,
    countries,
    total: countries.length,
    currentUserId: userId,
    color: currentUser?.color || "teal",
    currentUser: currentUser || null,
  };
}

// ---------- Routes ----------

// Home page
app.get("/", async (req, res) => {
  try {
    const users = await getUsers();

    // If selected user no longer exists, fallback to first user
    const currentUser =
      (await getUserById(currentUserId)) || (users.length ? users[0] : null);

    if (!currentUser) {
      return res.render("index.ejs", {
        users: [],
        currentUser: null,
        countries: [],
        total: 0,
        color: "teal",
        error: null,
      });
    }

    currentUserId = currentUser.id;
    const countries = await getVisitedCountryCodesByUser(currentUserId);

    res.render("index.ejs", {
      users,
      currentUser,
      countries,
      total: countries.length,
      color: currentUser.color,
      error: null,
    });
  } catch (err) {
    console.error(err);
    res.status(500).send("Server error.");
  }
});

// Switch user or go to new user page
app.post("/user", async (req, res) => {
  try {
    if (req.body.add === "new") {
      return res.redirect("/new");
    }

    const selectedUserId = Number(req.body.user);

    if (!Number.isInteger(selectedUserId)) {
      return res.redirect("/");
    }

    currentUserId = selectedUserId;
    res.redirect("/");
  } catch (err) {
    console.error(err);
    res.redirect("/");
  }
});

// Add country
app.post("/add", async (req, res) => {
  try {
    const inputName = (req.body.country || "").trim();
    const pageData = await getVisitedData(currentUserId);

    if (!currentUserId) {
      return res.render("index.ejs", {
        ...pageData,
        error: "Please select a user first.",
      });
    }

    if (!inputName) {
      return res.render("index.ejs", {
        ...pageData,
        error: "Please enter a country name.",
      });
    }

    const lookup = await db.query(
      "SELECT country_code FROM countries WHERE country_name ILIKE '%' || $1 || '%' LIMIT 1;",
      [inputName]
    );

    if (lookup.rows.length === 0) {
      return res.render("index.ejs", {
        ...pageData,
        error: "Country not found. Try a different spelling.",
      });
    }

    const code = (lookup.rows[0].country_code || "").trim();

    await db.query(
      "INSERT INTO visited_countries (country_code, user_id) VALUES ($1, $2);",
      [code, currentUserId]
    );

    res.redirect("/");
  } catch (err) {
    console.error(err);

    const pageData = await getVisitedData(currentUserId);

    if (err.code === "23505") {
      return res.render("index.ejs", {
        ...pageData,
        error: "You've already added this country for this user.",
      });
    }

    res.render("index.ejs", {
      ...pageData,
      error: "An unexpected error occurred. Please try again.",
    });
  }
});

// Delete country
app.post("/delete", async (req, res) => {
  try {
    const inputName = (req.body.country || "").trim();
    const pageData = await getVisitedData(currentUserId);

    if (!currentUserId) {
      return res.render("index.ejs", {
        ...pageData,
        error: "Please select a user first.",
      });
    }

    if (!inputName) {
      return res.render("index.ejs", {
        ...pageData,
        error: "Please enter a country name.",
      });
    }

    const lookup = await db.query(
      "SELECT country_code FROM countries WHERE country_name ILIKE '%' || $1 || '%' LIMIT 1;",
      [inputName]
    );

    if (lookup.rows.length === 0) {
      return res.render("index.ejs", {
        ...pageData,
        error: "Country not found. Try a different spelling.",
      });
    }

    const code = (lookup.rows[0].country_code || "").trim();

    const result = await db.query(
      "DELETE FROM visited_countries WHERE country_code = $1 AND user_id = $2;",
      [code, currentUserId]
    );

    if (result.rowCount === 0) {
      return res.render("index.ejs", {
        ...pageData,
        error: "This country is not in the selected user's list.",
      });
    }

    res.redirect("/");
  } catch (err) {
    console.error(err);

    const pageData = await getVisitedData(currentUserId);
    res.render("index.ejs", {
      ...pageData,
      error: "An unexpected error occurred. Please try again.",
    });
  }
});

// New user page
app.get("/new", (req, res) => {
  res.render("new.ejs");
});

// Create new user
app.post("/new", async (req, res) => {
  try {
    const name = (req.body.name || "").trim();
    const color = (req.body.color || "").trim();

    if (!name || !color) {
      return res.redirect("/new");
    }

    const result = await db.query(
      "INSERT INTO users (name, color) VALUES ($1, $2) RETURNING id;",
      [name, color]
    );

    currentUserId = result.rows[0].id;
    res.redirect("/");
  } catch (err) {
    console.error(err);
    res.redirect("/new");
  }
});

// Delete user
app.post("/delete-user", async (req, res) => {
  try {
    const userIdToDelete = Number(req.body.userId);

    if (!Number.isInteger(userIdToDelete)) {
      return res.redirect("/");
    }

    await db.query("DELETE FROM visited_countries WHERE user_id = $1;", [
      userIdToDelete,
    ]);

    await db.query("DELETE FROM users WHERE id = $1;", [userIdToDelete]);

    if (currentUserId === userIdToDelete) {
      const users = await getUsers();
      currentUserId = users.length ? users[0].id : null;
    }

    res.redirect("/");
  } catch (err) {
    console.error(err);
    res.status(500).send("Could not delete user.");
  }
});

// Start server
app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`);
});
