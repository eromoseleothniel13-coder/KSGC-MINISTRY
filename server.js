require("dotenv").config();

const Brevo = require("@getbrevo/brevo");

const crypto = require("crypto");

require("dotenv").config();

const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const os = require("os");
const Database = require("better-sqlite3");
const path = require("path");
const { spawn } = require("child_process");
const multer = require("multer");
const ffmpegPath = require("ffmpeg-static");

const app = express();
const db = new Database(
    process.env.NODE_ENV === "production"
        ? "/var/data/ksgc.db"
        : path.join(__dirname, "ksgc.db")
);
const recordingStorageDirectory = path.resolve(__dirname, "..", "ksgc-recordings");
const recordingProcessProgress = new Map();
const isProduction = process.env.NODE_ENV === "production";
const sessionSecret = process.env.SESSION_SECRET;
const recordingProgressIdPattern =
    /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

if (isProduction && (!sessionSecret || sessionSecret.length < 32)) {
    throw new Error(
        "Set SESSION_SECRET to a random value of at least 32 characters in production."
    );
}
if (isProduction) {
    app.set("trust proxy", 1);
}

const audioMediaExtensions = new Set([
    ".aac", ".aif", ".aiff", ".amr", ".flac", ".m4a", ".mp3",
    ".oga", ".ogg", ".opus", ".wav", ".wma"
]);
const videoMediaExtensions = new Set([
    ".3gp", ".avi", ".flv", ".m4v", ".mkv", ".mov", ".mp4",
    ".mpeg", ".mpg", ".mts", ".m2ts", ".ts", ".webm", ".wmv"
]);
const acceptedMediaExtensions = new Set([
    ...audioMediaExtensions,
    ...videoMediaExtensions
]);
const mediaMimeTypes = new Map([
    [".aac", "audio/aac"],
    [".aif", "audio/aiff"],
    [".aiff", "audio/aiff"],
    [".amr", "audio/amr"],
    [".flac", "audio/flac"],
    [".m4a", "audio/mp4"],
    [".mp3", "audio/mpeg"],
    [".oga", "audio/ogg"],
    [".ogg", "audio/ogg"],
    [".opus", "audio/ogg"],
    [".wav", "audio/wav"],
    [".wma", "audio/x-ms-wma"],
    [".3gp", "video/3gpp"],
    [".avi", "video/x-msvideo"],
    [".flv", "video/x-flv"],
    [".m4v", "video/mp4"],
    [".mkv", "video/x-matroska"],
    [".mov", "video/quicktime"],
    [".mp4", "video/mp4"],
    [".mpeg", "video/mpeg"],
    [".mpg", "video/mpeg"],
    [".m2ts", "video/mp2t"],
    [".mts", "video/mp2t"],
    [".ts", "video/mp2t"],
    [".webm", "video/webm"],
    [".wmv", "video/x-ms-wmv"]
]);
const recordingUpload = multer({
    storage: multer.diskStorage({
        destination(req, file, callback) {
            if (req.recordingTempDirectory) {
                return callback(null, req.recordingTempDirectory);
            }
            fs.promises.mkdtemp(path.join(os.tmpdir(), "ksgc-noise-"))
                .then(directory => {
                    req.recordingTempDirectory = directory;
                    callback(null, directory);
                }, callback);
        },
        filename(req, file, callback) {
            const extension = path.extname(file.originalname).toLowerCase();
            const name = file.fieldname === "thumbnail"
                ? `thumbnail${thumbnailMimeTypes.has(file.mimetype)
                    ? thumbnailMimeTypes.get(file.mimetype)
                    : extension}`
                : `input${acceptedMediaExtensions.has(extension) ? extension : ""}`;
            callback(null, name);
        }
    }),
    limits: {
        fileSize: 500 * 1024 * 1024,
        files: 2
    },
    fileFilter(req, file, callback) {
        if (file.fieldname === "thumbnail") {
            if (!thumbnailMimeTypes.has(file.mimetype)) {
                return callback(new Error("Choose a JPEG, PNG, or WebP thumbnail."));
            }
            return callback(null, true);
        }
        const extension = path.extname(file.originalname).toLowerCase();
        const supportedMimeType =
            file.mimetype.startsWith("audio/") ||
            file.mimetype.startsWith("video/");

        if (!supportedMimeType && !acceptedMediaExtensions.has(extension)) {
            return callback(new Error("Choose an audio or video file."));
        }

        callback(null, true);
    }
});
const thumbnailMimeTypes = new Map([
    ["image/jpeg", ".jpg"],
    ["image/png", ".png"],
    ["image/webp", ".webp"]
]);
const thumbnailUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 5 * 1024 * 1024,
        files: 1
    },
    fileFilter(req, file, callback) {
        if (!thumbnailMimeTypes.has(file.mimetype)) {
            return callback(new Error("Choose a JPEG, PNG, or WebP thumbnail."));
        }

        callback(null, true);
    }
});
const recordingEditUpload = multer({
    storage: multer.diskStorage({
        destination(req, file, callback) {
            if (req.recordingEditTempDirectory) {
                return callback(null, req.recordingEditTempDirectory);
            }
            fs.promises.mkdtemp(path.join(os.tmpdir(), "ksgc-edit-upload-"))
                .then(directory => {
                    req.recordingEditTempDirectory = directory;
                    callback(null, directory);
                }, callback);
        },
        filename(req, file, callback) {
            callback(null, file.fieldname === "mediaFile" ? "replacement-media" : "replacement-thumbnail");
        }
    }),
    limits: {
        fileSize: 500 * 1024 * 1024,
        files: 2
    },
    fileFilter(req, file, callback) {
        if (file.fieldname === "thumbnail") {
            return callback(null, thumbnailMimeTypes.has(file.mimetype));
        }
        const extension = path.extname(file.originalname).toLowerCase();
        const supportedMimeType =
            file.mimetype.startsWith("audio/") ||
            file.mimetype.startsWith("video/");
        callback(
            null,
            supportedMimeType || acceptedMediaExtensions.has(extension)
        );
    }
});

// BREVO EMAIL CONNECTION
const { BrevoClient } = require("@getbrevo/brevo");

const brevo = new BrevoClient({
    apiKey: process.env.BREVO_API_KEY
});
const brevoSender = {
    name: "KSGC MINISTRY",
    email: "ksgcministry23@gmail.com"
};

// MIDDLEWARE
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(session({
    secret: sessionSecret || "ksgc-development-secret-change-before-deployment",
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: isProduction,
        maxAge: 24 * 60 * 60 * 1000
    }
}));

const financialAdminIdleTimeoutMs = 15 * 60 * 1000;

function isFinancialAdminSessionActive(req) {
    if (!req.session.financialAdmin) {
        return false;
    }

    const lastActivity = Number(req.session.financialAdminLastActivity || 0);
    if (
        !lastActivity ||
        Date.now() - lastActivity >= financialAdminIdleTimeoutMs
    ) {
        req.session.financialAdmin = false;
        req.session.financialAdminLastActivity = null;
        return false;
    }

    req.session.financialAdminLastActivity = Date.now();
    return true;
}

function requireFinancialAdmin(req, res, next) {
    res.set("Cache-Control", "no-store");
    if (!isFinancialAdminSessionActive(req)) {
        return res.status(401).json({
            message: "Your financial admin session has expired. Please sign in again."
        });
    }
    next();
}

// DATABASE
db.exec(`
    CREATE TABLE IF NOT EXISTS members (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        full_name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS password_resets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        code_hash TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        attempts INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS recordings (
        id TEXT PRIMARY KEY,
        recording_code TEXT NOT NULL UNIQUE,
        recording_code_date TEXT NOT NULL,
        title TEXT NOT NULL,
        preaching_date TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL CHECK (type IN ('audio', 'video')),
        mime_type TEXT NOT NULL,
        storage_name TEXT NOT NULL UNIQUE,
        noise_removed INTEGER NOT NULL DEFAULT 0,
        file_size INTEGER NOT NULL,
        thumbnail_name TEXT,
        thumbnail_mime_type TEXT,
        published_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS devotions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        devotion_date TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        scripture_reference TEXT NOT NULL DEFAULT '',
        scripture_text TEXT NOT NULL DEFAULT '',
        message TEXT NOT NULL,
        prayer TEXT NOT NULL DEFAULT '',
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        event_date TEXT NOT NULL,
        venue TEXT NOT NULL DEFAULT '',
        thumbnail_name TEXT,
        thumbnail_mime_type TEXT,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS recording_access_code_email_limits (
        member_id INTEGER PRIMARY KEY,
        sent_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS financial_transactions (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK (type IN ('offering', 'tithe', 'donation', 'expense')),
        amount_kobo INTEGER NOT NULL CHECK (amount_kobo > 0),
        transaction_date TEXT NOT NULL,
        service TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT '',
        contributor_name TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        recorded_by TEXT NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'voided')),
        voided_by TEXT,
        voided_at DATETIME,
        superseded_by TEXT,
        corrects_id TEXT
    );

    CREATE TABLE IF NOT EXISTS financial_activity_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        transaction_id TEXT,
        related_transaction_id TEXT,
        details TEXT NOT NULL DEFAULT '',
        occurred_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_recordings_published_at
    ON recordings(published_at);

    CREATE INDEX IF NOT EXISTS idx_events_event_date
    ON events(event_date);

    CREATE INDEX IF NOT EXISTS idx_financial_transactions_date_type
    ON financial_transactions(transaction_date, type, status);

    CREATE INDEX IF NOT EXISTS idx_financial_activity_time
    ON financial_activity_log(occurred_at);
`);

const lagosDateFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
});

function getLagosDateKey() {
    const parts = new Map(
        lagosDateFormatter.formatToParts(new Date())
            .map(part => [part.type, part.value])
    );
    return `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`;
}

function requireRecordingViewer(req, res, next) {
    res.set("Cache-Control", "private, no-store");
    if (!req.session.memberId && !req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in to view recordings."
        });
    }
    next();
}

function isRecordingMediaAdmin(req) {
    return Boolean(req.session.mediaAdmin && !req.session.memberId);
}

function requireRecordingUnlock(req, res, next) {
    requireRecordingViewer(req, res, () => {
        const recordingId = String(req.params.id);
        const unlockedRecordingIds = getCurrentUnlockedRecordingIds(req);
        if (
            isRecordingMediaAdmin(req) ||
            unlockedRecordingIds.has(recordingId)
        ) {
            return next();
        }
        return res.status(403).json({
            message: "Enter this recording's code to play it."
        });
    });
}

function getCurrentUnlockedRecordingIds(req) {
    const dateKey = getLagosDateKey();
    if (req.session.recordingUnlockDate !== dateKey) {
        req.session.unlockedRecordingIds = [];
        req.session.recordingUnlockDate = dateKey;
    }

    return new Set(
        Array.isArray(req.session.unlockedRecordingIds)
            ? req.session.unlockedRecordingIds
            : []
    );
}

