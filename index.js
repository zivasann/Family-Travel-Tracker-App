import express from "express";
import bodyParser from "body-parser";
import pg from "pg";
import env from "dotenv";

// Load environment variables from .env file (if you have any)
env.config();

const app = express();
const port = process.env.PORT || 3000;

// DB client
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
  return result.rows.map((row) => row.country_code);
}

async function getVisitedData(userId) {
  const usersResult = await db.query("SELECT * FROM users ORDER BY id;");
  const users = usersResult.rows;

  if (!userId) {
    return {
      users,
      countries: [],
      total: 0,
      currentUserId: null,
      color: "teal",
    };
  }

  const userResult = await db.query("SELECT * FROM users WHERE id = $1;", [
    userId,
  ]);
  const currentUser = userResult.rows[0];

  const visitedResult = await db.query(
    "SELECT country_code FROM visited_countries WHERE user_id = $1 ORDER BY id;",
    [userId]
  );

  const countries = visitedResult.rows.map((r) =>
    (r.country_code || "").trim()
  );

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
app.get("/", async (req, res) => {
  try {
    const users = await getUsers();

    // If currentUserId doesn't exist (e.g. deleted user), fallback to first user
    const currentUser =
      (await getUserById(currentUserId)) || (users.length ? users[0] : null);

    if (!currentUser) {
      // No users in DB yet - render page with empty data
      return res.render("index.ejs", {
        users: [],
        currentUser: null,
        countries: [],
        total: 0,
        color: "teal",
      });
    }

    currentUserId = currentUser.id;

    const countries = await getVisitedCountryCodesByUser(currentUserId);

    res.render("index.ejs", {
      users,
      currentUser, // useful in EJS: currentUser.name, currentUser.color, currentUser.id
      countries, // array of codes: ["PL","PT"]
      total: countries.length,
      color: currentUser.color, // keep if your instructor expects "color"
    });
  } catch (err) {
    console.log(err);
    res.status(500).send("Server error.");
  }
});

app.post("/user", async (req, res) => {
  if (req.body.add === "new") {
    return res.redirect("/new");
  }
  try {
    const selectedUserId = Number(req.body.user); // <- your form sends "user" as a number

    if (!Number.isInteger(selectedUserId)) return res.redirect("/");

    currentUserId = selectedUserId;
    res.redirect("/");
  } catch (err) {
    console.log(err);
    res.redirect("/");
  }
});

// Add a visited country (for the currently selected user)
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

    // Look up country code from country name (case-insensitive)
    const lookup = await db.query(
      "SELECT country_code FROM countries WHERE country_name ILIKE '%' || $1 || '%' LIMIT 1",
      [inputName]
    );

    if (lookup.rows.length === 0) {
      return res.render("index.ejs", {
        ...pageData,
        error: "Country not found. Try a different spelling.",
      });
    }

    const code = (lookup.rows[0].country_code || "").trim();

    // Insert for THIS user
    await db.query(
      "INSERT INTO visited_countries (country_code, user_id) VALUES ($1, $2)",
      [code, currentUserId]
    );

    res.redirect("/");
  } catch (err) {
    console.error(err);

    const pageData = await getVisitedData(currentUserId);

    // Postgres unique violation (duplicate for this user)
    if (err.code === "23505") {
      return res.render("index.ejs", {
        ...pageData,
        error: "You've already added this country for this user.",
      });
    }

    // Any other unexpected error
    res.render("index.ejs", {
      ...pageData,
      error: "An unexpected error occurred. Please try again.",
    });
  }
});

app.get("/new", (req, res) => {
  res.render("new.ejs");
});

app.post("/new", async (req, res) => {
  console.log("POST /new hit. body =", req.body);

  try {
    const name = (req.body.name || "").trim();
    const color = (req.body.color || "").trim();

    if (!name || !color) return res.redirect("/new");

    const result = await db.query(
      "INSERT INTO users (name, color) VALUES ($1, $2) RETURNING id;",
      [name, color]
    );

    currentUserId = result.rows[0].id;
    return res.redirect("/");
  } catch (err) {
    console.log(err);
    return res.redirect("/new");
  }
});

//Delete a country from the visited list (for the currently selected user)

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

    // Find country code from typed name
    const lookup = await db.query(
      "SELECT country_code FROM countries WHERE country_name ILIKE '%' || $1 || '%' LIMIT 1",
      [inputName]
    );

    if (lookup.rows.length === 0) {
      return res.render("index.ejs", {
        ...pageData,
        error: "Country not found. Try a different spelling.",
      });
    }

    const code = (lookup.rows[0].country_code || "").trim();

    // Delete only for the currently selected user
    const result = await db.query(
      "DELETE FROM visited_countries WHERE country_code = $1 AND user_id = $2",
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

// Server
app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`);
});
