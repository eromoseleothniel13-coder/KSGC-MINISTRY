/**
 * K.S.G.C — SQLite to Supabase Migration
 * Copies existing records without deleting the original database.
 */

require("dotenv").config();

const path = require("path");
const Database = require("better-sqlite3");
const { Pool } = require("pg");

if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is missing from your .env file.");
}

const sqlite = new Database(
    path.join(__dirname, "ksgc.db"),
    { readonly: true, fileMustExist: true }
);

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
    max: 2,
    connectionTimeoutMillis: 15000
});

const TABLES = [
    { name: "members", primaryKey: "id" },
    { name: "password_resets", primaryKey: "id" },
    { name: "recordings", primaryKey: "id" },
    { name: "devotions", primaryKey: "id" },
    { name: "events", primaryKey: "id" },
    {
        name: "recording_access_code_email_limits",
        primaryKey: "member_id"
    },
    {
        name: "financial_transactions",
        primaryKey: "id"
    },
    {
        name: "financial_activity_log",
        primaryKey: "id"
    },
    {
        name: "recording_access_codes",
        primaryKey: "id"
    }
];

function quoteIdentifier(value) {
    return `"${String(value).replace(/"/g, '""')}"`;
}

async function main() {
    const client = await pool.connect();

    try {
        console.log("Connected to Supabase.");

        await client.query("SELECT 1");

        for (const table of TABLES) {
            const columns = sqlite.prepare(
                `PRAGMA table_info(${quoteIdentifier(table.name)})`
            ).all();

            if (!columns.length) {
                throw new Error(
                    `SQLite table missing: ${table.name}`
                );
            }

            const pgColumns = await client.query(
                `SELECT column_name
                 FROM information_schema.columns
                 WHERE table_schema = 'public'
                 AND table_name = $1`,
                [table.name]
            );

            const pgColumnNames = new Set(
                pgColumns.rows.map(row => row.column_name)
            );

            const columnNames = columns.map(col => col.name);

            const missing = columnNames.filter(
                name => !pgColumnNames.has(name)
            );

            if (missing.length) {
                throw new Error(
                    `Supabase table ${table.name} is missing: ${missing.join(", ")}`
                );
            }

            const rows = sqlite.prepare(
                `SELECT * FROM ${quoteIdentifier(table.name)}`
            ).all();

            if (!rows.length) {
                console.log(`${table.name}: 0 records`);
                continue;
            }

            const columnsSql = columnNames
                .map(quoteIdentifier)
                .join(", ");

            const placeholders = columnNames
                .map((_, index) => `$${index + 1}`)
                .join(", ");

            const updateColumns = columnNames.filter(
                name => name !== table.primaryKey
            );

            let sql = `
                INSERT INTO ${quoteIdentifier(table.name)}
                (${columnsSql})
                VALUES (${placeholders})
            `;

            if (updateColumns.length) {
                sql += `
                    ON CONFLICT (${quoteIdentifier(table.primaryKey)})
                    DO UPDATE SET
                    ${updateColumns.map(name =>
                        `${quoteIdentifier(name)} = EXCLUDED.${quoteIdentifier(name)}`
                    ).join(", ")}
                `;
            } else {
                sql += `
                    ON CONFLICT (${quoteIdentifier(table.primaryKey)})
                    DO NOTHING
                `;
            }

            await client.query("BEGIN");

            try {
                for (const row of rows) {
                    const values = columnNames.map(
                        name => row[name]
                    );

                    await client.query(sql, values);
                }

                await client.query("COMMIT");

            } catch (error) {
                await client.query("ROLLBACK");
                throw error;
            }

            const verify = await client.query(
                `SELECT COUNT(*) AS count
                 FROM ${quoteIdentifier(table.name)}`
            );

            console.log(
                `${table.name}: ${rows.length} records copied. ` +
                `Supabase total: ${verify.rows[0].count}`
            );
        }

        console.log("\nMIGRATION COMPLETED!");
        console.log("Original SQLite database was not modified.");
        console.log("Audio and video files have not been uploaded to R2.");

    } finally {
        client.release();
        sqlite.close();
        await pool.end();
    }
}

main().catch(error => {
    console.error("MIGRATION FAILED:", error.message);

    try {
        sqlite.close();
    } catch (_) {}

    pool.end().finally(() => {
        process.exitCode = 1;
    });
});