const recordingColumns = new Set(
    db.prepare("PRAGMA table_info(recordings)").all()
        .map(column => column.name)
);
if (!recordingColumns.has("thumbnail_name")) {
    db.exec("ALTER TABLE recordings ADD COLUMN thumbnail_name TEXT");
}
if (!recordingColumns.has("thumbnail_mime_type")) {
    db.exec("ALTER TABLE recordings ADD COLUMN thumbnail_mime_type TEXT");
}
if (!recordingColumns.has("recording_code")) {
    db.exec("ALTER TABLE recordings ADD COLUMN recording_code TEXT");
}
if (!recordingColumns.has("recording_code_date")) {
    db.exec("ALTER TABLE recordings ADD COLUMN recording_code_date TEXT");
}
if (!recordingColumns.has("preaching_date")) {
    db.exec("ALTER TABLE recordings ADD COLUMN preaching_date TEXT");
}
db.exec(`
    UPDATE recordings
    SET preaching_date = substr(published_at, 1, 10)
    WHERE preaching_date IS NULL OR preaching_date = ''
`);
const recordingsWithoutCodes = db.prepare(`
    SELECT id
    FROM recordings
    WHERE recording_code IS NULL OR recording_code = ''
`).all();
const findRecordingCode = db.prepare(`
    SELECT 1
    FROM recordings
    WHERE recording_code = ?
`);
function generateUniqueRecordingCode() {
    let recordingCode;
    do {
        recordingCode = String(crypto.randomInt(0, 100000000))
            .padStart(8, "0");
    } while (findRecordingCode.get(recordingCode));
    return recordingCode;
}
const assignRecordingCode = db.prepare(`
    UPDATE recordings
    SET recording_code = ?
    WHERE id = ?
`);
for (const recording of recordingsWithoutCodes) {
    assignRecordingCode.run(
        generateUniqueRecordingCode(),
        recording.id
    );
}
db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS recordings_recording_code_unique
    ON recordings(recording_code)
