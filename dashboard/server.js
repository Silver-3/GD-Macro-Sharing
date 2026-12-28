const express = require("express");
const multer = require("multer");
const axios = require('axios');
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const session = require('express-session');
const fileStore = require('session-file-store')(session);

const db = require('../handlers/database.js');
const config = require('../config.js');
const macroReceived = require('../events/macroReceived.js');

const app = express();
const port = config.urls.port;

// behind a cloudflare tunnel: one trusted proxy hop sets X-Forwarded-For
app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"], // views use inline style attributes
      imgSrc: ["'self'", "data:", "https://cdn.discordapp.com", "https://cdn.pixabay.com"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
    },
  },
  strictTransportSecurity: {
    maxAge: 31536000,
    includeSubDomains: true,
  },
}));

app.use((req, res, next) => {
  const target = config.urls.base;

  if (req.headers.host !== target) {
    return res.redirect(301, `https://${target}${req.url}`);
  }

  // cloudflare tunnel tells us the original protocol via x-forwarded-proto
  if (req.headers['x-forwarded-proto'] === 'http') {
    return res.redirect(301, `https://${target}${req.originalUrl}`);
  }

  next();
});

const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});
app.use(globalLimiter);

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(session({
  store: new fileStore({
    // absolute path so the session folder doesn't depend on the process CWD
    path: path.join(__dirname, '..', 'sessions'),
    retries: 0,
    logFn: function() {}
  }),
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: true,
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 1000 * 60 * 60 * 24 * 7
  }
}));

const macrosFolder = path.join(__dirname, "../macros");
if (!fs.existsSync(macrosFolder)) {
  fs.mkdirSync(macrosFolder, {
    recursive: true
  });
}

const allowedUploadExtensions = new Set(Object.values(config.fileTypes).flat().map(ext => "." + ext));
allowedUploadExtensions.add(".json"); // "file.gdr.json" has extname ".json"

const MAX_UPLOAD_SIZE = 150 * 1024 * 1024;

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadFolder = path.join(macrosFolder, "uploads");

    if (!fs.existsSync(uploadFolder)) {
      fs.mkdirSync(uploadFolder, {
        recursive: true
      });
    }
    cb(null, uploadFolder);
  },
  filename: (req, file, cb) => {
    // server-generated name, never reuse the client filename (collisions/overwrites)
    cb(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_UPLOAD_SIZE
  },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();

    if (!allowedUploadExtensions.has(ext)) {
      const error = new Error("Unsupported file type");
      error.code = "UNSUPPORTED_FILE_TYPE";
      return cb(error);
    }

    cb(null, true);
  }
});

// strips path components, control chars and leading dots from the client-supplied
// filename; the file on disk keeps its UUID name, but this is what gets used as
// the Discord attachment name and for the >20mb rename
function sanitizeFileName(name) {
  let base = path
    .basename(String(name ?? "").replace(/\\/g, "/"))
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/^\.+/, "")
    .trim();

  const ext = path.extname(base).toLowerCase();
  const maxBaseLength = 100 - ext.length;
  if (base.length > maxBaseLength) base = base.slice(0, maxBaseLength) + ext;

  return base || `macro${ext}`;
}

const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

function requireLogin(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).send("You must be logged in to upload macros");
  }
  next();
}

const levelCache = new Map();
const LEVEL_CACHE_TTL = 10 * 60 * 1000;
const LEVEL_CACHE_MAX = 500;

