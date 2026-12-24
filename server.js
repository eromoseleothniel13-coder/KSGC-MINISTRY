require("dotenv").config();

const Brevo = require("@getbrevo/brevo");
const crypto = require("crypto");
const express = require("express");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const bcrypt = require("bcryptjs");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const multer = require("multer");
const ffmpegPath = require("ffmpeg-static");

const {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
    DeleteObjectCommand
} = require("@aws-sdk/client-s3");

const { Upload } = require("@aws-sdk/lib-storage");

// EXPRESS APP
const app = express();

// SUPABASE DATABASE
const pool = require("./database");

const b2 = new S3Client({
    endpoint: process.env.B2_ENDPOINT,
    region: process.env.B2_REGION,
    credentials: {
        accessKeyId: process.env.B2_KEY_ID,
        secretAccessKey: process.env.B2_APPLICATION_KEY
    }
});

const B2_BUCKET = process.env.B2_BUCKET_NAME;

async function uploadToB2(filePath, storageKey, mimeType) {
    const upload = new Upload({
        client: b2,
        params: {
            Bucket: B2_BUCKET,
            Key: storageKey,
            Body: fs.createReadStream(filePath),
            ContentType: mimeType
        },
        partSize: 10 * 1024 * 1024,
        queueSize: 2
    });

    await upload.done();
}

// RECORDING STORAGE
const recordingStorageDirectory = path.resolve(
    __dirname,
    "..",
    "ksgc-recordings"
);

const recordingProcessProgress = new Map();

const isProduction = process.env.NODE_ENV === "production";
const sessionSecret = process.env.SESSION_SECRET;

if (!sessionSecret) {
    throw new Error("SESSION_SECRET is missing from your .env file.");
}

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
    store: new PgSession({
        pool,
        createTableIfMissing: true
    }),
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

// GENERATE UNIQUE RECORDING CODES USING SUPABASE

async function generateUniqueRecordingCode(queryable = pool) {
    let recordingCode;
    let exists = true;

    while (exists) {
        recordingCode = String(crypto.randomInt(0, 100000000))
            .padStart(8, "0");

        const result = await queryable.query(
            `SELECT 1 FROM recordings WHERE recording_code = $1`,
            [recordingCode]
        );

        exists = result.rows.length > 0;
    }

    return recordingCode;
}

// REFRESH RECORDING CODES USING SUPABASE