`);
const refreshRecordingCodesForToday = db.transaction(() => {
    const dateKey = getLagosDateKey();
    const recordingsToRefresh = db.prepare(`
        SELECT id
        FROM recordings
        WHERE recording_code_date IS NULL
           OR recording_code_date <> ?
    `).all(dateKey);
    for (const recording of recordingsToRefresh) {
        db.prepare(`
            UPDATE recordings
            SET recording_code = ?, recording_code_date = ?
            WHERE id = ?
        `).run(
            generateUniqueRecordingCode(),
            dateKey,
            recording.id
        );
    }
});
refreshRecordingCodesForToday();
const eventColumns = new Set(
    db.prepare("PRAGMA table_info(events)").all()
        .map(column => column.name)
);
if (!eventColumns.has("thumbnail_name")) {
    db.exec("ALTER TABLE events ADD COLUMN thumbnail_name TEXT");
}
if (!eventColumns.has("thumbnail_mime_type")) {
    db.exec("ALTER TABLE events ADD COLUMN thumbnail_mime_type TEXT");
}
const financialTransactionTypes = new Set([
    "offering", "tithe", "donation", "expense"
]);

function isValidDateString(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }

    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value;
}

function getFinancialTransactionFields(body) {
    const type = String(body.type || "").trim();
    const amount = Number(body.amount);
    const amountKobo = Math.round(amount * 100);
    const transactionDate = String(body.transactionDate || "").trim();
    const service = String(body.service || "").trim();
    const category = String(body.category || "").trim();
    const contributorName = String(body.contributorName || "").trim();
    const description = String(body.description || "").trim();

    if (!financialTransactionTypes.has(type)) {
        return { error: "Choose a valid transaction type." };
    }
    if (
        !Number.isFinite(amount) ||
        amount <= 0 ||
        amount > 10000000000 ||
        !Number.isSafeInteger(amountKobo)
    ) {
        return { error: "Enter an amount greater than ₦0 and no more than ₦10 billion." };
    }
    if (!isValidDateString(transactionDate)) {
        return { error: "Choose a valid transaction date." };
    }
    if (type === "offering" && !service) {
        return { error: "Enter the service for this offering." };
    }
    if (type === "expense" && !category) {
        return { error: "Choose an expense category." };
    }
    if (
        service.length > 120 ||
        category.length > 120 ||
        contributorName.length > 160 ||
        description.length > 2000
    ) {
        return { error: "One or more transaction details are too long." };
    }

    return {
        fields: {
            type,
            amountKobo,
            transactionDate,
            service,
            category,
            contributorName,
            description
        }
    };
}

function logFinancialActivity(actor, action, transactionId, relatedId, details) {
    db.prepare(`
        INSERT INTO financial_activity_log
            (actor, action, transaction_id, related_transaction_id, details)
        VALUES (?, ?, ?, ?, ?)
    `).run(actor, action, transactionId, relatedId, details);
}

function getFinancialDateRange(period, dateValue) {
    if (!isValidDateString(dateValue)) {
        return null;
    }

    const selectedDate = new Date(`${dateValue}T00:00:00.000Z`);
    let startDate;
    let endDate;
    if (period === "daily") {
        startDate = selectedDate;
        endDate = selectedDate;
    } else if (period === "weekly") {
        const dayOffset = (selectedDate.getUTCDay() + 6) % 7;
        startDate = new Date(selectedDate);
        startDate.setUTCDate(selectedDate.getUTCDate() - dayOffset);
        endDate = new Date(startDate);
        endDate.setUTCDate(startDate.getUTCDate() + 6);
    } else if (period === "monthly") {
        startDate = new Date(Date.UTC(
            selectedDate.getUTCFullYear(),
            selectedDate.getUTCMonth(),
            1
        ));
        endDate = new Date(Date.UTC(
            selectedDate.getUTCFullYear(),
            selectedDate.getUTCMonth() + 1,
            0
        ));
    } else {
        return null;
    }

    return {
        from: startDate.toISOString().slice(0, 10),
        to: endDate.toISOString().slice(0, 10)
    };
}

function hasValidThumbnailSignature(file) {
    const data = file.buffer;
    if (file.mimetype === "image/jpeg") {
        return data.length >= 4 &&
            data[0] === 0xff && data[1] === 0xd8 &&
            data[data.length - 2] === 0xff && data[data.length - 1] === 0xd9;
    }
    if (file.mimetype === "image/png") {
        return data.length >= 8 &&
            data.subarray(0, 8).equals(
                Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
            );
    }
    return file.mimetype === "image/webp" &&
        data.length >= 12 &&
        data.toString("ascii", 0, 4) === "RIFF" &&
        data.toString("ascii", 8, 12) === "WEBP";
}

function setRecordingProcessProgress(id, progress, complete = false) {
    if (!recordingProgressIdPattern.test(id)) {
        return;
    }

    recordingProcessProgress.set(id, {
        progress: Math.max(1, Math.min(100, Math.round(progress))),
        complete
    });
    if (complete) {
        const timer = setTimeout(() => {
            recordingProcessProgress.delete(id);
        }, 60 * 1000);
        timer.unref();
    }
}

function runFfmpegWithProgress(binary, argumentsList, options, onProgress) {
    return new Promise((resolve, reject) => {
        const ffmpegArguments = argumentsList.slice();
        const logLevelIndex = ffmpegArguments.indexOf("-loglevel");
        if (logLevelIndex !== -1) {
            ffmpegArguments[logLevelIndex + 1] = "info";
        }
        ffmpegArguments.splice(
            ffmpegArguments.length - 1,
            0,
            "-progress", "pipe:1",
            "-nostats"
        );

        const child = spawn(binary, ffmpegArguments, {
            windowsHide: options.windowsHide,
            stdio: ["ignore", "pipe", "pipe"]
        });
        const maxBuffer = options.maxBuffer || 16 * 1024 * 1024;
        let standardError = "";
        let standardOutputRemainder = "";
        let durationSeconds;
        let outputTimeMicroseconds = 0;
        let settled = false;

        const timeout = setTimeout(() => {
            const error = new Error("Media processing timed out.");
            error.code = "ETIMEDOUT";
            child.kill();
            finish(error);
        }, options.timeout);

        function finish(error) {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            if (error) reject(error);
            else resolve();
        }

        child.stdout.on("data", chunk => {
            standardOutputRemainder += chunk.toString();
            const lines = standardOutputRemainder.split(/\r?\n/);
            standardOutputRemainder = lines.pop() || "";

            for (const line of lines) {
                const separator = line.indexOf("=");
                if (separator === -1) continue;
                const key = line.slice(0, separator);
                const value = line.slice(separator + 1);
                if (key === "out_time_us") {
                    outputTimeMicroseconds = Number(value);
                } else if (key === "out_time_ms") {
                    outputTimeMicroseconds = Number(value);
                } else if (
                    key === "progress" &&
                    durationSeconds > 0 &&
                    Number.isFinite(outputTimeMicroseconds)
                ) {
                    const percent = Math.max(
                        1,
                        Math.min(
                            99,
                            Math.floor(
                                outputTimeMicroseconds /
                                (durationSeconds * 1000000) * 100
                            )
                        )
                    );
                    onProgress(percent);
                }
            }
        });

        child.stderr.on("data", chunk => {
            standardError += chunk.toString();
            if (standardError.length > maxBuffer) {
                const error = new Error("Media processing output exceeded its limit.");
                error.code = "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
                child.kill();
                finish(error);
                return;
            }

            if (!durationSeconds) {
                const match = standardError.match(
                    /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/
                );
                if (match) {
                    durationSeconds =
                        Number(match[1]) * 3600 +
                        Number(match[2]) * 60 +
                        Number(match[3]);
                }
            }
        });

        child.once("error", finish);
        child.once("close", (code, signal) => {
            if (code === 0) {
                onProgress(100);
                finish();
                return;
            }

            const error = new Error(
                standardError.slice(-4000) ||
                `Media processing exited with ${signal || `code ${code}`}.`
            );
            error.code = "FFMPEG_ERROR";
            finish(error);
        });
    });
}


// PROTECT MEDIA ADMIN DASHBOARD
app.get("/media-admin.html", (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.redirect("/media-admin-login-portal.html");
    }

    res.sendFile(path.join(__dirname, "media-admin.html"));
});

app.get("/recording-edit.html", (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.redirect("/media-admin-login-portal.html");
    }

    res.sendFile(path.join(__dirname, "recording-edit.html"));
});

app.get("/financial-dashboard.html", (req, res) => {
    if (!isFinancialAdminSessionActive(req)) {
        return res.redirect("/financial-admin-login-portal.html");
    }

    res.set("Cache-Control", "no-store");
    res.sendFile(path.join(__dirname, "financial-dashboard.html"));
});

app.get("/", (req, res) => {
    res.set("Cache-Control", "no-store");
    const hasRegisteredMembers = db.prepare(`
        SELECT 1
        FROM members
        LIMIT 1
    `).get();
    res.sendFile(path.join(
        __dirname,
        hasRegisteredMembers ? "login.html" : "index.html"
    ));
});

app.get("/index.html", (req, res) => {
    res.redirect("/");
});

app.get("/register", (req, res) => {
    res.set("Cache-Control", "no-store");
    res.sendFile(path.join(__dirname, "index.html"));
});

app.get("/devotion.html", (req, res) => {
    if (!req.session.memberId) {
        return res.redirect("/login.html");
    }

    res.sendFile(path.join(__dirname, "devotion.html"));
});

app.get("/events.html", (req, res) => {
    if (!req.session.memberId) {
        return res.redirect("/login.html");
    }

    res.sendFile(path.join(__dirname, "events.html"));
});


// Protect members-only pages
app.get("/members.html", (req, res) => {
    if (!req.session.memberId) {
        return res.redirect("/login.html");
    }

    res.sendFile(path.join(__dirname, "members.html"));
});

app.get("/recordings.html", (req, res) => {
    if (!req.session.memberId) {
        return res.redirect("/login.html");
    }

    res.set("Cache-Control", "no-store");
    res.sendFile(path.join(__dirname, "recordings.html"));
});

// Serve other website files
app.use(express.static(path.join(__dirname)));

// MEMBER REGISTRATION
app.post("/api/register", async (req, res) => {
    try {
        const { fullName, email, password } = req.body;

        if (!fullName || !email || !password) {
            return res.status(400).json({
                message: "Please fill in all fields."
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                message: "Password must be at least 8 characters."
            });
        }

        const cleanEmail = email.trim().toLowerCase();

        const existingMember = db.prepare(
            "SELECT id FROM members WHERE email = ?"
        ).get(cleanEmail);

        if (existingMember) {
            return res.status(409).json({
                message: "This email is already registered. Please sign in."
            });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const result = db.prepare(`
            INSERT INTO members (full_name, email, password)
            VALUES (?, ?, ?)
        `).run(fullName.trim(), cleanEmail, hashedPassword);

        req.session.mediaAdmin = false;
        req.session.memberId = result.lastInsertRowid;
        req.session.unlockedRecordingIds = [];

        return res.status(201).json({
            message: "Account created successfully."
        });

    } catch (error) {
        console.error("Registration error:", error);

        return res.status(500).json({
            message: "Unable to create your account."
        });
    }
});

// MEMBER LOGIN
app.post("/api/login", async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                message: "Enter your email and password."
            });
        }

        const member = db.prepare(
            "SELECT * FROM members WHERE email = ?"
        ).get(email.trim().toLowerCase());

        if (!member) {
            return res.status(401).json({
                message: "Invalid email or password."
            });
        }

        const passwordMatches = await bcrypt.compare(
            password,
            member.password
        );

        if (!passwordMatches) {
            return res.status(401).json({
                message: "Invalid email or password."
            });
        }

        req.session.mediaAdmin = false;
        req.session.memberId = member.id;
        req.session.unlockedRecordingIds = [];

        return res.json({
            message: "Login successful."
        });

    } catch (error) {
        console.error("Login error:", error);

        return res.status(500).json({
            message: "Unable to sign in."
        });
    }
});


// MEDIA ADMIN LOGIN
app.post("/api/media-admin-login", async (req, res) => {
    const name = String(req.body.name || "").trim();
    const password = String(req.body.password || "");

    if (
        name !== process.env.MEDIA_ADMIN_NAME ||
        password !== process.env.MEDIA_ADMIN_PASSWORD
    ) {
        return res.status(401).json({
            message: "Invalid admin name or password."
        });
    }

    req.session.memberId = null;
    req.session.unlockedRecordingIds = [];
    req.session.mediaAdmin = true;

    res.json({
        message: "Media Admin login successful!",
        redirect: "/media-admin.html"
    });
});

app.post("/api/financial-admin-login", async (req, res) => {
    const name = String(req.body.name || "").trim();
    const password = String(req.body.password || "");
    const configuredName = process.env.FINANCIAL_ADMIN_NAME;
    const configuredPassword = process.env.FINANCIAL_ADMIN_PASSWORD;
    const configuredPasswordHash =
        process.env.FINANCIAL_ADMIN_PASSWORD_HASH;

    if (
        !configuredName ||
        (!configuredPasswordHash &&
            (!configuredPassword || configuredPassword.length < 12))
    ) {
        return res.status(503).json({
            message: "Financial admin credentials are not configured. Set FINANCIAL_ADMIN_NAME and FINANCIAL_ADMIN_PASSWORD_HASH (recommended) or a 12-character minimum FINANCIAL_ADMIN_PASSWORD."
        });
    }

    let passwordMatches = false;
    try {
        if (password.length >= 12) {
            if (configuredPasswordHash) {
                passwordMatches = await bcrypt.compare(
                    password,
                    configuredPasswordHash
                );
            } else if (password.length === configuredPassword.length) {
                passwordMatches = crypto.timingSafeEqual(
                    Buffer.from(password),
                    Buffer.from(configuredPassword)
                );
            }
        }
    } catch (error) {
        console.error("Financial admin password verification failed:", error);
        return res.status(500).json({
            message: "Unable to verify financial admin credentials."
        });
    }

    if (name !== configuredName || !passwordMatches) {
        return res.status(401).json({
            message: "Invalid financial admin name or password."
        });
    }

    try {
        await new Promise((resolve, reject) => {
            req.session.regenerate(error => {
                if (error) reject(error);
                else resolve();
            });
        });
    } catch (error) {
        console.error("Financial admin session creation failed:", error);
        return res.status(500).json({
            message: "Unable to create a financial admin session."
        });
    }

    req.session.financialAdmin = true;
    req.session.financialAdminName = configuredName;
    req.session.financialAdminLastActivity = Date.now();
    res.json({
        message: "Financial admin login successful.",
        redirect: "/financial-dashboard.html"
    });
});

app.post("/api/financial/logout", (req, res) => {
    req.session.financialAdmin = false;
    req.session.financialAdminName = null;
    req.session.financialAdminLastActivity = null;
    res.json({ message: "Financial admin logged out." });
});

app.get("/healthz", (req, res) => {
    try {
        db.prepare("SELECT 1 AS ok").get();
        res.set("Cache-Control", "no-store");
        res.json({ status: "ok" });
    } catch (error) {
        console.error("Application health check failed:", error);
        res.status(503).json({ status: "unavailable" });
    }
});

app.get("/api/financial/session", requireFinancialAdmin, (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({
        adminName: req.session.financialAdminName,
        idleTimeoutMs: financialAdminIdleTimeoutMs
    });
});

app.get("/api/financial/dashboard", requireFinancialAdmin, (req, res) => {
    const totals = {
        offering: 0,
        tithe: 0,
        donation: 0,
        expense: 0
    };
    const rows = db.prepare(`
        SELECT type, COALESCE(SUM(amount_kobo), 0) AS amount_kobo
        FROM financial_transactions
        WHERE status = 'active'
        GROUP BY type
    `).all();
    rows.forEach(row => {
        totals[row.type] = row.amount_kobo;
    });

    const monthly = db.prepare(`
        SELECT substr(transaction_date, 1, 7) AS month,
            COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_kobo ELSE 0 END), 0)
                AS expenses_kobo,
            COALESCE(SUM(CASE WHEN type != 'expense' THEN amount_kobo ELSE 0 END), 0)
                AS income_kobo
        FROM financial_transactions
        WHERE status = 'active'
            AND transaction_date >= date('now', 'start of month', '-5 months')
        GROUP BY substr(transaction_date, 1, 7)
        ORDER BY month
    `).all();

    res.set("Cache-Control", "no-store");
    res.json({
        totals: {
            ...totals,
            income: totals.offering + totals.tithe + totals.donation
        },
        monthly
    });
});

app.get("/api/financial/transactions", requireFinancialAdmin, (req, res) => {
    const type = String(req.query.type || "");
    const from = String(req.query.from || "");
    const to = String(req.query.to || "");
    const includeVoided = req.query.includeVoided === "true";
    if (type && !financialTransactionTypes.has(type)) {
        return res.status(400).json({
            message: "Choose a valid transaction type."
        });
    }
    if (
        (from && !isValidDateString(from)) ||
        (to && !isValidDateString(to)) ||
        (from && to && from > to)
    ) {
        return res.status(400).json({
            message: "Choose a valid date range."
        });
    }

    const conditions = [];
    const parameters = [];
    if (!includeVoided) {
        conditions.push("status = 'active'");
    }
    if (type) {
        conditions.push("type = ?");
        parameters.push(type);
    }
    if (from) {
        conditions.push("transaction_date >= ?");
        parameters.push(from);
    }
    if (to) {
        conditions.push("transaction_date <= ?");
        parameters.push(to);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const transactions = db.prepare(`
        SELECT id, type, amount_kobo, transaction_date, service, category,
               contributor_name, description, recorded_by, created_at,
               status, voided_by, voided_at, superseded_by, corrects_id
        FROM financial_transactions
        ${where}
        ORDER BY transaction_date DESC, created_at DESC, id DESC
    `).all(...parameters);
    const activeConditions = ["status = 'active'"];
    const activeParameters = [];
    if (type) {
        activeConditions.push("type = ?");
        activeParameters.push(type);
    }
    if (from) {
        activeConditions.push("transaction_date >= ?");
        activeParameters.push(from);
    }
    if (to) {
        activeConditions.push("transaction_date <= ?");
        activeParameters.push(to);
    }
    const activeSummary = db.prepare(`
        SELECT COUNT(*) AS count,
               COALESCE(SUM(amount_kobo), 0) AS amount_kobo
        FROM financial_transactions
        WHERE ${activeConditions.join(" AND ")}
    `).get(...activeParameters);

    res.set("Cache-Control", "no-store");
    res.json({
        transactions,
        activeCount: activeSummary.count,
        activeTotalKobo: activeSummary.amount_kobo
    });
});

app.post("/api/financial/transactions", requireFinancialAdmin, (req, res) => {
    const result = getFinancialTransactionFields(req.body);
    if (result.error) {
        return res.status(400).json({ message: result.error });
    }

    const transactionId = crypto.randomUUID();
    const fields = result.fields;
    const actor = req.session.financialAdminName;
    try {
        db.transaction(() => {
            db.prepare(`
                INSERT INTO financial_transactions
                    (id, type, amount_kobo, transaction_date, service,
                     category, contributor_name, description, recorded_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
                transactionId,
                fields.type,
                fields.amountKobo,
                fields.transactionDate,
                fields.service,
                fields.category,
                fields.contributorName,
                fields.description,
                actor
            );
            logFinancialActivity(
                actor,
                "recorded",
                transactionId,
                null,
                JSON.stringify({
                    type: fields.type,
                    amountKobo: fields.amountKobo,
                    transactionDate: fields.transactionDate
                })
            );
        }).immediate();
    } catch (error) {
        console.error("Financial transaction creation failed:", error);
        return res.status(500).json({
            message: "Unable to save the financial transaction."
        });
    }

    res.status(201).json({
        message: "Financial transaction recorded.",
        transaction: db.prepare(`
            SELECT * FROM financial_transactions WHERE id = ?
        `).get(transactionId)
    });
});