async function fetchLevel(levelId) {
  const cached = levelCache.get(levelId);
  if (cached && Date.now() - cached.time < LEVEL_CACHE_TTL) return cached.data;

  let result;

  try {
    const response = await axios.get(
      `https://history.geometrydash.eu/api/v1/level/${encodeURIComponent(levelId)}/`,
      { timeout: 8000 }
    );

    if (response.status === 200 && response.data?.success !== false) {
      const data = response.data.records?.at(-1);
      const name = response.data.cache_level_name || data?.level_name;

      if (name) {
        result = {
          found: true,
          name,
          author: response.data.cache_username || data?.username,
        };
      }
    }
  } catch {}

  if (!result) {
    try {
      const params = new URLSearchParams({
        gameVersion: '22',
        binaryVersion: '42',
        gdw: '0',
        str: levelId,
        type: '0',
        secret: 'Wmfd2893gb7',
      });

      const response = await axios.post(
        'https://www.boomlings.com/database/getGJLevels21.php',
        params.toString(),
        {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': '',
            'Accept-Encoding': '',
            'Accept': '',
          },
          timeout: 8000,
          decompress: false,
        }
      );

      if (response.data && response.data !== '-1') {
        const [levelsRaw, creatorsRaw] = response.data.split('#');

        const levelData = {};
        const parts = levelsRaw.split(':');
        for (let i = 0; i < parts.length - 1; i += 2) {
          levelData[parts[i]] = parts[i + 1];
        }

        const creatorMap = {};
        creatorsRaw?.split('|').forEach(entry => {
          const [playerID, username] = entry.split(':');
          creatorMap[playerID] = username;
        });

        const name = levelData['2'];
        const author = creatorMap[levelData['6']] ?? 'Unknown';

        if (name) result = { found: true, name, author };
      }
    } catch {}
  }

  if (!result) result = { found: false };

  if (result.found) {
    if (levelCache.size >= LEVEL_CACHE_MAX) {
      levelCache.delete(levelCache.keys().next().value);
    }
    levelCache.set(levelId, { time: Date.now(), data: result });
  }

  return result;
}