async function refreshRecordingCodesForToday() {
    const dateKey = getLagosDateKey();
    const client = await pool.connect();

    try {
        await client.query("BEGIN");
        await client.query(`
            UPDATE recordings
            SET preaching_date = to_char(published_at, 'YYYY-MM-DD')
            WHERE preaching_date IS NULL OR preaching_date = ''
        `);

        const result = await client.query(
            `SELECT id
             FROM recordings
             WHERE recording_code IS NULL
                OR recording_code = ''
                OR recording_code_date IS NULL
                OR recording_code_date <> $1
             FOR UPDATE`,
            [dateKey]
        );

        for (const recording of result.rows) {
            const recordingCode = await generateUniqueRecordingCode(client);
            await client.query(
                `UPDATE recordings
                 SET recording_code = $1,
                     recording_code_date = $2
                 WHERE id = $3`,
                [recordingCode, dateKey, recording.id]
            );
        }

        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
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

async function logFinancialActivity(
    actor,
    action,
    transactionId,
    relatedId,
    details,
    queryable = pool
) {
    await queryable.query(`
        INSERT INTO financial_activity_log
            (actor, action, transaction_id, related_transaction_id, details)
        VALUES ($1, $2, $3, $4, $5)
    `, [actor, action, transactionId, relatedId, details]);
}

async function withTransaction(operation) {
    const client = await pool.connect();

    try {
        await client.query("BEGIN");
        const result = await operation(client);
        await client.query("COMMIT");
        return result;
    } catch (error) {
        try {
            await client.query("ROLLBACK");
        } catch (rollbackError) {
            console.error("Database transaction rollback failed:", rollbackError);
        }
        throw error;
    } finally {
        client.release();
    }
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

function setRecordingProcessProgress(
    id,
    progress,
    complete = false,
    outcome = {}
) {
    if (!recordingProgressIdPattern.test(id)) {
        return;
    }

    recordingProcessProgress.set(id, {
        progress: Math.max(1, Math.min(100, Math.round(progress))),
        complete,
        ...outcome
    });
    if (complete) {
        const timer = setTimeout(() => {
            recordingProcessProgress.delete(id);
        }, 10 * 60 * 1000);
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

app.get("/", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const hasRegisteredMembers = await pool.query(`
        SELECT 1
        FROM members
        LIMIT 1
    `);
    res.sendFile(path.join(
        __dirname,
        hasRegisteredMembers.rows.length ? "login.html" : "index.html"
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

        const existingMember = await pool.query(
            "SELECT id FROM members WHERE email = $1",
            [cleanEmail]
        );

        if (existingMember.rows.length) {
            return res.status(409).json({
                message: "This email is already registered. Please sign in."
            });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const result = await pool.query(`
            INSERT INTO members (full_name, email, password)
            VALUES ($1, $2, $3)
            RETURNING id
        `, [fullName.trim(), cleanEmail, hashedPassword]);

        req.session.mediaAdmin = false;
        req.session.memberId = result.rows[0].id;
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

        const result = await pool.query(
            "SELECT * FROM members WHERE email = $1",
            [email.trim().toLowerCase()]
        );
        const member = result.rows[0];
        console.log("LOGIN CHECK - Member found:", Boolean(member));
        if (!member) {
            return res.status(401).json({
                message: "Invalid email or password."
            });
        }

        const passwordMatches = await bcrypt.compare(
            password,
            member.password
        );
        console.log("LOGIN CHECK - Password matches:", passwordMatches);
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

app.get("/healthz", async (req, res) => {
    try {
        await pool.query("SELECT 1 AS ok");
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

app.get("/api/financial/dashboard", requireFinancialAdmin, async (req, res) => {
    const totals = {
        offering: 0,
        tithe: 0,
        donation: 0,
        expense: 0
    };
    const result = await pool.query(`
        SELECT type, COALESCE(SUM(amount_kobo), 0) AS amount_kobo
        FROM financial_transactions
        WHERE status = 'active'
        GROUP BY type
    `);
    result.rows.forEach(row => {
        totals[row.type] = Number(row.amount_kobo);
    });

    const monthlyResult = await pool.query(`
        SELECT substr(transaction_date, 1, 7) AS month,
            COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_kobo ELSE 0 END), 0)
                AS expenses_kobo,
            COALESCE(SUM(CASE WHEN type != 'expense' THEN amount_kobo ELSE 0 END), 0)
                AS income_kobo
        FROM financial_transactions
        WHERE status = 'active'
            AND transaction_date >= to_char(
                date_trunc('month', CURRENT_DATE) - INTERVAL '5 months',
                'YYYY-MM-DD'
            )
        GROUP BY substr(transaction_date, 1, 7)
        ORDER BY month
    `);
    const monthly = monthlyResult.rows.map(row => ({
        ...row,
        expenses_kobo: Number(row.expenses_kobo),
        income_kobo: Number(row.income_kobo)
    }));

    res.set("Cache-Control", "no-store");
    res.json({
        totals: {
            ...totals,
            income: totals.offering + totals.tithe + totals.donation
        },
        monthly
    });
});

app.get("/api/financial/transactions", requireFinancialAdmin, async (req, res) => {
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
        conditions.push(`type = $${parameters.length + 1}`);
        parameters.push(type);
    }
    if (from) {
        conditions.push(`transaction_date >= $${parameters.length + 1}`);
        parameters.push(from);
    }
    if (to) {
        conditions.push(`transaction_date <= $${parameters.length + 1}`);
        parameters.push(to);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const transactionsResult = await pool.query(`
        SELECT id, type, amount_kobo, transaction_date, service, category,
               contributor_name, description, recorded_by, created_at,
               status, voided_by, voided_at, superseded_by, corrects_id
        FROM financial_transactions
        ${where}
        ORDER BY transaction_date DESC, created_at DESC, id DESC
    `, parameters);
    const activeConditions = ["status = 'active'"];
    const activeParameters = [];
    if (type) {
        activeConditions.push(`type = $${activeParameters.length + 1}`);
        activeParameters.push(type);
    }
    if (from) {
        activeConditions.push(`transaction_date >= $${activeParameters.length + 1}`);
        activeParameters.push(from);
    }
    if (to) {
        activeConditions.push(`transaction_date <= $${activeParameters.length + 1}`);
        activeParameters.push(to);
    }
    const activeSummaryResult = await pool.query(`
        SELECT COUNT(*) AS count,
               COALESCE(SUM(amount_kobo), 0) AS amount_kobo
        FROM financial_transactions
        WHERE ${activeConditions.join(" AND ")}
    `, activeParameters);
    const activeSummary = activeSummaryResult.rows[0];

    res.set("Cache-Control", "no-store");
    res.json({
        transactions: transactionsResult.rows.map(row => ({
            ...row,
            amount_kobo: Number(row.amount_kobo)
        })),
        activeCount: Number(activeSummary.count),
        activeTotalKobo: Number(activeSummary.amount_kobo)
    });
});

app.post("/api/financial/transactions", requireFinancialAdmin, async (req, res) => {
    const result = getFinancialTransactionFields(req.body);
    if (result.error) {
        return res.status(400).json({ message: result.error });
    }

    const transactionId = crypto.randomUUID();
    const fields = result.fields;
    const actor = req.session.financialAdminName;
    try {
        await withTransaction(async client => {
            await client.query(`
                INSERT INTO financial_transactions
                    (id, type, amount_kobo, transaction_date, service,
                     category, contributor_name, description, recorded_by)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            `, [
                transactionId,
                fields.type,
                fields.amountKobo,
                fields.transactionDate,
                fields.service,
                fields.category,
                fields.contributorName,
                fields.description,
                actor
            ]);
            await logFinancialActivity(
                actor,
                "recorded",
                transactionId,
                null,
                JSON.stringify({
                    type: fields.type,
                    amountKobo: fields.amountKobo,
                    transactionDate: fields.transactionDate
                }),
                client
            );
        });
    } catch (error) {
        console.error("Financial transaction creation failed:", error);
        return res.status(500).json({
            message: "Unable to save the financial transaction."
        });
    }

    const transaction = await pool.query(`
        SELECT * FROM financial_transactions WHERE id = $1
    `, [transactionId]);
    res.status(201).json({
        message: "Financial transaction recorded.",
        transaction: {
            ...transaction.rows[0],
            amount_kobo: Number(transaction.rows[0].amount_kobo)
        }
    });
});

app.post(
    "/api/financial/transactions/:id/correct",
    requireFinancialAdmin,
    async (req, res) => {
        const existingResult = await pool.query(`
            SELECT id, type, amount_kobo, status
            FROM financial_transactions
            WHERE id = $1
        `, [String(req.params.id)]);
        const existing = existingResult.rows[0];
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
            await withTransaction(async client => {
                const voidResult = await client.query(`
                    UPDATE financial_transactions
                    SET status = 'voided', voided_by = $1,
                        voided_at = CURRENT_TIMESTAMP, superseded_by = $2
                    WHERE id = $3 AND status = 'active'
                `, [actor, replacementId, existing.id]);
                if (!voidResult.rowCount) {
                    throw new Error("TRANSACTION_ALREADY_CHANGED");
                }
                await client.query(`
                    INSERT INTO financial_transactions
                        (id, type, amount_kobo, transaction_date, service,
                         category, contributor_name, description, recorded_by,
                         corrects_id)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                `, [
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
                ]);
                await logFinancialActivity(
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
                    }),
                    client
                );
            });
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

        const transaction = await pool.query(`
            SELECT * FROM financial_transactions WHERE id = $1
        `, [replacementId]);
        res.json({
            message: "Transaction updated. The original remains in the audit history.",
            transaction: {
                ...transaction.rows[0],
                amount_kobo: Number(transaction.rows[0].amount_kobo)
            }
        });
    }
);

app.delete(
    "/api/financial/transactions/:id",
    requireFinancialAdmin,
    async (req, res) => {
        const transactionId = String(req.params.id);
        const existingResult = await pool.query(`
            SELECT id, type, amount_kobo, transaction_date, status
            FROM financial_transactions
            WHERE id = $1
        `, [transactionId]);
        const existing = existingResult.rows[0];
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
            await withTransaction(async client => {
                const update = await client.query(`
                    UPDATE financial_transactions
                    SET status = 'voided', voided_by = $1,
                        voided_at = CURRENT_TIMESTAMP
                    WHERE id = $2 AND status = 'active'
                `, [actor, transactionId]);
                if (!update.rowCount) {
                    throw new Error("TRANSACTION_ALREADY_CHANGED");
                }
                await logFinancialActivity(
                    actor,
                    "voided",
                    transactionId,
                    null,
                    JSON.stringify({
                        type: existing.type,
                        amountKobo: existing.amount_kobo,
                        transactionDate: existing.transaction_date
                    }),
                    client
                );
            });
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

app.get("/api/financial/reports", requireFinancialAdmin, async (req, res) => {
    const period = String(req.query.period || "");
    const dateValue = String(req.query.date || "");
    const range = getFinancialDateRange(period, dateValue);
    if (!range) {
        return res.status(400).json({
            message: "Choose a valid report period and date."
        });
    }

    const transactionResult = await pool.query(`
        SELECT id, type, amount_kobo, transaction_date, service, category,
               description, recorded_by
        FROM financial_transactions
        WHERE status = 'active' AND transaction_date BETWEEN $1 AND $2
        ORDER BY transaction_date ASC, created_at ASC, id ASC
    `, [range.from, range.to]);
    const totals = {
        offering: 0,
        tithe: 0,
        donation: 0,
        expense: 0
    };
    const transactions = transactionResult.rows.map(transaction => ({
        ...transaction,
        amount_kobo: Number(transaction.amount_kobo)
    }));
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

app.get("/api/financial/activity", requireFinancialAdmin, async (req, res) => {
    const result = await pool.query(`
        SELECT id, actor, action, transaction_id,
               related_transaction_id, details, occurred_at
        FROM financial_activity_log
        ORDER BY occurred_at DESC, id DESC
        LIMIT 200
    `);
    res.set("Cache-Control", "no-store");
    res.json({ activity: result.rows });
});

function toPostgresSqlLiteral(value) {
    if (value === null || value === undefined) {
        return "NULL";
    }
    if (typeof value === "number" || typeof value === "bigint") {
        return String(value);
    }
    if (typeof value === "boolean") {
        return value ? "TRUE" : "FALSE";
    }
    const stringValue = value instanceof Date
        ? value.toISOString()
        : String(value);
    return `'${stringValue.replace(/'/g, "''")}'`;
}

function buildFinancialBackupSql(transactionRows, activityRows) {
    const transactionColumns = [
        "id", "type", "amount_kobo", "transaction_date", "service",
        "category", "contributor_name", "description", "recorded_by",
        "created_at", "status", "voided_by", "voided_at",
        "superseded_by", "corrects_id"
    ];
    const activityColumns = [
        "id", "actor", "action", "transaction_id",
        "related_transaction_id", "details", "occurred_at"
    ];
    const statements = [
        "-- KSGC financial data backup. Restore into the matching schema.",
        "BEGIN;"
    ];

    for (const row of transactionRows) {
        statements.push(
            `INSERT INTO public.financial_transactions (${transactionColumns.join(", ")}) ` +
            `VALUES (${transactionColumns.map(column => toPostgresSqlLiteral(row[column])).join(", ")}) ` +
            `ON CONFLICT (id) DO UPDATE SET ` +
            transactionColumns
                .filter(column => column !== "id")
                .map(column => `${column} = EXCLUDED.${column}`)
                .join(", ") +
            ";"
        );
    }
    for (const row of activityRows) {
        statements.push(
            `INSERT INTO public.financial_activity_log (${activityColumns.join(", ")}) ` +
            `VALUES (${activityColumns.map(column => toPostgresSqlLiteral(row[column])).join(", ")}) ` +
            `ON CONFLICT (id) DO NOTHING;`
        );
    }
    statements.push(
        `SELECT setval(pg_get_serial_sequence('public.financial_activity_log', 'id'), ` +
        `COALESCE((SELECT MAX(id) FROM public.financial_activity_log), 1), ` +
        `EXISTS (SELECT 1 FROM public.financial_activity_log));`,
        "COMMIT;"
    );

    return `${statements.join("\n")}\n`;
}

app.get("/api/financial/backup", requireFinancialAdmin, async (req, res) => {
    try {
        await logFinancialActivity(
            req.session.financialAdminName,
            "backup_downloaded",
            null,
            null,
            "Financial database backup downloaded."
        );
        const [transactionResult, activityResult] = await Promise.all([
            pool.query(`
            SELECT * FROM financial_transactions
            ORDER BY transaction_date, created_at, id
        `),
            pool.query(`
            SELECT * FROM financial_activity_log
            ORDER BY occurred_at, id
        `)
        ]);
        const backup = buildFinancialBackupSql(
            transactionResult.rows,
            activityResult.rows
        );
        const filename =
            `ksgc-financial-backup-${new Date().toISOString().slice(0, 10)}.sql`;
        res.set("Cache-Control", "no-store");
        res.set("Content-Type", "application/sql; charset=utf-8");
        res.set("Content-Disposition", `attachment; filename="${filename}"`);
        return res.send(backup);
    } catch (error) {
        console.error("Financial database backup failed:", error);
        return res.status(500).json({
            message: "Unable to create the financial database backup."
        });
    }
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
        let responseSent = false;
        let noiseRemoved = false;
        let progressId = "";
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
            progressId = String(req.body.progressId || "");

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
            noiseRemoved = removeNoise === "yes";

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
                responseSent = true;
                res.status(202).json({
                    processing: true,
                    progressId,
                    message: "Upload received. Removing background noise..."
                });
                await runFfmpegWithProgress(ffmpegPath, ffmpegArguments, {
                    timeout: 20 * 60 * 1000,
                    maxBuffer: 16 * 1024 * 1024,
                    windowsHide: true
                }, progress => {
                    setRecordingProcessProgress(progressId, progress);
                });
                setRecordingProcessProgress(progressId, 100);

                fileToPublish = outputPath;
                publishedMimeType = isVideo ? "video/mp4" : "audio/mpeg";
            }

            stage = "storage";
            await fs.promises.mkdir(recordingStorageDirectory, {
                recursive: true
            });

            const id = crypto.randomUUID();
            const recordingCode = await generateUniqueRecordingCode();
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
    await pool.query(
        `INSERT INTO recordings
        (
            id,
            recording_code,
            recording_code_date,
            title,
            preaching_date,
            description,
            type,
            mime_type,
            storage_name,
            noise_removed,
            file_size,
            thumbnail_name,
            thumbnail_mime_type
        )
        VALUES (
            $1, $2, $3, $4, $5, $6, $7,
            $8, $9, $10, $11, $12, $13
        )`,
        [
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
        ]
    );
} catch (error) {
    await fs.promises.rm(storedFilePath, { force: true });
    storedFilePath = undefined;

    if (storedThumbnailPath) {
        await fs.promises.rm(storedThumbnailPath, { force: true });
    }

    throw error;
};
            if (noiseRemoved) {
                setRecordingProcessProgress(progressId, 100, true, {
                    success: true,
                    message: "Recording published with background noise removed."
                });
            }
            if (!responseSent) {
                res.status(201).json({ message: "Recording published." });
            }
        } catch (error) {
            console.error("Recording publish failed:", error);
            if (storedFilePath) {
                try {
                    await fs.promises.rm(storedFilePath, { force: true });
                } catch (cleanupError) {
                    console.error("Published-file rollback failed:", cleanupError);
                }
            }

            const processingFailed = stage === "processing";
            const timedOut = error.code === "ETIMEDOUT";
            const message = processingFailed
                ? "Unable to remove background noise from this media. For video, make sure it has an audio track."
                : noiseRemoved
                    ? "Noise removal completed, but the recording could not be published."
                    : "Unable to publish this recording. Please try again.";
            if (noiseRemoved) {
                const currentProgress =
                    recordingProcessProgress.get(progressId)?.progress || 1;
                setRecordingProcessProgress(progressId, currentProgress, true, {
                    success: false,
                    message
                });
            }
            if (responseSent) return;
            return res.status(processingFailed ? (timedOut ? 504 : 422) : 500).json({
                message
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
        let responseSent = false;
        let removeNoise = "";
        let progressId = "";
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

            const recordingResult = await pool.query(`
                SELECT id, title, description, type, mime_type, storage_name,
                       preaching_date, noise_removed, file_size, thumbnail_name,
                       thumbnail_mime_type
                FROM recordings
                WHERE id = $1
            `, [req.params.id]);
            const recording = recordingResult.rows[0];
            if (!recording) {
                return res.status(404).json({
                    message: "Recording not found."
                });
            }

            const title = String(req.body.title || "").trim();
            const preachingDate = String(req.body.preachingDate || "").trim();
            const description = String(req.body.description || "").trim();
            const type = String(req.body.type || recording.type);
            removeNoise = String(req.body.removeNoise || "");
            progressId = String(req.body.progressId || "");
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
                responseSent = true;
                res.status(202).json({
                    processing: true,
                    progressId,
                    message: "Upload received. Removing background noise..."
                });
                await runFfmpegWithProgress(ffmpegPath, ffmpegArguments, {
                    timeout: 20 * 60 * 1000,
                    maxBuffer: 16 * 1024 * 1024,
                    windowsHide: true
                }, progress => {
                    setRecordingProcessProgress(progressId, progress);
                });
                setRecordingProcessProgress(progressId, 100);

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
            await pool.query(`
                UPDATE recordings
                SET title = $1, preaching_date = $2, description = $3,
                    type = $4, storage_name = $5, mime_type = $6,
                    noise_removed = $7, file_size = $8, thumbnail_name = $9,
                    thumbnail_mime_type = $10
                WHERE id = $11
            `, [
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
            ]);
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

            const response = {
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
            };
            if (removeNoise === "yes") {
                setRecordingProcessProgress(progressId, 100, true, {
                    success: true,
                    message: response.message
                });
            }
            if (responseSent) return;
            return res.json(response);
        } catch (error) {
            console.error("Recording update failed:", error);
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
            const message = processingFailed
                ? "Unable to remove background noise from this media. For video, make sure it has an audio track."
                : removeNoise === "yes"
                    ? "Noise removal completed, but the recording could not be updated."
                    : "Unable to update this recording. Please try again.";
            if (removeNoise === "yes") {
                const currentProgress =
                    recordingProcessProgress.get(progressId)?.progress || 1;
                setRecordingProcessProgress(progressId, currentProgress, true, {
                    success: false,
                    message
                });
            }
            if (responseSent) return;
            return res.status(
                processingFailed
                    ? (error.code === "ETIMEDOUT" ? 504 : 422)
                    : 500
            ).json({
                message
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

app.delete("/api/media/recordings/:id", async (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in as a media administrator."
        });
    }

    const recordingResult = await pool.query(`
        SELECT storage_name, thumbnail_name
        FROM recordings
        WHERE id = $1
    `, [req.params.id]);
    const recording = recordingResult.rows[0];
    if (!recording) {
        return res.status(404).json({
            message: "Recording not found."
        });
    }

    await pool.query("DELETE FROM recordings WHERE id = $1", [req.params.id]);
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
    res.set("Cache-Control", "no-store");
    if (!req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in as a media administrator."
        });
    }

    const status = recordingProcessProgress.get(req.params.id);
    res.json(status || { progress: 1, complete: false });
});

app.post("/api/media/devotion", async (req, res) => {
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

    await pool.query(`
        INSERT INTO devotions
            (devotion_date, title, scripture_reference, scripture_text, message, prayer)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT(devotion_date) DO UPDATE SET
            title = excluded.title,
            scripture_reference = excluded.scripture_reference,
            scripture_text = excluded.scripture_text,
            message = excluded.message,
            prayer = excluded.prayer,
            updated_at = CURRENT_TIMESTAMP
    `, [
        devotionDate,
        title,
        scriptureReference,
        scriptureText,
        message,
        prayer
    ]);

    res.status(201).json({
        message: "Daily devotion published.",
        devotionDate
    });
});

app.get("/api/media/devotions", async (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in as a media administrator."
        });
    }

    const result = await pool.query(`
        SELECT id, devotion_date, title, scripture_reference,
               scripture_text, message, prayer
        FROM devotions
        ORDER BY devotion_date DESC, id DESC
    `);
    res.json({ devotions: result.rows });
});

app.patch("/api/media/devotions/:id", async (req, res) => {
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
        const result = await pool.query(`
            UPDATE devotions
            SET devotion_date = $1, title = $2, scripture_reference = $3,
                scripture_text = $4, message = $5, prayer = $6,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $7
        `, [
            devotionDate,
            title,
            scriptureReference,
            scriptureText,
            message,
            prayer,
            id
        ]);
        if (!result.rowCount) {
            return res.status(404).json({ message: "Devotion not found." });
        }
    } catch (error) {
        if (error.code === "23505") {
            return res.status(409).json({
                message: "A devotion already exists for that date."
            });
        }
        console.error("Devotion update failed:", error);
        return res.status(500).json({ message: "Unable to update devotion." });
    }

    res.json({ message: "Daily devotion updated." });
});

app.delete("/api/media/devotions/:id", async (req, res) => {
    if (!req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in as a media administrator."
        });
    }

    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
        return res.status(400).json({ message: "Choose a valid devotion." });
    }
    const result = await pool.query(
        "DELETE FROM devotions WHERE id = $1",
        [id]
    );
    if (!result.rowCount) {
        return res.status(404).json({ message: "Devotion not found." });
    }
    res.json({ message: "Daily devotion deleted." });
});

app.get("/api/devotion", async (req, res) => {
    if (!req.session.memberId && !req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in to view the daily devotion."
        });
    }

    const result = await pool.query(`
        SELECT devotion_date, title, scripture_reference,
               scripture_text, message, prayer
        FROM devotions
        ORDER BY devotion_date DESC
        LIMIT 1
    `);
    const devotion = result.rows[0];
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
            await pool.query(`
                INSERT INTO events
                    (id, title, description, event_date, venue,
                     thumbnail_name, thumbnail_mime_type)
                VALUES ($1, $2, $3, $4, $5, $6, $7)
            `, [
                id,
                title,
                description,
                normalizedEventDate,
                venue,
                thumbnailName,
                thumbnailFile ? thumbnailFile.mimetype : null
            ]);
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
        let eventResult;
        try {
            eventResult = await pool.query(`
                SELECT thumbnail_name, thumbnail_mime_type
                FROM events
                WHERE id = $1
            `, [id]);
        } catch (error) {
            console.error("Event lookup before update failed:", error);
            return res.status(500).json({ message: "Unable to update event." });
        }
        const event = eventResult.rows[0];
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
            await pool.query(`
                UPDATE events
                SET title = $1, description = $2, event_date = $3,
                    venue = $4, thumbnail_name = $5, thumbnail_mime_type = $6
                WHERE id = $7
            `, [
                title,
                description,
                normalizedEventDate,
                venue,
                replacementThumbnailName || event.thumbnail_name,
                thumbnailFile ? thumbnailFile.mimetype : event.thumbnail_mime_type,
                id
            ]);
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

    const eventResult = await pool.query(
        "SELECT thumbnail_name FROM events WHERE id = $1",
        [String(req.params.id)]
    );
    const event = eventResult.rows[0];
    if (!event) {
        return res.status(404).json({ message: "Event not found." });
    }
    await pool.query(
        "DELETE FROM events WHERE id = $1",
        [String(req.params.id)]
    );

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

app.get("/api/events", async (req, res) => {
    if (!req.session.memberId && !req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in to view events."
        });
    }

    const result = await pool.query(`
        SELECT id, title, description, event_date, venue,
               thumbnail_name IS NOT NULL AS has_thumbnail
        FROM events
        ORDER BY event_date ASC, id ASC
    `);
    res.json({ events: result.rows });
});

app.get("/api/events/:id/thumbnail", async (req, res) => {
    if (!req.session.memberId && !req.session.mediaAdmin) {
        return res.status(401).json({
            message: "Please sign in to view event thumbnails."
        });
    }

    const result = await pool.query(`
        SELECT thumbnail_name, thumbnail_mime_type
        FROM events
        WHERE id = $1
    `, [String(req.params.id)]);
    const thumbnail = result.rows[0];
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

app.post("/api/recordings/:id/access-code", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!req.session.memberId) {
        return res.status(401).json({
            message: "Please sign in to unlock recordings."
        });
    }

    await refreshRecordingCodesForToday();
    const recordingId = String(req.params.id);
    const recordingResult = await pool.query(`
        SELECT recording_code
        FROM recordings
        WHERE id = $1
    `, [recordingId]);
    const recording = recordingResult.rows[0];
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
    const nextRecordingCode = await generateUniqueRecordingCode();
    await pool.query(`
        UPDATE recordings
        SET recording_code = $1, recording_code_date = $2
        WHERE id = $3
    `, [
        nextRecordingCode,
        getLagosDateKey(),
        recordingId
    ]);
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

    const memberResult = await pool.query(`
        SELECT full_name, email
        FROM members
        WHERE id = $1
    `, [req.session.memberId]);
    const member = memberResult.rows[0];
    if (!member) {
        return res.status(401).json({
            message: "Your member session is no longer valid. Please sign in again."
        });
    }
    await refreshRecordingCodesForToday();
    const recordingResult = await pool.query(`
        SELECT title, recording_code
        FROM recordings
        WHERE id = $1
    `, [String(req.params.id)]);
    const recording = recordingResult.rows[0];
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
    const retryAfterSeconds = await withTransaction(async client => {
        await client.query(`
            INSERT INTO recording_access_code_email_limits (member_id, sent_at)
            VALUES ($1, $2)
            ON CONFLICT(member_id) DO NOTHING
        `, [req.session.memberId, now - resendCooldownMs]);

        const previousResult = await client.query(`
            SELECT sent_at
            FROM recording_access_code_email_limits
            WHERE member_id = $1
            FOR UPDATE
        `, [req.session.memberId]);
        const previousRequest = previousResult.rows[0];

        if (previousRequest) {
            const remainingMs =
                Number(previousRequest.sent_at) + resendCooldownMs - now;
            if (remainingMs > 0) {
                return Math.ceil(remainingMs / 1000);
            }
        }

        await client.query(`
            UPDATE recording_access_code_email_limits
            SET sent_at = $1
            WHERE member_id = $2
        `, [now, req.session.memberId]);
        return 0;
    });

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
        await pool.query(`
            DELETE FROM recording_access_code_email_limits
            WHERE member_id = $1 AND sent_at = $2
        `, [req.session.memberId, now]);
        return res.status(502).json({
            message: "Unable to send the code by email. Please try again later."
        });
    }
});

app.get("/api/recordings", requireRecordingViewer, async (req, res) => {
    await refreshRecordingCodesForToday();
    const isMediaAdmin = isRecordingMediaAdmin(req);
    const recordingCodeField = isMediaAdmin
        ? "recording_code"
        : "NULL AS recording_code";
    const unlockedRecordingIds = isMediaAdmin
        ? new Set()
        : getCurrentUnlockedRecordingIds(req);
    const result = await pool.query(`
        SELECT id, ${recordingCodeField}, title, description, type, mime_type,
               preaching_date, noise_removed, file_size, published_at,
               thumbnail_name IS NOT NULL AS has_thumbnail
        FROM recordings
        ORDER BY preaching_date DESC, published_at DESC, id DESC
    `);
    const recordings = result.rows.map(recording => ({
        ...recording,
        file_size: Number(recording.file_size),
        is_unlocked: Boolean(
            isMediaAdmin ||
            unlockedRecordingIds.has(recording.id)
        )
    }));

    res.json({ recordings });
});

app.get("/api/recordings/:id/thumbnail", requireRecordingViewer, async (req, res) => {
    const result = await pool.query(`
        SELECT thumbnail_name, thumbnail_mime_type
        FROM recordings
        WHERE id = $1
    `, [req.params.id]);
    const thumbnail = result.rows[0];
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

app.get("/api/recordings/:id/media", requireRecordingUnlock, async (req, res) => {
    const result = await pool.query(`
        SELECT storage_name, mime_type
        FROM recordings
        WHERE id = $1
    `, [req.params.id]);
    const recording = result.rows[0];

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

    const memberResult = await pool.query(
        "SELECT id, full_name FROM members WHERE email = $1",
        [email]
    );
    const member = memberResult.rows[0];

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

        await pool.query(`
            INSERT INTO password_resets
            (email, code_hash, expires_at, attempts)
            VALUES ($1, $2, $3, 0)
            ON CONFLICT(email) DO UPDATE SET
                code_hash = excluded.code_hash,
                expires_at = excluded.expires_at,
                attempts = 0
        `, [email, codeHash, expiresAt]);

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

        await pool.query(
            "DELETE FROM password_resets WHERE email = $1",
            [email]
        );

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

    const resetResult = await pool.query(
        "SELECT * FROM password_resets WHERE email = $1",
        [email]
    );
    const reset = resetResult.rows[0];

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
        await pool.query(
            "UPDATE password_resets SET attempts = attempts + 1 WHERE email = $1",
            [email]
        );

        return res.status(400).json({
            message: "Incorrect verification code."
        });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12);

    await withTransaction(async client => {
        await client.query(
            "UPDATE members SET password = $1 WHERE email = $2",
            [hashedPassword, email]
        );
        await client.query(
            "DELETE FROM password_resets WHERE email = $1",
            [email]
        );
    });

    res.json({
        message: "Password reset successful! You can now sign in."
    });
});


// CHECK LOGGED-IN MEMBER
app.get("/api/me", async (req, res) => {
    if (!req.session.memberId) {
        return res.status(401).json({
            message: "Please sign in."
        });
    }

    const result = await pool.query(`
        SELECT id, full_name, email
        FROM members
        WHERE id = $1
    `, [req.session.memberId]);
    const member = result.rows[0];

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