app.post(
    "/api/financial/transactions/:id/correct",
    requireFinancialAdmin,
    (req, res) => {
        const existing = db.prepare(`
            SELECT id, type, amount_kobo, status
            FROM financial_transactions
            WHERE id = ?
        `).get(String(req.params.id));
        if (!existing) {
            return res.status(404).json({
                message: "Financial transaction not found."
            });
        }
        if (existing.status !== "active") {
            return res.status(409).json({
                message: "This transaction has already been corrected or voided."
            });
        }

        const result = getFinancialTransactionFields(req.body);
        if (result.error) {
            return res.status(400).json({ message: result.error });
        }
        const correctionReason = String(req.body.correctionReason || "").trim();
        if (!correctionReason || correctionReason.length > 1000) {
            return res.status(400).json({
                message: "Enter a reason for editing up to 1,000 characters."
            });
        }

        const replacementId = crypto.randomUUID();
        const fields = result.fields;
        const actor = req.session.financialAdminName;
        try {
            db.transaction(() => {
                const voidResult = db.prepare(`
                    UPDATE financial_transactions
                    SET status = 'voided', voided_by = ?,
                        voided_at = CURRENT_TIMESTAMP, superseded_by = ?
                    WHERE id = ? AND status = 'active'
                `).run(actor, replacementId, existing.id);
                if (!voidResult.changes) {
                    throw new Error("TRANSACTION_ALREADY_CHANGED");
                }
                db.prepare(`
                    INSERT INTO financial_transactions
                        (id, type, amount_kobo, transaction_date, service,
                         category, contributor_name, description, recorded_by,
                         corrects_id)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `).run(
                    replacementId,
                    fields.type,
                    fields.amountKobo,
                    fields.transactionDate,
                    fields.service,
                    fields.category,
                    fields.contributorName,
                    fields.description,
                    actor,
                    existing.id
                );
                logFinancialActivity(
                    actor,
                    "corrected",
                    existing.id,
                    replacementId,
                    JSON.stringify({
                        reason: correctionReason,
                        oldType: existing.type,
                        oldAmountKobo: existing.amount_kobo,
                        newType: fields.type,
                        newAmountKobo: fields.amountKobo,
                        transactionDate: fields.transactionDate
                    })
                );
            }).immediate();
        } catch (error) {
            if (error.message === "TRANSACTION_ALREADY_CHANGED") {
                return res.status(409).json({
                    message: "This transaction has already been corrected or voided."
                });
            }
            console.error("Financial transaction correction failed:", error);
            return res.status(500).json({
                message: "Unable to save the transaction edit."
            });
        }

        res.json({
            message: "Transaction updated. The original remains in the audit history.",
            transaction: db.prepare(`
                SELECT * FROM financial_transactions WHERE id = ?
            `).get(replacementId)
        });
    }
);

app.delete(
    "/api/financial/transactions/:id",
    requireFinancialAdmin,
    (req, res) => {
        const transactionId = String(req.params.id);
        const existing = db.prepare(`
            SELECT id, type, amount_kobo, transaction_date, status
            FROM financial_transactions
            WHERE id = ?
        `).get(transactionId);
        if (!existing) {
            return res.status(404).json({
                message: "Financial transaction not found."
            });
        }
        if (existing.status !== "active") {
            return res.status(409).json({
                message: "This transaction has already been corrected or voided."
            });
        }

        const actor = req.session.financialAdminName;
        try {
            db.transaction(() => {
                const update = db.prepare(`
                    UPDATE financial_transactions
                    SET status = 'voided', voided_by = ?,
                        voided_at = CURRENT_TIMESTAMP
                    WHERE id = ? AND status = 'active'
                `).run(actor, transactionId);
                if (!update.changes) {
                    throw new Error("TRANSACTION_ALREADY_CHANGED");
                }
                logFinancialActivity(
                    actor,
                    "voided",
                    transactionId,
                    null,
                    JSON.stringify({
                        type: existing.type,
                        amountKobo: existing.amount_kobo,
                        transactionDate: existing.transaction_date
                    })
                );
            }).immediate();
        } catch (error) {
            if (error.message === "TRANSACTION_ALREADY_CHANGED") {
                return res.status(409).json({
                    message: "This transaction has already been corrected or voided."
                });
            }
            console.error("Financial transaction void failed:", error);
            return res.status(500).json({
                message: "Unable to void the financial transaction."
            });
        }

        res.json({
            message: "Transaction deleted from active records and retained in the audit history."
        });
    }
);

app.get("/api/financial/reports", requireFinancialAdmin, (req, res) => {
    const period = String(req.query.period || "");
    const dateValue = String(req.query.date || "");
    const range = getFinancialDateRange(period, dateValue);
    if (!range) {
        return res.status(400).json({
            message: "Choose a valid report period and date."
        });
    }

    const transactions = db.prepare(`
        SELECT id, type, amount_kobo, transaction_date, service, category,
               description, recorded_by
        FROM financial_transactions
        WHERE status = 'active' AND transaction_date BETWEEN ? AND ?
        ORDER BY transaction_date ASC, created_at ASC, id ASC
    `).all(range.from, range.to);
    const totals = {
        offering: 0,
        tithe: 0,
        donation: 0,
        expense: 0
    };
    transactions.forEach(transaction => {
        totals[transaction.type] += transaction.amount_kobo;
    });
    res.set("Cache-Control", "no-store");
    res.json({
        period,
        ...range,
        totals: {
            ...totals,
            income: totals.offering + totals.tithe + totals.donation
        },
        transactions
    });
});

app.get("/api/financial/activity", requireFinancialAdmin, (req, res) => {
    const activity = db.prepare(`
        SELECT id, actor, action, transaction_id,
               related_transaction_id, details, occurred_at
        FROM financial_activity_log
        ORDER BY occurred_at DESC, id DESC
        LIMIT 200
    `).all();
    res.set("Cache-Control", "no-store");
    res.json({ activity });
});