module.exports.run = (client) => {
  app.use(async (req, res, next) => {
    res.locals.currentUser = null;

    if (req.session.userId) {
      try {
        res.locals.currentUser = await client.users.fetch(req.session.userId);
      } catch {}
    }

    next();
  });

  app.use(express.urlencoded({
    extended: true
  }));

  app.use(express.json());
  app.use(express.static(path.join(__dirname, "public")));

  // -- Website Routes --

  app.get('/', async (req, res) => {
    try {
      const counts = db.tally();

      const sortedAll = [...counts.entries()].sort(([, a], [, b]) => b - a);
      const totalMacros = sortedAll.reduce((sum, [, c]) => sum + c, 0);

      const buildEntry = async (userID, count, rank) => {
        try {
          const user = await client.users.fetch(userID);

          return {
            rank,
            username: user.globalName || user.username,
            avatar: user.displayAvatarURL({ size: 64 }),
            count,
            isMe: userID === req.session.userId
          };
        } catch (error) {
          return {
            rank,
            username: "Unknown User",
            avatar: null,
            count,
            isMe: false
          };
        }
      };

      const leaderboard = await Promise.all(
        sortedAll.slice(0, 10).map(([userID, count], i) => buildEntry(userID, count, i + 1))
      );

      // Only add an extra row if the viewer is logged in, has uploaded something,
      // and is not already in the top 10
      let myEntry = null;
      const me = req.session.userId;

      if (me && !leaderboard.some(u => u.isMe)) {
        const idx = sortedAll.findIndex(([id]) => id === me);

        if (idx !== -1) {
          myEntry = await buildEntry(me, sortedAll[idx][1], idx + 1);
        }
      }

      res.render('home', {
        leaderboard,
        myEntry,
        totalMacros
      });
    } catch (error) {
      res.render('home', {
        leaderboard: [],
        myEntry: null,
        totalMacros: 0
      });
    }
  });

  app.get('/auth', (req, res) => {
    res.render('auth');
  });

  app.get('/sign-in', (req, res) => {
    // only allow returning to relative paths on this site, never full URLs
    const requested = req.query.returnUrl || '/';
    const returnUrl = (requested === '/' || /^\/[^\/\\]/.test(requested)) ? requested : '/';

    // random state nonce, verified on the oauth callback to prevent login CSRF
    const state = crypto.randomBytes(16).toString('hex');
    req.session.oauthReturn = { state, returnUrl };

    res.redirect(`${config.urls.oauth2}&state=${state}`);
  });

  app.get('/browse-macros', (req, res) => {
    res.render('browse-macros', {
      fileTypes: config.fileTypes,
      serverId: config.serverId
    });
  });

  app.get("/upload-macro", (req, res) => {
    res.render('upload-macro', {
      showLoginModal: !req.session.userId,
      fileTypes: config.fileTypes
    });
  });

  app.get("/macro-uploaded", (req, res) => {
    res.render('macro-uploaded');
  });

  app.post("/upload-macro", requireLogin, uploadLimiter, (req, res, next) => {
    upload.single("macroFile")(req, res, (error) => {
      if (error) {
        if (error.code === "LIMIT_FILE_SIZE") {
          return res.status(413).send(`File is too large (max ${MAX_UPLOAD_SIZE / (1024 * 1024)}MB)`);
        }

        if (error.code === "UNSUPPORTED_FILE_TYPE") {
          return res.status(400).send("Unsupported file type");
        }

        return res.status(400).send("Upload failed");
      }

      next();
    });
  }, async (req, res) => {
    const userID = req.session.userId;

    let {
      name,
      author,
      id,
      noclip = "no",
      notes
    } = req.body;
    const file = req.file;

    if (!file) {
      return res.status(400).send("Missing upload file");
    }

    if (!name || !id) {
      return res.status(400).send("Missing macro details");
    }

    notes = notes || "";

    if (name.toLowerCase() === 'not found' && author == 'Unknown') {
      console.log(`Macro name and author is unknown, fetching level data...`);
      const data = await fetchLevel(id);

      if (data && data.found && data.name && data.author) {
        name = data.name;
        author = data.author;

        console.log(`Successfully fetched level: ${name} by ${author}`);
      } else {
        console.log(`Error: Level data not found or invalid from API.`);
      }
    }

    let fileType = path.extname(file.originalname).toLowerCase();
    if (fileType == '.json') fileType = '.gdr';
    if (fileType == '.re2') fileType = '.re';

    const safeName = name.replace(/ /g, "_");
    const fileInfo = {
      userID: userID,
      id,
      name: safeName,
      author,
      originalFileName: sanitizeFileName(file.originalname),
      filePath: file.path,
      size: Number((file.size / (1024 * 1024)).toFixed(2)),
      type: fileType,
      noclip: noclip == "true" ? "yes" : "no",
      notes
    };

    // await processing so the user only sees success if the macro was actually posted
    const processed = await macroReceived.run(fileInfo, client);
    if (processed) {
      res.redirect('/macro-uploaded');
    } else {
      res.status(500).send("Failed to process the macro. Please try again.");
    }
  });

  app.get("/download/:channelId/:option", async (req, res) => {
    const channelId = req.params.channelId;
    const option = req.params.option;

    // channelId must be a Discord snowflake and option one of the known values,
    // otherwise the path built below could escape the macros folder
    if (!/^\d{17,20}$/.test(channelId) || !["link", "download"].includes(option)) {
      return res.status(400).send("Invalid request");
    }

    const macrosRoot = path.resolve(__dirname, "..", "macros");
    const macroFolder = path.resolve(macrosRoot, channelId);

    if (!macroFolder.startsWith(macrosRoot + path.sep)) {
      return res.status(400).send("Invalid request");
    }

    if (option === "link") {
      if (fs.existsSync(macroFolder)) return res.send(`download/${channelId}/download`);

      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (!channel) return res.status(404).send(`Macro thread not found: [${channelId}]`);

      const messages = await channel.messages.fetch({
        limit: 10
      });
      const message = messages.find(msg => msg.attachments.size > 0);

      if (!message) return res.status(404).send(`Macro attachment not found: [${channelId}]`);

      const attachment = message.attachments.first();
      return res.send(attachment.url);
    } else {
      if (!fs.existsSync(macroFolder)) return res.status(404).send("Macro folder not found. Try run /updated-button in discord");

      const files = fs.readdirSync(macroFolder);
      if (files.length === 0) return res.status(404).send("No files found in macro folder.");

      const filePath = path.join(macroFolder, files[0]);

      return res.download(filePath, (error) => {
        if (!error) return;

        // clients disconnecting mid-download (cancelled, closed the tab, or the
        // tunnel dropped a long transfer) is normal for file serving, not a
        // server failure - don't log it as an error
        if (error.code === "ECONNABORTED") return;

        console.error("[ERROR] Download failed:", error);

        if (!res.headersSent && !res.destroyed) {
          res.status(500).send("Download failed");
        }
      });
    }
  });

  // -- API Routes --

  app.get('/api/me', async (req, res) => {
    if (!req.session.userId) {
      return res.json({
        user: null
      });
    }

    try {
      const user = await client.users.fetch(req.session.userId);
      res.json({
        user
      });
    } catch (error) {
      res.json({
        user: null
      });
    }
  });

  app.post('/api/logout', (req, res) => {
    req.session.destroy((error) => {
      if (error) {
        console.log(`[ERROR] Logout error: `, error);
        return res.status(500).json({ success: false, errror: "Could not log out" });
      }

      res.clearCookie('connect.sid');
      res.json({ success: true });
    })
  });

  app.get('/api/users/:userID', async (req, res) => {
    const userId = req.params.userID;

    if (!/^\d{17,20}$/.test(userId)) {
      return res.json({
        user: null
      });
    }

    try {
      const user = await client.users.fetch(userId);
      res.json({
        user: {
          id: user.id,
          username: user.username,
          globalName: user.globalName,
          displayAvatarURL: user.displayAvatarURL()
        }
      });
    } catch (error) {
      res.json({
        user: null
      });
    }
  });

  app.get('/api/macros', async (req, res) => {
    const macros = await db.all();
    res.json({
      macros
    });
  });

  app.get('/api/level/:levelID', async (req, res) => {
    const levelId = req.params.levelID;
    const data = await fetchLevel(levelId);

    if (data.found) {
      res.json({
        name: data.name,
        author: data.author
      });
    } else {
      res.json({
        error: "Level not found"
      });
    }
  });

  app.get('/api/oauth2', (req, res) => {
    res.json({
      url: config.urls.oauth2
    });
  });

  app.get('/api/config', (req, res) => {
    res.json({
      serverId: config.serverId,
      channels: config.channels,
      roles: config.roles
    });
  });

  app.get('/api/fileTypes', (req, res) => {
    res.json(config.fileTypes);
  });

  app.post('/api/auth/callback', async (req, res) => {
    const {
      code,
      state
    } = req.body;

    const oauthReturn = req.session.oauthReturn;

    if (!oauthReturn || !state || state !== oauthReturn.state) {
      return res.status(400).json({
        success: false,
        error: "Invalid or expired login state"
      });
    }

    delete req.session.oauthReturn;

    try {
      const tokenResponse = await axios.post('https://discord.com/api/oauth2/token', new URLSearchParams({
        client_id: client.user.id,
        client_secret: config.clientSecret,
        grant_type: 'authorization_code',
        code: code,
        redirect_uri: config.urls.full + 'auth',
      }).toString(), {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        }
      });

      const accessToken = tokenResponse.data.access_token;

      const userResponse = await axios.get('https://discord.com/api/users/@me', {
        headers: {
          authorization: `Bearer ${accessToken}`
        }
      });

      // regenerate so the pre-login session id is never valid after login
      req.session.regenerate((error) => {
        if (error) {
          console.error("[ERROR] Session regenerate error:", error);
          return res.status(500).json({
            success: false,
            error: "Authentication failed"
          });
        }

        req.session.userId = userResponse.data.id;
        res.json({
          success: true,
          returnUrl: oauthReturn.returnUrl
        });
      });
    } catch (error) {
      console.error("[ERROR] Discord Auth Error:", error.response?.data || error.message);
      res.status(500).json({
        success: false,
        error: "Authentication failed"
      });
    }
  });

  app.use((req, res) => {
    res.status(404).send("Not found");
  });

  // global error handler: generic message to the client, details server-side only
  app.use((error, req, res, next) => {
    console.error("[ERROR] Unhandled request error:", error);

    if (res.headersSent) return;

    res.status(error.status || 500).json({
      success: false,
      error: "Internal server error"
    });
  });

  app.listen(port, () => {
    console.log(`[INFO] Server is running at ${config.urls.base}`);
  });
}

module.exports.fetchLevel = fetchLevel;