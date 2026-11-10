const crypto = require("node:crypto");
const { db, hashPassword } = require("./db");

const HOUR = 3600000;
const SESSION_LIFE = 8 * HOUR;
const LOCK_TIME = 5 * 60000;
const failures = new Map();
const decoy = hashPassword("decoy-password-not-used");
const digest = (token) => crypto.createHash("sha256").update(token).digest("hex");

function noteFailure(username) {
  if (failures.size > 5000) {
    const now = Date.now();
    for (const [name, entry] of failures) {
      if (entry.until < now) {
        failures.delete(name);
      }
    }
  }
  const entry = failures.get(username) || { count: 0, until: 0 };
  entry.count = entry.count + 1;
  if (entry.count >= 5) {
    entry.until = Date.now() + LOCK_TIME;
    entry.count = 0;
  }
  failures.set(username, entry);
}

function passwordMatches(password, stored) {
  const salt = stored.split(":")[0];
  const given = Buffer.from(hashPassword(password, salt));
  return crypto.timingSafeEqual(given, Buffer.from(stored));
}

function startSession(username) {
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions (token_hash, username, expires_at) VALUES (?, ?, ?)").run(digest(token), username, Date.now() + SESSION_LIFE);
  return token;
}

function login(username, password) {
  const entry = failures.get(username);
  if (entry && entry.until > Date.now()) {
    return { locked: true };
  }
  const user = db.prepare("SELECT * FROM users WHERE username = ? AND active = 1").get(username);
  if (!passwordMatches(password, user ? user.password : decoy) || !user) {
    noteFailure(username);
    return null;
  }
  failures.delete(username);
  return { token: startSession(username), username, fullName: user.full_name, role: user.role, station: user.station, mustChange: user.must_change === 1 };
}

function readToken(req) {
  return (req.headers.authorization || "").replace("Bearer ", "");
}

function logout(req) {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(digest(readToken(req)));
}

function findUser(req) {
  return db.prepare(`SELECT users.* FROM sessions JOIN users ON users.username = sessions.username
    WHERE token_hash = ? AND expires_at > ? AND active = 1`).get(digest(readToken(req)), Date.now());
}

function attach(req, user) {
  req.user = { username: user.username, fullName: user.full_name, role: user.role, station: user.station, mustChange: user.must_change === 1 };
}

function requireSession(req, res, next) {
  const user = findUser(req);
  if (!user) {
    return res.status(401).json({ error: "Please sign in" });
  }
  attach(req, user);
  next();
}

function requireUser(req, res, next) {
  requireSession(req, res, () => {
    if (req.user.mustChange) {
      return res.status(403).json({ error: "Change your password first" });
    }
    next();
  });
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: "Not allowed for your role" });
    }
    next();
  };
}

function setPassword(username, password, mustChange) {
  db.prepare("UPDATE users SET password = ?, must_change = ? WHERE username = ?").run(hashPassword(password), mustChange, username);
  db.prepare("DELETE FROM sessions WHERE username = ?").run(username);
}

function changePassword(username, current, next) {
  const user = db.prepare("SELECT password FROM users WHERE username = ?").get(username);
  if (!passwordMatches(current, user.password)) {
    return "Current password is wrong";
  }
  if (next.length < 12 || next === current) {
    return "New password needs 12 characters and must be different";
  }
  setPassword(username, next, 0);
  return null;
}

setInterval(() => {
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
}, HOUR).unref();

module.exports = { login, logout, requireUser, requireSession, requireRole, changePassword, setPassword };