app.get("/api/financial/backup", requireFinancialAdmin, (req, res) => {
    const backupPath = path.join(
        os.tmpdir(),
        `ksgc-financial-backup-${crypto.randomUUID()}.sqlite`
    );
    let backupDb;
    try {
        logFinancialActivity(
            req.session.financialAdminName,
            "backup_downloaded",
            null,
            null,
            "Financial database backup downloaded."
        );
        backupDb = new Database(backupPath);
        backupDb.exec(`
            CREATE TABLE financial_transactions (
                id TEXT PRIMARY KEY,
                type TEXT NOT NULL,
                amount_kobo INTEGER NOT NULL,
                transaction_date TEXT NOT NULL,
                service TEXT NOT NULL,
                category TEXT NOT NULL,
                contributor_name TEXT NOT NULL,
                description TEXT NOT NULL,
                recorded_by TEXT NOT NULL,
                created_at DATETIME NOT NULL,
                status TEXT NOT NULL,
                voided_by TEXT,
                voided_at DATETIME,
                superseded_by TEXT,
                corrects_id TEXT
            );
            CREATE TABLE financial_activity_log (
                id INTEGER PRIMARY KEY,
                actor TEXT NOT NULL,
                action TEXT NOT NULL,
                transaction_id TEXT,
                related_transaction_id TEXT,
                details TEXT NOT NULL,
                occurred_at DATETIME NOT NULL
            );
            CREATE INDEX idx_financial_backup_date
            ON financial_transactions(transaction_date, type, status);
        `);

        const transactionRows = db.prepare(`
            SELECT * FROM financial_transactions
            ORDER BY transaction_date, created_at, id
        `).all();
        const activityRows = db.prepare(`
            SELECT * FROM financial_activity_log
            ORDER BY occurred_at, id
        `).all();
        backupDb.transaction(() => {
            const insertTransaction = backupDb.prepare(`
                INSERT INTO financial_transactions VALUES
                    (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            transactionRows.forEach(row => {
                insertTransaction.run(
                    row.id, row.type, row.amount_kobo, row.transaction_date,
                    row.service, row.category, row.contributor_name,
                    row.description, row.recorded_by, row.created_at, row.status,
                    row.voided_by, row.voided_at, row.superseded_by,
                    row.corrects_id
                );
            });
            const insertActivity = backupDb.prepare(`
                INSERT INTO financial_activity_log VALUES
                    (?, ?, ?, ?, ?, ?, ?)
            `);
            activityRows.forEach(row => {
                insertActivity.run(
                    row.id, row.actor, row.action, row.transaction_id,
                    row.related_transaction_id, row.details, row.occurred_at
                );
            });
        }).immediate();
        backupDb.close();
        backupDb = null;
    } catch (error) {
        console.error("Financial database backup failed:", error);
        if (backupDb && backupDb.open) {
            backupDb.close();
        }
        try {
            fs.rmSync(backupPath, { force: true });
        } catch (cleanupError) {
            console.error("Financial backup temporary-file cleanup failed:", cleanupError);
        }
        return res.status(500).json({
            message: "Unable to create the financial database backup."
        });
    }

    res.set("Cache-Control", "no-store");
    res.download(
        backupPath,
        `ksgc-financial-backup-${new Date().toISOString().slice(0, 10)}.sqlite`,
        error => {
            fs.promises.rm(backupPath, { force: true }).catch(cleanupError => {
                console.error("Financial backup temporary-file cleanup failed:", cleanupError);
            });
            if (error) {
                console.error("Financial database backup download failed:", error);
                if (!res.headersSent) {
                    res.status(500).json({
                        message: "Unable to download the financial database backup."
                    });
                }
            }
        }
    );
});

// PUBLISH A MEDIA RECORDING
app.post("/api/media/recordings", (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in as a media administrator."
        });
    }

    recordingUpload.fields([
        { name: "mediaFile", maxCount: 1 },
        { name: "thumbnail", maxCount: 1 }
    ])(req, res, async uploadError => {
        const tempDirectory = req.recordingTempDirectory;
        const cleanUp = async () => {
            if (!tempDirectory) return;
            try {
                await fs.promises.rm(tempDirectory, {
                    recursive: true,
                    force: true
                });
            } catch (error) {
                console.error("Recording temporary-file cleanup failed:", error);
            }
        };

        let stage = "validation";
        let storedFilePath;
        let thumbnailName;
        let thumbnailMimeType;
        let storedThumbnailPath;
        const mediaFile = req.files?.mediaFile?.[0];
        const thumbnailFile = req.files?.thumbnail?.[0];
        try {
            if (uploadError) {
                console.error("Recording upload failed:", uploadError);
                const tooLarge = uploadError.code === "LIMIT_FILE_SIZE";
                const invalidMedia =
                    uploadError.message === "Choose an audio or video file.";
                const invalidThumbnail =
                    uploadError.message === "Choose a JPEG, PNG, or WebP thumbnail.";
                const status = tooLarge
                    ? 413
                    : invalidMedia || invalidThumbnail ||
                        uploadError instanceof multer.MulterError
                        ? 400
                        : 500;

                return res.status(status).json({
                    message: tooLarge
                        ? "The file must be 500 MB or smaller."
                        : invalidMedia
                            ? uploadError.message
                            : invalidThumbnail
                                ? uploadError.message
                            : "Unable to receive the uploaded file."
                });
            }

            if (!mediaFile || mediaFile.size === 0) {
                return res.status(400).json({
                    message: "Choose an audio or video file to publish."
                });
            }

            if (thumbnailFile) {
                if (thumbnailFile.size > 5 * 1024 * 1024) {
                    return res.status(413).json({
                        message: "The thumbnail must be 5 MB or smaller."
                    });
                }
                const thumbnailData = await fs.promises.readFile(thumbnailFile.path);
                if (!hasValidThumbnailSignature({
                    buffer: thumbnailData,
                    mimetype: thumbnailFile.mimetype
                })) {
                    return res.status(400).json({
                        message: "The thumbnail file is not a valid JPEG, PNG, or WebP image."
                    });
                }
            }

            const title = String(req.body.title || "").trim();
            const preachingDate = String(req.body.preachingDate || "").trim();
            const description = String(req.body.description || "").trim();
            const type = String(req.body.type || "");
            const removeNoise = String(req.body.removeNoise || "");
            const progressId = String(req.body.progressId || "");

            if (!title || title.length > 150) {
                return res.status(400).json({
                    message: "Enter a recording title up to 150 characters."
                });
            }

            if (!isValidDateString(preachingDate)) {
                return res.status(400).json({
                    message: "Choose a valid date for when the preaching was done."
                });
            }

            if (description.length > 2000) {
                return res.status(400).json({
                    message: "The description must be 2,000 characters or fewer."
                });
            }

            if (!["audio", "video"].includes(type)) {
                return res.status(400).json({
                    message: "Choose whether this recording is audio or video."
                });
            }

            if (!["yes", "no"].includes(removeNoise)) {
                return res.status(400).json({
                    message: "Choose whether to remove background noise."
                });
            }
            if (
                removeNoise === "yes" &&
                !recordingProgressIdPattern.test(progressId)
            ) {
                return res.status(400).json({
                    message: "Unable to track noise-removal progress. Refresh the page and try again."
                });
            }

            const extension = path.extname(mediaFile.originalname).toLowerCase();
            const isVideo =
                mediaFile.mimetype.startsWith("video/") ||
                videoMediaExtensions.has(extension);
            const isAudio =
                mediaFile.mimetype.startsWith("audio/") ||
                audioMediaExtensions.has(extension);

            if ((!isAudio && !isVideo) || type !== (isVideo ? "video" : "audio")) {
                return res.status(400).json({
                    message: "The selected recording type must match the uploaded file."
                });
            }

            let mimeType = mediaFile.mimetype;
            if (!mimeType.startsWith(`${type}/`)) {
                mimeType = mediaMimeTypes.get(extension) ||
                    (isVideo ? "video/mp4" : "audio/mpeg");
            }

            let fileToPublish = mediaFile.path;
            let publishedMimeType = mimeType;
            const noiseRemoved = removeNoise === "yes";

            if (noiseRemoved) {
                if (!ffmpegPath) {
                    return res.status(503).json({
                        message: "Media processing is not available on this server."
                    });
                }

                stage = "processing";
                const outputPath = path.join(
                    tempDirectory,
                    isVideo ? "processed-video.mp4" : "processed-audio.mp3"
                );
                const audioFilter = "afftdn=nr=24:nf=-25:tn=0";
                const ffmpegArguments = isVideo
                    ? [
                        "-hide_banner", "-loglevel", "error", "-y",
                        "-i", mediaFile.path,
                        "-map", "0:v:0",
                        "-map", "0:a:0",
                        "-c:v", "libx264",
                        "-preset", "veryfast",
                        "-crf", "23",
                        "-af", audioFilter,
                        "-c:a", "aac",
                        "-b:a", "192k",
                        "-movflags", "+faststart",
                        "-f", "mp4",
                        outputPath
                    ]
                    : [
                        "-hide_banner", "-loglevel", "error", "-y",
                        "-i", mediaFile.path,
                        "-map", "0:a:0",
                        "-af", audioFilter,
                        "-c:a", "libmp3lame",
                        "-b:a", "192k",
                        "-f", "mp3",
                        outputPath
                    ];

                setRecordingProcessProgress(progressId, 1);
                await runFfmpegWithProgress(ffmpegPath, ffmpegArguments, {
                    timeout: 20 * 60 * 1000,
                    maxBuffer: 16 * 1024 * 1024,
                    windowsHide: true
                }, progress => {
                    setRecordingProcessProgress(progressId, progress);
                });
                setRecordingProcessProgress(progressId, 100, true);

                fileToPublish = outputPath;
                publishedMimeType = isVideo ? "video/mp4" : "audio/mpeg";
            }

            stage = "storage";
            await fs.promises.mkdir(recordingStorageDirectory, {
                recursive: true
            });

            const id = crypto.randomUUID();
            const recordingCode = generateUniqueRecordingCode();
            const recordingCodeDate = getLagosDateKey();
            const storageName = id;
            storedFilePath = path.join(recordingStorageDirectory, storageName);
            await fs.promises.copyFile(
                fileToPublish,
                storedFilePath,
                fs.constants.COPYFILE_EXCL
            );
            const fileSize = (await fs.promises.stat(storedFilePath)).size;

            if (thumbnailFile) {
                await fs.promises.mkdir(recordingStorageDirectory, {
                    recursive: true
                });
                const extension = thumbnailMimeTypes.get(thumbnailFile.mimetype);
                thumbnailName = `${crypto.randomUUID()}${extension}`;
                thumbnailMimeType = thumbnailFile.mimetype;
                storedThumbnailPath = path.join(
                    recordingStorageDirectory,
                    thumbnailName
                );
                await fs.promises.writeFile(
                    storedThumbnailPath,
                    await fs.promises.readFile(thumbnailFile.path),
                    { flag: "wx" }
                );
            }

            try {
                db.prepare(`
                    INSERT INTO recordings
                    (id, recording_code, recording_code_date, title, preaching_date, description, type, mime_type, storage_name,
                     noise_removed, file_size, thumbnail_name,
                     thumbnail_mime_type)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `).run(
                    id,
                    recordingCode,
                    recordingCodeDate,
                    title,
                    preachingDate,
                    description,
                    type,
                    publishedMimeType,
                    storageName,
                    noiseRemoved ? 1 : 0,
                    fileSize,
                    thumbnailName || null,
                    thumbnailMimeType || null
                );
            } catch (error) {
                await fs.promises.rm(storedFilePath, { force: true });
                storedFilePath = undefined;
                if (storedThumbnailPath) {
                    await fs.promises.rm(storedThumbnailPath, { force: true });
                }
                throw error;
            }

            return res.status(201).json({
                message: noiseRemoved
                    ? "Noise reduced and recording published."
                    : "Recording published.",
                recording: {
                    id,
                    title,
                    preachingDate,
                    description,
                    type,
                    mimeType: publishedMimeType,
                    noiseRemoved,
                    fileSize
                }
            });
        } catch (error) {
            console.error("Recording publish failed:", error);
            recordingProcessProgress.delete(
                String(req.body.progressId || "")
            );
            if (storedFilePath) {
                try {
                    await fs.promises.rm(storedFilePath, { force: true });
                } catch (cleanupError) {
                    console.error("Published-file rollback failed:", cleanupError);
                }
            }

            const processingFailed = stage === "processing";
            const timedOut = error.code === "ETIMEDOUT";
            return res.status(processingFailed ? (timedOut ? 504 : 422) : 500).json({
                message: processingFailed
                    ? "Unable to remove background noise from this media. For video, make sure it has an audio track."
                    : "Unable to publish this recording. Please try again."
            });
        } finally {
            await cleanUp();
        }
    });
});

app.patch("/api/media/recordings/:id", (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in as a media administrator."
        });
    }

    recordingEditUpload.fields([
        { name: "thumbnail", maxCount: 1 },
        { name: "mediaFile", maxCount: 1 }
    ])(req, res, async uploadError => {
        let workingDirectory;
        let newMediaPath;
        let newThumbnailPath;
        let committed = false;
        let stage = "validation";
        workingDirectory = req.recordingEditTempDirectory;

        try {
            if (uploadError) {
                const tooLarge = uploadError.code === "LIMIT_FILE_SIZE";
                return res.status(tooLarge ? 413 : 400).json({
                    message: tooLarge
                        ? "The thumbnail must be 5 MB or smaller."
                        : uploadError.message
                });
            }

            const thumbnailFile = req.files?.thumbnail?.[0];
            const mediaFile = req.files?.mediaFile?.[0];

            const recording = db.prepare(`
                SELECT id, title, description, type, mime_type, storage_name,
                       preaching_date, noise_removed, file_size, thumbnail_name,
                       thumbnail_mime_type
                FROM recordings
                WHERE id = ?
            `).get(req.params.id);
            if (!recording) {
                return res.status(404).json({
                    message: "Recording not found."
                });
            }

            const title = String(req.body.title || "").trim();
            const preachingDate = String(req.body.preachingDate || "").trim();
            const description = String(req.body.description || "").trim();
            const type = String(req.body.type || recording.type);
            const removeNoise = String(req.body.removeNoise || "");
            const progressId = String(req.body.progressId || "");
            if (!title || title.length > 150) {
                return res.status(400).json({
                    message: "Enter a recording title up to 150 characters."
                });
            }
            if (!isValidDateString(preachingDate)) {
                return res.status(400).json({
                    message: "Choose a valid date for when the preaching was done."
                });
            }
            if (description.length > 2000) {
                return res.status(400).json({
                    message: "Enter a recording description up to 2000 characters."
                });
            }
            if (!["audio", "video"].includes(type)) {
                return res.status(400).json({
                    message: "Choose whether this recording is audio or video."
                });
            }
            if (type !== recording.type && !mediaFile) {
                return res.status(400).json({
                    message: "Replace the recording file when changing its type."
                });
            }
            if (removeNoise && removeNoise !== "yes") {
                return res.status(400).json({
                    message: "Invalid noise-removal option."
                });
            }
            if (
                removeNoise === "yes" &&
                !recordingProgressIdPattern.test(progressId)
            ) {
                return res.status(400).json({
                    message: "Unable to track noise-removal progress. Refresh the page and try again."
                });
            }
            if (thumbnailFile) {
                const thumbnailData = await fs.promises.readFile(thumbnailFile.path);
                if (!hasValidThumbnailSignature({
                    buffer: thumbnailData,
                    mimetype: thumbnailFile.mimetype
                })) {
                    return res.status(400).json({
                        message: "The thumbnail file is not a valid JPEG, PNG, or WebP image."
                    });
                }
            }
            if (mediaFile) {
                if (mediaFile.size === 0) {
                    return res.status(400).json({
                        message: "Choose a non-empty audio or video file."
                    });
                }
                const extension = path.extname(mediaFile.originalname).toLowerCase();
                const isVideo =
                    mediaFile.mimetype.startsWith("video/") ||
                    videoMediaExtensions.has(extension);
                const isAudio =
                    mediaFile.mimetype.startsWith("audio/") ||
                    audioMediaExtensions.has(extension);
                if (!isVideo && !isAudio) {
                    return res.status(400).json({
                        message: "Choose an audio or video file."
                    });
                }
                if (type !== (isVideo ? "video" : "audio")) {
                    return res.status(400).json({
                        message: "The recording type must match the replacement file."
                    });
                }
            }

            let storageName = recording.storage_name;
            let mimeType = recording.mime_type;
            let fileSize = recording.file_size;
            let noiseRemoved = recording.noise_removed;

            if (mediaFile && removeNoise !== "yes") {
                stage = "storage";
                storageName = crypto.randomUUID();
                newMediaPath = path.join(
                    recordingStorageDirectory,
                    storageName
                );
                await fs.promises.mkdir(recordingStorageDirectory, {
                    recursive: true
                });
                await fs.promises.copyFile(
                    mediaFile.path,
                    newMediaPath,
                    fs.constants.COPYFILE_EXCL
                );
                fileSize = (await fs.promises.stat(newMediaPath)).size;
                const extension = path.extname(mediaFile.originalname).toLowerCase();
                mimeType = mediaFile.mimetype;
                if (!mimeType.startsWith(`${type}/`)) {
                    mimeType = mediaMimeTypes.get(extension) ||
                        (type === "video" ? "video/mp4" : "audio/mpeg");
                }
                noiseRemoved = 0;
            }

            if (removeNoise === "yes") {
                if (!ffmpegPath) {
                    return res.status(503).json({
                        message: "Media processing is not available on this server."
                    });
                }

                stage = "processing";
                workingDirectory = workingDirectory ||
                    await fs.promises.mkdtemp(
                        path.join(os.tmpdir(), "ksgc-edit-")
                    );
                const sourcePath = mediaFile
                    ? mediaFile.path
                    : path.join(
                        recordingStorageDirectory,
                        recording.storage_name
                    );
                const outputPath = path.join(
                    workingDirectory,
                    type === "video"
                        ? "processed-video.mp4"
                        : "processed-audio.mp3"
                );
                const audioFilter = "afftdn=nr=24:nf=-25:tn=0";
                const ffmpegArguments = type === "video"
                    ? [
                        "-hide_banner", "-loglevel", "error", "-y",
                        "-i", sourcePath,
                        "-map", "0:v:0",
                        "-map", "0:a:0",
                        "-c:v", "libx264",
                        "-preset", "veryfast",
                        "-crf", "23",
                        "-af", audioFilter,
                        "-c:a", "aac",
                        "-b:a", "192k",
                        "-movflags", "+faststart",
                        "-f", "mp4",
                        outputPath
                    ]
                    : [
                        "-hide_banner", "-loglevel", "error", "-y",
                        "-i", sourcePath,
                        "-map", "0:a:0",
                        "-af", audioFilter,
                        "-c:a", "libmp3lame",
                        "-b:a", "192k",
                        "-f", "mp3",
                        outputPath
                    ];

                setRecordingProcessProgress(progressId, 1);
                await runFfmpegWithProgress(ffmpegPath, ffmpegArguments, {
                    timeout: 20 * 60 * 1000,
                    maxBuffer: 16 * 1024 * 1024,
                    windowsHide: true
                }, progress => {
                    setRecordingProcessProgress(progressId, progress);
                });
                setRecordingProcessProgress(progressId, 100, true);

                storageName = crypto.randomUUID();
                newMediaPath = path.join(
                    recordingStorageDirectory,
                    storageName
                );
                await fs.promises.copyFile(
                    outputPath,
                    newMediaPath,
                    fs.constants.COPYFILE_EXCL
                );
                fileSize = (await fs.promises.stat(newMediaPath)).size;
                mimeType = type === "video"
                    ? "video/mp4"
                    : "audio/mpeg";
                noiseRemoved = 1;
            }

            let thumbnailName = recording.thumbnail_name;
            let thumbnailMimeType = recording.thumbnail_mime_type;
            if (thumbnailFile) {
                stage = "storage";
                await fs.promises.mkdir(recordingStorageDirectory, {
                    recursive: true
                });
                const extension = thumbnailMimeTypes.get(thumbnailFile.mimetype);
                thumbnailName = `${crypto.randomUUID()}${extension}`;
                newThumbnailPath = path.join(
                    recordingStorageDirectory,
                    thumbnailName
                );
                const thumbnailData = await fs.promises.readFile(thumbnailFile.path);
                await fs.promises.writeFile(
                    newThumbnailPath,
                    thumbnailData,
                    { flag: "wx" }
                );
                thumbnailMimeType = thumbnailFile.mimetype;
            }

            stage = "database";
            await fs.promises.mkdir(recordingStorageDirectory, {
                recursive: true
            });
            db.prepare(`
                UPDATE recordings
                SET title = ?, preaching_date = ?, description = ?, type = ?, storage_name = ?, mime_type = ?,
                    noise_removed = ?, file_size = ?, thumbnail_name = ?,
                    thumbnail_mime_type = ?
                WHERE id = ?
            `).run(
                title,
                preachingDate,
                description,
                type,
                storageName,
                mimeType,
                noiseRemoved,
                fileSize,
                thumbnailName,
                thumbnailMimeType,
                recording.id
            );
            committed = true;

            let cleanupWarning = false;
            const oldFiles = [];
            if (newMediaPath) {
                oldFiles.push(path.join(
                    recordingStorageDirectory,
                    recording.storage_name
                ));
            }
            if (thumbnailFile && recording.thumbnail_name) {
                oldFiles.push(path.join(
                    recordingStorageDirectory,
                    recording.thumbnail_name
                ));
            }
            for (const oldFile of oldFiles) {
                try {
                    await fs.promises.rm(oldFile, { force: true });
                } catch (error) {
                    cleanupWarning = true;
                    console.error("Replaced recording-file cleanup failed:", error);
                }
            }

            return res.json({
                message: cleanupWarning
                    ? "Recording updated, but an old stored file could not be removed."
                    : removeNoise === "yes"
                        ? "Recording updated and background noise removed."
                        : "Recording updated.",
                recording: {
                    id: recording.id,
                    title,
                    preachingDate,
                    noiseRemoved: Boolean(noiseRemoved),
                    hasThumbnail: Boolean(thumbnailName)
                }
            });
        } catch (error) {
            console.error("Recording update failed:", error);
            recordingProcessProgress.delete(
                String(req.body.progressId || "")
            );
            if (!committed) {
                for (const filePath of [newMediaPath, newThumbnailPath]) {
                    if (!filePath) continue;
                    try {
                        await fs.promises.rm(filePath, { force: true });
                    } catch (cleanupError) {
                        console.error("Recording update rollback failed:", cleanupError);
                    }
                }
            }

            const processingFailed = stage === "processing";
            return res.status(
                processingFailed
                    ? (error.code === "ETIMEDOUT" ? 504 : 422)
                    : 500
            ).json({
                message: processingFailed
                    ? "Unable to remove background noise from this media. For video, make sure it has an audio track."
                    : "Unable to update this recording. Please try again."
            });
        } finally {
            const temporaryDirectory =
                req.recordingEditTempDirectory || workingDirectory;
            if (temporaryDirectory) {
                try {
                    await fs.promises.rm(temporaryDirectory, {
                        recursive: true,
                        force: true
                    });
                } catch (error) {
                    console.error("Recording edit temporary-file cleanup failed:", error);
                }
            }
        }
    });
});

app.delete("/api/media/recordings/:id", (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in as a media administrator."
        });
    }

    const recording = db.prepare(`
        SELECT storage_name, thumbnail_name
        FROM recordings
        WHERE id = ?
    `).get(req.params.id);
    if (!recording) {
        return res.status(404).json({
            message: "Recording not found."
        });
    }

    db.prepare("DELETE FROM recordings WHERE id = ?").run(req.params.id);
    let cleanupWarning = false;
    for (const name of [recording.storage_name, recording.thumbnail_name]) {
        if (!name) continue;
        try {
            fs.rmSync(path.join(recordingStorageDirectory, name), {
                force: true
            });
        } catch (error) {
            cleanupWarning = true;
            console.error("Deleted recording-file cleanup failed:", error);
        }
    }

    res.json({
        message: cleanupWarning
            ? "Recording deleted, but a stored file could not be removed."
            : "Recording deleted."
    });
});

app.get("/api/media/processing/:id", (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in as a media administrator."
        });
    }

    const status = recordingProcessProgress.get(req.params.id);
    res.json(status || { progress: 1, complete: false });
});

app.post("/api/media/devotion", (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in as a media administrator."
        });
    }

    const devotionDate = String(req.body.devotionDate || "").trim();
    const title = String(req.body.title || "").trim();
    const scriptureReference =
        String(req.body.scriptureReference || "").trim();
    const scriptureText = String(req.body.scriptureText || "").trim();
    const message = String(req.body.message || "").trim();
    const prayer = String(req.body.prayer || "").trim();
    const parsedDate = new Date(`${devotionDate}T00:00:00.000Z`);

    if (
        !/^\d{4}-\d{2}-\d{2}$/.test(devotionDate) ||
        Number.isNaN(parsedDate.getTime()) ||
        parsedDate.toISOString().slice(0, 10) !== devotionDate
    ) {
        return res.status(400).json({
            message: "Choose a valid devotion date."
        });
    }
    if (!title || title.length > 150 || !message || message.length > 8000) {
        return res.status(400).json({
            message: "Enter a title up to 150 characters and a message up to 8,000 characters."
        });
    }
    if (
        scriptureReference.length > 250 ||
        scriptureText.length > 8000 ||
        prayer.length > 4000
    ) {
        return res.status(400).json({
            message: "The scripture reference, scripture text, or prayer is too long."
        });
    }

    db.prepare(`
        INSERT INTO devotions
            (devotion_date, title, scripture_reference, scripture_text, message, prayer)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(devotion_date) DO UPDATE SET
            title = excluded.title,
            scripture_reference = excluded.scripture_reference,
            scripture_text = excluded.scripture_text,
            message = excluded.message,
            prayer = excluded.prayer,
            updated_at = CURRENT_TIMESTAMP
    `).run(
        devotionDate,
        title,
        scriptureReference,
        scriptureText,
        message,
        prayer
    );

    res.status(201).json({
        message: "Daily devotion published.",
        devotionDate
    });
});

app.get("/api/media/devotions", (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in as a media administrator."
        });
    }

    const devotions = db.prepare(`
        SELECT id, devotion_date, title, scripture_reference,
               scripture_text, message, prayer
        FROM devotions
        ORDER BY devotion_date DESC, id DESC
    `).all();
    res.json({ devotions });
});

app.patch("/api/media/devotions/:id", (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in as a media administrator."
        });
    }

    const id = Number(req.params.id);
    const devotionDate = String(req.body.devotionDate || "").trim();
    const title = String(req.body.title || "").trim();
    const scriptureReference =
        String(req.body.scriptureReference || "").trim();
    const scriptureText = String(req.body.scriptureText || "").trim();
    const message = String(req.body.message || "").trim();
    const prayer = String(req.body.prayer || "").trim();
    const parsedDate = new Date(`${devotionDate}T00:00:00.000Z`);

    if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).json({ message: "Choose a valid devotion." });
    }
    if (
        !/^\d{4}-\d{2}-\d{2}$/.test(devotionDate) ||
        Number.isNaN(parsedDate.getTime()) ||
        parsedDate.toISOString().slice(0, 10) !== devotionDate
    ) {
        return res.status(400).json({ message: "Choose a valid devotion date." });
    }
    if (!title || title.length > 150 || !message || message.length > 8000) {
        return res.status(400).json({
            message: "Enter a title up to 150 characters and a message up to 8,000 characters."
        });
    }
    if (
        scriptureReference.length > 250 ||
        scriptureText.length > 8000 ||
        prayer.length > 4000
    ) {
        return res.status(400).json({
            message: "The scripture reference, scripture text, or prayer is too long."
        });
    }

    try {
        const result = db.prepare(`
            UPDATE devotions
            SET devotion_date = ?, title = ?, scripture_reference = ?,
                scripture_text = ?, message = ?, prayer = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(
            devotionDate,
            title,
            scriptureReference,
            scriptureText,
            message,
            prayer,
            id
        );
        if (!result.changes) {
            return res.status(404).json({ message: "Devotion not found." });
        }
    } catch (error) {
        if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
            return res.status(409).json({
                message: "A devotion already exists for that date."
            });
        }
        console.error("Devotion update failed:", error);
        return res.status(500).json({ message: "Unable to update devotion." });
    }

    res.json({ message: "Daily devotion updated." });
});

app.delete("/api/media/devotions/:id", (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in as a media administrator."
        });
    }

    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).json({ message: "Choose a valid devotion." });
    }
    const result = db.prepare("DELETE FROM devotions WHERE id = ?").run(id);
    if (!result.changes) {
        return res.status(404).json({ message: "Devotion not found." });
    }
    res.json({ message: "Daily devotion deleted." });
});

app.get("/api/devotion", (req, res) => {
    if (!req.session.memberId && !req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in to view the daily devotion."
        });
    }

    const devotion = db.prepare(`
        SELECT devotion_date, title, scripture_reference,
               scripture_text, message, prayer
        FROM devotions
        ORDER BY devotion_date DESC
        LIMIT 1
    `).get();
    res.json({ devotion: devotion || null });
});

app.post("/api/media/events", (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in as a media administrator."
        });
    }

    thumbnailUpload.single("thumbnail")(req, res, async uploadError => {
        if (uploadError) {
            const tooLarge = uploadError.code === "LIMIT_FILE_SIZE";
            return res.status(tooLarge ? 413 : 400).json({
                message: tooLarge
                    ? "The thumbnail must be 5 MB or smaller."
                    : uploadError.message || "Unable to receive the event thumbnail."
            });
        }

        const title = String(req.body.title || "").trim();
        const description = String(req.body.description || "").trim();
        const venue = String(req.body.venue || "").trim();
        const eventDate = String(req.body.eventDate || "").trim();
        const timestamp = Date.parse(eventDate);
        const thumbnailFile = req.file;

        if (!title || title.length > 150) {
            return res.status(400).json({
                message: "Enter an event title up to 150 characters."
            });
        }
        if (!eventDate || Number.isNaN(timestamp)) {
            return res.status(400).json({
                message: "Choose a valid event date and time."
            });
        }
        if (description.length > 2000 || venue.length > 250) {
            return res.status(400).json({
                message: "The event description or venue is too long."
            });
        }
        if (thumbnailFile && !hasValidThumbnailSignature(thumbnailFile)) {
            return res.status(400).json({
                message: "The thumbnail file is not a valid JPEG, PNG, or WebP image."
            });
        }

        const id = crypto.randomUUID();
        let thumbnailName = null;
        try {
            if (thumbnailFile) {
                await fs.promises.mkdir(recordingStorageDirectory, {
                    recursive: true
                });
                thumbnailName = `${crypto.randomUUID()}${thumbnailMimeTypes.get(thumbnailFile.mimetype)}`;
                await fs.promises.writeFile(
                    path.join(recordingStorageDirectory, thumbnailName),
                    thumbnailFile.buffer,
                    { flag: "wx" }
                );
            }
            const normalizedEventDate = new Date(timestamp).toISOString();
            db.prepare(`
                INSERT INTO events
                    (id, title, description, event_date, venue,
                     thumbnail_name, thumbnail_mime_type)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(
                id,
                title,
                description,
                normalizedEventDate,
                venue,
                thumbnailName,
                thumbnailFile ? thumbnailFile.mimetype : null
            );
            return res.status(201).json({
                message: "Event published.",
                event: {
                    id,
                    title,
                    description,
                    event_date: normalizedEventDate,
                    venue,
                    has_thumbnail: Boolean(thumbnailName)
                }
            });
        } catch (error) {
            console.error("Event publish failed:", error);
            if (thumbnailName) {
                try {
                    await fs.promises.rm(
                        path.join(recordingStorageDirectory, thumbnailName),
                        { force: true }
                    );
                } catch (cleanupError) {
                    console.error("Event thumbnail rollback failed:", cleanupError);
                }
            }
            return res.status(500).json({
                message: "Unable to publish event."
            });
        }
    });
});

app.patch("/api/media/events/:id", (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in as a media administrator."
        });
    }

    thumbnailUpload.single("thumbnail")(req, res, async uploadError => {
        if (uploadError) {
            const tooLarge = uploadError.code === "LIMIT_FILE_SIZE";
            return res.status(tooLarge ? 413 : 400).json({
                message: tooLarge
                    ? "The thumbnail must be 5 MB or smaller."
                    : uploadError.message || "Unable to receive the event thumbnail."
            });
        }

        const id = String(req.params.id);
        const event = db.prepare(`
            SELECT thumbnail_name, thumbnail_mime_type
            FROM events
            WHERE id = ?
        `).get(id);
        if (!event) {
            return res.status(404).json({ message: "Event not found." });
        }

        const title = String(req.body.title || "").trim();
        const description = String(req.body.description || "").trim();
        const venue = String(req.body.venue || "").trim();
        const eventDate = String(req.body.eventDate || "").trim();
        const timestamp = Date.parse(eventDate);
        const thumbnailFile = req.file;
        if (!title || title.length > 150) {
            return res.status(400).json({
                message: "Enter an event title up to 150 characters."
            });
        }
        if (!eventDate || Number.isNaN(timestamp)) {
            return res.status(400).json({
                message: "Choose a valid event date and time."
            });
        }
        if (description.length > 2000 || venue.length > 250) {
            return res.status(400).json({
                message: "The event description or venue is too long."
            });
        }
        if (thumbnailFile && !hasValidThumbnailSignature(thumbnailFile)) {
            return res.status(400).json({
                message: "The thumbnail file is not a valid JPEG, PNG, or WebP image."
            });
        }

        let replacementThumbnailName;
        try {
            if (thumbnailFile) {
                await fs.promises.mkdir(recordingStorageDirectory, {
                    recursive: true
                });
                replacementThumbnailName =
                    `${crypto.randomUUID()}${thumbnailMimeTypes.get(thumbnailFile.mimetype)}`;
                await fs.promises.writeFile(
                    path.join(recordingStorageDirectory, replacementThumbnailName),
                    thumbnailFile.buffer,
                    { flag: "wx" }
                );
            }
            const normalizedEventDate = new Date(timestamp).toISOString();
            db.prepare(`
                UPDATE events
                SET title = ?, description = ?, event_date = ?, venue = ?,
                    thumbnail_name = ?, thumbnail_mime_type = ?
                WHERE id = ?
            `).run(
                title,
                description,
                normalizedEventDate,
                venue,
                replacementThumbnailName || event.thumbnail_name,
                thumbnailFile ? thumbnailFile.mimetype : event.thumbnail_mime_type,
                id
            );
        } catch (error) {
            console.error("Event update failed:", error);
            if (replacementThumbnailName) {
                try {
                    await fs.promises.rm(
                        path.join(recordingStorageDirectory, replacementThumbnailName),
                        { force: true }
                    );
                } catch (cleanupError) {
                    console.error("Event thumbnail rollback failed:", cleanupError);
                }
            }
            return res.status(500).json({ message: "Unable to update event." });
        }

        if (replacementThumbnailName && event.thumbnail_name) {
            try {
                await fs.promises.rm(
                    path.join(recordingStorageDirectory, event.thumbnail_name),
                    { force: true }
                );
            } catch (error) {
                console.error("Replaced event thumbnail cleanup failed:", error);
            }
        }
        res.json({ message: "Event updated." });
    });
});

app.delete("/api/media/events/:id", async (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in as a media administrator."
        });
    }

    const event = db.prepare(`
        SELECT thumbnail_name FROM events WHERE id = ?
    `).get(String(req.params.id));
    if (!event) {
        return res.status(404).json({ message: "Event not found." });
    }
    db.prepare("DELETE FROM events WHERE id = ?").run(String(req.params.id));

    let cleanupWarning = false;
    if (event.thumbnail_name) {
        try {
            await fs.promises.rm(
                path.join(recordingStorageDirectory, event.thumbnail_name),
                { force: true }
            );
        } catch (error) {
            cleanupWarning = true;
            console.error("Deleted event thumbnail cleanup failed:", error);
        }
    }
    res.json({
        message: cleanupWarning
            ? "Event deleted, but its stored thumbnail could not be removed."
            : "Event deleted."
    });
});

app.get("/api/events", (req, res) => {
    if (!req.session.memberId && !req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in to view events."
        });
    }

    const events = db.prepare(`
        SELECT id, title, description, event_date, venue,
               thumbnail_name IS NOT NULL AS has_thumbnail
        FROM events
        ORDER BY event_date ASC, id ASC
    `).all();
    res.json({ events });
});

app.get("/api/events/:id/thumbnail", (req, res) => {
    if (!req.session.memberId && !req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in to view event thumbnails."
        });
    }

    const thumbnail = db.prepare(`
        SELECT thumbnail_name, thumbnail_mime_type
        FROM events
        WHERE id = ?
    `).get(String(req.params.id));
    if (!thumbnail || !thumbnail.thumbnail_name) {
        return res.status(404).json({ message: "Event thumbnail not found." });
    }

    res.sendFile(
        path.join(recordingStorageDirectory, thumbnail.thumbnail_name),
        {
            headers: {
                "Content-Type": thumbnail.thumbnail_mime_type,
                "Content-Disposition": "inline",
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff"
            }
        },
        error => {
            if (error) {
                console.error("Event thumbnail response failed:", error);
                if (!res.headersSent) {
                    const unavailable =
                        error.code === "ENOENT" || error.status === 404;
                    res.status(unavailable ? 404 : 500).json({
                        message: unavailable
                            ? "Event thumbnail is unavailable."
                            : "Unable to load event thumbnail."
                    });
                }
            }
        }
    );
});

app.post("/api/recordings/:id/access-code", (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!req.session.memberId) {
        return res.status(401).json({
            message: "Please sign in to unlock recordings."
        });
    }

    refreshRecordingCodesForToday();
    const recordingId = String(req.params.id);
    const recording = db.prepare(`
        SELECT recording_code
        FROM recordings
        WHERE id = ?
    `).get(recordingId);
    if (!recording) {
        return res.status(404).json({
            message: "Recording not found."
        });
    }

    const now = Date.now();
    const attemptWindowMs = 15 * 60 * 1000;
    const attemptWindowStartedAt = Number(
        req.session.recordingCodeAttemptWindowStartedAt || 0
    );
    if (
        !attemptWindowStartedAt ||
        now < attemptWindowStartedAt ||
        now - attemptWindowStartedAt >= attemptWindowMs
    ) {
        req.session.recordingCodeAttemptWindowStartedAt = now;
        req.session.recordingCodeAttempts = 0;
    }

    const attempts = Number(req.session.recordingCodeAttempts || 0);
    if (attempts >= 5) {
        return res.status(429).json({
            message: "Too many incorrect codes. Please try again in 15 minutes."
        });
    }

    const submittedCode = String(req.body && req.body.code || "").trim();
    const submitted = Buffer.from(submittedCode);
    const expected = Buffer.from(recording.recording_code);
    const isValidCode =
        /^\d{8}$/.test(submittedCode) &&
        submitted.length === expected.length &&
        crypto.timingSafeEqual(submitted, expected);
    if (!isValidCode) {
        req.session.recordingCodeAttempts = attempts + 1;
        return res.status(401).json({
            message: "That code is incorrect for this recording."
        });
    }

    delete req.session.recordingCodeAttempts;
    delete req.session.recordingCodeAttemptWindowStartedAt;
    db.prepare(`
        UPDATE recordings
        SET recording_code = ?, recording_code_date = ?
        WHERE id = ?
    `).run(
        generateUniqueRecordingCode(),
        getLagosDateKey(),
        recordingId
    );
    const unlockedRecordingIds = getCurrentUnlockedRecordingIds(req);
    unlockedRecordingIds.add(recordingId);
    req.session.unlockedRecordingIds = [...unlockedRecordingIds];
    res.json({
        message: "Recording unlocked."
    });
});

app.post("/api/recordings/:id/access-code/email", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!req.session.memberId) {
        return res.status(401).json({
            message: "Please sign in to request the recording code."
        });
    }

    const member = db.prepare(`
        SELECT full_name, email
        FROM members
        WHERE id = ?
    `).get(req.session.memberId);
    if (!member) {
        return res.status(401).json({
            message: "Your member session is no longer valid. Please sign in again."
        });
    }
    refreshRecordingCodesForToday();
    const recording = db.prepare(`
        SELECT title, recording_code
        FROM recordings
        WHERE id = ?
    `).get(String(req.params.id));
    if (!recording) {
        return res.status(404).json({
            message: "Recording not found."
        });
    }
    if (!process.env.BREVO_API_KEY) {
        return res.status(503).json({
            message: "Email delivery is not configured. Please contact the media team."
        });
    }

    const now = Date.now();
    const resendCooldownMs = 5 * 60 * 1000;
    const retryAfterSeconds = db.transaction(() => {
        const previousRequest = db.prepare(`
            SELECT sent_at
            FROM recording_access_code_email_limits
            WHERE member_id = ?
        `).get(req.session.memberId);

        if (previousRequest) {
            const remainingMs =
                previousRequest.sent_at + resendCooldownMs - now;
            if (remainingMs > 0) {
                return Math.ceil(remainingMs / 1000);
            }
        }

        db.prepare(`
            INSERT INTO recording_access_code_email_limits (member_id, sent_at)
            VALUES (?, ?)
            ON CONFLICT(member_id) DO UPDATE SET sent_at = excluded.sent_at
        `).run(req.session.memberId, now);
        return 0;
    })();

    if (retryAfterSeconds > 0) {
        res.set("Retry-After", String(retryAfterSeconds));
        return res.status(429).json({
            message: `A code was emailed recently. Please check your inbox or try again in ${retryAfterSeconds} seconds.`
        });
    }

    try {
        await brevo.transactionalEmails.sendTransacEmail({
            sender: brevoSender,
            to: [{
                email: member.email,
                name: member.full_name
            }],
            subject: "K.S.G.C Recording Access Code",
            textContent:
                `The code for "${recording.title}" is ${recording.recording_code}. ` +
                "Enter it on that recording's card to unlock it. " +
                "If you did not request this, you can ignore this email.",
            htmlContent:
                "<p>Your requested recording access code is:</p>" +
                `<p style="font-size:28px;font-weight:bold;letter-spacing:4px">${recording.recording_code}</p>` +
                "<p>Enter it on the matching recording's card to unlock it.</p>" +
                "<p>If you did not request this, you can ignore this email.</p>"
        });

        return res.status(202).json({
            message: "This recording's code was emailed to the address on your member account."
        });
    } catch (error) {
        console.error("Recording code email failed:", error);
        db.prepare(`
            DELETE FROM recording_access_code_email_limits
            WHERE member_id = ? AND sent_at = ?
        `).run(req.session.memberId, now);
        return res.status(502).json({
            message: "Unable to send the code by email. Please try again later."
        });
    }
});

app.get("/api/recordings", requireRecordingViewer, (req, res) => {
    refreshRecordingCodesForToday();
    const isMediaAdmin = isRecordingMediaAdmin(req);
    const recordingCodeField = isMediaAdmin
        ? "recording_code"
        : "NULL AS recording_code";
    const unlockedRecordingIds = isMediaAdmin
        ? new Set()
        : getCurrentUnlockedRecordingIds(req);
    const recordings = db.prepare(`
        SELECT id, ${recordingCodeField}, title, description, type, mime_type,
               preaching_date, noise_removed, file_size, published_at,
               thumbnail_name IS NOT NULL AS has_thumbnail
        FROM recordings
        ORDER BY preaching_date DESC, published_at DESC, id DESC
    `).all().map(recording => ({
        ...recording,
        is_unlocked: Boolean(
            isMediaAdmin ||
            unlockedRecordingIds.has(recording.id)
        )
    }));

    res.json({ recordings });
});

app.get("/api/recordings/:id/thumbnail", requireRecordingViewer, (req, res) => {
    const thumbnail = db.prepare(`
        SELECT thumbnail_name, thumbnail_mime_type
        FROM recordings
        WHERE id = ?
    `).get(req.params.id);
    if (!thumbnail || !thumbnail.thumbnail_name) {
        return res.status(404).json({
            message: "Recording thumbnail not found."
        });
    }

    res.sendFile(
        path.join(recordingStorageDirectory, thumbnail.thumbnail_name),
        {
            headers: {
                "Content-Type": thumbnail.thumbnail_mime_type,
                "Content-Disposition": "inline",
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff"
            }
        },
        error => {
            if (error) {
                console.error("Recording thumbnail response failed:", error);
                if (!res.headersSent) {
                    res.status(error.code === "ENOENT" ? 404 : 500).json({
                        message: error.code === "ENOENT"
                            ? "Recording thumbnail is unavailable."
                            : "Unable to load recording thumbnail."
                    });
                }
            }
        }
    );
});

app.get("/api/recordings/:id/media", requireRecordingUnlock, (req, res) => {
    const recording = db.prepare(`
        SELECT storage_name, mime_type
        FROM recordings
        WHERE id = ?
    `).get(req.params.id);

    if (!recording) {
        return res.status(404).json({
            message: "Recording not found."
        });
    }

    const filePath = path.join(
        recordingStorageDirectory,
        recording.storage_name
    );

    res.sendFile(filePath, {
        headers: {
            "Content-Type": recording.mime_type,
            "Content-Disposition": "inline",
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "Cross-Origin-Resource-Policy": "same-origin"
        }
    }, error => {
        if (error) {
            console.error("Recording media response failed:", error);
            if (!res.headersSent) {
                res.status(error.code === "ENOENT" ? 404 : 500).json({
                    message: error.code === "ENOENT"
                        ? "Recording media is unavailable."
                        : "Unable to play this recording."
                });
            }
        }
    });
});


// SEND PASSWORD RESET VERIFICATION CODE
app.post("/api/forgot-password", async (req, res) => {
    const email = String(req.body.email || "").trim().toLowerCase();

    if (!email) {
        return res.status(400).json({
            message: "Please enter your email address."
        });
    }

    const member = db.prepare(
        "SELECT id, full_name FROM members WHERE email = ?"
    ).get(email);

    // Do not reveal whether an email is registered.
    const successMessage =
        "If this email is registered, a verification code will be sent.";

    if (!member) {
        return res.json({ message: successMessage });
    }

    try {
        const code = crypto.randomInt(100000, 1000000).toString();

        const codeHash = crypto
            .createHash("sha256")
            .update(code)
            .digest("hex");

        const expiresAt = Date.now() + 10 * 60 * 1000;

        db.prepare(`
            INSERT INTO password_resets
            (email, code_hash, expires_at, attempts)
            VALUES (?, ?, ?, 0)
            ON CONFLICT(email) DO UPDATE SET
                code_hash = excluded.code_hash,
                expires_at = excluded.expires_at,
                attempts = 0
        `).run(email, codeHash, expiresAt);

        await brevo.transactionalEmails.sendTransacEmail({
            sender: brevoSender,
            to: [{ email: email }],
            subject: "K.S.G.C Password Reset Code",
            textContent:
                `Hello ${member.full_name}, your verification code is ${code}. It expires in 10 minutes. If you did not request this, ignore this email.`
        });

        res.json({ message: successMessage });

    } catch (error) {
        console.error("Password reset email error:", error);

        db.prepare(
            "DELETE FROM password_resets WHERE email = ?"
        ).run(email);

        res.status(500).json({
            message: "Unable to send the email. Please try again later."
        });
    }
});


// RESET MEMBER PASSWORD
app.post("/api/reset-password", async (req, res) => {
    const email = String(req.body.email || "").trim().toLowerCase();
    const code = String(req.body.code || "").trim();
    const newPassword = String(req.body.newPassword || "");

    if (!email || !code || !newPassword) {
        return res.status(400).json({
            message: "Please complete all fields."
        });
    }

    if (!/^\d{6}$/.test(code)) {
        return res.status(400).json({
            message: "Enter a valid 6-digit code."
        });
    }

    if (newPassword.length < 8) {
        return res.status(400).json({
            message: "Your new password must be at least 8 characters."
        });
    }

    const reset = db.prepare(
        "SELECT * FROM password_resets WHERE email = ?"
    ).get(email);

    if (!reset || reset.expires_at < Date.now()) {
        return res.status(400).json({
            message: "Code is invalid or has expired. Request a new one."
        });
    }

    if (reset.attempts >= 5) {
        return res.status(429).json({
            message: "Too many attempts. Request a new code."
        });
    }

    const crypto = require("crypto");
    const submittedHash = crypto
        .createHash("sha256")
        .update(code)
        .digest("hex");

    if (submittedHash !== reset.code_hash) {
        db.prepare(
            "UPDATE password_resets SET attempts = attempts + 1 WHERE email = ?"
        ).run(email);

        return res.status(400).json({
            message: "Incorrect verification code."
        });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12);

    db.prepare(
        "UPDATE members SET password = ? WHERE email = ?"
    ).run(hashedPassword, email);

    db.prepare(
        "DELETE FROM password_resets WHERE email = ?"
    ).run(email);

    res.json({
        message: "Password reset successful! You can now sign in."
    });
});


// CHECK LOGGED-IN MEMBER
app.get("/api/me", (req, res) => {
    if (!req.session.memberId) {
        return res.status(401).json({
            message: "Please sign in."
        });
    }

    const member = db.prepare(`
        SELECT id, full_name, email
        FROM members
        WHERE id = ?
    `).get(req.session.memberId);

    if (!member) {
        return res.status(401).json({
            message: "Member account not found."
        });
    }

    res.json({ member });
});

// LOGOUT
app.post("/api/logout", (req, res) => {
    req.session.destroy(() => {
        res.clearCookie("connect.sid");
        res.json({ message: "Logged out successfully." });
    });
});


// MEDIA ADMIN LOGOUT
app.post("/api/media-admin-logout", (req, res) => {
    req.session.mediaAdmin = false;

    res.json({
        message: "Media Admin logged out successfully."
    });
});


// START SERVER
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be a valid TCP port number.");
}

app.listen(port, "0.0.0.0", () => {
    console.log(`K.S.G.C server running on port ${port}`);
});
